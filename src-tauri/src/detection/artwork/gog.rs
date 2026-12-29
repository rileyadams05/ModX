// Public GOG product lookup adapted from ZGameLib (c) 2026 TheHolyOneZ,
// MIT. See THIRD_PARTY_NOTICES.md. Catalogue coverVertical is an extension.
use reqwest::blocking::Client;

fn absolute(value: &str) -> String {
    if value.starts_with("//") {
        format!("https:{value}")
    } else {
        value.to_string()
    }
}

fn catalog_products(client: &Client, title: &str) -> Option<Vec<serde_json::Value>> {
    // GOG's product API calls its 200x120 horizontal mark "logo2x". The
    // public catalogue labels the actual portrait explicitly as coverVertical.
    let mut url = reqwest::Url::parse("https://catalog.gog.com/v1/catalog").ok()?;
    url.query_pairs_mut().append_pair("query", &format!("like:{title}"))
        .append_pair("limit", "48").append_pair("locale", "en-US")
        .append_pair("productType", "in:game,pack");
    let body: serde_json::Value = client.get(url).send().ok()?.error_for_status().ok()?.json().ok()?;
    if body.get("pages")?.as_u64()? > 1 { return None; }
    body.get("products")?.as_array().cloned()
}

fn catalog_portrait(client: &Client, product_id: &str, title: &str) -> Option<String> {
    catalog_products(client, title)?.iter().find(|item| item.get("id").and_then(|id| id.as_str()) == Some(product_id))?
        .get("coverVertical")?.as_str().filter(|url| url.starts_with("https://"))
        .map(str::to_owned)
}

pub fn title_portrait(client: &Client, title: &str) -> Option<String> {
    let matches: Vec<String> = catalog_products(client, title)?.iter()
        .filter(|item| item.get("productType").and_then(|v| v.as_str()) == Some("game"))
        .filter(|item| super::lookup::exact_title(title, item.get("title").and_then(|v| v.as_str()).unwrap_or("")))
        .filter_map(|item| item.get("coverVertical")?.as_str().filter(|url| url.starts_with("https://")).map(str::to_owned))
        .collect();
    (matches.len() == 1).then(|| matches[0].clone())
}

pub fn urls(client: &Client, product_id: &str, title: &str) -> Result<(Option<String>, Option<String>), String> {
    let body: serde_json::Value = client
        .get(format!(
            "https://api.gog.com/products/{product_id}?expand=description"
        ))
        .header("Accept", "application/json")
        .send()
        .map_err(|e| e.to_string())?
        .error_for_status()
        .map_err(|e| e.to_string())?
        .json()
        .map_err(|e| e.to_string())?;
    let cover = catalog_portrait(client, product_id, title);
    let hero = body
        .pointer("/images/background")
        .and_then(|v| v.as_str())
        .map(absolute);
    Ok((cover, hero))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    #[ignore = "uses the public GOG catalogue"]
    fn live_catalogue_uses_vertical_cover_instead_of_logo() {
        let client = Client::builder().timeout(std::time::Duration::from_secs(6)).build().unwrap();
        let url = catalog_portrait(&client, "1207658924", "The Witcher: Enhanced Edition").unwrap();
        let bytes = client.get(url).send().unwrap().bytes().unwrap();
        assert!(super::super::cache::suitable_portrait(&image::load_from_memory(&bytes).unwrap()));
    }
}
