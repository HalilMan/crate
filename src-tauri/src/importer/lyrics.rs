use reqwest::Client;
use serde::Deserialize;
use std::io::ErrorKind;
use std::path::{Path, PathBuf};
use std::time::Duration;
use tokio::io::AsyncWriteExt;

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct LrclibRecord {
    synced_lyrics: Option<String>,
    plain_lyrics: Option<String>,
}

fn lyrics_candidates(audio_path: &Path) -> Option<(PathBuf, PathBuf)> {
    let parent = audio_path.parent()?;
    let stem = audio_path.file_stem()?.to_str()?;
    Some((
        parent.join(format!("{}.lrc", stem)),
        parent.join(format!("{}.elrc", stem)),
    ))
}

/// Fetches synced (.lrc) or plain lyrics from LRCLIB if neither .lrc nor .elrc already exists
/// alongside `audio_path`. Non-fatal on network or HTTP errors.
pub async fn fetch_and_save_lyrics_if_missing(
    audio_path: &Path,
    artist: &str,
    track: &str,
    album: &str,
    duration_ms: Option<i64>,
) -> bool {
    let Some((lrc_path, elrc_path)) = lyrics_candidates(audio_path) else {
        return false;
    };
    if lrc_path.exists() || elrc_path.exists() {
        return false;
    }

    let artist = artist.trim();
    let track = track.trim();
    if artist.is_empty() || track.is_empty() || artist.eq_ignore_ascii_case("Soulseek Direct") {
        return false;
    }

    let Ok(client) = Client::builder()
        .timeout(Duration::from_secs(6))
        .user_agent(concat!("Crate/", env!("CARGO_PKG_VERSION")))
        .build()
    else {
        return false;
    };

    let mut params: Vec<(&str, String)> = vec![
        ("artist_name", artist.to_string()),
        ("track_name", track.to_string()),
    ];
    if !album.trim().is_empty() {
        params.push(("album_name", album.trim().to_string()));
    }
    if let Some(ms) = duration_ms {
        if ms > 1000 {
            params.push(("duration", ((ms + 500) / 1000).to_string()));
        }
    }

    let mut chosen: Option<String> = None;

    if let Ok(resp) = client
        .get("https://lrclib.net/api/get")
        .query(&params)
        .send()
        .await
    {
        if resp.status().is_success() {
            if let Ok(rec) = resp.json::<LrclibRecord>().await {
                chosen = rec
                    .synced_lyrics
                    .filter(|s| !s.trim().is_empty())
                    .or_else(|| rec.plain_lyrics.filter(|s| !s.trim().is_empty()));
            }
        }
    }

    if chosen.is_none() {
        let search_params = vec![
            ("artist_name", artist.to_string()),
            ("track_name", track.to_string()),
        ];
        if let Ok(resp) = client
            .get("https://lrclib.net/api/search")
            .query(&search_params)
            .send()
            .await
        {
            if resp.status().is_success() {
                if let Ok(list) = resp.json::<Vec<LrclibRecord>>().await {
                    for rec in list {
                        if let Some(synced) = rec.synced_lyrics.filter(|s| !s.trim().is_empty()) {
                            chosen = Some(synced);
                            break;
                        }
                        if chosen.is_none() {
                            if let Some(plain) = rec.plain_lyrics.filter(|s| !s.trim().is_empty()) {
                                chosen = Some(plain);
                            }
                        }
                    }
                }
            }
        }
    }

    let Some(content) = chosen else {
        return false;
    };

    if elrc_path.exists() {
        return false;
    }

    write_lyrics_if_new(&lrc_path, &content).await
}

async fn write_lyrics_if_new(lrc_path: &Path, content: &str) -> bool {
    match tokio::fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(lrc_path)
        .await
    {
        Ok(mut f) => match f.write_all(content.as_bytes()).await {
            Ok(()) => {
                tracing::info!("Saved LRCLIB lyrics to {:?}", lrc_path);
                true
            }
            Err(e) => {
                tracing::debug!("Failed writing lyrics file {:?}: {}", lrc_path, e);
                false
            }
        },
        Err(e) if e.kind() == ErrorKind::AlreadyExists => false,
        Err(e) => {
            tracing::debug!("Failed creating lyrics file {:?}: {}", lrc_path, e);
            false
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn write_lyrics_if_new_does_not_overwrite_existing_file() {
        let dir = std::env::temp_dir().join(format!("mm_lyrics_{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let lrc = dir.join("track.lrc");
        std::fs::write(&lrc, b"[00:01.00] existing").unwrap();

        assert!(!write_lyrics_if_new(&lrc, "[00:01.00] new").await);
        assert_eq!(std::fs::read_to_string(&lrc).unwrap(), "[00:01.00] existing");

        let lrc2 = dir.join("fresh.lrc");
        assert!(write_lyrics_if_new(&lrc2, "[00:02.00] fresh").await);
        assert_eq!(std::fs::read_to_string(&lrc2).unwrap(), "[00:02.00] fresh");

        let _ = std::fs::remove_dir_all(&dir);
    }
}
