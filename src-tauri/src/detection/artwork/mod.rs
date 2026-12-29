mod cache;
mod epic;
mod gog;
mod lookup;
mod steam;
mod xbox;

use super::model::{DetectedGame, GameSource};
use reqwest::blocking::Client;
use std::{fs, path::Path, time::Duration};

#[derive(Default)]
pub struct ArtworkSet {
    pub cover: Option<String>,
    pub hero: Option<String>,
    pub icon: Option<String>,
}

fn provider_priority(source: &GameSource) -> u8 {
    match source {
        GameSource::Steam => 0,
        GameSource::Xbox | GameSource::MicrosoftStore => 1,
        GameSource::Gog => 2,
        GameSource::Epic => 3,
        GameSource::Ubisoft => 4,
        GameSource::Ea => 5,
        GameSource::Battlenet => 6,
        GameSource::Rockstar => 7,
        GameSource::Custom => 8,
    }
}

fn safe_key(value: &str) -> String {
    value
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '-' || c == '_' {
                c
            } else {
                '_'
            }
        })
        .collect()
}

pub fn save_user_cover(root: &Path, logical_id: &str, source: &Path) -> Result<String, String> {
    let bytes = fs::read(source).map_err(|e| e.to_string())?;
    if bytes.len() > 16 * 1024 * 1024 { return Err("Cover image is too large".into()); }
    let image = image::load_from_memory(&bytes).map_err(|e| e.to_string())?;
    if !cache::suitable_portrait(&image) { return Err("Choose a clear portrait cover image".into()); }
    let directory = root.join(format!("game_{}", safe_key(logical_id)));
    fs::create_dir_all(&directory).map_err(|e| e.to_string())?;
    let destination = directory.join("user_cover.jpg");
    let mut output = Vec::new();
    image::codecs::jpeg::JpegEncoder::new_with_quality(&mut output, 92)
        .encode_image(&image.to_rgb8()).map_err(|e| e.to_string())?;
    fs::write(&destination, output).map_err(|e| e.to_string())?;
    Ok(destination.to_string_lossy().into())
}

pub fn user_cover_valid(path: &Path) -> bool { cache::validate_portrait(path) }

fn cached_set(directory: &Path) -> ArtworkSet {
    let cover = directory.join("cover.jpg");
    let hero = directory.join("hero.jpg");
    ArtworkSet {
        cover: cache::validate_portrait(&cover).then(|| cover.to_string_lossy().to_string()),
        hero: cache::validate_cached(&hero).then(|| hero.to_string_lossy().to_string()),
        icon: None,
    }
}

fn installation_portrait(game: &DetectedGame, root: &Path, logical_id: &str) -> Option<String> {
    let directory = root.join(format!("game_{}", safe_key(logical_id)));
    let destination = directory.join("installed_cover.jpg");
    if cache::validate_portrait(&destination) { return Some(destination.to_string_lossy().into()); }
    let install = Path::new(&game.install_directory);
    for parent in [install.to_path_buf(), install.join("artwork")] {
        for name in ["cover.jpg", "cover.png", "poster.jpg", "poster.png", "boxart.jpg", "boxart.png"] {
            let source = parent.join(name);
            if !cache::validate_portrait(&source) { continue; }
            if fs::create_dir_all(&directory).is_ok() && fs::copy(&source, &destination).is_ok() {
                let _ = cache::save(&directory, &cache::ArtworkMetadata {
                    provider: "installation".into(), source_game_id: game.source_game_id.clone().unwrap_or_default(),
                    cover_source_url: Some(source.to_string_lossy().into()),
                    cover_rules_version: cache::COVER_RULES_VERSION,
                    retrieved_at: cache::now(), ..Default::default()
                });
                return Some(destination.to_string_lossy().into());
            }
        }
    }
    None
}

fn official_urls(
    client: &Client,
    game: &DetectedGame,
) -> Result<(Option<String>, Option<String>), String> {
    let id = game
        .source_game_id
        .as_deref()
        .ok_or("provider identity unavailable")?;
    match game.source {
        GameSource::Steam => {
            let (c, h) = steam::urls(id);
            Ok((Some(c), Some(h)))
        }
        GameSource::Gog => gog::urls(client, id, &game.title),
        GameSource::Xbox | GameSource::MicrosoftStore => xbox::urls(client, id),
        GameSource::Epic => epic::urls(client, game.source_namespace.as_deref(), id, &game.title),
        _ => Ok((None, None)),
    }
}

fn resolve_official(
    client: &Client,
    game: &DetectedGame,
    root: &Path,
    force: bool,
) -> Option<ArtworkSet> {
    let id = game.source_game_id.as_deref()?;
    let directory = root.join(format!("{}_{}", game.source.as_str(), safe_key(id)));
    let mut existing = cached_set(&directory);
    if directory.join("cover.jpg").exists() && existing.cover.is_none() {
        let _ = fs::remove_file(directory.join("cover.jpg"));
    }
    if existing.cover.is_none() && game.source == GameSource::Steam {
        if let Some(steam_root) = super::providers::steam::root() {
            let local_cover =
                steam::import_local(&steam_root, id, &directory, existing.hero.is_none());
            existing = cached_set(&directory);
            if local_cover && existing.cover.is_some() {
                let _ = cache::save(&directory, &cache::ArtworkMetadata {
                    provider: "steam-local".into(), source_game_id: id.into(),
                    cover_source_url: Some("launcher-cache".into()),
                    cover_rules_version: cache::COVER_RULES_VERSION,
                    retrieved_at: cache::now(), ..Default::default()
                });
                return Some(existing);
            }
        }
    }
    let mut metadata = cache::load(&directory).unwrap_or_else(|| cache::ArtworkMetadata {
        provider: game.source.as_str().into(),
        source_game_id: id.into(),
        ..Default::default()
    });
    if metadata.cover_source_url.is_none() { existing.cover = None; }
    if existing.cover.is_none() { metadata.cover_etag = None; metadata.cover_last_modified = None; }
    if existing.cover.is_some() && metadata.cover_rules_version == cache::COVER_RULES_VERSION
        && metadata.cover_source_url.is_some() && (!force || cache::is_fresh(&metadata, cache::now())) {
        return Some(existing);
    }
    let Ok((cover_url, hero_url)) = official_urls(client, game) else {
        return (existing.cover.is_some() || existing.hero.is_some()).then_some(existing);
    };
    if cover_url.is_none() && hero_url.is_none() {
        return (existing.cover.is_some() || existing.hero.is_some()).then_some(existing);
    }
    let old_cover = metadata.cover_source_url.clone();
    let old_hero = metadata.hero_source_url.clone();
    let mut refresh_succeeded = true;
    if let Some(url) = cover_url.as_deref() {
        match cache::refresh_asset(
            client,
            url,
            old_cover.as_deref(),
            &directory.join("cover.jpg"),
            &mut metadata.cover_etag,
            &mut metadata.cover_last_modified,
        ) {
            Ok(()) => metadata.cover_source_url = Some(url.into()),
            Err(error) => {
                refresh_succeeded = false;
                eprintln!("[Artwork] Cover refresh failed for {}: {error}", game.title);
            }
        }
    }
    if let Some(url) = hero_url
        .as_deref()
        .filter(|_| existing.hero.is_none())
    {
        match cache::refresh_asset(
            client,
            url,
            old_hero.as_deref(),
            &directory.join("hero.jpg"),
            &mut metadata.hero_etag,
            &mut metadata.hero_last_modified,
        ) {
            Ok(()) => metadata.hero_source_url = Some(url.into()),
            Err(error) => {
                refresh_succeeded = false;
                eprintln!("[Artwork] Hero refresh failed for {}: {error}", game.title);
            }
        }
    }
    if refresh_succeeded {
        metadata.retrieved_at = cache::now();
    }
    metadata.cover_rules_version = cache::COVER_RULES_VERSION;
    let _ = cache::save(&directory, &metadata);
    let mut result = cached_set(&directory);
    if metadata.cover_source_url.is_none() { result.cover = None; }
    (result.cover.is_some() || result.hero.is_some()).then_some(result)
}

fn resolve_public(client: &Client, title: &str, root: &Path, logical_id: &str, force: bool) -> Option<String> {
    let directory = root.join(format!("game_{}", safe_key(logical_id)));
    let cover = directory.join("cover.jpg");
    let existing = cache::validate_portrait(&cover);
    if cover.exists() && !existing { let _ = fs::remove_file(&cover); }
    let mut metadata = cache::load(&directory).unwrap_or_default();
    if existing && metadata.cover_rules_version == cache::COVER_RULES_VERSION
        && metadata.cover_source_url.is_some() && (!force || cache::is_fresh(&metadata, cache::now())) {
        return Some(cover.to_string_lossy().into());
    }
    let mut candidates = Vec::new();
    if let Some(app_id) = lookup::steam_app_id(client, title) {
        candidates.push(("steam-search".to_string(), steam::urls(&app_id).0));
    }
    for (provider, url) in candidates {
        if cache::refresh_asset(client, &url, metadata.cover_source_url.as_deref(), &cover,
            &mut metadata.cover_etag, &mut metadata.cover_last_modified).is_ok() {
            metadata.provider = provider;
            metadata.cover_source_url = Some(url);
            metadata.cover_rules_version = cache::COVER_RULES_VERSION;
            metadata.retrieved_at = cache::now();
            let _ = cache::save(&directory, &metadata);
            return Some(cover.to_string_lossy().into());
        }
    }
    if let Some(url) = lookup::epic_portrait(client, title) {
        if cache::refresh_asset(client, &url, metadata.cover_source_url.as_deref(), &cover,
            &mut metadata.cover_etag, &mut metadata.cover_last_modified).is_ok() {
            metadata.provider = "epic-title".into();
            metadata.cover_source_url = Some(url);
            metadata.cover_rules_version = cache::COVER_RULES_VERSION;
            metadata.retrieved_at = cache::now();
            let _ = cache::save(&directory, &metadata);
            return Some(cover.to_string_lossy().into());
        }
    }
    if let Some(url) = gog::title_portrait(client, title) {
        if cache::refresh_asset(client, &url, metadata.cover_source_url.as_deref(), &cover,
            &mut metadata.cover_etag, &mut metadata.cover_last_modified).is_ok() {
            metadata.provider = "gog-title".into();
            metadata.cover_source_url = Some(url);
            metadata.cover_rules_version = cache::COVER_RULES_VERSION;
            metadata.retrieved_at = cache::now();
            let _ = cache::save(&directory, &metadata);
            return Some(cover.to_string_lossy().into());
        }
    }
    (existing && metadata.cover_source_url.is_some()).then(|| cover.to_string_lossy().into())
}

fn executable_icon(game: &DetectedGame, root: &Path, logical_id: &str) -> Option<String> {
    let destination = root
        .join(format!("game_{}", safe_key(logical_id)))
        .join("icon.png");
    if cache::validate_cached(&destination) {
        return Some(destination.to_string_lossy().to_string());
    }
    #[cfg(target_os = "windows")]
    {
        let primary = game.executable_path.as_deref().map(Path::new);
        let extract = |path: &Path| crate::windows_icon::extract_png(path, 256).ok();
        let (bytes, _, _) = primary.and_then(extract).or_else(|| {
            super::executable::icon_candidates(Path::new(&game.install_directory), &game.title)
                .iter()
                .filter(|path| Some(path.as_path()) != primary)
                .take(8)
                .find_map(|path| extract(path))
        })?;
        fs::create_dir_all(destination.parent()?).ok()?;
        fs::write(&destination, bytes).ok()?;
        Some(destination.to_string_lossy().to_string())
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = game;
        None
    }
}

pub fn resolve(
    logical_id: &str,
    installations: &mut [DetectedGame],
    root: &Path,
    force: bool,
) -> ArtworkSet {
    let client = Client::builder()
        .connect_timeout(Duration::from_secs(2))
        .timeout(Duration::from_secs(4))
        .user_agent("ModX/0.1")
        .build()
        .ok();
    let mut order: Vec<usize> = (0..installations.len()).collect();
    order.sort_by_key(|i| provider_priority(&installations[*i].source));
    let mut selected = None;
    for index in &order {
        if let Some(cover) = installation_portrait(&installations[*index], root, logical_id) {
            selected = Some(ArtworkSet { cover: Some(cover), ..Default::default() });
            break;
        }
    }
    if selected.is_none() { if let Some(client) = client.as_ref() {
        for index in &order {
            if let Some(art) = resolve_official(client, &installations[*index], root, force) {
                if art.cover.is_some() {
                    selected = Some(art);
                    break;
                }
                if selected.is_none() {
                    selected = Some(art)
                }
            }
        }
    }}
    let mut art = selected.unwrap_or_default();
    if art.cover.is_none() {
        if let Some(client) = client.as_ref() {
            if let Some(game) = installations.first() {
                art.cover = resolve_public(client, &game.title, root, logical_id, force);
            }
        }
    }
    for game in installations {
        game.cover_path = art.cover.clone();
        game.hero_path = art.hero.clone();
        game.icon_path = art.icon.clone();
    }
    art
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn provider_preference_is_stable() {
        assert!(provider_priority(&GameSource::Steam) < provider_priority(&GameSource::Gog));
        assert!(provider_priority(&GameSource::Gog) < provider_priority(&GameSource::Epic));
    }
    fn game(source: GameSource, id: Option<&str>) -> DetectedGame {
        DetectedGame {
            id: "test".into(),
            title: "Test".into(),
            source,
            source_game_id: id.map(str::to_owned),
            source_namespace: None,
            install_directory: String::new(),
            executable_path: None,
            launch_uri: None,
            game_version: None,
            executable_version: None,
            cover_path: None,
            hero_path: None,
            icon_path: None,
            installed: true,
            last_detected: 1,
            mod_frameworks: vec![],
        }
    }
    #[test]
    fn unavailable_provider_keeps_authoritative_cache() {
        let root = std::env::temp_dir().join(format!("modx-art-cache-{}", std::process::id()));
        let dir = root.join("epic_catalog");
        std::fs::create_dir_all(&dir).unwrap();
        image::RgbImage::new(400, 600)
            .save(dir.join("cover.jpg"))
            .unwrap();
        cache::save(&dir, &cache::ArtworkMetadata {
            cover_source_url: Some("https://example.invalid/portrait.jpg".into()),
            ..Default::default()
        }).unwrap();
        let client = Client::builder().build().unwrap();
        let cached = resolve_official(
            &client,
            &game(GameSource::Epic, Some("catalog")),
            &root,
            true,
        )
        .unwrap();
        assert!(cached.cover.is_some());
        std::fs::remove_dir_all(root).unwrap();
    }
    #[test]
    fn unknown_source_cached_cover_is_not_trusted_after_revalidation() {
        let root = tempfile::tempdir().unwrap();
        let directory = root.path().join("ubisoft_unknown");
        fs::create_dir_all(&directory).unwrap();
        image::RgbImage::new(400, 600).save(directory.join("cover.jpg")).unwrap();
        let client = Client::builder().build().unwrap();
        let result = resolve_official(&client, &game(GameSource::Ubisoft, Some("unknown")), root.path(), true);
        assert!(result.is_none());
    }
    #[test]
    fn missing_art_and_icon_returns_placeholder_state() {
        let root =
            std::env::temp_dir().join(format!("modx-art-placeholder-{}", std::process::id()));
        let mut games = vec![game(GameSource::Custom, None)];
        let result = resolve("test", &mut games, &root, false);
        assert!(result.cover.is_none());
    }
    #[test]
    fn installed_portrait_is_reused_and_banner_is_left_for_title_tile() {
        let root = tempfile::tempdir().unwrap();
        let install = root.path().join("install");
        fs::create_dir_all(&install).unwrap();
        image::RgbImage::new(800, 400).save(install.join("cover.jpg")).unwrap();
        let mut game = game(GameSource::Custom, None);
        game.install_directory = install.to_string_lossy().into();
        assert!(installation_portrait(&game, root.path(), "example").is_none());
        image::RgbImage::new(400, 600).save(install.join("cover.jpg")).unwrap();
        let cover = installation_portrait(&game, root.path(), "example").unwrap();
        assert!(cache::validate_portrait(Path::new(&cover)));
    }

    #[cfg(windows)]
    #[test]
    #[ignore = "uses public storefront endpoints and a local regression image"]
    fn old_blurred_cover_repairs_to_public_portrait() {
        let source = std::env::var("MODX_TEST_BAD_COVER").unwrap();
        let root = tempfile::tempdir().unwrap();
        let old = root.path().join("steam_243470");
        fs::create_dir_all(&old).unwrap();
        fs::copy(source, old.join("cover.jpg")).unwrap();
        assert!(!cache::validate_portrait(&old.join("cover.jpg")));
        let mut installation = game(GameSource::Steam, Some("243470"));
        installation.title = "Watch_Dogs".into();
        let resolved = resolve("regression", &mut [installation], root.path(), true);
        let cover = resolved.cover.expect("a public portrait should be available");
        assert!(cache::validate_portrait(Path::new(&cover)));
        assert_ne!(Path::new(&cover), old.join("cover.jpg"));
        assert_eq!(cache::load(&root.path().join("game_regression")).unwrap().provider, "epic-title");
    }
}
