use reqwest::blocking::Client;

fn image_url(image: &serde_json::Value) -> Option<String> {
    let value = image.get("Url").or_else(|| image.get("Uri"))?.as_str()?;
    Some(if value.starts_with("//") {
        format!("https:{value}")
    } else {
        value.to_string()
    })
}

fn find_image(images: &[serde_json::Value], purposes: &[&str]) -> Option<String> {
    purposes.iter().find_map(|wanted| {
        images.iter().find_map(|image| {
            let purpose = image
                .get("ImagePurpose")
                .and_then(|v| v.as_str())
                .filter(|value| !value.is_empty())
                .or_else(|| image.get("ImageType").and_then(|v| v.as_str()))
                .unwrap_or("");
            purpose
                .eq_ignore_ascii_case(wanted)
                .then(|| image_url(image))
                .flatten()
        })
    })
}

pub fn urls(client: &Client, product_id: &str) -> Result<(Option<String>, Option<String>), String> {
    let body: serde_json::Value = client.get(format!("https://storeedgefd.dsx.mp.microsoft.com/v9.0/products/{product_id}?market=US&locale=en-US&deviceFamily=Windows.Desktop"))
        .header("Accept", "application/json").send().map_err(|e| e.to_string())?.error_for_status().map_err(|e| e.to_string())?.json().map_err(|e| e.to_string())?;
    let product = body
        .pointer("/Payload/Products/0")
        .or_else(|| body.pointer("/Products/0"))
        .or_else(|| body.pointer("/Payload"))
        .ok_or("Microsoft Store product metadata was missing")?;
    let localized = product.pointer("/LocalizedProperties/0").unwrap_or(product);
    let images = product
        .get("Images")
        .and_then(|v| v.as_array())
        .or_else(|| localized.get("Images").and_then(|v| v.as_array()))
        .map(Vec::as_slice)
        .unwrap_or(&[]);
    Ok((
        find_image(images, &["Poster", "BoxArt", "BrandedKeyArt"]),
        find_image(images, &["Hero", "SuperHeroArt", "Background"]),
    ))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn selects_box_art_deterministically() {
        let images = vec![
            serde_json::json!({"ImagePurpose":"Hero","Url":"//hero"}),
            serde_json::json!({"ImagePurpose":"BoxArt","Url":"//cover"}),
        ];
        assert_eq!(
            find_image(&images, &["BoxArt", "Poster"]).as_deref(),
            Some("https://cover")
        );
    }

    #[test]
    fn reads_current_store_response_shape_and_empty_purpose() {
        let body = serde_json::json!({"Payload": {"Images": [
            {"ImagePurpose":"", "ImageType":"Poster", "Url":"//cover"},
            {"ImagePurpose":"", "ImageType":"hero", "Url":"//hero"}
        ]}});
        let product = body.pointer("/Payload").unwrap();
        let images = product.get("Images").unwrap().as_array().unwrap();
        assert_eq!(
            find_image(images, &["Poster", "BoxArt"]).as_deref(),
            Some("https://cover")
        );
        assert_eq!(
            find_image(images, &["Hero", "Background"]).as_deref(),
            Some("https://hero")
        );
    }
}
