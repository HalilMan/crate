use crate::catalog::{CatalogAlbumResult, CatalogService};
use crate::db::Database;
use anyhow::Result;
use chrono::{NaiveDate, Utc};
use rusqlite::params;
use serde::{Deserialize, Serialize};
use std::collections::HashSet;

const RADAR_CACHE_KEY: &str = "radar:new_drops_v1";
const RADAR_DISMISSED_KEY: &str = "radar:dismissed_ids";
const RADAR_TTL_SECS: i64 = 6 * 3600;
const RADAR_WINDOW_DAYS: i64 = 60;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RadarRelease {
    pub provider: String,
    pub id: String,
    pub title: String,
    pub artist_id: String,
    pub artist_name: String,
    pub local_artist_id: i64,
    pub cover_url: Option<String>,
    pub release_type: String,
    pub release_date: String,
    pub days_ago: i64,
    pub track_count: Option<i64>,
    pub explicit: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RadarResponse {
    pub generated_at: i64,
    pub followed_artists: usize,
    pub releases: Vec<RadarRelease>,
}

pub fn filter_recent_missing_drops(
    followed_artist_id: i64,
    followed_artist_name: &str,
    candidates: &[CatalogAlbumResult],
    dismissed: &HashSet<String>,
    today: NaiveDate,
    window_days: i64,
) -> Vec<RadarRelease> {
    let mut out = Vec::new();
    for alb in candidates {
        if dismissed.contains(&alb.id) {
            continue;
        }
        if alb.local_album_id.is_some() || alb.owned_tracks > 0 {
            continue;
        }
        let Some(ref raw_date) = alb.release_date else {
            continue;
        };
        let prefix = raw_date.trim().get(0..10).unwrap_or(raw_date.trim());
        let Ok(parsed) = NaiveDate::parse_from_str(prefix, "%Y-%m-%d") else {
            continue;
        };
        let days_ago = (today - parsed).num_days();
        if days_ago < 0 || days_ago > window_days {
            continue;
        }
        out.push(RadarRelease {
            provider: alb.provider.clone(),
            id: alb.id.clone(),
            title: alb.title.clone(),
            artist_id: alb.artist_id.clone(),
            artist_name: if alb.artist_name.is_empty() {
                followed_artist_name.to_string()
            } else {
                alb.artist_name.clone()
            },
            local_artist_id: followed_artist_id,
            cover_url: alb.cover_url.clone(),
            release_type: alb.release_type.clone(),
            release_date: parsed.format("%Y-%m-%d").to_string(),
            days_ago,
            track_count: alb.track_count,
            explicit: alb.explicit,
        });
    }
    out
}

async fn load_dismissed_ids(db: &Database) -> HashSet<String> {
    db.run(|conn| {
        let raw: Option<String> = conn
            .query_row(
                "SELECT payload_json FROM catalog_cache WHERE cache_key = ?1",
                params![RADAR_DISMISSED_KEY],
                |r| r.get(0),
            )
            .ok();
        let list: Vec<String> = raw
            .and_then(|s| serde_json::from_str(&s).ok())
            .unwrap_or_default();
        Ok(list.into_iter().collect())
    })
    .await
    .unwrap_or_default()
}

pub async fn dismiss_radar_drop(db: &Database, release_id: &str) -> Result<()> {
    let rid = release_id.trim().to_string();
    if rid.is_empty() {
        return Ok(());
    }
    let now = Utc::now().timestamp();
    db.run(move |conn| {
        let raw: Option<String> = conn
            .query_row(
                "SELECT payload_json FROM catalog_cache WHERE cache_key = ?1",
                params![RADAR_DISMISSED_KEY],
                |r| r.get(0),
            )
            .ok();
        let mut list: Vec<String> = raw
            .and_then(|s| serde_json::from_str(&s).ok())
            .unwrap_or_default();
        if !list.iter().any(|x| x == &rid) {
            list.push(rid.clone());
        }
        let payload = serde_json::to_string(&list)?;
        conn.execute(
            "INSERT INTO catalog_cache (cache_key, provider, payload_json, expires_at)
             VALUES (?1, 'local', ?2, ?3)
             ON CONFLICT(cache_key) DO UPDATE SET provider = excluded.provider, payload_json = excluded.payload_json, expires_at = excluded.expires_at",
            params![RADAR_DISMISSED_KEY, payload, now + 365 * 86400],
        )?;

        if let Ok(cached_raw) = conn.query_row(
            "SELECT payload_json FROM catalog_cache WHERE cache_key = ?1",
            params![RADAR_CACHE_KEY],
            |r| r.get::<_, String>(0),
        ) {
            if let Ok(mut cached) = serde_json::from_str::<RadarResponse>(&cached_raw) {
                cached.releases.retain(|r| r.id != rid);
                if let Ok(updated_json) = serde_json::to_string(&cached) {
                    let _ = conn.execute(
                        "UPDATE catalog_cache SET payload_json = ?2 WHERE cache_key = ?1",
                        params![RADAR_CACHE_KEY, updated_json],
                    );
                }
            }
        }
        Ok(())
    })
    .await
}

pub async fn compute_new_drops(catalog: &CatalogService, force_refresh: bool) -> Result<RadarResponse> {
    let now = Utc::now().timestamp();
    if !force_refresh {
        if let Ok(Some(cached)) = catalog
            .db
            .run(move |conn| {
                let row: Option<(String, i64)> = conn
                    .query_row(
                        "SELECT payload_json, expires_at FROM catalog_cache WHERE cache_key = ?1",
                        params![RADAR_CACHE_KEY],
                        |r| Ok((r.get(0)?, r.get(1)?)),
                    )
                    .ok();
                if let Some((json, exp)) = row {
                    if exp > now {
                        if let Ok(parsed) = serde_json::from_str::<RadarResponse>(&json) {
                            return Ok(Some(parsed));
                        }
                    }
                }
                Ok(None)
            })
            .await
        {
            return Ok(cached);
        }
    }

    let followed: Vec<(i64, String, Option<String>)> = catalog
        .db
        .run(|conn| {
            let mut st = conn.prepare(
                "SELECT id, display_name, deezer_id
                 FROM local_artists
                 WHERE track_discography = 1 AND is_local_only = 0
                 ORDER BY display_name COLLATE NOCASE ASC",
            )?;
            let rows = st.query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))?;
            Ok(rows.flatten().collect::<Vec<_>>())
        })
        .await?;

    let dismissed = load_dismissed_ids(&catalog.db).await;
    let today = Utc::now().date_naive();
    let followed_count = followed.len();
    let mut all_releases: Vec<RadarRelease> = Vec::new();
    let mut seen_ids: HashSet<String> = HashSet::new();

    for (local_id, name, mut deezer_id) in followed {
        if deezer_id.is_none() {
            if let Ok(hits) = catalog.deezer.search_artists(&name).await {
                if let Some(best) = hits.first() {
                    let did = best.id.to_string();
                    deezer_id = Some(did.clone());
                    let _ = catalog
                        .db
                        .run(move |conn| {
                            conn.execute(
                                "UPDATE local_artists SET deezer_id = ?1 WHERE id = ?2",
                                params![did, local_id],
                            )?;
                            Ok(())
                        })
                        .await;
                }
            }
        }
        let Some(did) = deezer_id else {
            continue;
        };
        let detail = match catalog.artist_detail("deezer", &did).await {
            Ok(d) => d,
            Err(_) => continue,
        };
        let mut combined = Vec::new();
        combined.extend(detail.albums);
        combined.extend(detail.eps);
        combined.extend(detail.singles);

        let mut drops = filter_recent_missing_drops(
            local_id,
            &name,
            &combined,
            &dismissed,
            today,
            RADAR_WINDOW_DAYS,
        );
        for d in drops.drain(..) {
            if seen_ids.insert(d.id.clone()) {
                all_releases.push(d);
            }
        }
    }

    all_releases.sort_by(|a, b| {
        a.days_ago
            .cmp(&b.days_ago)
            .then_with(|| b.release_date.cmp(&a.release_date))
            .then_with(|| a.title.cmp(&b.title))
    });

    let res = RadarResponse {
        generated_at: now,
        followed_artists: followed_count,
        releases: all_releases,
    };

    if let Ok(json) = serde_json::to_string(&res) {
        let exp = now + RADAR_TTL_SECS;
        let _ = catalog
            .db
            .run(move |conn| {
                conn.execute(
                    "INSERT INTO catalog_cache (cache_key, provider, payload_json, expires_at)
                     VALUES (?1, 'local', ?2, ?3)
                     ON CONFLICT(cache_key) DO UPDATE SET provider = excluded.provider, payload_json = excluded.payload_json, expires_at = excluded.expires_at",
                    params![RADAR_CACHE_KEY, json, exp],
                )?;
                Ok(())
            })
            .await;
    }

    Ok(res)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn mk_alb(id: &str, title: &str, date: &str, local_album_id: Option<i64>, owned: i64) -> CatalogAlbumResult {
        CatalogAlbumResult {
            provider: "deezer".to_string(),
            id: id.to_string(),
            title: title.to_string(),
            artist_id: "99".to_string(),
            artist_name: "Artist X".to_string(),
            cover_url: Some("https://img.test/cover.jpg".to_string()),
            release_type: "album".to_string(),
            release_date: Some(date.to_string()),
            track_count: Some(10),
            explicit: false,
            local_album_id,
            owned_tracks: owned,
        }
    }

    #[test]
    fn filters_recent_missing_releases_within_60_days_and_excludes_owned_and_dismissed() {
        let today = NaiveDate::from_ymd_opt(2026, 12, 13).unwrap();
        let candidates = vec![
            mk_alb("r_old", "Too Old", "2026-09-01", None, 0),
            mk_alb("r_owned", "Already Owned", "2026-12-01", Some(4), 10),
            mk_alb("r_dismissed", "Dismissed Single", "2026-12-10", None, 0),
            mk_alb("r_recent_1", "Brand New EP", "2026-12-05", None, 0),
            mk_alb("r_recent_2", "Fresh Single", "2026-12-12", None, 0),
        ];
        let mut dismissed = HashSet::new();
        dismissed.insert("r_dismissed".to_string());

        let mut drops = filter_recent_missing_drops(7, "Artist X", &candidates, &dismissed, today, 60);
        drops.sort_by_key(|d| d.days_ago);

        assert_eq!(drops.len(), 2);
        assert_eq!(drops[0].id, "r_recent_2");
        assert_eq!(drops[0].days_ago, 1);
        assert_eq!(drops[1].id, "r_recent_1");
        assert_eq!(drops[1].days_ago, 8);
    }
}
