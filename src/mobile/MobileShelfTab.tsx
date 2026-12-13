import { useEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CloudOff, Disc3, Download, Loader2, RefreshCw, Search } from 'lucide-react';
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
      <div className="rounded-2xl border border-[#f3efe6]/[0.08] bg-[#151412] p-6 text-center space-y-2">
        <CloudOff className="mx-auto h-7 w-7 text-[#a8a095]" />
        <p className="text-[15px] font-medium text-[#f3efe6]">Shelf Needs Your PC Online</p>
        <p className="text-[13px] text-[#a8a095]">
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
        <div className="flex items-center justify-center gap-1.5 py-1 font-mono-spec text-[11px] uppercase text-[#a8a095]">
          <RefreshCw className={`h-3.5 w-3.5 ${pullDist > 64 ? 'text-[#e8482c]' : ''}`} />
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
          className="crate-press flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-[#f3efe6]/[0.08] bg-[#151412] text-[#a8a095]"
          aria-label="Refresh"
        >
          <RefreshCw
            className={`h-4 w-4 ${albumsFetching || artistsFetching ? 'animate-spin text-[#e8482c]' : ''}`}
          />
        </button>
      </div>

      <div className="flex items-center gap-2 rounded-2xl border border-[#f3efe6]/[0.08] bg-[#151412] px-3.5 py-2">
        <Search className="h-4 w-4 shrink-0 text-[#6e675e]" />
        <input
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          placeholder={`Filter ${sub}…`}
          className="min-w-0 flex-1 bg-transparent text-[14px] text-[#f3efe6] placeholder:text-[#6e675e] focus:outline-none"
        />
      </div>

      {!isOnline && (
        <div className="flex items-center justify-between gap-2 rounded-xl border border-[#d4a853]/30 bg-[#d4a853]/10 px-3 py-2">
          <span className="inline-flex items-center gap-1.5 font-mono-spec text-[11px] uppercase text-[#d4a853]">
            <CloudOff className="h-3.5 w-3.5" /> Cached · PC Offline
          </span>
          <span className="font-mono-spec text-[10.5px] text-[#a8a095]">
            {effectiveAlbums.length} ALBUMS · {effectiveArtists.length} ARTISTS
          </span>
        </div>
      )}

      {!isOnline && (sub === 'wanted' || sub === 'lab') ? (
        <div className="rounded-2xl border border-[#f3efe6]/[0.08] bg-[#151412] p-6 text-center text-[13px] text-[#a8a095]">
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
                className="crate-press rounded-2xl border border-[#f3efe6]/[0.08] bg-[#151412] p-2 text-left disabled:opacity-90"
              >
                <div className="relative aspect-square overflow-hidden rounded-xl bg-[#1b1917]">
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
                  <span className="absolute right-1.5 bottom-1.5 rounded bg-[#0e0d0c]/85 px-1.5 py-0.5 font-mono-spec text-[10.5px] text-[#5ea87a]">
                    {alb.quality_summary}
                  </span>
                </div>
                <p className="mt-2 truncate text-[13.5px] font-medium text-[#f3efe6]">{alb.title}</p>
                <p className="truncate text-[12px] text-[#a8a095]">{alb.artist_name}</p>
                <div className="mt-1.5 flex items-center gap-2">
                  <div className="h-1 flex-1 overflow-hidden rounded-full bg-[#f3efe6]/[0.06]">
                    <div
                      className={`h-full rounded-full ${incomplete ? 'bg-[#e8482c]' : 'bg-[#5ea87a]'}`}
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                  <span className="font-mono-spec text-[10.5px] text-[#a8a095]">
                    {alb.effective_owned_tracks}
                    {total > 0 ? `/${total}` : ''}
                  </span>
                </div>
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
              className="crate-press rounded-2xl border border-[#f3efe6]/[0.08] bg-[#151412] p-2 text-left disabled:opacity-90"
            >
              <div className="aspect-square overflow-hidden rounded-xl bg-[#1b1917]">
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
              <p className="mt-2 truncate text-[13.5px] font-medium text-[#f3efe6]">{ar.display_name}</p>
              <p className="font-mono-spec text-[11px] text-[#a8a095]">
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
            <span className="font-mono-spec text-[11.5px] uppercase text-[#a8a095]">
              {missing?.total_missing_tracks ?? 0} missing tracks
            </span>
            <button
              type="button"
              disabled={scanMissingMut.isPending}
              onClick={() => {
                hapticTap();
                scanMissingMut.mutate();
              }}
              className="crate-press inline-flex items-center gap-1.5 rounded-xl border border-[#f3efe6]/[0.08] bg-[#151412] px-3 py-1.5 font-mono-spec text-[11px] uppercase text-[#f3efe6]"
            >
              {scanMissingMut.isPending ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin text-[#e8482c]" />
              ) : (
                <RefreshCw className="h-3.5 w-3.5" />
              )}
              Scan Now
            </button>
          </div>
          {filteredGroups.map((g) => (
            <div
              key={g.catalog_album_id}
              className="flex items-center justify-between gap-3 rounded-2xl border border-[#f3efe6]/[0.08] bg-[#151412] p-3"
            >
              <div className="flex min-w-0 flex-1 items-center gap-3">
                <div className="h-12 w-12 shrink-0 overflow-hidden rounded-xl bg-[#1b1917]">
                  {g.cover_url ? (
                    <img src={g.cover_url} alt={g.album_title} className="h-full w-full object-cover" />
                  ) : (
                    <div className="flex h-full w-full items-center justify-center text-[#6e675e]">
                      <Disc3 className="h-5 w-5" />
                    </div>
                  )}
                </div>
                <div className="min-w-0">
                  <p className="truncate text-[14px] font-medium text-[#f3efe6]">{g.album_title}</p>
                  <p className="truncate text-[12px] text-[#a8a095]">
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
                className="crate-press inline-flex shrink-0 items-center gap-1 rounded-xl bg-[#e8482c] px-3 py-2 font-mono-spec text-[11px] font-medium uppercase text-[#f3efe6]"
              >
                <Download className="h-3.5 w-3.5" /> Grab
              </button>
            </div>
          ))}
        </div>
      )}

      {isOnline && sub === 'lab' && (
        <div className="space-y-2.5">
          <p className="font-mono-spec text-[11.5px] uppercase text-[#a8a095]">
            {filteredMp3.length} upgradeable MP3s · {audit?.verified_hires_count ?? 0} verified masters
          </p>
          {filteredMp3.slice(0, 60).map((t) => (
            <div
              key={t.id}
              className="flex items-center justify-between gap-2.5 rounded-2xl border border-[#f3efe6]/[0.08] bg-[#151412] p-3"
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
                <p className="truncate text-[13.5px] font-medium text-[#f3efe6]">{t.title}</p>
                <p className="truncate text-[12px] text-[#a8a095]">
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
                className="crate-press shrink-0 rounded-xl bg-[#e8482c] px-3 py-2 font-mono-spec text-[11px] font-medium uppercase text-[#f3efe6]"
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
