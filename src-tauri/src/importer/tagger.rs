use crate::config::{trash_dir, AppConfig};
use crate::db::Database;
use crate::forensics::ForensicsReport;
use crate::library::sanitizer::{resolve_existing_artist_dir, sanitize_windows_component};
use anyhow::{Context, Result};
use chrono::Utc;
use lofty::config::WriteOptions;
use lofty::file::TaggedFileExt;
use lofty::picture::{MimeType, Picture, PictureType};
use lofty::probe::Probe;
use lofty::tag::{Accessor, ItemKey, Tag, TagExt};
use rusqlite::params;
use std::path::{Path, PathBuf};

pub fn render_filename_stem(
    template: &str,
    artist: &str,
    album: &str,
    title: &str,
    track_number: Option<u32>,
    disc_number: Option<u32>,
) -> String {
    let tpl = if template.trim().is_empty() {
        "{track} - {title}"
    } else {
        template.trim()
    };
    let track_str = track_number.map(|n| format!("{:02}", n)).unwrap_or_default();
    let disc_str = disc_number.map(|n| format!("{}", n)).unwrap_or_default();

    let mut rendered = tpl
        .replace("{track}", &track_str)
        .replace("{disc}", &disc_str)
        .replace("{artist}", artist.trim())
        .replace("{album}", album.trim())
        .replace("{title}", title.trim());

    // Clean dangling separators left behind when {track} / {disc} is empty
    rendered = rendered.trim().to_string();
    while let Some(rest) = rendered
        .strip_prefix('-')
        .or_else(|| rendered.strip_prefix('.'))
    {
        rendered = rest.trim().to_string();
    }
    while rendered.contains(" -  - ") {
        rendered = rendered.replace(" -  - ", " - ");
    }

    let safe = sanitize_windows_component(&rendered);
    if safe.is_empty() {
        sanitize_windows_component(title)
    } else {
        safe
    }
}

fn unique_dest_path(dest_dir: &Path, file_stem: &str, ext: &str) -> PathBuf {
    let base = dest_dir.join(format!("{}.{}", file_stem, ext));
    if !base.exists() {
        return base;
    }
    let ts = Utc::now().timestamp();
    let candidate = dest_dir.join(format!("{} ({}).{}", file_stem, ts, ext));
    if !candidate.exists() {
        return candidate;
    }
    let mut counter: u32 = 1;
    loop {
        let next = dest_dir.join(format!("{} ({}-{}).{}", file_stem, ts, counter, ext));
        if !next.exists() {
            return next;
        }
        counter += 1;
    }
}

pub struct ImportMetadata {
    pub artist: String,
    pub album: String,
    pub title: String,
    pub track_number: Option<u32>,
    pub disc_number: Option<u32>,
    pub isrc: Option<String>,
    pub cover_url: Option<String>,
    pub replace_local_track_id: Option<i64>,
}

/// Tags a verified audio file inside `.incoming`, embeds cover art if provided,
/// moves any replaced file safely into `.trash`, and atomically moves the new file
/// into `C:\Users\roblo\Music\<Artist>\<Album>\<NN> - <Track>.<ext>`.
/// NEVER touches `.lrc` / `.elrc` files (managed by Noctis).
pub async fn tag_and_import_file(
    cfg: &AppConfig,
    db: &Database,
    staging_file: &Path,
    meta: ImportMetadata,
    report: &ForensicsReport,
) -> Result<PathBuf> {
    let cover_bytes = if let Some(url) = meta.cover_url.as_deref() {
        if !url.is_empty() {
            reqwest::get(url)
                .await
                .ok()
                .and_then(|r| if r.status().is_success() { Some(r) } else { None })
                .map(|r| async move { r.bytes().await.ok() })
        } else {
            None
        }
    } else {
        None
    };
    let cover_data = match cover_bytes {
        Some(fut) => fut.await.map(|b| b.to_vec()),
        None => None,
    };

    let lib_root = PathBuf::from(&cfg.library_path);
    let ext = staging_file
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("flac")
        .to_ascii_lowercase();

    // 1. Write tags & cover art IN STAGING before atomic move so Noctis never sees half-tagged files
    let staging_clone = staging_file.to_path_buf();
    let artist_c = meta.artist.clone();
    let album_c = meta.album.clone();
    let title_c = meta.title.clone();
    let track_no = meta.track_number;
    let disc_no = meta.disc_number;
    let isrc_c = meta.isrc.clone();
    let tier = report.recommended_quality_tier().to_string();

    tokio::task::spawn_blocking(move || -> Result<()> {
        let mut tagged = Probe::open(&staging_clone)?.read()?;
        let tag_type = tagged.primary_tag_type();
        if tagged.primary_tag().is_none() {
            tagged.insert_tag(Tag::new(tag_type));
        }
        if let Some(tag) = tagged.primary_tag_mut() {
            tag.set_title(title_c);
            tag.set_artist(artist_c.clone());
            tag.insert_text(ItemKey::AlbumArtist, artist_c);
            tag.set_album(album_c);
            if let Some(tn) = track_no {
                tag.set_track(tn);
            }
            if let Some(dn) = disc_no {
                tag.set_disk(dn);
            }
            if let Some(code) = isrc_c {
                tag.insert_text(ItemKey::Isrc, code);
            }
            tag.insert_text(
                ItemKey::Unknown("MUSICMANAGER_QUALITY".to_string()),
                tier,
            );
            if let Some(bytes) = cover_data {
                let pic = Picture::new_unchecked(
                    PictureType::CoverFront,
                    Some(MimeType::Jpeg),
                    None,
                    bytes,
                );
                tag.push_picture(pic);
            }
            tag.save_to_path(&staging_clone, WriteOptions::default())?;
        }
        Ok(())
    })
    .await??;

    // 2. Build clean Noctis-compatible path and atomically move from .incoming -> Library FIRST
    let artist_dir_name = resolve_existing_artist_dir(&lib_root, &meta.artist);
    let album_dir_name = sanitize_windows_component(&meta.album);
    let file_stem = render_filename_stem(
        &cfg.filename_template,
        &meta.artist,
        &meta.album,
        &meta.title,
        meta.track_number,
        meta.disc_number,
    );

    let dest_dir = lib_root.join(artist_dir_name).join(album_dir_name);
    std::fs::create_dir_all(&dest_dir).context("create destination album directory")?;
    let dest_file = unique_dest_path(&dest_dir, &file_stem, &ext);

    if std::fs::rename(staging_file, &dest_file).is_err() {
        // Cross-device fallback (copy then remove staging)
        std::fs::copy(staging_file, &dest_file).context("copy staging file to library")?;
        let _ = std::fs::remove_file(staging_file);
    }

    // 3. Only after the new file is safely placed, move any replaced old file to .trash
    //    (keeping any .lrc/.elrc sidecars untouched!).
    if let Some(old_id) = meta.replace_local_track_id {
        let old_path_opt: Option<String> = db
            .run(move |conn| {
                let p = conn.query_row(
                    "SELECT file_path FROM local_tracks WHERE id = ?1",
                    params![old_id],
                    |r| r.get::<_, String>(0),
                );
                Ok(p.ok())
            })
            .await?;

        if let Some(old_path_str) = old_path_opt {
            let old_path = PathBuf::from(&old_path_str);
            if old_path.exists() && old_path != dest_file {
                let tdir = trash_dir(&lib_root);
                std::fs::create_dir_all(&tdir)?;
                let fname = old_path
                    .file_name()
                    .map(|n| n.to_string_lossy().to_string())
                    .unwrap_or_else(|| "replaced.bin".to_string());
                let trash_dest = tdir.join(format!("{}_{}", Utc::now().timestamp(), fname));
                std::fs::rename(&old_path, &trash_dest)
                    .context("move replaced file to .trash")?;
            }
        }
    }

    Ok(dest_file)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::forensics::{ForensicsReport, VerdictKind};

    #[tokio::test]
    async fn atomic_importer_preserves_lrc_and_trashes_replaced_file() {
        let root = std::env::temp_dir().join(format!("mm_import_{}", uuid::Uuid::new_v4()));
        let artist_dir = root.join("Kendrick Lamar").join("GNX");
        let incoming = root.join(".incoming");
        std::fs::create_dir_all(&artist_dir).unwrap();
        std::fs::create_dir_all(&incoming).unwrap();

        // Existing MP3 + Noctis .lrc sidecar
        let old_mp3 = artist_dir.join("01 - wacced out murals.mp3");
        let lrc_sidecar = artist_dir.join("01 - wacced out murals.lrc");
        std::fs::write(&old_mp3, b"old-mp3-bytes").unwrap();
        std::fs::write(&lrc_sidecar, b"[00:01.00] Noctis lyric").unwrap();

        let db = Database::open_in_memory().unwrap();
        let now = Utc::now().timestamp();
        let old_id = db
            .run({
                let old_mp3_s = old_mp3.to_string_lossy().to_string();
                let alb_s = artist_dir.to_string_lossy().to_string();
                move |conn| {
                    conn.execute(
                        "INSERT INTO local_artists (folder_name, display_name, updated_at) VALUES ('Kendrick Lamar', 'Kendrick Lamar', ?1)",
                        params![now],
                    )?;
                    let ar_id = conn.last_insert_rowid();
                    conn.execute(
                        "INSERT INTO local_albums (artist_id, folder_path, title, updated_at) VALUES (?1, ?2, 'GNX', ?3)",
                        params![ar_id, alb_s, now],
                    )?;
                    let al_id = conn.last_insert_rowid();
                    conn.execute(
                        "INSERT INTO local_tracks (album_id, artist_id, file_path, filename, mtime, file_size, codec, title, updated_at)
                         VALUES (?1, ?2, ?3, '01 - wacced out murals.mp3', ?4, 13, 'mp3', 'wacced out murals', ?4)",
                        params![al_id, ar_id, old_mp3_s, now],
                    )?;
                    Ok(conn.last_insert_rowid())
                }
            })
            .await
            .unwrap();

        // Create a minimal valid WAV file in .incoming
        let staging_wav = incoming.join("temp_dl.wav");
        {
            use std::io::Write;
            let mut f = std::fs::File::create(&staging_wav).unwrap();
            f.write_all(b"RIFF").unwrap();
            f.write_all(&44u32.to_le_bytes()).unwrap();
            f.write_all(b"WAVEfmt ").unwrap();
            f.write_all(&16u32.to_le_bytes()).unwrap();
            f.write_all(&1u16.to_le_bytes()).unwrap();
            f.write_all(&1u16.to_le_bytes()).unwrap();
            f.write_all(&44100u32.to_le_bytes()).unwrap();
            f.write_all(&88200u32.to_le_bytes()).unwrap();
            f.write_all(&2u16.to_le_bytes()).unwrap();
            f.write_all(&16u16.to_le_bytes()).unwrap();
            f.write_all(b"data").unwrap();
            f.write_all(&8u32.to_le_bytes()).unwrap();
            f.write_all(&[0u8; 8]).unwrap();
        }

        let mut cfg = AppConfig::default();
        cfg.library_path = root.to_string_lossy().to_string();

        let report = ForensicsReport {
            verdict: VerdictKind::Pass,
            reason: None,
            codec: "wav".to_string(),
            bit_depth: Some(16),
            sample_rate: Some(44100),
            md5_valid: None,
            zero_padded_ratio: None,
            detected_cutoff_hz: None,
            cliff_drop_db: None,
            upper_floor_db: None,
            spectrum_bins_db: vec![],
            max_freq_hz: 22050.0,
        };

        let dest = tag_and_import_file(
            &cfg,
            &db,
            &staging_wav,
            ImportMetadata {
                artist: "kendrick lamar".to_string(),
                album: "GNX".to_string(),
                title: "wacced out murals".to_string(),
                track_number: Some(1),
                disc_number: Some(1),
                isrc: None,
                cover_url: None,
                replace_local_track_id: Some(old_id),
            },
            &report,
        )
        .await
        .unwrap();

        assert!(dest.exists());
        assert!(!old_mp3.exists());
        assert!(lrc_sidecar.exists(), "Noctis .lrc must stay untouched!");
        assert!(
            std::fs::read_dir(root.join(".trash")).unwrap().count() == 1,
            "Replaced file must move to .trash"
        );

        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn render_filename_stem_supports_templates_and_missing_track_num() {
        assert_eq!(
            render_filename_stem("{track} - {title}", "Artist", "Album", "Song", Some(4), Some(1)),
            "04 - Song"
        );
        assert_eq!(
            render_filename_stem("{track} - {title}", "Artist", "Album", "Song", None, None),
            "Song"
        );
        assert_eq!(
            render_filename_stem("{artist} - {title}", "Pz'", "Album", "First Date", Some(2), None),
            "Pz' - First Date"
        );
        assert_eq!(
            render_filename_stem("{title}", "Artist", "Album", "Solo: Cut?", Some(2), None),
            "Solo Cut"
        );
    }

    #[test]
    fn unique_dest_path_avoids_same_second_collisions() {
        let dir = std::env::temp_dir().join(format!("mm_uniq_{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();

        let p1 = unique_dest_path(&dir, "01 - Track", "flac");
        std::fs::write(&p1, b"a").unwrap();

        let p2 = unique_dest_path(&dir, "01 - Track", "flac");
        assert_ne!(p1, p2);
        std::fs::write(&p2, b"b").unwrap();

        let p3 = unique_dest_path(&dir, "01 - Track", "flac");
        assert_ne!(p1, p3);
        assert_ne!(p2, p3);

        let _ = std::fs::remove_dir_all(&dir);
    }
}
