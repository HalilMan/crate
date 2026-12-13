use std::path::Path;

const WINDOWS_RESERVED: &[&str] = &[
    "CON", "PRN", "AUX", "NUL", "COM1", "COM2", "COM3", "COM4", "COM5", "COM6", "COM7", "COM8",
    "COM9", "LPT1", "LPT2", "LPT3", "LPT4", "LPT5", "LPT6", "LPT7", "LPT8", "LPT9",
];

pub fn sanitize_windows_component(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    for ch in input.chars() {
        let mapped = match ch {
            '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*' => ' ',
            c if c.is_control() => ' ',
            c => c,
        };
        out.push(mapped);
    }

    let collapsed = out.split_whitespace().collect::<Vec<_>>().join(" ");
    let trimmed = collapsed.trim_end_matches(|c| c == '.' || c == ' ').to_string();
    let safe = if trimmed.is_empty() {
        "Unknown".to_string()
    } else {
        trimmed
    };

    let upper = safe.to_ascii_uppercase();
    let stem = upper.split('.').next().unwrap_or("");
    if WINDOWS_RESERVED.contains(&stem) {
        format!("_{}", safe)
    } else if safe.len() > 120 {
        safe.chars().take(120).collect::<String>().trim().to_string()
    } else {
        safe
    }
}

fn canonical_folder_key(s: &str) -> String {
    s.chars()
        .filter(|c| c.is_alphanumeric())
        .flat_map(|c| c.to_lowercase())
        .collect()
}

/// Resolves an artist folder name against existing directories in `library_root`
/// so `MF DOOM` maps to `MFDOOM` and `Tyler, The Creator` maps cleanly without duplicates.
pub fn resolve_existing_artist_dir(library_root: &Path, artist: &str) -> String {
    let sanitized = sanitize_windows_component(artist);
    let target_key = canonical_folder_key(&sanitized);
    if target_key.is_empty() {
        return sanitized;
    }

    if let Ok(entries) = std::fs::read_dir(library_root) {
        for entry in entries.flatten() {
            if let Ok(ft) = entry.file_type() {
                if !ft.is_dir() {
                    continue;
                }
                let name = entry.file_name().to_string_lossy().to_string();
                if name.starts_with('.') {
                    continue;
                }
                if name.eq_ignore_ascii_case(&sanitized) || canonical_folder_key(&name) == target_key
                {
                    return name;
                }
            }
        }
    }

    sanitized
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn handles_windows_chars_and_trailing_dots() {
        assert_eq!(sanitize_windows_component("Tyler: The/Creator?"), "Tyler The Creator");
        assert_eq!(sanitize_windows_component("Mr. Morale... "), "Mr. Morale");
        assert_eq!(sanitize_windows_component("Pz'"), "Pz'");
        assert_eq!(sanitize_windows_component("CON"), "_CON");
    }

    #[test]
    fn resolves_existing_artist_folder_case_and_spaces() {
        let dir = std::env::temp_dir().join(format!("mm_sanitizer_{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(dir.join("MFDOOM")).unwrap();
        std::fs::create_dir_all(dir.join("Tyler, The Creator")).unwrap();

        assert_eq!(resolve_existing_artist_dir(&dir, "MF DOOM"), "MFDOOM");
        assert_eq!(
            resolve_existing_artist_dir(&dir, "tyler the creator"),
            "Tyler, The Creator"
        );
        assert_eq!(resolve_existing_artist_dir(&dir, "New Artist?"), "New Artist");

        let _ = std::fs::remove_dir_all(&dir);
    }
}
