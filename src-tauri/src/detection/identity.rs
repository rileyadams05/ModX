use super::model::DetectedGame;

pub fn slug(title: &str) -> String {
    let mut result = String::new();
    let mut dash = false;
    for c in title.to_lowercase().chars() {
        if c.is_ascii_alphanumeric() {
            result.push(c);
            dash = false;
        } else if !result.is_empty() && !dash {
            result.push('-');
            dash = true;
        }
    }
    result.trim_matches('-').to_string()
}

pub fn normalized_title(title: &str) -> String {
    let noise = [
        "tm",
        "the",
        "edition",
        "standard",
        "game",
        "windows",
        "pc",
        "legacy",
        "enhanced",
        "remastered",
        "ultimate",
        "deluxe",
    ];
    title
        .to_lowercase()
        .split(|c: char| !c.is_ascii_alphanumeric())
        .filter(|part| !part.is_empty() && !noise.contains(part))
        .collect::<Vec<_>>()
        .join(" ")
}

pub fn identity(game: &DetectedGame) -> String {
    let normalized = normalized_title(&game.title);
    if normalized.is_empty() {
        slug(&game.title)
    } else {
        slug(&normalized)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn normalizes_store_edition_noise() {
        assert_eq!(
            normalized_title("The Example Game: Standard Edition"),
            "example"
        );
        assert_eq!(
            normalized_title("Grand Theft Auto V Legacy"),
            normalized_title("Grand Theft Auto V")
        );
    }
}
