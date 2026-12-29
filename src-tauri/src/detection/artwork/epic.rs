use reqwest::blocking::Client;

fn product_slug(title: &str) -> String {
    let title = title.replace(['\'', '’'], "");
    let mut slug = String::new();
    let mut separator = false;
    for character in title.to_lowercase().chars() {
        if character.is_ascii_alphanumeric() {
            if separator && !slug.is_empty() {
                slug.push('-');
            }
            separator = false;
            slug.push(character);
        } else {
            separator = true;
        }
    }
    slug
}

fn image(page: &serde_json::Value, pointer: &str) -> Option<String> {
    page.pointer(pointer)
        .and_then(|value| value.as_str())
        .filter(|value| value.starts_with("https://"))
        .map(str::to_owned)
}

fn parse_product(
    body: &serde_json::Value,
    namespace: &str,
) -> Result<(Option<String>, Option<String>), String> {
    if body.get("namespace").and_then(|value| value.as_str()) != Some(namespace) {
        return Err("Epic storefront namespace did not match the installed game".into());
    }
    let product = body
        .get("pages")
        .and_then(|value| value.as_array())
        .and_then(|pages| {
            pages.iter().rev().find(|page| {
                page.get("type").and_then(|value| value.as_str()) == Some("productHome")
                    && page.get("namespace").and_then(|value| value.as_str()) == Some(namespace)
            })
        })
        .ok_or("Epic storefront product page was missing")?;
    let cover = image(product, "/data/hero/portraitBackgroundImageUrl")
        .or_else(|| image(product, "/data/about/image/src"));
    let hero = image(product, "/data/hero/backgroundImageUrl");
    Ok((cover, hero))
}

pub fn urls(
    client: &Client,
    namespace: Option<&str>,
    _catalog_item_id: &str,
    title: &str,
) -> Result<(Option<String>, Option<String>), String> {
    let namespace = namespace.ok_or("Epic catalogue namespace unavailable")?;
    let slug = product_slug(title);
    if slug.is_empty() {
        return Err("Epic storefront slug unavailable".into());
    }
    let body: serde_json::Value = client
        .get(format!(
            "https://store-content.ak.epicgames.com/api/en-US/content/products/{slug}"
        ))
        .header("Accept", "application/json")
        .send()
        .map_err(|error| error.to_string())?
        .error_for_status()
        .map_err(|error| error.to_string())?
        .json()
        .map_err(|error| error.to_string())?;
    parse_product(&body, namespace)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn builds_epic_product_slugs_without_splitting_apostrophes() {
        assert_eq!(
            product_slug("Marvel’s Spider-Man 2"),
            "marvels-spider-man-2"
        );
    }

    #[test]
    fn selects_current_product_home_artwork() {
        let body = serde_json::json!({
            "namespace": "fn",
            "pages": [{
                "type": "productHome",
                "namespace": "fn",
                "data": {"hero": {
                    "portraitBackgroundImageUrl": "https://cdn.example/cover.jpg",
                    "backgroundImageUrl": "https://cdn.example/hero.jpg"
                }}
            }]
        });
        assert_eq!(
            parse_product(&body, "fn").unwrap(),
            (
                Some("https://cdn.example/cover.jpg".into()),
                Some("https://cdn.example/hero.jpg".into())
            )
        );
    }
}
