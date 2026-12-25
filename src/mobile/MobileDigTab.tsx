import { useMemo, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { api } from '../api/client';
import type {
  CatalogAlbumResult,
  CatalogTrackResult,
  DownloadJob,
  PlaylistImportResponse,
  SoulseekCandidate,
} from '../api/types';
import { usePlayerStore } from '../components/MiniPlayerBar';
import { mediaUrl, useConnectionStore } from '../state/connection';
import {
  findJobForTrack,
  useDownloadsUiStore,
  useEnqueueDownloads,
  useLiveDownloadJobs,
} from '../state/downloadsUi';
import { searchPublicCatalogOffline, useOfflineQueueStore } from '../state/offlineQueue';
import { useUiPrefsStore } from '../state/uiPrefs';
import {
  Badge,
  Button,
  Card,
  CoverImage,
  EmptyState,
  Icon,
  IconButton,
  Input,
  SearchInput,
  Segmented,
} from '../ui';
import { hapticMedium } from './mobileNative';
import { MobileSheet } from './MobileSheet';
import { MobileActionSheet, type MobileActionSheetItem } from './MobileSheets';
import { hasSeenLongPressHint, useLongPress } from './useLongPress';

const RECENT_SEARCHES_KEY = 'crate.recentSearches.v1';
const MAX_RECENT_SEARCHES = 10;

function loadRecentSearches(): string[] {
  try {
    const raw = localStorage.getItem(RECENT_SEARCHES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((x): x is string => typeof x === 'string' && x.trim().length > 0).slice(0, MAX_RECENT_SEARCHES)
      : [];
  } catch {
    return [];
  }
}

function saveRecentSearches(items: string[]) {
  try {
    localStorage.setItem(RECENT_SEARCHES_KEY, JSON.stringify(items.slice(0, MAX_RECENT_SEARCHES)));
  } catch {
    // ignore storage errors
  }
}

function DigLongPressRow({
  onTap,
  onLongPress,
  className,
  children,
}: {
  onTap?: () => void;
  onLongPress: () => void;
  className: string;
  children: React.ReactNode;
}) {
  const { pressing, handlers, consumeLongPress } = useLongPress({
    delayMs: 450,
    onLongPress,
  });

  return (
    <div
      {...handlers}
      onClick={() => {
        if (consumeLongPress()) return;
        onTap?.();
      }}
      style={{
        backgroundColor: pressing ? 'var(--pd-surface-2)' : undefined,
        WebkitTouchCallout: 'none',
      }}
      className={`${className} select-none transition-colors`}
    >
      {children}
    </div>
  );
}

function MobilePlaylistImportSheet({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const [url, setUrl] = useState('');
  const [result, setResult] = useState<PlaylistImportResponse | null>(null);
  const enqueueMut = useEnqueueDownloads();

  const importMut = useMutation({
    mutationFn: (playlistUrl: string) => api.importPlaylist(playlistUrl),
    onSuccess: (data) => setResult(data),
  });

  const missingTracks = result?.tracks.filter((t) => !t.local_track_id) ?? [];

  const handleGrabMissing = () => {
    if (!missingTracks.length) return;
    hapticMedium();
    enqueueMut.mutate({
      items: missingTracks.map((t) => ({
        target_artist: t.artist_name,
        target_album: t.album_title || result?.playlist_name || 'Playlist Import',
        target_track: t.title,
        target_track_number: t.track_number,
        target_duration_ms: t.duration_ms > 0 ? t.duration_ms : null,
        target_isrc: t.isrc,
        catalog_album_id: t.catalog_album_id,
        catalog_track_id: t.catalog_track_id,
        cover_url: t.cover_url,
      })),
      toastTitle: `Grabbing ${missingTracks.length} tracks`,
      toastSubtitle: result?.playlist_name ?? 'Playlist Import',
    });
    onClose();
  };

  return (
    <MobileSheet
      open={open}
      onClose={onClose}
      title="Import Playlist"
      subtitle="Spotify · Apple Music · Deezer"
    >
      <div className="space-y-4">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (url.trim()) importMut.mutate(url.trim());
          }}
          className="space-y-2.5"
        >
          <Input
            size="lg"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder="Paste Spotify, Apple Music, or Deezer URL…"
            autoCapitalize="none"
            autoCorrect="off"
          />
          <Button
            type="submit"
            size="lg"
            variant="primary"
            fullWidth
            loading={importMut.isPending}
            disabled={!url.trim()}
          >
            Analyze Playlist
          </Button>
        </form>

        {importMut.isError && (
          <Card radius="lg" padding="sm" surface="surface-1">
            <p className="selectable pd-body-sm text-[var(--pd-err)]">
              {(importMut.error as Error).message}
            </p>
          </Card>
        )}

        {result && (
          <div className="space-y-3">
            <Card radius="lg" padding="md" surface="surface-1" className="space-y-3">
              <div className="flex items-center gap-3">
                <CoverImage
                  src={result.cover_url}
                  alt={result.playlist_name}
                  radius="sm"
                  className="h-12 w-12 shrink-0"
                />
                <div className="min-w-0 flex-1">
                  <p className="pd-heading-sm truncate text-[var(--pd-ink-1)]">
                    {result.playlist_name}
                  </p>
                  <p className="pd-caption pd-tabular text-[var(--pd-ink-2)]">
                    {result.owned_count}/{result.total_tracks} owned · {result.missing_count}{' '}
                    missing
                  </p>
                </div>
              </div>
              {missingTracks.length > 0 ? (
                <Button
                  size="lg"
                  variant="primary"
                  icon="download"
                  fullWidth
                  onClick={handleGrabMissing}
                >
                  Grab Missing ({missingTracks.length})
                </Button>
              ) : (
                <Badge tone="ok" icon="check_circle">
                  Complete in Library
                </Badge>
              )}
            </Card>

            <div className="divide-y divide-[var(--pd-hairline)]">
              {result.tracks.map((tr) => (
                <div key={tr.index} className="flex min-h-[48px] items-center gap-3 py-2">
                  <span className="pd-caption pd-tabular w-6 shrink-0 text-right text-[var(--pd-ink-3)]">
                    {tr.index}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="pd-body-sm truncate font-medium text-[var(--pd-ink-1)]">
                      {tr.title}
                    </p>
                    <p className="pd-caption truncate text-[var(--pd-ink-2)]">
                      {tr.artist_name}
                    </p>
                  </div>
                  {tr.local_track_id ? (
                    <Badge tone="ok">Owned</Badge>
                  ) : (
                    <Badge tone="accent">Missing</Badge>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </MobileSheet>
  );
}

export function MobileDigTab({
  onOpenCatalogArtist,
  onOpenLocalArtist,
  onOpenCatalogAlbum,
  onOpenOfflineAlbum,
  onOpenPicker,
}: {
  onOpenCatalogArtist: (provider: string, id: string) => void;
  onOpenLocalArtist?: (id: number) => void;
  onOpenCatalogAlbum: (provider: string, id: string, localAlbumId?: number | null) => void;
  onOpenOfflineAlbum: (provider: string, id: string) => void;
  onOpenPicker: (job: DownloadJob) => void;
}) {
  const pcStatus = useConnectionStore((s) => s.pcStatus);
  const isOnline = pcStatus === 'online';
  const studioTelemetry = useUiPrefsStore((s) => s.studioTelemetry);
  const playTrack = usePlayerStore((s) => s.playTrack);
  const pushToast = useDownloadsUiStore((s) => s.pushToast);
  const enqueueMut = useEnqueueDownloads();
  const enqueueOffline = useOfflineQueueStore((s) => s.enqueueOffline);
  const { data: jobs = [] } = useLiveDownloadJobs();

  const [mode, setMode] = useState<'catalog' | 'peers'>('catalog');
  const [input, setInput] = useState('');
  const [submitted, setSubmitted] = useState('');
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid');
  const [recentSearches, setRecentSearches] = useState<string[]>(loadRecentSearches);
  const [playlistOpen, setPlaylistOpen] = useState(false);
  const [showLongPressHint, setShowLongPressHint] = useState(() => !hasSeenLongPressHint());
  const [menuTarget, setMenuTarget] = useState<{
    title: string;
    subtitle?: string;
    coverUrl?: string | null;
    actions: MobileActionSheetItem[];
  } | null>(null);

  const effectiveMode = isOnline ? mode : 'catalog';

  const recordRecentSearch = (term: string) => {
    const clean = term.trim();
    if (!clean) return;
    setRecentSearches((prev) => {
      const next = [clean, ...prev.filter((t) => t.toLowerCase() !== clean.toLowerCase())].slice(
        0,
        MAX_RECENT_SEARCHES,
      );
      saveRecentSearches(next);
      return next;
    });
  };

  const clearRecentSearches = () => {
    setRecentSearches([]);
    saveRecentSearches([]);
  };

  const { data: radar } = useQuery({
    queryKey: ['radar', 'new-drops'],
    queryFn: api.getRadarDrops,
    enabled: isOnline,
    staleTime: 1000 * 60 * 5,
  });

  const { data: localArtists = [] } = useQuery({
    queryKey: ['library', 'artists', 'all'],
    queryFn: () => api.getArtists(),
    enabled: isOnline,
    staleTime: 1000 * 60 * 5,
  });

  const topActiveArtists = useMemo(
    () =>
      [...localArtists]
        .sort((a, b) => (b.track_count || 0) - (a.track_count || 0))
        .slice(0, 6),
    [localArtists],
  );
  const radarReleases = radar?.releases ?? [];

  const catalogQuery = useQuery({
    queryKey: ['catalog', 'search', isOnline ? 'pc' : 'offline', submitted.trim().toLowerCase()],
    queryFn: () =>
      isOnline ? api.searchCatalog(submitted) : searchPublicCatalogOffline(submitted),
    enabled: effectiveMode === 'catalog' && submitted.trim().length > 0,
    staleTime: 10 * 60 * 1000,
    gcTime: 30 * 60 * 1000,
  });

  const peerSearchMut = useMutation({
    mutationFn: (q: string) => api.searchSoulseekDirect(q),
  });

  const runSearchTerm = (term: string, targetMode: 'catalog' | 'peers' = effectiveMode) => {
    const trimmed = term.trim();
    if (!trimmed) return;
    setInput(trimmed);
    setSubmitted(trimmed);
    if (targetMode === 'catalog') {
      recordRecentSearch(trimmed);
    } else {
      peerSearchMut.mutate(trimmed);
    }
  };

  const handleSearch = (e?: React.FormEvent) => {
    e?.preventDefault();
    runSearchTerm(input, effectiveMode);
  };

  const grabTrack = async (tr: CatalogTrackResult, pick = false) => {
    const payload = {
      target_artist: tr.artist_name,
      target_album: tr.album_title,
      target_track: tr.title,
      target_track_number: tr.track_number,
      target_disc_number: tr.disc_number,
      target_duration_ms: tr.duration_ms,
      target_isrc: tr.isrc,
      catalog_album_id: tr.album_id,
      catalog_track_id: tr.id,
      cover_url: tr.cover_url,
      require_selection: pick,
    };
    if (!isOnline) {
      hapticMedium();
      const added = await enqueueOffline([payload]);
      pushToast({
        title: added > 0 ? `Queued offline: ${tr.title}` : 'Already in offline queue',
        subtitle: tr.artist_name,
      });
      return;
    }
    if (!pick) hapticMedium();
    enqueueMut.mutate({ items: [payload], openPickerIfManual: pick });
  };

  const grabPeerCandidate = (c: SoulseekCandidate) => {
    const baseName = (c.filename.split(/[/\\]/).pop() ?? c.filename).replace(/\.[^.]+$/, '');
    const dirName = c.directory.split(/[/\\]/).filter(Boolean).pop() ?? 'Soulseek';
    hapticMedium();
    enqueueMut.mutate({
      items: [
        {
          target_artist: dirName,
          target_album: dirName,
          target_track: baseName,
          preferred_peer: c.username,
          preferred_remote_path: c.filename,
        },
      ],
      toastTitle: `Grabbing from ${c.username}`,
      toastSubtitle: baseName,
    });
  };

  const openAlbum = (al: CatalogAlbumResult) => {
    if (!isOnline) {
      onOpenOfflineAlbum(al.provider, al.id);
    } else {
      onOpenCatalogAlbum(al.provider, al.id, al.local_album_id);
    }
  };

  const playCatalogTrack = (tr: CatalogTrackResult) => {
    if (tr.local_track_id && isOnline) {
      playTrack({
        title: tr.title,
        artist: tr.artist_name,
        album: tr.album_title,
        coverUrl: tr.cover_url,
        srcUrl: mediaUrl(`/api/v1/stream/local/${tr.local_track_id}`) ?? '',
        localTrackId: tr.local_track_id,
        catalogProvider: tr.provider,
        catalogId: tr.album_id,
      });
    } else if (tr.preview_url) {
      playTrack({
        title: tr.title,
        artist: tr.artist_name,
        album: tr.album_title,
        coverUrl: tr.cover_url,
        srcUrl: tr.preview_url,
        isPreview: true,
        catalogProvider: tr.provider,
        catalogId: tr.album_id,
      });
    }
  };

  const data = catalogQuery.data;

  return (
    <div className="space-y-6">
      <form onSubmit={handleSearch} className="space-y-3">
        <div className="flex w-full min-w-0 items-center gap-2">
          <SearchInput
            size="lg"
            value={input}
            onValueChange={(v) => {
              setInput(v);
              if (!v) setSubmitted('');
            }}
            placeholder={
              effectiveMode === 'peers'
                ? 'Direct Soulseek file query…'
                : 'Artist, album, or track…'
            }
            wrapperClassName="min-w-0 flex-1"
          />
          <Button type="submit" variant="primary" size="lg" className="shrink-0">
            Go
          </Button>
        </div>

        <div className="flex items-center justify-between gap-2">
          {isOnline ? (
            <>
              <Segmented<'catalog' | 'peers'>
                size="lg"
                value={mode}
                onChange={setMode}
                options={[
                  { value: 'catalog', label: 'Catalog' },
                  { value: 'peers', label: 'Soulseek' },
                ]}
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
                  aria-label="Import playlist"
                  onClick={() => setPlaylistOpen(true)}
                  className="pd-press inline-flex h-full w-11 items-center justify-center text-[var(--pd-ink-2)] transition-colors hover:text-[var(--pd-ink-1)]"
                >
                  <Icon name="playlist_play" size={20} />
                </button>
                <span aria-hidden="true" className="h-5 w-px shrink-0 bg-[var(--pd-hairline-strong)]" />
                <button
                  type="button"
                  aria-label={viewMode === 'grid' ? 'Switch to list view' : 'Switch to grid view'}
                  aria-pressed={viewMode === 'list'}
                  onClick={() => setViewMode((v) => (v === 'grid' ? 'list' : 'grid'))}
                  style={{
                    backgroundColor: viewMode === 'list' ? 'var(--pd-accent-soft)' : 'transparent',
                    color: viewMode === 'list' ? 'var(--pd-accent)' : 'var(--pd-ink-2)',
                  }}
                  className="pd-press inline-flex h-full w-11 items-center justify-center transition-colors hover:text-[var(--pd-ink-1)]"
                >
                  <Icon name={viewMode === 'grid' ? 'grid_view' : 'view_list'} size={20} />
                </button>
              </div>
            </>
          ) : (
            <Badge tone="warn" icon="cloud_off">
              Offline Catalog Mode
            </Badge>
          )}
        </div>
      </form>

      {effectiveMode === 'catalog' && catalogQuery.isFetching && (
        <div className="flex items-center justify-center gap-2 py-10 text-[var(--pd-ink-2)]">
          <Icon
            name="progress_activity"
            size={20}
            className="animate-spin text-[var(--pd-accent)]"
          />
          <span className="pd-body-sm">
            Searching {isOnline ? 'Crate Catalog' : 'Deezer / iTunes'}…
          </span>
        </div>
      )}

      {effectiveMode === 'catalog' && !submitted.trim() && !catalogQuery.isFetching && (
        <div className="space-y-6">
          {recentSearches.length > 0 && (
            <section className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h3 className="pd-heading-sm text-[var(--pd-ink-1)]">Recent Searches</h3>
                <Button size="sm" variant="ghost" onClick={clearRecentSearches}>
                  Clear
                </Button>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {recentSearches.map((term) => (
                  <button
                    key={term}
                    type="button"
                    onClick={() => runSearchTerm(term, 'catalog')}
                    style={{
                      height: 'var(--pd-h-sm)',
                      borderRadius: 'var(--r-pill)',
                      color: 'var(--pd-ink-1)',
                    }}
                    className="pd-press pd-body-sm inline-flex min-h-[36px] items-center gap-1.5 bg-[var(--pd-surface-2)] px-3.5 transition-colors hover:bg-[var(--pd-surface-3)]"
                  >
                    <Icon name="history" size={16} className="text-[var(--pd-ink-3)]" />
                    <span>{term}</span>
                  </button>
                ))}
              </div>
            </section>
          )}

          {isOnline && radarReleases.length > 0 && (
            <section className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h3 className="pd-heading-sm text-[var(--pd-ink-1)]">New Drops</h3>
                <span className="pd-caption pd-tabular text-[var(--pd-ink-3)]">
                  {radarReleases.length}
                </span>
              </div>
              <div className={viewMode === 'list' ? 'divide-y divide-[var(--pd-hairline)]' : 'grid grid-cols-2 gap-x-3 gap-y-4'}>
                {radarReleases.slice(0, 6).map((rel) =>
                  viewMode === 'list' ? (
                    <button
                      key={`${rel.provider}-${rel.id}`}
                      type="button"
                      onClick={() => onOpenCatalogAlbum(rel.provider, rel.id)}
                      className="pd-press flex min-h-[58px] w-full items-center gap-3 py-2 text-left"
                    >
                      <CoverImage
                        src={rel.cover_url}
                        alt={rel.title}
                        radius="sm"
                        className="h-11 w-11 shrink-0"
                      />
                      <div className="min-w-0 flex-1">
                        <p className="pd-body-sm truncate font-medium text-[var(--pd-ink-1)]">
                          {rel.title}
                        </p>
                        <p className="pd-caption truncate text-[var(--pd-ink-2)]">
                          {rel.artist_name} · {rel.days_ago === 0 ? 'Today' : `${rel.days_ago}d ago`}
                        </p>
                      </div>
                    </button>
                  ) : (
                    <button
                      key={`${rel.provider}-${rel.id}`}
                      type="button"
                      onClick={() => onOpenCatalogAlbum(rel.provider, rel.id)}
                      className="pd-press min-w-0 text-left"
                    >
                      <div className="relative aspect-square w-full">
                        <CoverImage
                          src={rel.cover_url}
                          alt={rel.title}
                          radius="md"
                          className="aspect-square w-full"
                        />
                        <span
                          style={{ borderRadius: 'var(--r-pill)' }}
                          className="pd-micro pd-tabular absolute left-2 top-2 bg-black/75 px-2 py-0.5 text-white"
                        >
                          {rel.days_ago === 0 ? 'Today' : `${rel.days_ago}d ago`}
                        </span>
                      </div>
                      <p className="pd-body-sm mt-2 truncate font-medium text-[var(--pd-ink-1)]">
                        {rel.title}
                      </p>
                      <p className="pd-caption truncate text-[var(--pd-ink-2)]">
                        {rel.artist_name}
                      </p>
                    </button>
                  ),
                )}
              </div>
            </section>
          )}

          {isOnline && topActiveArtists.length > 0 && (
            <section className="space-y-3">
              <h3 className="pd-heading-sm text-[var(--pd-ink-1)]">
                From Your Most Active Artists
              </h3>
              <div className={viewMode === 'list' ? 'divide-y divide-[var(--pd-hairline)]' : 'grid grid-cols-2 gap-x-4 gap-y-5'}>
                {topActiveArtists.map((ar) =>
                  viewMode === 'list' ? (
                    <button
                      key={ar.id}
                      type="button"
                      onClick={() =>
                        onOpenLocalArtist
                          ? onOpenLocalArtist(ar.id)
                          : runSearchTerm(ar.display_name, 'catalog')
                      }
                      className="pd-press flex min-h-[58px] w-full items-center gap-3 py-2 text-left"
                    >
                      <CoverImage
                        src={mediaUrl(`/api/v1/artwork/artist/${ar.id}?size=320`)}
                        alt={ar.display_name}
                        radius="pill"
                        fallbackIconName="person"
                        className="h-11 w-11 shrink-0"
                      />
                      <div className="min-w-0 flex-1">
                        <p className="pd-body-sm truncate font-medium text-[var(--pd-ink-1)]">
                          {ar.display_name}
                        </p>
                        <p className="pd-caption pd-tabular truncate text-[var(--pd-ink-2)]">
                          {ar.album_count} {ar.album_count === 1 ? 'release' : 'releases'} · {ar.track_count} {ar.track_count === 1 ? 'track' : 'tracks'}
                        </p>
                      </div>
                    </button>
                  ) : (
                    <button
                      key={ar.id}
                      type="button"
                      onClick={() =>
                        onOpenLocalArtist
                          ? onOpenLocalArtist(ar.id)
                          : runSearchTerm(ar.display_name, 'catalog')
                      }
                      className="pd-press flex min-w-0 flex-col items-center text-center"
                    >
                      <CoverImage
                        src={mediaUrl(`/api/v1/artwork/artist/${ar.id}?size=320`)}
                        alt={ar.display_name}
                        radius="pill"
                        fallbackIconName="person"
                        className="aspect-square w-full"
                      />
                      <p className="pd-body-sm mt-2 w-full truncate font-medium text-[var(--pd-ink-1)]">
                        {ar.display_name}
                      </p>
                      <p className="pd-caption pd-tabular w-full truncate text-[var(--pd-ink-2)]">
                        {ar.album_count} {ar.album_count === 1 ? 'release' : 'releases'} · {ar.track_count} {ar.track_count === 1 ? 'track' : 'tracks'}
                      </p>
                    </button>
                  ),
                )}
              </div>
            </section>
          )}

          {recentSearches.length === 0 &&
            radarReleases.length === 0 &&
            topActiveArtists.length === 0 && (
              <EmptyState
                icon="search"
                title="Search the music catalog"
                description="Find artists, albums, or tracks, or paste a playlist link."
                action={
                  isOnline ? (
                    <Button
                      variant="secondary"
                      size="md"
                      icon="playlist_play"
                      onClick={() => setPlaylistOpen(true)}
                    >
                      Import Playlist
                    </Button>
                  ) : undefined
                }
              />
            )}
        </div>
      )}

      {effectiveMode === 'catalog' && data && !catalogQuery.isFetching && (
        <div className="space-y-6">
          {data.corrected_query && (
            <Card
              padding="sm"
              style={{
                backgroundColor: 'color-mix(in srgb, var(--pd-warn) 10%, var(--pd-surface-2))',
              }}
              className="pd-body-sm text-[var(--pd-ink-1)]"
            >
              Showing results for{' '}
              <span className="font-semibold text-[var(--pd-warn)]">{data.corrected_query}</span>
            </Card>
          )}

          {data.artists.length > 0 && isOnline && (
            <section className="space-y-3">
              <h3 className="pd-heading-sm text-[var(--pd-ink-1)]">Artists</h3>
              <div className="pd-scrollbar-none -mx-4 flex scroll-pl-4 gap-4 overflow-x-auto px-4 pb-1">
                {data.artists.map((ar) => (
                  <button
                    key={ar.id}
                    type="button"
                    onClick={() => onOpenCatalogArtist(ar.provider, ar.id)}
                    className="pd-press flex w-[116px] shrink-0 flex-col items-center text-center"
                  >
                    <CoverImage
                      src={ar.image_url}
                      alt={ar.name}
                      radius="pill"
                      fallbackIconName="person"
                      className="h-[108px] w-[108px]"
                    />
                    <p className="pd-body-sm mt-2 w-full truncate font-medium text-[var(--pd-ink-1)]">
                      {ar.name}
                    </p>
                  </button>
                ))}
              </div>
            </section>
          )}

          {data.albums.length > 0 && (
            <section className="space-y-3">
              <h3 className="pd-heading-sm text-[var(--pd-ink-1)]">Releases</h3>
              <div className={viewMode === 'list' ? 'divide-y divide-[var(--pd-hairline)]' : 'grid grid-cols-2 gap-x-3 gap-y-4'}>
                {data.albums.slice(0, 8).map((al) =>
                  viewMode === 'list' ? (
                    <button
                      key={`${al.provider}-${al.id}`}
                      type="button"
                      onClick={() => openAlbum(al)}
                      className="pd-press flex min-h-[58px] w-full items-center gap-3 py-2 text-left"
                    >
                      <CoverImage
                        src={al.cover_url}
                        alt={al.title}
                        radius="sm"
                        className="h-11 w-11 shrink-0"
                      />
                      <div className="min-w-0 flex-1">
                        <p className="pd-body-sm truncate font-medium text-[var(--pd-ink-1)]">
                          {al.title}
                        </p>
                        <p className="pd-caption truncate text-[var(--pd-ink-2)]">{al.artist_name}</p>
                      </div>
                    </button>
                  ) : (
                    <button
                      key={`${al.provider}-${al.id}`}
                      type="button"
                      onClick={() => openAlbum(al)}
                      className="pd-press min-w-0 text-left"
                    >
                      <CoverImage
                        src={al.cover_url}
                        alt={al.title}
                        radius="md"
                        className="aspect-square w-full"
                      />
                      <p className="pd-body-sm mt-2 truncate font-medium text-[var(--pd-ink-1)]">
                        {al.title}
                      </p>
                      <p className="pd-caption truncate text-[var(--pd-ink-2)]">{al.artist_name}</p>
                    </button>
                  ),
                )}
              </div>
            </section>
          )}

          {data.tracks.length > 0 && (
            <section className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <h3 className="pd-heading-sm text-[var(--pd-ink-1)]">Tracks</h3>
                {showLongPressHint && (
                  <span className="pd-micro flex items-center gap-1 text-[var(--pd-ink-3)]">
                    <Icon name="touch_app" size={14} />
                    Hold for options
                  </span>
                )}
              </div>
              <div className="divide-y divide-[var(--pd-hairline)]">
                {data.tracks.map((tr) => {
                  const job = isOnline
                    ? findJobForTrack(jobs, {
                        catalogTrackId: tr.id,
                        artist: tr.artist_name,
                        track: tr.title,
                      })
                    : undefined;
                  const active =
                    job &&
                    [
                      'queued',
                      'awaiting_selection',
                      'searching',
                      'downloading',
                      'verifying',
                      'importing',
                    ].includes(job.status);
                  const canPlay = Boolean((tr.local_track_id && isOnline) || tr.preview_url);

                  const openRowMenu = () => {
                    setShowLongPressHint(false);
                    const actions: MobileActionSheetItem[] = [];
                    if (canPlay) {
                      actions.push({
                        label: tr.local_track_id ? 'Play Track' : 'Play 30s Preview',
                        icon: 'play_arrow',
                        onSelect: () => playCatalogTrack(tr),
                      });
                    }
                    if (!tr.local_track_id) {
                      actions.push({
                        label: isOnline ? 'Grab Automatically' : 'Queue Offline',
                        icon: 'download',
                        onSelect: () => void grabTrack(tr, false),
                      });
                      if (isOnline) {
                        actions.push({
                          label: 'Pick Soulseek Source',
                          icon: 'tune',
                          onSelect: () => void grabTrack(tr, true),
                        });
                      }
                    }
                    if (tr.album_id) {
                      actions.push({
                        label: 'Open Album',
                        icon: 'album',
                        onSelect: () =>
                          isOnline
                            ? onOpenCatalogAlbum(tr.provider, tr.album_id)
                            : onOpenOfflineAlbum(tr.provider, tr.album_id),
                      });
                    }
                    setMenuTarget({
                      title: tr.title,
                      subtitle: `${tr.artist_name} · ${tr.album_title}`,
                      coverUrl: tr.cover_url,
                      actions,
                    });
                  };

                  return (
                    <DigLongPressRow
                      key={`${tr.provider}-${tr.id}`}
                      onTap={canPlay ? () => playCatalogTrack(tr) : undefined}
                      onLongPress={openRowMenu}
                      className={`flex min-h-[58px] items-center gap-2.5 py-2 ${
                        canPlay ? 'cursor-pointer active:bg-[var(--pd-surface-2)]/70' : ''
                      }`}
                    >
                      <div className="relative h-11 w-11 shrink-0 overflow-hidden rounded-[8px] bg-[var(--pd-surface-3)]">
                        <CoverImage
                          src={tr.cover_url}
                          alt={tr.title}
                          radius="sm"
                          fallbackIconName="music_note"
                          fallbackIconSize={20}
                          className="h-full w-full"
                        />
                        {canPlay && (
                          <span className="absolute inset-0 flex items-center justify-center bg-black/35 text-white">
                            <Icon name="play_arrow" size={20} filled />
                          </span>
                        )}
                      </div>

                      <div className="min-w-0 flex-1">
                        <p className="pd-body-md truncate font-medium text-[var(--pd-ink-1)]">
                          {tr.title}
                        </p>
                        <p className="pd-caption truncate text-[var(--pd-ink-2)]">
                          {tr.artist_name} · {tr.album_title}
                        </p>
                        {studioTelemetry && tr.local_track_id && tr.local_codec && (
                          <p className="pd-micro pd-tabular text-[var(--pd-ok)]">
                            {tr.local_codec.toUpperCase()}
                          </p>
                        )}
                      </div>

                      {/* Long-press row for overflow options; single calm primary action */}
                      <div
                        data-longpress-ignore="true"
                        onClick={(e) => e.stopPropagation()}
                        className="flex shrink-0 items-center"
                      >
                        {tr.local_track_id && isOnline ? (
                          <Badge tone="ok" icon="check_circle">
                            Owned
                          </Badge>
                        ) : active && job ? (
                          <Button
                            variant="secondary"
                            size="sm"
                            className="min-h-[40px]"
                            onClick={() => onOpenPicker(job)}
                          >
                            {job.status === 'downloading'
                              ? `${Math.max(0, Math.min(100, Math.round(job.progress || 0)))}%`
                              : job.status === 'awaiting_selection'
                                ? 'Pick'
                                : 'Active'}
                          </Button>
                        ) : (
                          <IconButton
                            icon="download"
                            size="lg"
                            variant="secondary"
                            pill
                            onClick={() => void grabTrack(tr, false)}
                            label={isOnline ? `Grab ${tr.title}` : `Queue ${tr.title}`}
                          />
                        )}
                      </div>
                    </DigLongPressRow>
                  );
                })}
              </div>
            </section>
          )}
        </div>
      )}

      {effectiveMode === 'peers' && (
        <div className="space-y-3">
          {peerSearchMut.isPending && (
            <div className="flex items-center justify-center gap-2 py-10 text-[var(--pd-ink-2)]">
              <Icon
                name="progress_activity"
                size={20}
                className="animate-spin text-[var(--pd-accent)]"
              />
              <span className="pd-body-sm">Querying Soulseek peers…</span>
            </div>
          )}
          {peerSearchMut.data && (
            <p className="pd-caption pd-tabular text-[var(--pd-ink-2)]">
              {peerSearchMut.data.candidates.length} ranked results
              {studioTelemetry ? ` · ${peerSearchMut.data.swarm_ceiling_label}` : ''}
            </p>
          )}
          <div className="divide-y divide-[var(--pd-hairline)]">
            {(peerSearchMut.data?.candidates ?? []).map((c, idx) => {
              const fileName = c.filename.split(/[/\\]/).pop() ?? c.filename;
              const speedLabel =
                c.upload_speed_bps >= 1048576
                  ? `${(c.upload_speed_bps / 1048576).toFixed(1)} MB/s`
                  : `${Math.round(c.upload_speed_bps / 1024)} KB/s`;

              return (
                <DigLongPressRow
                  key={`${c.username}-${c.filename}-${idx}`}
                  onLongPress={() => {
                    setShowLongPressHint(false);
                    setMenuTarget({
                      title: fileName,
                      subtitle: studioTelemetry
                        ? `${c.username} · ${c.codec.toUpperCase()} · ${speedLabel}`
                        : c.has_free_slot
                          ? 'Open slot'
                          : `Queue ${c.queue_length}`,
                      actions: [
                        {
                          label: 'Grab From Peer',
                          icon: 'download',
                          onSelect: () => grabPeerCandidate(c),
                        },
                      ],
                    });
                  }}
                  className="flex min-h-[54px] items-center justify-between gap-2 py-2.5"
                >
                  <div className="min-w-0 flex-1">
                    <p className="pd-body-sm truncate font-medium text-[var(--pd-ink-1)]">
                      {fileName}
                    </p>
                    <p className="pd-caption pd-tabular truncate text-[var(--pd-ink-2)]">
                      {studioTelemetry
                        ? `${c.codec.toUpperCase()}${c.bit_depth ? ` ${c.bit_depth}b` : ''}${c.sample_rate ? `/${Math.round(c.sample_rate / 1000)}k` : ''} · ${c.username} · ${c.has_free_slot ? 'Open' : `Q${c.queue_length}`} · ${speedLabel}`
                        : c.has_free_slot
                          ? 'Open slot'
                          : `Queue ${c.queue_length}`}
                    </p>
                  </div>
                  <div
                    data-longpress-ignore="true"
                    onClick={(e) => e.stopPropagation()}
                    className="flex shrink-0 items-center"
                  >
                    <IconButton
                      icon="download"
                      size="lg"
                      variant="secondary"
                      pill
                      onClick={() => grabPeerCandidate(c)}
                      label={`Grab ${fileName}`}
                    />
                  </div>
                </DigLongPressRow>
              );
            })}
          </div>
        </div>
      )}

      <MobilePlaylistImportSheet open={playlistOpen} onClose={() => setPlaylistOpen(false)} />

      <MobileActionSheet
        open={Boolean(menuTarget)}
        onClose={() => setMenuTarget(null)}
        title={menuTarget?.title ?? ''}
        subtitle={menuTarget?.subtitle}
        coverUrl={menuTarget?.coverUrl}
        actions={menuTarget?.actions ?? []}
      />
    </div>
  );
}
