import { useEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowsClockwise as RefreshCw,
  CircleNotch as Loader2,
  CloudSlash as CloudOff,
  DownloadSimple as Download,
  MagnifyingGlass as Search,
  VinylRecord as Disc3,
} from '@phosphor-icons/react';
import { api } from '../api/client';
import { QualityBadge } from '../components/QualityBadge';
import { SegmentedControl } from '../components/SegmentedControl';
import { AlbumGridSkeleton } from '../components/Skeletons';
import { mediaUrl, useConnectionStore } from '../state/connection';
import { useEnqueueDownloads } from '../state/downloadsUi';
import {
  loadOfflineShelfSnapshot,
  saveOfflineShelfSnapshot,
  type OfflineShelfSnapshot,
} from '../state/offlineShelfCache';
import { hapticMedium, hapticTap } from './mobileNative';
import type { MobileCertPayload } from './MobileSheets';

export type MobileShelfSub = 'albums' | 'artists' | 'wanted' | 'lab';

export function MobileShelfTab({
  sub,
  onChangeSub,
  onOpenLocalAlbum,
  onOpenLocalArtist,
  onOpenCert,
}: {
  sub: MobileShelfSub;
  onChangeSub: (sub: MobileShelfSub) => void;
  onOpenLocalAlbum: (id: number) => void;
  onOpenLocalArtist: (id: number) => void;
  onOpenCert: (cert: MobileCertPayload) => void;
}) {
  const qc = useQueryClient();
  const isOnline = useConnectionStore((s) => s.pcStatus === 'online');
  const enqueueMut = useEnqueueDownloads();

  const [filter, setFilter] = useState('');
  const [pullDist, setPullDist] = useState(0);
  const [offlineSnap, setOfflineSnap] = useState<OfflineShelfSnapshot | null>(null);
  const touchStartY = useRef<number | null>(null);

  useEffect(() => {
    void loadOfflineShelfSnapshot().then((snap) => {
      if (snap) setOfflineSnap(snap);
    });
  }, []);

  const { data: albums = [], isFetching: albumsFetching, refetch: refetchAlbums } = useQuery({
    queryKey: ['library', 'albums', 'recent'],
    queryFn: () => api.getAlbums({ sort: 'recent' }),
    enabled: isOnline && (sub === 'albums' || sub === 'artists'),
  });

  const { data: artists = [], isFetching: artistsFetching, refetch: refetchArtists } = useQuery({
    queryKey: ['library', 'artists', 'all'],
    queryFn: () => api.getArtists(),
    enabled: isOnline && (sub === 'artists' || sub === 'albums'),
  });

  useEffect(() => {
    if (!isOnline || (albums.length === 0 && artists.length === 0)) return;
    const next: OfflineShelfSnapshot = {
      updatedAt: Date.now(),
      albums,
      artists,
    };
    setOfflineSnap(next);
    void saveOfflineShelfSnapshot(next);
  }, [isOnline, albums, artists]);

  const { data: missing, refetch: refetchMissing } = useQuery({
    queryKey: ['missing', 'summary'],
    queryFn: api.getMissingSummary,
    enabled: isOnline && sub === 'wanted',
  });

  const { data: audit, refetch: refetchAudit } = useQuery({
    queryKey: ['audit', 'summary'],
    queryFn: api.getAuditSummary,
    enabled: isOnline && sub === 'lab',
  });

  const scanMissingMut = useMutation({
    mutationFn: () => api.scanMissing(true),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['missing'] }),
  });

  const handleRefresh = () => {
    hapticTap();
    if (sub === 'albums') void refetchAlbums();
    else if (sub === 'artists') void refetchArtists();
    else if (sub === 'wanted') void refetchMissing();
    else void refetchAudit();
  };

  const effectiveAlbums = isOnline ? albums : (offlineSnap?.albums ?? []);
  const effectiveArtists = isOnline ? artists : (offlineSnap?.artists ?? []);

  const q = filter.trim().toLowerCase();
  const filteredAlbums = useMemo(
    () =>
      effectiveAlbums.filter(
        (a) => !q || a.title.toLowerCase().includes(q) || a.artist_name.toLowerCase().includes(q),
      ),
    [effectiveAlbums, q],
  );
  const filteredArtists = useMemo(
    () => effectiveArtists.filter((a) => !q || a.display_name.toLowerCase().includes(q)),
    [effectiveArtists, q],
  );
  const filteredGroups = useMemo(
    () =>
      (missing?.groups ?? []).filter(
        (g) => !q || g.album_title.toLowerCase().includes(q) || g.artist_name.toLowerCase().includes(q),
      ),
    [missing, q],
  );
  const filteredMp3 = useMemo(
    () =>
      (audit?.lossy_tracks ?? audit?.mp3_tracks ?? []).filter(
        (t) =>
          !q ||
          t.title.toLowerCase().includes(q) ||
          t.artist_name.toLowerCase().includes(q) ||
          t.album_title.toLowerCase().includes(q),
      ),
    [audit, q],
  );

  if (!isOnline && !offlineSnap) {
    return (
      <div className="rounded-2xl border border-hairline bg-rail p-6 text-center space-y-2">
        <CloudOff className="mx-auto h-7 w-7 text-ink-2" />
        <p className="text-[15px] font-medium text-ink">Shelf Needs Your PC Online</p>
        <p className="text-[13px] text-ink-2">
          Open Shelf once while connected to your PC to cache your library offline, or switch to Dig.
        </p>
      </div>
    );
  }

  return (
    <div
      className="space-y-4"
      onTouchStart={(e) => {
        if (window.scrollY <= 2) touchStartY.current = e.touches[0]?.clientY ?? null;
      }}
      onTouchMove={(e) => {
        if (touchStartY.current === null) return;
        const dy = (e.touches[0]?.clientY ?? 0) - touchStartY.current;
        if (dy > 0 && dy < 110) setPullDist(dy);
      }}
      onTouchEnd={() => {
        if (pullDist > 64) handleRefresh();
        touchStartY.current = null;
        setPullDist(0);
      }}
    >
      {pullDist > 18 && (
        <div className="flex items-center justify-center gap-1.5 py-1 text-[11px] uppercase text-ink-2 font-medium">
          <RefreshCw className={`h-3.5 w-3.5 ${pullDist > 64 ? 'text-accent' : ''}`} />
          {pullDist > 64 ? 'Release to refresh' : 'Pull to refresh'}
        </div>
      )}

      <div className="flex items-center justify-between gap-2">
        <SegmentedControl<MobileShelfSub>
          size="sm"
          value={sub}
          onChange={(next) => {
            hapticTap();
            onChangeSub(next);
          }}
          options={[
            { value: 'albums', label: 'Albums' },
            { value: 'artists', label: 'Artists' },
            { value: 'wanted', label: 'Wanted' },
            { value: 'lab', label: 'Lab' },
          ]}
        />
        <button
          type="button"
          onClick={handleRefresh}
          className="crate-press flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-hairline bg-rail text-ink-2"
          aria-label="Refresh"
        >
          <RefreshCw
            className={`h-4 w-4 ${albumsFetching || artistsFetching ? 'animate-spin text-accent' : ''}`}
          />
        </button>
      </div>

      <div className="flex items-center gap-2 rounded-2xl border border-hairline bg-rail px-3.5 py-2">
        <Search className="h-4 w-4 shrink-0 text-muted" />
        <input
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          placeholder={`Filter ${sub}…`}
          className="min-w-0 flex-1 bg-transparent text-[14px] text-ink placeholder:text-muted focus:outline-none"
        />
      </div>

      {!isOnline && (
        <div className="flex items-center justify-between gap-2 rounded-xl border border-brass/30 bg-brass/10 px-3 py-2">
          <span className="inline-flex items-center gap-1.5 text-[11px] uppercase text-brass font-medium">
            <CloudOff className="h-3.5 w-3.5" /> Cached · PC Offline
          </span>
          <span className="font-mono-spec text-[10.5px] text-ink-2">
            {effectiveAlbums.length} ALBUMS · {effectiveArtists.length} ARTISTS
          </span>
        </div>
      )}

      {!isOnline && (sub === 'wanted' || sub === 'lab') ? (
        <div className="rounded-2xl border border-hairline bg-rail p-6 text-center text-[13px] text-ink-2">
          Wanted &amp; Mastering Lab require your PC online. Browse cached Albums &amp; Artists or use Dig to queue offline.
        </div>
      ) : sub === 'albums' && (
        albumsFetching && effectiveAlbums.length === 0 ? (
          <AlbumGridSkeleton count={6} gridClass="grid grid-cols-2 gap-3" />
        ) : (
        <div className="grid grid-cols-2 gap-3">
          {filteredAlbums.slice(0, 120).map((alb) => {
            const total = alb.expected_tracks ?? 0;
            const pct = total > 0 ? Math.min(100, Math.round((alb.effective_owned_tracks / total) * 100)) : 100;
            const incomplete = !alb.artist_is_local_only && total > 0 && alb.effective_owned_tracks < total;
            return (
              <button
                key={alb.id}
                type="button"
                disabled={!isOnline}
                onClick={() => {
                  hapticTap();
                  onOpenLocalAlbum(alb.id);
                }}
                className="crate-press rounded-2xl border border-hairline bg-rail p-2 text-left disabled:opacity-90"
              >
                <div className="relative aspect-square overflow-hidden rounded-xl bg-desk">
                  <img
                    src={mediaUrl(`/api/v1/artwork/album/${alb.id}?size=320`) ?? ''}
                    alt={alb.title}
                    loading="lazy"
                    decoding="async"
                    className="h-full w-full object-cover"
                    onError={(e) => {
                      e.currentTarget.style.display = 'none';
                    }}
                  />
                  <span className="absolute right-1.5 bottom-1.5 rounded bg-black/80 px-1.5 py-0.5 font-mono-spec text-[10.5px] text-[#74c390]">
                    {alb.quality_summary}
                  </span>
                </div>
                <p className="mt-2 truncate text-[13.5px] font-medium text-ink">{alb.title}</p>
                <p className="truncate text-[12px] text-ink-2">{alb.artist_name}</p>
                {incomplete ? (
                  <div className="mt-1.5 flex items-center gap-2">
                    <div className="h-1 flex-1 overflow-hidden rounded-full bg-ink/[0.06]">
                      <div
                        className="h-full rounded-full bg-accent"
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                    <span className="font-mono-spec text-[10.5px] text-ink-2">
                      {alb.effective_owned_tracks}/{total}
                    </span>
                  </div>
                ) : (
                  <p className="mt-1 font-mono-spec text-[10.5px] text-muted">
                    {alb.effective_owned_tracks}{' '}
                    {alb.effective_owned_tracks === 1 ? 'track' : 'tracks'}
                  </p>
                )}
              </button>
            );
          })}
        </div>
        )
      )}

      {isOnline || (sub !== 'wanted' && sub !== 'lab') ? sub === 'artists' && (
        artistsFetching && effectiveArtists.length === 0 ? (
          <AlbumGridSkeleton count={6} gridClass="grid grid-cols-2 gap-3" />
        ) : (
        <div className="grid grid-cols-2 gap-3">
          {filteredArtists.map((ar) => (
            <button
              key={ar.id}
              type="button"
              disabled={!isOnline}
              onClick={() => {
                hapticTap();
                onOpenLocalArtist(ar.id);
              }}
              className="crate-press rounded-2xl border border-hairline bg-rail p-2 text-left disabled:opacity-90"
            >
              <div className="aspect-square overflow-hidden rounded-xl bg-desk">
                <img
                  src={mediaUrl(`/api/v1/artwork/artist/${ar.id}?size=320`) ?? ''}
                  alt={ar.display_name}
                  loading="lazy"
                  decoding="async"
                  className="h-full w-full object-cover"
                  onError={(e) => {
                    e.currentTarget.style.display = 'none';
                  }}
                />
              </div>
              <p className="mt-2 truncate text-[13.5px] font-medium text-ink">{ar.display_name}</p>
              <p className="font-mono-spec text-[11px] text-ink-2">
                {ar.album_count} REL · {ar.track_count} TRK
              </p>
            </button>
          ))}
        </div>
        )
      ) : null}

      {isOnline && sub === 'wanted' && (
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-[11.5px] uppercase text-ink-2 font-medium">
              {missing?.total_missing_tracks ?? 0} missing tracks
            </span>
            <button
              type="button"
              disabled={scanMissingMut.isPending}
              onClick={() => {
                hapticTap();
                scanMissingMut.mutate();
              }}
              className="crate-press inline-flex items-center gap-1.5 rounded-xl border border-hairline bg-rail px-3 py-1.5 text-[11px] text-ink"
            >
              {scanMissingMut.isPending ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin text-accent" />
              ) : (
                <RefreshCw className="h-3.5 w-3.5" />
              )}
              Scan Now
            </button>
          </div>
          {filteredGroups.map((g) => (
            <div
              key={g.catalog_album_id}
              className="flex items-center justify-between gap-3 rounded-2xl border border-hairline bg-rail p-3"
            >
              <div className="flex min-w-0 flex-1 items-center gap-3">
                <div className="h-12 w-12 shrink-0 overflow-hidden rounded-xl bg-desk">
                  {g.cover_url ? (
                    <img src={g.cover_url} alt={g.album_title} className="h-full w-full object-cover" />
                  ) : (
                    <div className="flex h-full w-full items-center justify-center text-muted">
                      <Disc3 className="h-5 w-5" />
                    </div>
                  )}
                </div>
                <div className="min-w-0">
                  <p className="truncate text-[14px] font-medium text-ink">{g.album_title}</p>
                  <p className="truncate text-[12px] text-ink-2">
                    {g.artist_name} · {g.tracks.length} missing
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  hapticMedium();
                  enqueueMut.mutate({
                    items: g.tracks.map((t) => ({
                      target_artist: t.artist_name,
                      target_album: t.album_title,
                      target_track: t.title,
                      target_track_number: t.track_number,
                      target_disc_number: t.disc_number,
                      target_duration_ms: t.duration_ms,
                      target_isrc: t.isrc,
                      catalog_album_id: t.catalog_album_id,
                      catalog_track_id: t.catalog_track_id,
                      cover_url: t.cover_url,
                      replace_local_track_id: t.replace_local_track_id,
                    })),
                  });
                }}
                className="crate-press inline-flex shrink-0 items-center gap-1 rounded-xl bg-accent px-3 py-2 font-mono-spec text-[11px] font-medium uppercase text-accent-ink"
              >
                <Download className="h-3.5 w-3.5" /> Grab
              </button>
            </div>
          ))}
        </div>
      )}

      {isOnline && sub === 'lab' && (
        <div className="space-y-2.5">
          <p className="text-[11.5px] uppercase text-ink-2 font-medium">
            {filteredMp3.length} upgradeable MP3s · {audit?.verified_hires_count ?? 0} verified masters
          </p>
          {filteredMp3.slice(0, 60).map((t) => (
            <div
              key={t.id}
              className="flex items-center justify-between gap-2.5 rounded-2xl border border-hairline bg-rail p-3"
            >
              <button
                type="button"
                onClick={async () => {
                  hapticTap();
                  const res = await api.auditLocalTrack(t.id);
                  onOpenCert({
                    title: t.title,
                    artist: t.artist_name,
                    album: t.album_title,
                    report: res.report,
                  });
                }}
                className="min-w-0 flex-1 text-left"
              >
                <p className="truncate text-[13.5px] font-medium text-ink">{t.title}</p>
                <p className="truncate text-[12px] text-ink-2">
                  {t.artist_name} · {t.album_title}
                </p>
              </button>
              <QualityBadge tier="lossy_upgradeable" codec={t.codec} />
              <button
                type="button"
                onClick={() => {
                  hapticMedium();
                  enqueueMut.mutate({
                    items: [
                      {
                        target_artist: t.artist_name,
                        target_album: t.album_title,
                        target_track: t.title,
                        target_track_number: t.track_number,
                        target_disc_number: t.disc_number,
                        target_duration_ms: t.duration_ms,
                        target_isrc: t.isrc,
                        replace_local_track_id: t.id,
                      },
                    ],
                  });
                }}
                className="crate-press shrink-0 rounded-xl bg-accent px-3 py-2 font-mono-spec text-[11px] font-medium uppercase text-accent-ink"
              >
                Upgrade
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
