pub fn urls(app_id: &str) -> (String, String) {
    (
        format!("https://cdn.cloudflare.steamstatic.com/steam/apps/{app_id}/library_600x900.jpg"),
        format!("https://cdn.cloudflare.steamstatic.com/steam/apps/{app_id}/library_hero.jpg"),
    )
}

use std::{fs, path::Path};

// Some Steam "600x900" capsules are a wide banner inside a portrait image.
// Reject that specific layout rather than trusting the canvas dimensions.
pub fn letterboxed_cover(image: &image::DynamicImage) -> bool {
    let rgb = image.to_rgb8();
    let (width, height) = rgb.dimensions();
    if width < 100 || height < 150 || u64::from(height) * 10 < u64::from(width) * 13 {
        return false;
    }
    let mut detail = [0.0; 5];
    for (band, score) in detail.iter_mut().enumerate() {
        let start = height * band as u32 / 5;
        let end = height * (band as u32 + 1) / 5;
        let mut total = 0u64;
        let mut samples = 0u64;
        for y in (start..end).step_by(8) {
            for x in (8..width).step_by(8) {
                let left = rgb.get_pixel(x - 8, y).0;
                let right = rgb.get_pixel(x, y).0;
                let a = u32::from(left[0]) + u32::from(left[1]) + u32::from(left[2]);
                let b = u32::from(right[0]) + u32::from(right[1]) + u32::from(right[2]);
                total += u64::from(a.abs_diff(b));
                samples += 1;
            }
        }
        *score = total as f64 / (samples.max(1) * 3) as f64;
    }
    detail[0] < 4.0 && detail[3] < 4.0 && detail[4] < 4.0 && detail[1].max(detail[2]) > 10.0
}

pub fn cached_cover_is_letterboxed(path: &Path) -> bool {
    fs::read(path)
        .ok()
        .and_then(|bytes| image::load_from_memory(&bytes).ok())
        .is_some_and(|image| letterboxed_cover(&image))
}

pub fn import_local(root: &Path, id: &str, directory: &Path, need_hero: bool) -> bool {
    if id.is_empty() || !id.bytes().all(|b| b.is_ascii_digit()) {
        return false;
    }
    let library = root.join("appcache/librarycache");
    let mut cover_imported = false;
    for (name, target) in [
        ("library_600x900.jpg", "cover.jpg"),
        ("library_hero.jpg", "hero.jpg"),
    ] {
        if !need_hero && target == "hero.jpg" {
            continue;
        }
        for path in [
            library.join(id).join(name),
            library.join(format!("{id}_{name}")),
        ] {
            // Never run the destructive Mod X cache validator on Steam's files.
            if !fs::metadata(&path).is_ok_and(|m| m.is_file() && m.len() <= 16 * 1024 * 1024) {
                continue;
            }
            let Ok(bytes) = fs::read(path) else { continue };
            if image::load_from_memory(&bytes).is_ok_and(|im| {
                if target == "cover.jpg" { super::cache::suitable_portrait(&im) }
                else { im.width() >= 32 && im.height() >= 32 }
            }) && fs::create_dir_all(directory).is_ok()
                && fs::write(directory.join(target), bytes).is_ok()
            {
                if target == "cover.jpg" {
                    cover_imported = true;
                }
                break;
            }
        }
    }
    cover_imported
}

#[cfg(test)]
mod local_tests {
    use super::*;
    #[test]
    fn banner_inside_portrait_is_rejected_but_full_cover_is_kept() {
        let mut banner = image::RgbImage::new(600, 900);
        for y in 180..540 {
            for x in 0..600 {
                let shade = if (x / 8) % 2 == 0 { 20 } else { 220 };
                banner.put_pixel(x, y, image::Rgb([shade; 3]));
            }
        }
        assert!(letterboxed_cover(&image::DynamicImage::ImageRgb8(
            banner.clone()
        )));
        for y in 540..720 {
            for x in 0..600 {
                let shade = if (x / 8) % 2 == 0 { 20 } else { 220 };
                banner.put_pixel(x, y, image::Rgb([shade; 3]));
            }
        }
        assert!(!letterboxed_cover(&image::DynamicImage::ImageRgb8(banner)));
    }
    #[test]
    fn skips_corrupt_steam_file_without_deleting_it() {
        let root = std::env::temp_dir().join(format!("modx-local-art-{}", std::process::id()));
        let library = root.join("appcache/librarycache");
        let dest = root.join("art");
        fs::create_dir_all(library.join("42")).unwrap();
        let broken = library.join("42/library_600x900.jpg");
        fs::write(&broken, b"broken").unwrap();
        image::RgbImage::new(400, 600)
            .save(library.join("42_library_600x900.jpg"))
            .unwrap();
        assert!(import_local(&root, "42", &dest, true));
        assert_eq!(fs::read(broken).unwrap(), b"broken");
        assert!(super::super::cache::validate_cached(
            &dest.join("cover.jpg")
        ));
        fs::remove_dir_all(root).unwrap();
    }
    #[test]
    fn installed_cover_replaces_cached_remote_cover() {
        let root =
            std::env::temp_dir().join(format!("modx-local-preferred-{}", std::process::id()));
        let library = root.join("appcache/librarycache/42");
        let dest = root.join("art");
        fs::create_dir_all(&library).unwrap();
        fs::create_dir_all(&dest).unwrap();
        image::RgbImage::from_pixel(400, 600, image::Rgb([12, 30, 45]))
            .save(library.join("library_600x900.jpg"))
            .unwrap();
        image::RgbImage::from_pixel(400, 600, image::Rgb([180, 50, 20]))
            .save(dest.join("cover.jpg"))
            .unwrap();
        assert!(import_local(&root, "42", &dest, false));
        assert_eq!(
            fs::read(dest.join("cover.jpg")).unwrap(),
            fs::read(library.join("library_600x900.jpg")).unwrap()
        );
        fs::remove_dir_all(root).unwrap();
    }
    #[test]
    fn letterboxed_local_cover_cannot_replace_a_good_cached_poster() {
        let root =
            std::env::temp_dir().join(format!("modx-banner-rejected-{}", std::process::id()));
        let library = root.join("appcache/librarycache/42");
        let dest = root.join("art");
        fs::create_dir_all(&library).unwrap();
        fs::create_dir_all(&dest).unwrap();
        let mut banner = image::RgbImage::new(600, 900);
        for y in 180..540 {
            for x in 0..600 {
                let shade = if (x / 8) % 2 == 0 { 20 } else { 220 };
                banner.put_pixel(x, y, image::Rgb([shade; 3]));
            }
        }
        banner.save(library.join("library_600x900.jpg")).unwrap();
        image::RgbImage::from_pixel(64, 96, image::Rgb([180, 50, 20]))
            .save(dest.join("cover.jpg"))
            .unwrap();
        let before = fs::read(dest.join("cover.jpg")).unwrap();
        assert!(!import_local(&root, "42", &dest, false));
        assert_eq!(fs::read(dest.join("cover.jpg")).unwrap(), before);
        fs::remove_dir_all(root).unwrap();
    }

    #[cfg(windows)]
    #[test]
    #[ignore = "requires a local Steam installation with cached artwork"]
    fn installed_game_artwork() {
        let root = crate::detection::providers::steam::root().unwrap();
        let id = std::env::var("MODX_TEST_APPID").unwrap();
        let title = std::env::var("MODX_TEST_TITLE").unwrap();
        let install = std::env::var("MODX_TEST_INSTALL").unwrap();
        let exe = crate::detection::executable::find_best(Path::new(&install), &title).unwrap();
        let (bytes, w, h) = crate::windows_icon::extract_png(&exe, 256).unwrap();
        assert!(image::load_from_memory(&bytes).is_ok());
        eprintln!("{}: {w}x{h}", exe.display());
        let dest = std::env::temp_dir().join(format!("modx-live-art-{}", std::process::id()));
        import_local(&root, &id, &dest, true);
        let path = dest.join("cover.jpg");
        assert!(super::super::cache::validate_cached(&path));
        let cover = image::load_from_memory(&fs::read(path).unwrap()).unwrap();
        eprintln!("cover {}x{}", cover.width(), cover.height());
        fs::remove_dir_all(dest).unwrap();
    }
}
