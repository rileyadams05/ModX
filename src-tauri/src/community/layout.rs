use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::HashSet;
pub const LIMIT: usize = 65536;

#[derive(Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Layout {
    bindings: Vec<String>,
    groups: Vec<Group>,
}
#[derive(Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Group {
    label: String,
    controls: Vec<Control>,
}
#[derive(Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Control {
    label: String,
    kind: String,
    binding: String,
    badge: Option<String>,
    hotkey: Option<String>,
    min: Option<i32>,
    max: Option<i32>,
    step: Option<i32>,
    initial: Option<Value>,
}
fn text(s: &str) -> bool {
    !s.trim().is_empty() && s.len() <= 256 && !s.chars().any(char::is_control)
}
impl Layout {
    pub fn validate(&self) -> Result<(), String> {
        let mut ids = HashSet::new();
        for (i, id) in self.bindings.iter().enumerate() {
            if id.is_empty()
                || id.len() > 80
                || !id
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b"_-".contains(&b))
                || !ids.insert(id)
            {
                return Err(format!(
                    "layout.bindings[{i}] needs a unique identifier using letters, numbers, _ or -"
                ));
            }
        }
        let mut used = HashSet::new();
        for (i, g) in self.groups.iter().enumerate() {
            if !text(&g.label) {
                return Err(format!("layout.groups[{i}].label needs a short title"));
            }
            for (j, c) in g.controls.iter().enumerate() {
                let p = format!("layout.groups[{i}].controls[{j}]");
                if !ids.contains(&c.binding) || !used.insert(&c.binding) {
                    return Err(format!(
                        "{p}.binding must reference a declared, unused binding"
                    ));
                }
                for (key, value) in [
                    ("label", Some(&c.label)),
                    ("hotkey", c.hotkey.as_ref()),
                    ("badge", c.badge.as_ref()),
                ] {
                    if value.is_some_and(|v| !text(v)) {
                        return Err(format!("{p}.{key} needs short plain text"));
                    }
                }
                match c.kind.as_str() {
                    "toggle" | "apply" => {
                        if c.min.is_some() || c.max.is_some() || c.step.is_some() {
                            return Err(format!(
                                "{p}.min/max/step only apply to sliders and steppers"
                            ));
                        }
                        if let Some(initial) = &c.initial {
                            if c.kind == "apply" {
                                return Err(format!("{p}.initial cannot be set on Apply"));
                            }
                            if !initial.is_boolean() {
                                return Err(format!("{p}.initial must be true or false"));
                            }
                        }
                    }
                    "slider" | "stepper" => match (c.min, c.max, c.step.unwrap_or(1)) {
                        (Some(a), Some(b), s)
                            if a < b
                                && s > 0
                                && (i64::from(b) - i64::from(a)) % i64::from(s) == 0 =>
                        {
                            if let Some(initial) = &c.initial {
                                if !initial.as_i64().is_some_and(|n| {
                                    (i64::from(a)..=i64::from(b)).contains(&n)
                                        && (n - i64::from(a)) % i64::from(s) == 0
                                }) {
                                    return Err(format!(
                                        "{p}.initial must be in range and aligned to step"
                                    ));
                                }
                            }
                        }
                        _ => {
                            return Err(format!(
                                "{p}.min/max/step must define an increasing range divisible by a positive step"
                            ));
                        }
                    },
                    _ => return Err(format!("{p}.kind must be apply, toggle, slider or stepper")),
                }
            }
        }
        Ok(())
    }
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Document {
    overlay: Option<crate::community::OverlayAppearance>,
    name: String,
    game: String,
    game_version: String,
    file_version: Option<String>,
    author: String,
    description: String,
    #[serde(default)]
    files: Vec<crate::community::PackageFile>,
    cheat_file: Option<String>,
    mod_file: Option<String>,
    version: Option<String>,
    sha256: Option<String>,
    mod_sha256: Option<String>,
    repository: Option<String>,
    topic: Option<String>,
    topics: Option<Vec<String>>,
    layout: Option<Layout>,
}
pub fn validate(bytes: &[u8]) -> Result<Value, String> {
    if bytes.len() > LIMIT {
        return Err("modx.json exceeds 64 KiB".into());
    }
    let mut de = serde_json::Deserializer::from_slice(bytes);
    let d: Document =
        serde_path_to_error::deserialize(&mut de).map_err(|e| format!("modx.json {e}"))?;
    if let Some(overlay) = &d.overlay { overlay.validate()?; }
    de.end().map_err(|e| format!("modx.json {e}"))?;
    for (k, v) in [
        ("name", &d.name),
        ("game", &d.game),
        ("game_version", &d.game_version),
        ("author", &d.author),
    ] {
        if !text(v) {
            return Err(format!("{k} needs short plain text"));
        }
    }
    if d.description.trim().is_empty() || d.description.len() > 4096 {
        return Err("description must contain 1–4096 bytes".into());
    }
    if d.file_version.as_ref().is_some_and(|v| {
        !text(v)
            || !v.bytes().any(|b| b.is_ascii_digit())
            || !v.bytes().all(|b| b.is_ascii_digit() || b"., ".contains(&b))
    }) {
        return Err("file_version needs a numeric executable version".into());
    }
    if d.version.as_ref().is_some_and(|v| !text(v)) {
        return Err("version needs short plain text".into());
    }
    if d.repository
        .as_ref()
        .is_some_and(|url| crate::community::repo_path(url).is_none())
    {
        return Err("repository must be a GitHub repository URL".into());
    }
    if d.topic
        .iter()
        .chain(d.topics.iter().flatten())
        .any(|t| !text(t))
    {
        return Err("topic needs a name".into());
    }
    let files = crate::community::package_files(
        (
            d.cheat_file.as_deref().unwrap_or_default(),
            d.sha256.as_deref(),
        ),
        (
            d.mod_file.as_deref().unwrap_or_default(),
            d.mod_sha256.as_deref(),
        ),
        &d.files,
    )?;
    if let Some(l) = d.layout {
        l.validate()?
    } else if files.is_empty() {
        return Err("layout or a package file is required".into());
    }
    serde_json::from_slice(bytes).map_err(|e| e.to_string())
}
