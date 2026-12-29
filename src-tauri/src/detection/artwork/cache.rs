use reqwest::{StatusCode, blocking::Client, header};
use serde::{Deserialize, Serialize};
use std::{
    fs,
    io::Cursor,
    path::Path,
    time::{SystemTime, UNIX_EPOCH},
};

pub const CACHE_TTL_SECS: i64 = 7 * 24 * 60 * 60;

#[derive(Clone, Debug, Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ArtworkMetadata {
    pub provider: String,
    pub source_game_id: String,
    pub cover_source_url: Option<String>,
    pub hero_source_url: Option<String>,
    pub retrieved_at: i64,
    pub cover_etag: Option<String>,
    pub cover_last_modified: Option<String>,
    pub hero_etag: Option<String>,
    pub hero_last_modified: Option<String>,
    #[serde(default)]
    pub cover_rules_version: u32,
}

pub fn now() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs() as i64
}

pub fn load(directory: &Path) -> Option<ArtworkMetadata> {
    serde_json::from_slice(&fs::read(directory.join("metadata.json")).ok()?).ok()
}

pub fn save(directory: &Path, metadata: &ArtworkMetadata) -> Result<(), String> {
    fs::create_dir_all(directory).map_err(|e| e.to_string())?;
    let bytes = serde_json::to_vec_pretty(metadata).map_err(|e| e.to_string())?;
    fs::write(directory.join("metadata.json"), bytes).map_err(|e| e.to_string())
}

pub fn is_fresh(metadata: &ArtworkMetadata, timestamp: i64) -> bool {
    timestamp.saturating_sub(metadata.retrieved_at) <= CACHE_TTL_SECS
}

pub fn validate_cached(path: &Path) -> bool {
    let valid = fs::metadata(path).is_ok_and(|metadata| metadata.len() > 0)
        && image::ImageReader::open(path)
            .and_then(|reader| reader.with_guessed_format())
            .ok()
            .and_then(|reader| reader.decode().ok())
            .is_some_and(|image| image.width() >= 32 && image.height() >= 32);
    if path.exists() && !valid {
        let _ = fs::remove_file(path);
    }
    valid
}

pub const COVER_RULES_VERSION: u32 = 2;

pub fn suitable_portrait(image: &image::DynamicImage) -> bool {
    let (width, height) = (image.width(), image.height());
    width >= 160
        && height >= 240
        && (height as f64 / width as f64) >= 1.3
        && (height as f64 / width as f64) <= 1.9
        && !super::steam::letterboxed_cover(image)
}

pub fn validate_portrait(path: &Path) -> bool {
    fs::metadata(path).is_ok_and(|metadata| metadata.is_file() && metadata.len() <= 16 * 1024 * 1024)
        && image::ImageReader::open(path)
            .and_then(|reader| reader.with_guessed_format())
            .ok()
            .and_then(|reader| reader.decode().ok())
            .is_some_and(|image| suitable_portrait(&image))
}

pub fn refresh_asset(
    client: &Client,
    url: &str,
    previous_url: Option<&str>,
    destination: &Path,
    etag: &mut Option<String>,
    last_modified: &mut Option<String>,
) -> Result<(), String> {
    if destination.exists() && !validate_cached(destination) {
        *etag = None;
        *last_modified = None;
    }
    let mut request = client.get(url).header(header::ACCEPT, "image/*");
    if previous_url == Some(url) {
        if let Some(value) = etag.as_deref() {
            request = request.header(header::IF_NONE_MATCH, value);
        }
        if let Some(value) = last_modified.as_deref() {
            request = request.header(header::IF_MODIFIED_SINCE, value);
        }
    }
    let response = request.send().map_err(|e| e.to_string())?;
    if response.status() == StatusCode::NOT_MODIFIED && validate_cached(destination) {
        return Ok(());
    }
    let response = response.error_for_status().map_err(|e| e.to_string())?;
    if !response
        .headers()
        .get(header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .is_some_and(|v| v.starts_with("image/"))
    {
        return Err("artwork source returned non-image content".into());
    }
    *etag = response
        .headers()
        .get(header::ETAG)
        .and_then(|v| v.to_str().ok())
        .map(str::to_owned);
    *last_modified = response
        .headers()
        .get(header::LAST_MODIFIED)
        .and_then(|v| v.to_str().ok())
        .map(str::to_owned);
    let bytes = response.bytes().map_err(|e| e.to_string())?;
    if bytes.len() < 1024 {
        return Err("artwork response was unexpectedly small".into());
    }
    let decoded = image::load_from_memory(&bytes)
        .map_err(|error| format!("artwork response was not a decodable image: {error}"))?;
    if destination.file_name().is_some_and(|name| name == "cover.jpg") && !suitable_portrait(&decoded) {
        return Err("artwork response is not a suitable portrait cover".into());
    }
    if decoded.width() < 32 || decoded.height() < 32 {
        return Err("artwork response dimensions were unexpectedly small".into());
    }
    let mut normalized = Vec::new();
    image::codecs::jpeg::JpegEncoder::new_with_quality(Cursor::new(&mut normalized), 90)
        .encode_image(&decoded)
        .map_err(|error| format!("could not normalize artwork as JPEG: {error}"))?;
    if let Some(parent) = destination.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let temporary = destination.with_extension("download");
    fs::write(&temporary, normalized).map_err(|e| e.to_string())?;
    if destination.exists() {
        fs::remove_file(destination).map_err(|e| e.to_string())?;
    }
    fs::rename(temporary, destination).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn cache_expires_after_ttl() {
        let metadata = ArtworkMetadata {
            retrieved_at: 100,
            ..Default::default()
        };
        assert!(is_fresh(&metadata, 100 + CACHE_TTL_SECS));
        assert!(!is_fresh(&metadata, 101 + CACHE_TTL_SECS));
    }

    #[test]
    fn invalid_cached_image_is_removed() {
        let path =
            std::env::temp_dir().join(format!("modx-invalid-artwork-{}.jpg", std::process::id()));
        fs::write(&path, b"<html>not an image</html>").unwrap();
        assert!(!validate_cached(&path));
        assert!(!path.exists());
    }

    #[test]
    fn portrait_rules_reject_banner_canvas_and_keep_full_cover() {
        let mut padded = image::RgbImage::new(600, 900);
        for y in 200..520 {
            for x in 0..600 {
                padded.put_pixel(x, y, image::Rgb([if (x / 6) % 2 == 0 { 20 } else { 220 }; 3]));
            }
        }
        assert!(!suitable_portrait(&image::DynamicImage::ImageRgb8(padded)));
        let full = image::RgbImage::from_fn(600, 900, |x, y| image::Rgb([((x+y)%256) as u8, (x%256) as u8, (y%256) as u8]));
        assert!(suitable_portrait(&image::DynamicImage::ImageRgb8(full)));
        assert!(!suitable_portrait(&image::DynamicImage::ImageRgb8(image::RgbImage::new(900, 300))));
    }
    #[test]
    fn failed_provider_keeps_a_good_cached_portrait() {
        let directory = tempfile::tempdir().unwrap();
        let cover = directory.path().join("cover.jpg");
        image::RgbImage::new(400, 600).save(&cover).unwrap();
        let before = fs::read(&cover).unwrap();
        let client = Client::builder().timeout(std::time::Duration::from_millis(250)).build().unwrap();
        let mut etag = None;
        let mut modified = None;
        assert!(refresh_asset(&client, "http://127.0.0.1:1/unavailable", None, &cover, &mut etag, &mut modified).is_err());
        assert_eq!(fs::read(&cover).unwrap(), before);
    }

    #[cfg(windows)]
    #[test]
    #[ignore = "requires the original local launcher artwork"]
    fn local_blurred_source_is_rejected() {
        let path = std::env::var("MODX_TEST_BAD_COVER").unwrap();
        assert!(!validate_portrait(Path::new(&path)));
    }
}
