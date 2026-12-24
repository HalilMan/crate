import { useEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../api/client';
import { QualityBadge } from '../components/QualityBadge';
import { mediaUrl, useConnectionStore } from '../state/connection';
import { useEnqueueDownloads } from '../state/downloadsUi';
import {
  loadOfflineShelfSnapshot,
  saveOfflineShelfSnapshot,
  type OfflineShelfSnapshot,
} from '../state/offlineShelfCache';
import {
  Badge,
  Button,
  Card,
  CoverImage,
  EmptyState,
  Icon,
  IconButton,
  SearchInput,
  Segmented,
  Skeleton,
} from '../ui';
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
  const pullCrossedRef = useRef(false);

  useEffect(() => {
    void loadOfflineShelfSnapshot().then((snap) => {
      if (snap) setOfflineSnap(snap);
    });
  }, []);

  const {
    data: albums = [],
    isFetching: albumsFetching,
    refetch: refetchAlbums,
  } = useQuery({
    queryKey: ['library', 'albums', 'recent'],
    queryFn: () => api.getAlbums({ sort: 'recent' }),
    enabled: isOnline && (sub === 'albums' || sub === 'artists'),
  });

  const {
    data: artists = [],
    isFetching: artistsFetching,
    refetch: refetchArtists,
  } = useQuery({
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
        (g) =>
          !q ||
          g.album_title.toLowerCase().includes(q) ||
          g.artist_name.toLowerCase().includes(q),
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
      <EmptyState
        icon="cloud_off"
        title="Library Needs Your PC Online"
        description="Open Library once while connected to your PC to cache your library offline, or switch to Search."
      />
    );
  }

  return (
    <div
      className="space-y-4"
      onTouchStart={(e) => {
        if (window.scrollY <= 2) {
          touchStartY.current = e.touches[0]?.clientY ?? null;
          pullCrossedRef.current = false;
        }
      }}
      onTouchMove={(e) => {
        if (touchStartY.current === null) return;
        const dy = (e.touches[0]?.clientY ?? 0) - touchStartY.current;
        if (dy > 0 && dy < 110) {
          setPullDist(dy);
          if (dy > 64 && !pullCrossedRef.current) {
            pullCrossedRef.current = true;
            hapticTap();
          } else if (dy <= 64 && pullCrossedRef.current) {
            pullCrossedRef.current = false;
          }
        }
      }}
      onTouchEnd={() => {
        if (pullDist > 64) handleRefresh();
        touchStartY.current = null;
        pullCrossedRef.current = false;
        setPullDist(0);
      }}
    >
      {pullDist > 18 && (
        <div className="pd-caption flex items-center justify-center gap-1.5 py-1 text-[var(--pd-ink-2)]">
          <Icon
            name="refresh"
            size={16}
            className={pullDist > 64 ? 'text-[var(--pd-accent)]' : ''}
          />
          <span>{pullDist > 64 ? 'Release to refresh' : 'Pull to refresh'}</span>
        </div>
      )}

      {/* Uniform locked 32px (sm) toolbar row */}
      <div className="flex items-center justify-between gap-2">
        <Segmented<MobileShelfSub>
          size="sm"
          value={sub}
          onChange={onChangeSub}
          options={[
            { value: 'albums', label: 'Albums' },
            { value: 'artists', label: 'Artists' },
            { value: 'wanted', label: 'Wanted' },
            { value: 'lab', label: 'Lab' },
          ]}
        />
        <IconButton
          icon="refresh"
          size="sm"
          variant="secondary"
          onClick={handleRefresh}
          label="Refresh"
          iconClassName={albumsFetching || artistsFetching ? 'animate-spin' : ''}
        />
      </div>

      <SearchInput
        size="md"
        value={filter}
        onValueChange={setFilter}
        placeholder={`Filter ${sub}…`}
      />

      {!isOnline && (
        <Card
          padding="sm"
          style={{
            backgroundColor: 'color-mix(in srgb, var(--pd-warn) 10%, var(--pd-surface-2))',
          }}
          className="flex items-center justify-between gap-2 px-3 py-2"
        >
          <Badge tone="warn" icon="cloud_off">
            Cached · PC Offline
          </Badge>
          <span className="pd-caption pd-tabular text-[var(--pd-ink-2)]">
            {effectiveAlbums.length} albums · {effectiveArtists.length} artists
          </span>
        </Card>
      )}

      {!isOnline && (sub === 'wanted' || sub === 'lab') ? (
        <Card padding="lg" className="pd-body-sm text-center text-[var(--pd-ink-2)]">
          Wanted &amp; Mastering require your PC online. Browse cached Albums &amp; Artists or
          use Search to queue offline.
        </Card>
      ) : (
        sub === 'albums' &&
        (albumsFetching && effectiveAlbums.length === 0 ? (
          <div className="grid grid-cols-2 gap-3">
            {Array.from({ length: 6 }).map((_, i) => (
              <div key={i} className="space-y-2">
                <Skeleton className="aspect-square w-full" radius="md" />
                <Skeleton className="h-3.5 w-3/4" radius="sm" />
                <Skeleton className="h-3 w-1/2" radius="sm" />
              </div>
            ))}
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-3">
            {filteredAlbums.slice(0, 120).map((alb) => {
              const total = alb.expected_tracks ?? 0;
              const pct =
                total > 0 ? Math.min(100, Math.round((alb.effective_owned_tracks / total) * 100)) : 100;
              const incomplete =
                !alb.artist_is_local_only && total > 0 && alb.effective_owned_tracks < total;
              return (
                <Card
                  key={alb.id}
                  radius="xl"
                  padding="none"
                  interactive={isOnline}
                  onClick={() => {
                    if (isOnline) onOpenLocalAlbum(alb.id);
                  }}
                  className="p-2 text-left"
                >
                  <div className="relative aspect-square">
                    <CoverImage
                      src={mediaUrl(`/api/v1/artwork/album/${alb.id}?size=320`)}
                      alt={alb.title}
                      radius="md"
                      className="h-full w-full"
                    />
                  </div>
                  <p className="pd-body-sm mt-2 truncate font-medium text-[var(--pd-ink-1)]">
                    {alb.title}
                  </p>
                  <p className="pd-caption truncate text-[var(--pd-ink-2)]">{alb.artist_name}</p>
                  {incomplete ? (
                    <div className="mt-1.5 flex items-center gap-2">
                      <div className="h-1 flex-1 overflow-hidden rounded-full bg-[var(--pd-surface-3)]">
                        <div
                          className="h-full rounded-full bg-[var(--pd-accent)] transition-[width] duration-200"
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                      <span className="pd-micro pd-tabular text-[var(--pd-ink-2)]">
                        {alb.effective_owned_tracks}/{total}
                      </span>
                    </div>
                  ) : (
                    <p className="pd-micro pd-tabular mt-1 text-[var(--pd-ink-3)]">
                      {alb.effective_owned_tracks}{' '}
                      {alb.effective_owned_tracks === 1 ? 'track' : 'tracks'}
                    </p>
                  )}
                </Card>
              );
            })}
          </div>
        ))
      )}

      {isOnline || (sub !== 'wanted' && sub !== 'lab')
        ? sub === 'artists' &&
          (artistsFetching && effectiveArtists.length === 0 ? (
            <div className="grid grid-cols-2 gap-3">
              {Array.from({ length: 6 }).map((_, i) => (
                <div key={i} className="space-y-2">
                  <Skeleton className="aspect-square w-full" radius="pill" />
                  <Skeleton className="h-3.5 w-3/4" radius="sm" />
                  <Skeleton className="h-3 w-1/2" radius="sm" />
                </div>
              ))}
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-3">
              {filteredArtists.map((ar) => (
                <Card
                  key={ar.id}
                  radius="xl"
                  padding="none"
                  interactive={isOnline}
                  onClick={() => {
                    if (isOnline) onOpenLocalArtist(ar.id);
                  }}
                  className="p-2 text-left"
                >
                  <CoverImage
                    src={mediaUrl(`/api/v1/artwork/artist/${ar.id}?size=320`)}
                    alt={ar.display_name}
                    radius="pill"
                    fallbackIconName="person"
                    className="aspect-square w-full"
                  />
                  <p className="pd-body-sm mt-2 truncate font-medium text-[var(--pd-ink-1)]">
                    {ar.display_name}
                  </p>
                  <p className="pd-caption pd-tabular text-[var(--pd-ink-2)]">
                    {ar.album_count} releases · {ar.track_count} tracks
                  </p>
                </Card>
              ))}
            </div>
          ))
        : null}

      {isOnline && sub === 'wanted' && (
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <span className="pd-caption pd-tabular text-[var(--pd-ink-2)]">
              {missing?.total_missing_tracks ?? 0} missing tracks
            </span>
            <Button
              variant="secondary"
              size="sm"
              icon="refresh"
              loading={scanMissingMut.isPending}
              onClick={() => scanMissingMut.mutate()}
            >
              Scan Now
            </Button>
          </div>
          {filteredGroups.map((g) => (
            <Card
              key={g.catalog_album_id}
              padding="sm"
              className="flex items-center justify-between gap-3"
            >
              <div className="flex min-w-0 flex-1 items-center gap-3">
                <CoverImage
                  src={g.cover_url}
                  alt={g.album_title}
                  radius="sm"
                  className="h-12 w-12 shrink-0"
                />
                <div className="min-w-0">
                  <p className="pd-body-md truncate font-medium text-[var(--pd-ink-1)]">
                    {g.album_title}
                  </p>
                  <p className="pd-caption pd-tabular truncate text-[var(--pd-ink-2)]">
                    {g.artist_name} · {g.tracks.length} missing
                  </p>
                </div>
              </div>
              <Button
                variant="secondary"
                size="sm"
                icon="download"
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
              >
                Grab
              </Button>
            </Card>
          ))}
        </div>
      )}

      {isOnline && sub === 'lab' && (
        <div className="space-y-2.5">
          <p className="pd-caption pd-tabular text-[var(--pd-ink-2)]">
            {filteredMp3.length} upgradeable MP3s · {audit?.verified_hires_count ?? 0} verified
            masters
          </p>
          {filteredMp3.slice(0, 60).map((t) => (
            <Card
              key={t.id}
              padding="sm"
              className="flex items-center justify-between gap-2.5"
            >
              <button
                type="button"
                onClick={async () => {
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
                <p className="pd-body-sm truncate font-medium text-[var(--pd-ink-1)]">{t.title}</p>
                <p className="pd-caption truncate text-[var(--pd-ink-2)]">
                  {t.artist_name} · {t.album_title}
                </p>
              </button>
              <QualityBadge tier="lossy_upgradeable" codec={t.codec} />
              <Button
                variant="secondary"
                size="sm"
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
              >
                Upgrade
              </Button>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
