// Steam SearchApps lookup pattern adapted from ZGameLib
// (c) 2026 TheHolyOneZ, MIT. See THIRD_PARTY_NOTICES.md.
use reqwest::blocking::Client;
use serde_json::Value;

fn normalized(title: &str) -> String {
    title.chars().filter(|c| c.is_alphanumeric()).flat_map(char::to_lowercase).collect()
}

pub(super) fn exact_title(requested: &str, candidate: &str) -> bool {
    let requested = normalized(requested);
    requested.len() >= 5 && requested == normalized(candidate)
}

fn steam_candidates(body: &[Value], title: &str) -> Option<String> {
    let matches: Vec<_> = body.iter().filter_map(|item| {
        let name = item.get("name")?.as_str()?;
        if !exact_title(title, name) { return None; }
        let id = item.get("appid")?.as_str()?;
        id.bytes().all(|byte| byte.is_ascii_digit()).then_some(id.to_owned())
    }).collect();
    (matches.len() == 1).then(|| matches[0].clone())
}

// SearchApps is public and needs no Steam Web API key. Never trust the first result:
// searches for a base game often put a sequel or DLC ahead of the exact title.
pub fn steam_app_id(client: &Client, title: &str) -> Option<String> {
    let mut url = reqwest::Url::parse("https://steamcommunity.com/actions/SearchApps/").ok()?;
    url.path_segments_mut().ok()?.push(title.trim());
    let body: Vec<Value> = client.get(url).send().ok()?.error_for_status().ok()?.json().ok()?;
    steam_candidates(&body, title)
}

pub fn epic_portrait(client: &Client, title: &str) -> Option<String> {
    let slug = title.to_lowercase().chars().fold(String::new(), |mut value, character| {
        if character.is_ascii_alphanumeric() { value.push(character); }
        else if !value.ends_with('-') && !value.is_empty() { value.push('-'); }
        value
    });
    let slug = slug.trim_end_matches('-');
    if slug.len() < 5 { return None; }
    let body: Value = client.get(format!("https://store-content.ak.epicgames.com/api/en-US/content/products/{slug}"))
        .send().ok()?.error_for_status().ok()?.json().ok()?;
    if !exact_title(title, body.get("productName")?.as_str()?) { return None; }
    let page = body.get("pages")?.as_array()?.iter()
        .find(|page| page.get("type").and_then(Value::as_str) == Some("productHome"))?;
    let url = page.pointer("/data/hero/portraitBackgroundImageUrl")?.as_str()?;
    url.starts_with("https://").then(|| url.to_owned())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn exact_match_skips_sequels_and_rejects_ambiguous_editions() {
        let results = serde_json::json!([
            {"appid":"447040","name":"Watch_Dogs 2"},
            {"appid":"243470","name":"Watch_Dogs"},
            {"appid":"2239550","name":"Watch Dogs: Legion"}
        ]);
        assert_eq!(steam_candidates(results.as_array().unwrap(), "Watch Dogs").as_deref(), Some("243470"));
        assert_eq!(steam_candidates(results.as_array().unwrap(), "Watch Dogs 3"), None);
        assert!(!exact_title("Game", "Game Deluxe Edition"));
        assert!(!exact_title("Game 2015", "Game 2024"));
        assert_eq!(steam_candidates(&serde_json::json!([
            {"appid":"1","name":"Some Game"},{"appid":"2","name":"Some Game"}
        ]).as_array().unwrap(), "Some Game"), None);
    }
}
