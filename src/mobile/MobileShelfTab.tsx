import { useEffect, useMemo, useState, type RefObject } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../api/client';
import type { LocalAlbumSummary, LocalArtist } from '../api/types';
import { mediaUrl, useConnectionStore } from '../state/connection';
import { useEnqueueDownloads } from '../state/downloadsUi';
import {
  loadOfflineShelfSnapshot,
  saveOfflineShelfSnapshot,
  type OfflineShelfSnapshot,
} from '../state/offlineShelfCache';
import { useUiPrefsStore } from '../state/uiPrefs';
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
import { hapticMedium } from './mobileNative';
import { MobileSheet } from './MobileSheet';
import type { MobileCertPayload } from './MobileSheets';
import { usePullToRefresh } from './usePullToRefresh';

export type MobileShelfSub = 'albums' | 'artists' | 'wanted' | 'lab';

type AlbumSort = 'recent' | 'title' | 'artist' | 'year';
type AlbumFilter = 'all' | 'incomplete' | 'complete' | 'lossy' | 'hires';
type ArtistSort = 'name' | 'albums' | 'tracks';
type ArtistFilter = 'all' | 'following' | 'unfollowed';
type WantedSort = 'fewest' | 'most' | 'title';
type LabSort = 'artist' | 'title' | 'bitrate';

const EMPTY_ALBUMS: LocalAlbumSummary[] = [];
const EMPTY_ARTISTS: LocalArtist[] = [];

function FilterChip({
  active,
  label,
  onClick,
}: {
  active: boolean;
  label: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      style={{
        borderRadius: 'var(--r-pill)',
        backgroundColor: active ? 'var(--pd-accent-soft)' : 'var(--pd-surface-1)',
        border: active
          ? '1px solid color-mix(in srgb, var(--pd-accent) 40%, transparent)'
          : '1px solid var(--pd-hairline)',
        color: active ? 'var(--pd-accent)' : 'var(--pd-ink-2)',
      }}
      className={`pd-press pd-body-sm inline-flex min-h-[44px] items-center whitespace-nowrap px-3.5 cursor-pointer transition-colors ${
        active ? 'font-semibold' : 'font-medium hover:text-[var(--pd-ink-1)]'
      }`}
    >
      {label}
    </button>
  );
}

export function MobileShelfTab({
  scrollRef,
  sub,
  onChangeSub,
  onOpenLocalAlbum,
  onOpenLocalArtist,
  onOpenCert,
}: {
  scrollRef?: RefObject<HTMLElement | null>;
  sub: MobileShelfSub;
  onChangeSub: (sub: MobileShelfSub) => void;
  onOpenLocalAlbum: (id: number) => void;
  onOpenLocalArtist: (id: number) => void;
  onOpenCert: (cert: MobileCertPayload) => void;
}) {
  const qc = useQueryClient();
  const isOnline = useConnectionStore((s) => s.pcStatus === 'online');
  const studioTelemetry = useUiPrefsStore((s) => s.studioTelemetry);
  const libraryLayout = useUiPrefsStore((s) => s.libraryLayout);
  const setLibraryLayout = useUiPrefsStore((s) => s.setLibraryLayout);
  const enqueueMut = useEnqueueDownloads();

  const [filter, setFilter] = useState('');
  const [filterSheetOpen, setFilterSheetOpen] = useState(false);
  const [albumSort, setAlbumSort] = useState<AlbumSort>('recent');
  const [albumFilter, setAlbumFilter] = useState<AlbumFilter>('all');
  const [artistSort, setArtistSort] = useState<ArtistSort>('name');
  const [artistFilter, setArtistFilter] = useState<ArtistFilter>('all');
  const [wantedSort, setWantedSort] = useState<WantedSort>('fewest');
  const [labSort, setLabSort] = useState<LabSort>('artist');
  const [offlineSnap, setOfflineSnap] = useState<OfflineShelfSnapshot | null>(null);

  useEffect(() => {
    void loadOfflineShelfSnapshot().then((snap) => {
      if (snap) setOfflineSnap(snap);
    });
  }, []);

  const {
    data: albumsData,
    isFetching: albumsFetching,
    refetch: refetchAlbums,
  } = useQuery({
    queryKey: ['library', 'albums', 'recent'],
    queryFn: () => api.getAlbums({ sort: 'recent' }),
    enabled: isOnline && (sub === 'albums' || sub === 'artists'),
  });

  const {
    data: artistsData,
    isFetching: artistsFetching,
    refetch: refetchArtists,
  } = useQuery({
    queryKey: ['library', 'artists', 'all'],
    queryFn: () => api.getArtists(),
    enabled: isOnline && (sub === 'artists' || sub === 'albums'),
  });

  const albums = albumsData ?? EMPTY_ALBUMS;
  const artists = artistsData ?? EMPTY_ARTISTS;

  useEffect(() => {
    if (!isOnline) return;
    if (!albumsData?.length && !artistsData?.length) return;
    const next: OfflineShelfSnapshot = {
      updatedAt: Date.now(),
      albums: albumsData ?? EMPTY_ALBUMS,
      artists: artistsData ?? EMPTY_ARTISTS,
    };
    setOfflineSnap(next);
    void saveOfflineShelfSnapshot(next);
  }, [isOnline, albumsData, artistsData]);

  const { data: missing } = useQuery({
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
    if (sub === 'albums') return refetchAlbums();
    if (sub === 'artists') return refetchArtists();
    if (sub === 'wanted') return scanMissingMut.mutateAsync();
    return refetchAudit();
  };

  const ptr = usePullToRefresh(scrollRef, handleRefresh);

  const effectiveAlbums = isOnline ? albums : (offlineSnap?.albums ?? []);
  const effectiveArtists = isOnline ? artists : (offlineSnap?.artists ?? []);

  const q = filter.trim().toLowerCase();

  const filteredAlbums = useMemo(() => {
    const base = effectiveAlbums.filter((a) => {
      if (
        q &&
        !(a.title ?? '').toLowerCase().includes(q) &&
        !(a.artist_name ?? '').toLowerCase().includes(q)
      ) {
        return false;
      }
      const total = a.expected_tracks ?? 0;
      const incomplete = !a.artist_is_local_only && total > 0 && a.effective_owned_tracks < total;
      if (albumFilter === 'incomplete') return incomplete;
      if (albumFilter === 'complete') return !incomplete;
      if (albumFilter === 'lossy') return (a.mp3_count ?? 0) > 0;
      if (albumFilter === 'hires') return (a.hires_count ?? 0) > 0;
      return true;
    });

    if (albumSort === 'recent') return base;
    const sorted = [...base];
    sorted.sort((a, b) => {
      if (albumSort === 'title') {
        return (a.title ?? '').localeCompare(b.title ?? '', undefined, { sensitivity: 'base' });
      }
      if (albumSort === 'artist') {
        const cmp = (a.artist_name ?? '').localeCompare(b.artist_name ?? '', undefined, {
          sensitivity: 'base',
        });
        if (cmp !== 0) return cmp;
        return (a.title ?? '').localeCompare(b.title ?? '', undefined, { sensitivity: 'base' });
      }
      const ya = a.release_year ?? 0;
      const yb = b.release_year ?? 0;
      if (yb !== ya) return yb - ya;
      return (a.title ?? '').localeCompare(b.title ?? '', undefined, { sensitivity: 'base' });
    });
    return sorted;
  }, [effectiveAlbums, q, albumFilter, albumSort]);

  const filteredArtists = useMemo(() => {
    const base = effectiveArtists.filter((a) => {
      if (q && !(a.display_name ?? '').toLowerCase().includes(q)) return false;
      if (artistFilter === 'following') return Boolean(a.track_discography);
      if (artistFilter === 'unfollowed') return !a.track_discography;
      return true;
    });

    const sorted = [...base];
    sorted.sort((a, b) => {
      if (artistSort === 'albums') {
        if (b.album_count !== a.album_count) return b.album_count - a.album_count;
      } else if (artistSort === 'tracks') {
        if (b.track_count !== a.track_count) return b.track_count - a.track_count;
      }
      return (a.display_name ?? '').localeCompare(b.display_name ?? '', undefined, {
        sensitivity: 'base',
      });
    });
    return sorted;
  }, [effectiveArtists, q, artistFilter, artistSort]);

  const filteredGroups = useMemo(() => {
    const base = (missing?.groups ?? []).filter(
      (g) =>
        !q ||
        (g.album_title ?? '').toLowerCase().includes(q) ||
        (g.artist_name ?? '').toLowerCase().includes(q),
    );
    const sorted = [...base];
    sorted.sort((a, b) => {
      if (wantedSort === 'fewest') return a.tracks.length - b.tracks.length;
      if (wantedSort === 'most') return b.tracks.length - a.tracks.length;
      return (a.album_title ?? '').localeCompare(b.album_title ?? '', undefined, {
        sensitivity: 'base',
      });
    });
    return sorted;
  }, [missing, q, wantedSort]);

  const filteredMp3 = useMemo(() => {
    const base = (audit?.lossy_tracks ?? audit?.mp3_tracks ?? []).filter(
      (t) =>
        !q ||
        (t.title ?? '').toLowerCase().includes(q) ||
        (t.artist_name ?? '').toLowerCase().includes(q) ||
        (t.album_title ?? '').toLowerCase().includes(q),
    );
    const sorted = [...base];
    sorted.sort((a, b) => {
      if (labSort === 'title') {
        return (a.title ?? '').localeCompare(b.title ?? '', undefined, { sensitivity: 'base' });
      }
      if (labSort === 'bitrate') {
        return (a.bitrate_kbps ?? 9999) - (b.bitrate_kbps ?? 9999);
      }
      const cmp = (a.artist_name ?? '').localeCompare(b.artist_name ?? '', undefined, {
        sensitivity: 'base',
      });
      if (cmp !== 0) return cmp;
      return (a.title ?? '').localeCompare(b.title ?? '', undefined, { sensitivity: 'base' });
    });
    return sorted;
  }, [audit, q, labSort]);

  const hasActiveFilter =
    (sub === 'albums' && (albumSort !== 'recent' || albumFilter !== 'all')) ||
    (sub === 'artists' && (artistSort !== 'name' || artistFilter !== 'all')) ||
    (sub === 'wanted' && wantedSort !== 'fewest') ||
    (sub === 'lab' && labSort !== 'artist');

  const resetCurrentFilters = () => {
    if (sub === 'albums') {
      setAlbumSort('recent');
      setAlbumFilter('all');
    } else if (sub === 'artists') {
      setArtistSort('name');
      setArtistFilter('all');
    } else if (sub === 'wanted') {
      setWantedSort('fewest');
    } else {
      setLabSort('artist');
    }
  };

  if (!isOnline && !offlineSnap) {
    return (
      <EmptyState
        icon="cloud_off"
        title="Library Needs Your PC Online"
        description="Open Library once while connected to your PC to cache your library offline, or switch to Search."
      />
    );
  }

  const filterPlaceholder = sub === 'lab' ? 'Filter quality…' : `Filter ${sub}…`;
  const supportsLayoutToggle = sub === 'albums' || sub === 'artists';

  return (
    <div {...ptr.handlers} className="space-y-5">
      {ptr.pullDist > 16 && (
        <div className="pd-caption flex items-center justify-center gap-1.5 py-1 text-[var(--pd-ink-2)]">
          <Icon
            name="refresh"
            size={18}
            className={ptr.ready ? 'text-[var(--pd-accent)]' : ''}
          />
          <span>{ptr.ready ? 'Release to refresh' : 'Pull to refresh'}</span>
        </div>
      )}

      {/* Uniform 44px controls — all 4 tabs fit inside 360px with zero scroll or truncation */}
      <div className="space-y-2.5">
        <Segmented<MobileShelfSub>
          size="lg"
          fullWidth
          value={sub}
          onChange={onChangeSub}
          options={[
            { value: 'albums', label: 'Albums' },
            { value: 'artists', label: 'Artists' },
            { value: 'wanted', label: 'Wanted' },
            { value: 'lab', label: 'Quality' },
          ]}
        />

        <div className="flex w-full min-w-0 items-center gap-2">
          <SearchInput
            size="lg"
            value={filter}
            onValueChange={setFilter}
            placeholder={filterPlaceholder}
            wrapperClassName="min-w-0 flex-1"
          />
          <div
            style={{
              height: 'var(--pd-h-lg)',
              borderRadius: 'var(--r-pill)',
              backgroundColor: 'var(--pd-surface-2)',
              border: '1px solid var(--pd-hairline-strong)',
            }}
            className="inline-flex shrink-0 items-center overflow-hidden"
          >
            <button
              type="button"
              aria-label="Sort and filter"
              aria-pressed={hasActiveFilter}
              onClick={() => setFilterSheetOpen(true)}
              style={{
                backgroundColor: hasActiveFilter ? 'var(--pd-accent-soft)' : 'transparent',
                color: hasActiveFilter ? 'var(--pd-accent)' : 'var(--pd-ink-2)',
              }}
              className="pd-press inline-flex h-full w-11 items-center justify-center transition-colors hover:text-[var(--pd-ink-1)]"
            >
              <Icon name="tune" size={20} filled={hasActiveFilter} />
            </button>
            <span aria-hidden="true" className="h-5 w-px shrink-0 bg-[var(--pd-hairline-strong)]" />
            {supportsLayoutToggle ? (
              <button
                type="button"
                aria-label={libraryLayout === 'grid' ? 'Switch to list view' : 'Switch to grid view'}
                aria-pressed={libraryLayout === 'list'}
                onClick={() => setLibraryLayout(libraryLayout === 'grid' ? 'list' : 'grid')}
                className="pd-press inline-flex h-full w-11 items-center justify-center text-[var(--pd-ink-2)] transition-colors hover:text-[var(--pd-ink-1)]"
              >
                <Icon
                  name={libraryLayout === 'grid' ? 'view_list' : 'grid_view'}
                  size={20}
                />
              </button>
            ) : (
              <button
                type="button"
                aria-label={sub === 'wanted' ? 'Scan wanted tracks' : 'Refresh library'}
                disabled={sub === 'wanted' && scanMissingMut.isPending}
                onClick={() => void handleRefresh()}
                className="pd-press inline-flex h-full w-11 items-center justify-center text-[var(--pd-ink-2)] transition-colors hover:text-[var(--pd-ink-1)] disabled:opacity-50"
              >
                <Icon
                  name="refresh"
                  size={20}
                  className={
                    albumsFetching || artistsFetching || scanMissingMut.isPending
                      ? 'animate-spin'
                      : ''
                  }
                />
              </button>
            )}
          </div>
        </div>
      </div>

      {!isOnline && (
        <Card
          padding="sm"
          style={{
            backgroundColor: 'color-mix(in srgb, var(--pd-warn) 10%, var(--pd-surface-2))',
          }}
          className="flex items-center justify-between gap-2 px-3.5 py-2.5"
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
        <Card radius="lg" padding="lg" className="pd-body-sm text-center text-[var(--pd-ink-2)]">
          Wanted &amp; Mastering require your PC online. Browse cached Albums &amp; Artists or use
          Search to queue offline.
        </Card>
      ) : (
        sub === 'albums' &&
        (albumsFetching && effectiveAlbums.length === 0 ? (
          <div className="grid grid-cols-2 gap-x-3 gap-y-4">
            {Array.from({ length: 6 }).map((_, i) => (
              <div key={i} className="space-y-2">
                <Skeleton className="aspect-square w-full" radius="md" />
                <Skeleton className="h-3.5 w-3/4" radius="sm" />
                <Skeleton className="h-3 w-1/2" radius="sm" />
              </div>
            ))}
          </div>
        ) : filteredAlbums.length === 0 ? (
          <EmptyState
            icon="album"
            title="No albums found"
            description={
              q || albumFilter !== 'all'
                ? 'Try clearing your search or filter.'
                : 'Your library albums will appear here.'
            }
          />
        ) : libraryLayout === 'list' ? (
          <div className="divide-y divide-[var(--pd-hairline)]">
            {filteredAlbums.slice(0, 120).map((alb) => {
              const total = alb.expected_tracks ?? 0;
              const incomplete =
                !alb.artist_is_local_only && total > 0 && alb.effective_owned_tracks < total;
              return (
                <button
                  key={alb.id}
                  type="button"
                  disabled={!isOnline}
                  onClick={() => {
                    if (isOnline) onOpenLocalAlbum(alb.id);
                  }}
                  className="pd-press flex min-h-[60px] w-full items-center gap-3 py-2.5 text-left disabled:opacity-90"
                >
                  <CoverImage
                    src={mediaUrl(`/api/v1/artwork/album/${alb.id}?size=160`)}
                    alt={alb.title}
                    radius="sm"
                    className="h-12 w-12 shrink-0"
                  />
                  <div className="min-w-0 flex-1">
                    <p className="pd-body-md truncate font-medium text-[var(--pd-ink-1)]">
                      {alb.title}
                    </p>
                    <p className="pd-caption pd-tabular truncate text-[var(--pd-ink-2)]">
                      {[alb.artist_name, alb.release_year ? String(alb.release_year) : null]
                        .filter(Boolean)
                        .join(' · ')}
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    {incomplete ? (
                      <Badge tone="accent">
                        {alb.effective_owned_tracks}/{total}
                      </Badge>
                    ) : (
                      <span className="pd-micro pd-tabular text-[var(--pd-ink-3)]">
                        {alb.effective_owned_tracks}t
                      </span>
                    )}
                    <Icon name="chevron_right" size={18} className="text-[var(--pd-ink-3)]" />
                  </div>
                </button>
              );
            })}
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-x-3 gap-y-4">
            {filteredAlbums.slice(0, 120).map((alb) => {
              const total = alb.expected_tracks ?? 0;
              const pct =
                total > 0
                  ? Math.min(100, Math.round((alb.effective_owned_tracks / total) * 100))
                  : 100;
              const incomplete =
                !alb.artist_is_local_only && total > 0 && alb.effective_owned_tracks < total;
              return (
                <button
                  key={alb.id}
                  type="button"
                  disabled={!isOnline}
                  onClick={() => {
                    if (isOnline) onOpenLocalAlbum(alb.id);
                  }}
                  className="pd-press min-w-0 text-left disabled:opacity-90"
                >
                  <CoverImage
                    src={mediaUrl(`/api/v1/artwork/album/${alb.id}?size=320`)}
                    alt={alb.title}
                    radius="md"
                    className="aspect-square w-full"
                  />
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
                    <p className="pd-micro pd-tabular mt-0.5 text-[var(--pd-ink-3)]">
                      {alb.effective_owned_tracks}{' '}
                      {alb.effective_owned_tracks === 1 ? 'track' : 'tracks'}
                    </p>
                  )}
                </button>
              );
            })}
          </div>
        ))
      )}

      {isOnline || (sub !== 'wanted' && sub !== 'lab')
        ? sub === 'artists' &&
          (artistsFetching && effectiveArtists.length === 0 ? (
            <div className="grid grid-cols-2 gap-x-4 gap-y-5">
              {Array.from({ length: 6 }).map((_, i) => (
                <div key={i} className="flex flex-col items-center space-y-2">
                  <Skeleton className="aspect-square w-full rounded-full" radius="pill" />
                  <Skeleton className="h-3.5 w-3/4" radius="sm" />
                  <Skeleton className="h-3 w-1/2" radius="sm" />
                </div>
              ))}
            </div>
          ) : filteredArtists.length === 0 ? (
            <EmptyState
              icon="person"
              title="No artists found"
              description={
                q || artistFilter !== 'all'
                  ? 'Try clearing your search or filter.'
                  : 'Your library artists will appear here.'
              }
            />
          ) : libraryLayout === 'list' ? (
            <div className="divide-y divide-[var(--pd-hairline)]">
              {filteredArtists.map((ar) => (
                <button
                  key={ar.id}
                  type="button"
                  disabled={!isOnline}
                  onClick={() => {
                    if (isOnline) onOpenLocalArtist(ar.id);
                  }}
                  className="pd-press flex min-h-[60px] w-full items-center gap-3 py-2.5 text-left disabled:opacity-90"
                >
                  <CoverImage
                    src={mediaUrl(`/api/v1/artwork/artist/${ar.id}?size=160`)}
                    alt={ar.display_name}
                    radius="pill"
                    fallbackIconName="person"
                    className="aspect-square h-12 w-12 shrink-0 rounded-full overflow-hidden"
                  />
                  <div className="min-w-0 flex-1">
                    <p className="pd-body-md truncate font-medium text-[var(--pd-ink-1)]">
                      {ar.display_name}
                    </p>
                    <p className="pd-caption pd-tabular truncate text-[var(--pd-ink-2)]">
                      {ar.album_count} releases · {ar.track_count} tracks
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    {ar.track_discography && (
                      <Icon name="favorite" size={16} filled className="text-[var(--pd-accent)]" />
                    )}
                    <Icon name="chevron_right" size={18} className="text-[var(--pd-ink-3)]" />
                  </div>
                </button>
              ))}
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-x-4 gap-y-5">
              {filteredArtists.map((ar) => (
                <button
                  key={ar.id}
                  type="button"
                  disabled={!isOnline}
                  onClick={() => {
                    if (isOnline) onOpenLocalArtist(ar.id);
                  }}
                  className="pd-press flex min-w-0 flex-col items-center text-center disabled:opacity-90"
                >
                  <CoverImage
                    src={mediaUrl(`/api/v1/artwork/artist/${ar.id}?size=320`)}
                    alt={ar.display_name}
                    radius="pill"
                    fallbackIconName="person"
                    className="aspect-square w-full rounded-full overflow-hidden"
                  />
                  <p className="pd-body-sm mt-2 w-full truncate font-medium text-[var(--pd-ink-1)]">
                    {ar.display_name}
                  </p>
                  <p className="pd-caption pd-tabular w-full truncate text-[var(--pd-ink-2)]">
                    {ar.album_count} releases · {ar.track_count} tracks
                  </p>
                </button>
              ))}
            </div>
          ))
        : null}

      {isOnline && sub === 'wanted' && (
        <div className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <span className="pd-caption pd-tabular text-[var(--pd-ink-2)]">
              {missing?.total_missing_tracks ?? 0} missing tracks
            </span>
          </div>
          {filteredGroups.length === 0 ? (
            <EmptyState
              icon="check_circle"
              title="Nothing wanted"
              description="All tracked releases are complete."
            />
          ) : (
            <div className="divide-y divide-[var(--pd-hairline)]">
              {filteredGroups.map((g) => (
                <div
                  key={g.catalog_album_id}
                  className="flex min-h-[60px] items-center justify-between gap-3 py-2.5"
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
                  <IconButton
                    icon="download"
                    size="lg"
                    variant="secondary"
                    pill
                    label={`Grab ${g.album_title}`}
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
                  />
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {isOnline && sub === 'lab' && (
        <div className="space-y-3">
          <p className="pd-caption pd-tabular text-[var(--pd-ink-2)]">
            {filteredMp3.length} upgradeable tracks · {audit?.verified_hires_count ?? 0} verified
            masters
          </p>
          {filteredMp3.length === 0 ? (
            <EmptyState
              icon="verified"
              title="All tracks lossless"
              description="No lossy MP3 tracks left to upgrade."
            />
          ) : (
            <div className="divide-y divide-[var(--pd-hairline)]">
              {filteredMp3.slice(0, 60).map((t) => (
                <div
                  key={t.id}
                  className="flex min-h-[56px] items-center justify-between gap-2.5 py-2.5"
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
                    <p className="pd-body-sm truncate font-medium text-[var(--pd-ink-1)]">
                      {t.title}
                    </p>
                    <p className="pd-caption truncate text-[var(--pd-ink-2)]">
                      {t.artist_name} · {t.album_title}
                    </p>
                    {studioTelemetry && t.codec && (
                      <p className="pd-micro pd-tabular text-[var(--pd-warn)]">
                        {t.codec.toUpperCase()}
                        {t.bitrate_kbps ? ` · ${t.bitrate_kbps} kbps` : ''}
                      </p>
                    )}
                  </button>
                  <IconButton
                    icon="upgrade"
                    size="lg"
                    variant="ghost"
                    pill
                    label={`Upgrade ${t.title} to lossless`}
                    style={{
                      backgroundColor: 'var(--pd-accent-soft)',
                      color: 'var(--pd-accent)',
                    }}
                    className="shrink-0 hover:brightness-110"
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
                  />
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Clean Mobile Sort & Filter Sheet */}
      <MobileSheet
        open={filterSheetOpen}
        onClose={() => setFilterSheetOpen(false)}
        title="Sort & Filter"
        subtitle={
          sub === 'albums'
            ? 'Library Albums'
            : sub === 'artists'
              ? 'Library Artists'
              : sub === 'wanted'
                ? 'Wanted Releases'
                : 'Audio Quality'
        }
      >
        <div className="space-y-5">
          {sub === 'albums' && (
            <>
              <div className="space-y-2">
                <p className="pd-caption font-semibold text-[var(--pd-ink-2)]">Sort By</p>
                <div className="flex flex-wrap gap-2">
                  {(
                    [
                      { value: 'recent', label: 'Recently Added' },
                      { value: 'title', label: 'Title (A–Z)' },
                      { value: 'artist', label: 'Artist (A–Z)' },
                      { value: 'year', label: 'Newest Release' },
                    ] as const
                  ).map((opt) => (
                    <FilterChip
                      key={opt.value}
                      active={albumSort === opt.value}
                      label={opt.label}
                      onClick={() => setAlbumSort(opt.value)}
                    />
                  ))}
                </div>
              </div>

              <div className="space-y-2">
                <p className="pd-caption font-semibold text-[var(--pd-ink-2)]">Filter</p>
                <div className="flex flex-wrap gap-2">
                  {(
                    [
                      { value: 'all', label: 'All Albums' },
                      { value: 'incomplete', label: 'Incomplete' },
                      { value: 'complete', label: 'Complete' },
                      { value: 'lossy', label: 'Has MP3' },
                      { value: 'hires', label: 'Hi-Res' },
                    ] as const
                  ).map((opt) => (
                    <FilterChip
                      key={opt.value}
                      active={albumFilter === opt.value}
                      label={opt.label}
                      onClick={() => setAlbumFilter(opt.value)}
                    />
                  ))}
                </div>
              </div>
            </>
          )}

          {sub === 'artists' && (
            <>
              <div className="space-y-2">
                <p className="pd-caption font-semibold text-[var(--pd-ink-2)]">Sort By</p>
                <div className="flex flex-wrap gap-2">
                  {(
                    [
                      { value: 'name', label: 'Name (A–Z)' },
                      { value: 'albums', label: 'Most Releases' },
                      { value: 'tracks', label: 'Most Tracks' },
                    ] as const
                  ).map((opt) => (
                    <FilterChip
                      key={opt.value}
                      active={artistSort === opt.value}
                      label={opt.label}
                      onClick={() => setArtistSort(opt.value)}
                    />
                  ))}
                </div>
              </div>

              <div className="space-y-2">
                <p className="pd-caption font-semibold text-[var(--pd-ink-2)]">Filter</p>
                <div className="flex flex-wrap gap-2">
                  {(
                    [
                      { value: 'all', label: 'All Artists' },
                      { value: 'following', label: 'Following' },
                      { value: 'unfollowed', label: 'Not Following' },
                    ] as const
                  ).map((opt) => (
                    <FilterChip
                      key={opt.value}
                      active={artistFilter === opt.value}
                      label={opt.label}
                      onClick={() => setArtistFilter(opt.value)}
                    />
                  ))}
                </div>
              </div>
            </>
          )}

          {sub === 'wanted' && (
            <div className="space-y-2">
              <p className="pd-caption font-semibold text-[var(--pd-ink-2)]">Sort By</p>
              <div className="flex flex-wrap gap-2">
                {(
                  [
                    { value: 'fewest', label: 'Fewest Missing' },
                    { value: 'most', label: 'Most Missing' },
                    { value: 'title', label: 'Album (A–Z)' },
                  ] as const
                ).map((opt) => (
                  <FilterChip
                    key={opt.value}
                    active={wantedSort === opt.value}
                    label={opt.label}
                    onClick={() => setWantedSort(opt.value)}
                  />
                ))}
              </div>
            </div>
          )}

          {sub === 'lab' && (
            <div className="space-y-2">
              <p className="pd-caption font-semibold text-[var(--pd-ink-2)]">Sort By</p>
              <div className="flex flex-wrap gap-2">
                {(
                  [
                    { value: 'artist', label: 'Artist (A–Z)' },
                    { value: 'title', label: 'Track (A–Z)' },
                    { value: 'bitrate', label: 'Lowest Bitrate' },
                  ] as const
                ).map((opt) => (
                  <FilterChip
                    key={opt.value}
                    active={labSort === opt.value}
                    label={opt.label}
                    onClick={() => setLabSort(opt.value)}
                  />
                ))}
              </div>
            </div>
          )}

          <div
            style={{ borderTop: '1px solid var(--pd-hairline)' }}
            className="grid w-full grid-cols-2 gap-3 pt-3"
          >
            <Button
              variant="secondary"
              size="lg"
              fullWidth
              disabled={!hasActiveFilter}
              onClick={resetCurrentFilters}
            >
              Reset
            </Button>
            <Button
              variant="primary"
              size="lg"
              fullWidth
              onClick={() => setFilterSheetOpen(false)}
            >
              Done
            </Button>
          </div>
        </div>
      </MobileSheet>
    </div>
  );
}
