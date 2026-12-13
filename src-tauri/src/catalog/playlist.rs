use crate::catalog::{match_local_track, CatalogService};
use crate::missing::diff::fuzzy_similarity;
use anyhow::{Context, Result};
use futures_util::future::join_all;
use regex::Regex;
use serde::{Deserialize, Serialize};
use serde_json::Value;

#[derive(Debug, Clone)]
pub struct ParsedPlaylistTrack {
    pub title: String,
    pub artist: String,
    pub album: String,
    pub duration_ms: i64,
    pub isrc: Option<String>,
}

#[derive(Debug, Clone)]
pub struct ParsedPlaylist {
    pub source: String,
    pub playlist_name: String,
    pub cover_url: Option<String>,
    pub tracks: Vec<ParsedPlaylistTrack>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PlaylistTrackDiff {
    pub index: usize,
    pub title: String,
    pub artist_name: String,
    pub album_title: String,
    pub cover_url: Option<String>,
    pub duration_ms: i64,
    pub track_number: i64,
    pub catalog_album_id: Option<String>,
    pub catalog_track_id: Option<String>,
    pub isrc: Option<String>,
    pub preview_url: Option<String>,
    pub local_track_id: Option<i64>,
    pub local_quality_tier: Option<String>,
    pub local_codec: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PlaylistImportResponse {
    pub source: String,
    pub playlist_name: String,
    pub cover_url: Option<String>,
    pub total_tracks: usize,
    pub owned_count: usize,
    pub missing_count: usize,
    pub tracks: Vec<PlaylistTrackDiff>,
}

fn parse_iso8601_duration_ms(raw: &str) -> i64 {
    let re = Regex::new(r"^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$").ok();
    if let Some(caps) = re.and_then(|r| r.captures(raw.trim())) {
        let h: i64 = caps.get(1).and_then(|m| m.as_str().parse().ok()).unwrap_or(0);
        let m: i64 = caps.get(2).and_then(|m| m.as_str().parse().ok()).unwrap_or(0);
        let s: i64 = caps.get(3).and_then(|m| m.as_str().parse().ok()).unwrap_or(0);
        return (h * 3600 + m * 60 + s) * 1000;
    }
    0
}

fn extract_spotify_playlist_id(url: &str) -> Option<String> {
    let trimmed = url.trim();
    if let Some(rest) = trimmed.strip_prefix("spotify:playlist:") {
        let id = rest.split(':').next()?.trim();
        if !id.is_empty() {
            return Some(id.to_string());
        }
    }
    let re = Regex::new(r"open\.spotify\.com/(?:intl-[a-zA-Z-]+/)?(?:embed/)?playlist/([A-Za-z0-9]+)").ok()?;
    re.captures(trimmed)
        .and_then(|c| c.get(1))
        .map(|m| m.as_str().to_string())
}

fn extract_deezer_playlist_id(url: &str) -> Option<String> {
    let re = Regex::new(r"deezer\.com/(?:[a-z]{2}/)?playlist/(\d+)").ok()?;
    re.captures(url.trim())
        .and_then(|c| c.get(1))
        .map(|m| m.as_str().to_string())
}

fn is_apple_music_playlist_url(url: &str) -> bool {
    let lower = url.to_ascii_lowercase();
    lower.contains("music.apple.com") && lower.contains("playlist")
}

fn extract_json_script_by_id(html: &str, id: &str) -> Option<String> {
    let marker = format!("id=\"{}\"", id);
    let idx = html.find(&marker).or_else(|| html.find(&format!("id='{}'", id)))?;
    let after_marker = &html[idx..];
    let gt = after_marker.find('>')?;
    let body = &after_marker[gt + 1..];
    let end = body.find("</script>")?;
    Some(body[..end].trim().to_string())
}

fn extract_all_ld_json_blocks(html: &str) -> Vec<String> {
    let re = Regex::new(r#"(?is)<script[^>]*type=["']application/ld\+json["'][^>]*>(.*?)</script>"#).unwrap();
    re.captures_iter(html)
        .filter_map(|c| c.get(1).map(|m| m.as_str().trim().to_string()))
        .collect()
}

pub fn parse_spotify_embed_html(html: &str) -> Result<ParsedPlaylist> {
    let json_raw = extract_json_script_by_id(html, "__NEXT_DATA__")
        .context("Spotify playlist metadata not found (ensure the playlist is public)")?;
    let v: Value = serde_json::from_str(&json_raw).context("parse Spotify embed JSON")?;

    let entity = v
        .pointer("/props/pageProps/state/data/entity")
        .context("Missing Spotify entity payload")?;

    let playlist_name = entity
        .get("name")
        .or_else(|| entity.get("title"))
        .and_then(Value::as_str)
        .unwrap_or("Spotify Playlist")
        .to_string();

    let cover_url = entity
        .pointer("/coverArt/sources/0/url")
        .or_else(|| entity.pointer("/visualIdentity/image/0/url"))
        .and_then(Value::as_str)
        .map(str::to_string);

    let list = entity
        .get("trackList")
        .and_then(Value::as_array)
        .context("No tracks found in Spotify embed")?;

    let mut tracks = Vec::new();
    for item in list.iter().take(100) {
        let title = item
            .get("title")
            .and_then(Value::as_str)
            .unwrap_or("")
            .trim()
            .to_string();
        let subtitle = item
            .get("subtitle")
            .and_then(Value::as_str)
            .unwrap_or("")
            .trim()
            .to_string();
        if title.is_empty() {
            continue;
        }
        // subtitle can look like "Artist A, Artist B" — normalize primary artist
        let primary_artist = subtitle
            .split([',', '\u{00A0}'])
            .next()
            .unwrap_or(&subtitle)
            .trim()
            .to_string();
        let duration_ms = item.get("duration").and_then(Value::as_i64).unwrap_or(0);
        tracks.push(ParsedPlaylistTrack {
            title,
            artist: if primary_artist.is_empty() {
                subtitle
            } else {
                primary_artist
            },
            album: String::new(),
            duration_ms,
            isrc: None,
        });
    }

    Ok(ParsedPlaylist {
        source: "spotify".to_string(),
        playlist_name,
        cover_url,
        tracks,
    })
}

fn collect_apple_serialized_tracks(val: &Value, out: &mut Vec<ParsedPlaylistTrack>) {
    if out.len() >= 100 {
        return;
    }
    match val {
        Value::Object(map) => {
            // Check serialized song attributes pattern
            if let (Some(name), Some(artist)) = (
                map.get("title").or_else(|| map.get("name")).and_then(Value::as_str),
                map.get("artistName").and_then(Value::as_str),
            ) {
                let is_song = map.contains_key("durationInMillis")
                    || map.contains_key("duration")
                    || map.contains_key("trackNumber")
                    || map
                        .get("type")
                        .and_then(Value::as_str)
                        .map(|t| t == "songs" || t == "music-videos")
                        .unwrap_or(false);
                if is_song && !name.trim().is_empty() && !artist.trim().is_empty() {
                    let album = map
                        .get("albumName")
                        .and_then(Value::as_str)
                        .unwrap_or("")
                        .trim()
                        .to_string();
                    let dur = map
                        .get("durationInMillis")
                        .or_else(|| map.get("duration"))
                        .and_then(Value::as_i64)
                        .unwrap_or(0);
                    let isrc = map.get("isrc").and_then(Value::as_str).map(str::to_string);
                    let dup = out.iter().any(|t| {
                        t.title.eq_ignore_ascii_case(name.trim())
                            && t.artist.eq_ignore_ascii_case(artist.trim())
                    });
                    if !dup {
                        out.push(ParsedPlaylistTrack {
                            title: name.trim().to_string(),
                            artist: artist.trim().to_string(),
                            album,
                            duration_ms: dur,
                            isrc,
                        });
                    }
                }
            }
            for v in map.values() {
                collect_apple_serialized_tracks(v, out);
            }
        }
        Value::Array(arr) => {
            for v in arr {
                collect_apple_serialized_tracks(v, out);
            }
        }
        _ => {}
    }
}

pub fn parse_apple_music_html(html: &str) -> Result<ParsedPlaylist> {
    let mut playlist_name = String::new();
    let mut cover_url: Option<String> = None;
    let mut tracks = Vec::new();

    for block in extract_all_ld_json_blocks(html) {
        if let Ok(v) = serde_json::from_str::<Value>(&block) {
            let is_playlist = v
                .get("@type")
                .and_then(Value::as_str)
                .map(|t| t == "MusicPlaylist")
                .unwrap_or(false);
            if !is_playlist {
                continue;
            }
            if let Some(n) = v.get("name").and_then(Value::as_str) {
                playlist_name = n.trim().to_string();
            }
            if let Some(img) = v.get("image").and_then(Value::as_str) {
                cover_url = Some(img.to_string());
            }
            if let Some(arr) = v.get("track").and_then(Value::as_array) {
                for tr in arr.iter().take(100) {
                    let title = tr.get("name").and_then(Value::as_str).unwrap_or("").trim();
                    if title.is_empty() {
                        continue;
                    }
                    let artist = tr
                        .get("byArtist")
                        .and_then(|ba| {
                            if let Some(s) = ba.as_str() {
                                Some(s)
                            } else if let Some(arr) = ba.as_array() {
                                arr.first().and_then(|o| o.get("name").and_then(Value::as_str))
                            } else {
                                ba.get("name").and_then(Value::as_str)
                            }
                        })
                        .unwrap_or("")
                        .trim();
                    let album = tr
                        .get("inAlbum")
                        .and_then(|al| al.get("name").and_then(Value::as_str))
                        .unwrap_or("")
                        .trim();
                    let dur_ms = tr
                        .get("duration")
                        .and_then(Value::as_str)
                        .map(parse_iso8601_duration_ms)
                        .unwrap_or(0);
                    tracks.push(ParsedPlaylistTrack {
                        title: title.to_string(),
                        artist: artist.to_string(),
                        album: album.to_string(),
                        duration_ms: dur_ms,
                        isrc: None,
                    });
                }
            }
        }
    }

    if tracks.is_empty() {
        if let Some(serialized) = extract_json_script_by_id(html, "serialized-server-data") {
            if let Ok(v) = serde_json::from_str::<Value>(&serialized) {
                collect_apple_serialized_tracks(&v, &mut tracks);
            }
        }
    }

    if tracks.is_empty() {
        anyhow::bail!("Could not extract tracks from Apple Music playlist URL");
    }

    if playlist_name.is_empty() {
        playlist_name = "Apple Music Playlist".to_string();
    }

    Ok(ParsedPlaylist {
        source: "apple_music".to_string(),
        playlist_name,
        cover_url,
        tracks,
    })
}

pub async fn import_playlist_from_url(
    catalog: &CatalogService,
    raw_url: &str,
) -> Result<PlaylistImportResponse> {
    let url = raw_url.trim();
    if url.is_empty() {
        anyhow::bail!("Playlist URL is required");
    }

    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(15))
        .user_agent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36")
        .build()?;

    let parsed: ParsedPlaylist = if let Some(sp_id) = extract_spotify_playlist_id(url) {
        let embed_url = format!("https://open.spotify.com/embed/playlist/{}", sp_id);
        let html = client
            .get(&embed_url)
            .send()
            .await
            .context("Failed to fetch Spotify playlist")?
            .error_for_status()
            .context("Spotify playlist unavailable or private")?
            .text()
            .await?;
        parse_spotify_embed_html(&html)?
    } else if is_apple_music_playlist_url(url) {
        let html = client
            .get(url)
            .send()
            .await
            .context("Failed to fetch Apple Music playlist")?
            .error_for_status()
            .context("Apple Music playlist unavailable")?
            .text()
            .await?;
        parse_apple_music_html(&html)?
    } else if let Some(dz_id) = extract_deezer_playlist_id(url) {
        let api_url = format!("https://api.deezer.com/playlist/{}", dz_id);
        let v: Value = client
            .get(&api_url)
            .send()
            .await?
            .error_for_status()?
            .json()
            .await?;
        let name = v
            .get("title")
            .and_then(Value::as_str)
            .unwrap_or("Deezer Playlist")
            .to_string();
        let cover = v
            .get("picture_big")
            .or_else(|| v.get("picture_medium"))
            .and_then(Value::as_str)
            .map(str::to_string);
        let mut tracks = Vec::new();
        if let Some(arr) = v.pointer("/tracks/data").and_then(Value::as_array) {
            for t in arr.iter().take(100) {
                let title = t.get("title").and_then(Value::as_str).unwrap_or("").trim();
                let artist = t.pointer("/artist/name").and_then(Value::as_str).unwrap_or("").trim();
                let album = t.pointer("/album/title").and_then(Value::as_str).unwrap_or("").trim();
                let dur = t.get("duration").and_then(Value::as_i64).unwrap_or(0) * 1000;
                if !title.is_empty() {
                    tracks.push(ParsedPlaylistTrack {
                        title: title.to_string(),
                        artist: artist.to_string(),
                        album: album.to_string(),
                        duration_ms: dur,
                        isrc: None,
                    });
                }
            }
        }
        ParsedPlaylist {
            source: "deezer".to_string(),
            playlist_name: name,
            cover_url: cover,
            tracks,
        }
    } else {
        anyhow::bail!("Paste a public Spotify, Apple Music, or Deezer playlist URL");
    };

    let bundle = catalog.load_local_lookup().await?;
    let locals = &bundle.tracks;

    let mut diff_tracks = Vec::with_capacity(parsed.tracks.len());
    let mut missing_indices: Vec<usize> = Vec::new();

    for (idx, tr) in parsed.tracks.iter().enumerate() {
        let album_opt = if tr.album.is_empty() {
            None
        } else {
            Some(tr.album.as_str())
        };
        let local = match_local_track(
            locals,
            None,
            &[],
            &tr.artist,
            None,
            album_opt,
            None,
            &tr.title,
            tr.isrc.as_deref(),
            tr.duration_ms,
        );
        if local.is_none() {
            missing_indices.push(idx);
        }
        diff_tracks.push(PlaylistTrackDiff {
            index: idx + 1,
            title: tr.title.clone(),
            artist_name: tr.artist.clone(),
            album_title: tr.album.clone(),
            cover_url: parsed.cover_url.clone(),
            duration_ms: tr.duration_ms,
            track_number: (idx + 1) as i64,
            catalog_album_id: None,
            catalog_track_id: None,
            isrc: tr.isrc.clone(),
            preview_url: None,
            local_track_id: local.as_ref().map(|m| m.id),
            local_quality_tier: local.as_ref().map(|m| m.quality_tier.clone()),
            local_codec: local.as_ref().map(|m| m.codec.clone()),
        });
    }

    // Enrich missing playlist tracks via Deezer (up to 60 tracks in chunks of 6) so Grab Missing has album + cover + duration
    let enrich_indices: Vec<usize> = missing_indices.into_iter().take(60).collect();
    for chunk in enrich_indices.chunks(6) {
        let futs = chunk.iter().map(|&idx| {
            let q = format!("{} {}", diff_tracks[idx].artist_name, diff_tracks[idx].title);
            let dz = &catalog.deezer;
            async move { (idx, dz.search_tracks(&q).await) }
        });
        let results = join_all(futs).await;
        for (idx, res) in results {
            if let Ok(cands) = res {
                let target_title = &diff_tracks[idx].title;
                let target_artist = &diff_tracks[idx].artist_name;
                if let Some(best) = cands.into_iter().find(|t| {
                    let t_sim = fuzzy_similarity(&t.title.to_lowercase(), &target_title.to_lowercase());
                    let a_sim = t
                        .artist
                        .as_ref()
                        .map(|a| fuzzy_similarity(&a.name.to_lowercase(), &target_artist.to_lowercase()))
                        .unwrap_or(0.0);
                    t_sim >= 0.55 && (a_sim >= 0.45 || target_artist.is_empty())
                }) {
                    let row = &mut diff_tracks[idx];
                    row.catalog_track_id = Some(best.id.to_string());
                    if row.album_title.is_empty() {
                        row.album_title = best.album.as_ref().map(|a| a.title.clone()).unwrap_or_default();
                    }
                    if let Some(aid) = best.album.as_ref().map(|a| a.id.to_string()) {
                        row.catalog_album_id = Some(aid);
                    }
                    if let Some(cov) = best
                        .album
                        .as_ref()
                        .and_then(|a| a.cover_big.clone().or_else(|| a.cover_xl.clone()))
                    {
                        row.cover_url = Some(cov);
                    }
                    if row.duration_ms <= 0 {
                        row.duration_ms = best.duration.unwrap_or(0) * 1000;
                    }
                    if row.preview_url.is_none() {
                        row.preview_url = best.preview;
                    }
                    // Also re-check local library using enriched album name in case folder album helped
                    if row.local_track_id.is_none() && !row.album_title.is_empty() {
                        if let Some(hit) = match_local_track(
                            locals,
                            None,
                            &[],
                            &row.artist_name,
                            None,
                            Some(&row.album_title),
                            None,
                            &row.title,
                            row.isrc.as_deref(),
                            row.duration_ms,
                        ) {
                            row.local_track_id = Some(hit.id);
                            row.local_quality_tier = Some(hit.quality_tier);
                            row.local_codec = Some(hit.codec);
                        }
                    }
                }
            }
        }
    }

    let total_tracks = diff_tracks.len();
    let owned_count = diff_tracks.iter().filter(|t| t.local_track_id.is_some()).count();
    let missing_count = total_tracks.saturating_sub(owned_count);

    Ok(PlaylistImportResponse {
        source: parsed.source,
        playlist_name: parsed.playlist_name,
        cover_url: parsed.cover_url,
        total_tracks,
        owned_count,
        missing_count,
        tracks: diff_tracks,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_spotify_embed_next_data_playlist() {
        let html = r#"<!doctype html><html><body>
        <script id="__NEXT_DATA__" type="application/json">{
          "props": {
            "pageProps": {
              "state": {
                "data": {
                  "entity": {
                    "name": "Late Night Vault",
                    "coverArt": { "sources": [{ "url": "https://i.scdn.co/image/abc" }] },
                    "trackList": [
                      { "title": "After Hours", "subtitle": "The Weeknd", "duration": 361000 },
                      { "title": "XØXØ", "subtitle": "Nine Vicious, Feature", "duration": 145000 }
                    ]
                  }
                }
              }
            }
          }
        }</script></body></html>"#;

        let p = parse_spotify_embed_html(html).expect("parse spotify");
        assert_eq!(p.source, "spotify");
        assert_eq!(p.playlist_name, "Late Night Vault");
        assert_eq!(p.cover_url.as_deref(), Some("https://i.scdn.co/image/abc"));
        assert_eq!(p.tracks.len(), 2);
        assert_eq!(p.tracks[0].title, "After Hours");
        assert_eq!(p.tracks[0].artist, "The Weeknd");
        assert_eq!(p.tracks[0].duration_ms, 361000);
        assert_eq!(p.tracks[1].artist, "Nine Vicious");
    }

    #[test]
    fn parses_apple_music_json_ld_playlist() {
        let html = r#"<!doctype html><html><head>
        <script type="application/ld+json">{
          "@context": "https://schema.org",
          "@type": "MusicPlaylist",
          "name": "Crate Classics",
          "image": "https://is1-ssl.mzstatic.com/image/cover.jpg",
          "track": [
            {
              "@type": "MusicRecording",
              "name": "90210",
              "duration": "PT5M39S",
              "byArtist": [{ "name": "Travis Scott" }],
              "inAlbum": { "name": "Rodeo" }
            }
          ]
        }</script></head></html>"#;

        let p = parse_apple_music_html(html).expect("parse apple music");
        assert_eq!(p.source, "apple_music");
        assert_eq!(p.playlist_name, "Crate Classics");
        assert_eq!(p.tracks.len(), 1);
        assert_eq!(p.tracks[0].title, "90210");
        assert_eq!(p.tracks[0].artist, "Travis Scott");
        assert_eq!(p.tracks[0].album, "Rodeo");
        assert_eq!(p.tracks[0].duration_ms, 339_000);
    }
}
