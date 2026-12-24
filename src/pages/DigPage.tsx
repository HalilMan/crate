import { useEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { api } from '../api/client';
import type {
  CatalogAlbumResult,
  CatalogArtistResult,
  CatalogTrackResult,
  SoulseekCandidate,
  SoulseekSearchResponse,
} from '../api/types';
import type { DigPreset } from '../App';
import { InlineAlbumAction, InlineTrackAction } from '../components/InlineDownloadControl';
import { useCertificateModalStore } from '../components/MasteringCertificateModal';
import { usePlayerStore } from '../components/MiniPlayerBar';
import { PlaylistImportModal } from '../components/PlaylistImportModal';
import { isNativeMobile, mediaUrl } from '../state/connection';
import {
  albumOptimisticKey,
  findJobForTrack,
  findJobsForAlbum,
  trackOptimisticKey,
  useDownloadsUiStore,
  useEnqueueDownloads,
  useLiveDownloadJobs,
} from '../state/downloadsUi';
import { gridColsForCardSize, useUiPrefsStore } from '../state/uiPrefs';
import {
  Badge,
  Button,
  Card,
  CoverImage,
  EmptyState,
  Icon,
  Input,
  SearchInput,
  Segmented,
  Select,
  Skeleton,
  Toggle,
  copyTextWithToast,
  openCrateContextMenu,
} from '../ui';

function fmtMs(ms: number): string {
  const s = Math.floor(ms / 1000);
  const m = Math.floor(s / 60);
  return `${m}:${(s % 60).toString().padStart(2, '0')}`;
}

function fmtBytes(n: number): string {
  if (n >= 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  return `${(n / 1024).toFixed(0)} KB`;
}

function fmtSpeed(bps: number): string {
  const kbps = bps / 1024;
  if (kbps >= 1024) return `${(kbps / 1024).toFixed(1)} MB/s`;
  return `${kbps.toFixed(0)} KB/s`;
}

type CodecFilter = 'all' | 'lossless' | 'flac' | 'wav' | 'lossy';
type BitDepthFilter = 'any' | '24' | '16';
type MinSpeedFilter = '0' | '100' | '500' | '1024' | '2048';

export function DigPage({
  focusNonce,
  preset,
  sourceMode: controlledSourceMode,
  initialQuery = '',
  onChangeSourceMode,
  onChangeQuery,
  onOpenCatalogArtist,
  onOpenCatalogAlbum,
}: {
  focusNonce: number;
  preset?: DigPreset | null;
  sourceMode?: 'catalog' | 'peers';
  initialQuery?: string;
  onChangeSourceMode?: (mode: 'catalog' | 'peers') => void;
  onChangeQuery?: (query: string, mode: 'catalog' | 'peers') => void;
  onOpenCatalogArtist: (provider: string, id: string) => void;
  onOpenCatalogAlbum: (provider: string, id: string, localAlbumId?: number | null) => void;
}) {
  const [localSourceMode, setLocalSourceMode] = useState<'catalog' | 'peers'>(
    controlledSourceMode ?? 'catalog',
  );
  const sourceMode = controlledSourceMode ?? localSourceMode;
  const setSourceMode = (next: 'catalog' | 'peers') => {
    setLocalSourceMode(next);
    onChangeSourceMode?.(next);
  };
  const [input, setInput] = useState(initialQuery);
  const [catalogQuery, setCatalogQuery] = useState(
    (controlledSourceMode ?? 'catalog') === 'catalog' ? initialQuery : '',
  );
  const [peerResult, setPeerResult] = useState<SoulseekSearchResponse | null>(null);
  const [playlistOpen, setPlaylistOpen] = useState(false);

  // Soulseek Pro Filters
  const [proFiltersOpen, setProFiltersOpen] = useState(false);
  const [codecFilter, setCodecFilter] = useState<CodecFilter>('all');
  const [bitDepthFilter, setBitDepthFilter] = useState<BitDepthFilter>('any');
  const [minSpeedFilter, setMinSpeedFilter] = useState<MinSpeedFilter>('0');
  const [freeSlotsOnly, setFreeSlotsOnly] = useState(false);
  const [folderMatch, setFolderMatch] = useState('');

  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setInput(initialQuery);
    if (sourceMode === 'catalog') {
      setCatalogQuery(initialQuery);
    }
  }, [initialQuery, sourceMode]);

  const playTrack = usePlayerStore((s) => s.playTrack);
  const openForLocalTrack = useCertificateModalStore((s) => s.openForLocalTrack);
  const optimisticKeys = useDownloadsUiStore((s) => s.optimisticKeys);
  const cardSize = useUiPrefsStore((s) => s.cardSize);
  const studioTelemetry = useUiPrefsStore((s) => s.studioTelemetry);
  const { data: jobs = [] } = useLiveDownloadJobs();
  const enqueueMut = useEnqueueDownloads();

  useEffect(() => {
    inputRef.current?.focus();
    inputRef.current?.select();
  }, [focusNonce]);

  const { data: settings } = useQuery({
    queryKey: ['settings'],
    queryFn: api.getSettings,
  });

  const {
    data: catalogData,
    isFetching: catalogFetching,
    error: catalogError,
  } = useQuery({
    queryKey: ['catalog', 'search', catalogQuery],
    queryFn: () => api.searchCatalog(catalogQuery),
    enabled: sourceMode === 'catalog' && catalogQuery.trim().length >= 2,
  });

  const peerSearchMut = useMutation({
    mutationFn: (q: string) => api.searchSoulseekDirect(q),
    onSuccess: (res) => setPeerResult(res),
  });

  const lastPresetNonce = useRef<number | null>(null);
  useEffect(() => {
    if (!preset || preset.nonce === lastPresetNonce.current) return;
    lastPresetNonce.current = preset.nonce;
    const q = preset.query.trim();
    if (q.length < 2) return;
    setLocalSourceMode(preset.mode);
    setInput(q);
    onChangeQuery?.(q, preset.mode);
    if (preset.mode === 'catalog') {
      setCatalogQuery(q);
    } else {
      peerSearchMut.mutate(q);
    }
  }, [preset, peerSearchMut, onChangeQuery]);

  const enqueueTrack = (t: CatalogTrackResult, choose?: boolean) => {
    const manual = choose ?? settings?.manual_source_selection ?? false;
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
          catalog_album_id: t.album_id,
          catalog_track_id: t.id,
          cover_url: t.cover_url,
          require_selection: manual,
        },
      ],
      openPickerIfManual: true,
    });
  };

  const grabAlbumMissing = async (alb: CatalogAlbumResult) => {
    const albKey = albumOptimisticKey({
      catalogAlbumId: alb.id,
      artist: alb.artist_name,
      album: alb.title,
    });
    const detail = await api.getCatalogAlbum(alb.provider, alb.id, alb.local_album_id);
    const missing = detail.tracks.filter((t) => !t.local_track_id);
    if (missing.length === 0) return;
    enqueueMut.mutate({
      items: missing.map((t) => ({
        target_artist: t.artist_name,
        target_album: detail.album.title,
        target_track: t.title,
        target_track_number: t.track_number,
        target_disc_number: t.disc_number,
        target_duration_ms: t.duration_ms,
        target_isrc: t.isrc,
        catalog_album_id: detail.album.id,
        catalog_track_id: t.id,
        cover_url: detail.album.cover_url,
      })),
      albumKey: albKey,
      toastTitle: `Hunting ${missing.length}-track pack`,
      toastSubtitle: `${detail.album.artist_name} · ${detail.album.title}`,
    });
  };

  const grabDirectCandidate = (c: SoulseekCandidate) => {
    const base = c.filename.split(/[\\/]/).pop() ?? c.filename;
    const cleanName = base.replace(/\.[^.]+$/, '');
    const albumName = c.directory.split(/[\\/]/).pop() || 'Singles';
    enqueueMut.mutate({
      items: [
        {
          target_artist: 'Soulseek Direct',
          target_album: albumName,
          target_track: cleanName,
          target_duration_ms: c.duration_sec ? c.duration_sec * 1000 : null,
          preferred_peer: c.username,
          preferred_remote_path: c.filename,
        },
      ],
    });
  };

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const q = input.trim();
    if (q.length < 2) return;
    onChangeQuery?.(q, sourceMode);
    if (sourceMode === 'catalog') {
      setCatalogQuery(q);
    } else {
      peerSearchMut.mutate(q);
    }
  };

  const activeProFilterCount =
    (codecFilter !== 'all' ? 1 : 0) +
    (bitDepthFilter !== 'any' ? 1 : 0) +
    (minSpeedFilter !== '0' ? 1 : 0) +
    (freeSlotsOnly ? 1 : 0) +
    (folderMatch.trim() ? 1 : 0);

  const filteredCandidates = useMemo(() => {
    if (!peerResult) return [];
    const folderQ = folderMatch.trim().toLowerCase();
    const minSpeedBps = Number(minSpeedFilter) * 1024;
    return peerResult.candidates.filter((c) => {
      const codec = c.codec.toLowerCase();
      if (codecFilter === 'lossless' && codec !== 'flac' && codec !== 'wav' && codec !== 'aiff') {
        return false;
      }
      if (codecFilter === 'flac' && codec !== 'flac') return false;
      if (codecFilter === 'wav' && codec !== 'wav') return false;
      if (codecFilter === 'lossy' && (codec === 'flac' || codec === 'wav' || codec === 'aiff')) {
        return false;
      }
      if (bitDepthFilter === '24' && (c.bit_depth ?? 0) < 24) return false;
      if (bitDepthFilter === '16' && (c.bit_depth ?? 16) !== 16) return false;
      if (minSpeedBps > 0 && c.upload_speed_bps < minSpeedBps) return false;
      if (freeSlotsOnly && !c.has_free_slot) return false;
      if (folderQ && !c.directory.toLowerCase().includes(folderQ) && !c.filename.toLowerCase().includes(folderQ)) {
        return false;
      }
      return true;
    });
  }, [peerResult, codecFilter, bitDepthFilter, minSpeedFilter, freeSlotsOnly, folderMatch]);

  const resetProFilters = () => {
    setCodecFilter('all');
    setBitDepthFilter('any');
    setMinSpeedFilter('0');
    setFreeSlotsOnly(false);
    setFolderMatch('');
  };

  const isBusy = sourceMode === 'catalog' ? catalogFetching : peerSearchMut.isPending;
  const gridClass = gridColsForCardSize(cardSize);

  return (
    <div className="space-y-6">
      {/* Header + Uniform 38px Controls */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="pd-display-md text-[var(--pd-ink-1)]">Search</h1>
          <p className="pd-body-sm mt-0.5 text-[var(--pd-ink-2)]">
            Catalog discovery, playlist import, and direct Soulseek peer search.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="secondary"
            size="md"
            icon="playlist_add"
            onClick={() => setPlaylistOpen(true)}
          >
            Import Playlist
          </Button>
          <Segmented<'catalog' | 'peers'>
            size="md"
            value={sourceMode}
            onChange={setSourceMode}
            options={[
              { value: 'catalog', label: 'Catalog', icon: 'album' },
              { value: 'peers', label: 'Soulseek Peers', icon: 'hub' },
            ]}
          />
        </div>
      </div>

      {/* Primary Search Bar (Uniform 44px lg height) */}
      <form onSubmit={submit} className="flex items-center gap-2">
        <div className="min-w-0 flex-1">
          <SearchInput
            ref={inputRef}
            size="lg"
            data-crate-search="true"
            value={input}
            onValueChange={setInput}
            placeholder={
              sourceMode === 'catalog'
                ? 'Search artists, albums, or tracks…'
                : 'Search raw Soulseek network peers…'
            }
          />
        </div>
        {sourceMode === 'peers' && (
          <Button
            variant={proFiltersOpen || activeProFilterCount > 0 ? 'secondary' : 'ghost'}
            size="lg"
            icon="tune"
            onClick={() => setProFiltersOpen((v) => !v)}
          >
            Filters{activeProFilterCount > 0 ? ` (${activeProFilterCount})` : ''}
          </Button>
        )}
        <Button
          type="submit"
          variant="primary"
          size="lg"
          icon="search"
          loading={isBusy}
          disabled={input.trim().length < 2}
        >
          {sourceMode === 'catalog' ? 'Search' : 'Hunt Peers'}
        </Button>
      </form>

      {/* Soulseek Pro Filters Panel (cleanly toggleable so casual users stay calm) */}
      {sourceMode === 'peers' && proFiltersOpen && (
        <Card radius="xl" padding="md" className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Icon name="tune" size={18} style={{ color: 'var(--pd-accent)' }} />
              <span className="pd-body-sm font-semibold text-[var(--pd-ink-1)]">
                Soulseek Pro Filters
              </span>
            </div>
            {activeProFilterCount > 0 && (
              <Button size="sm" variant="ghost" icon="restart_alt" onClick={resetProFilters}>
                Reset
              </Button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <Select<CodecFilter>
              size="sm"
              value={codecFilter}
              onChange={setCodecFilter}
              options={[
                { value: 'all', label: 'Any Codec' },
                { value: 'lossless', label: 'Lossless (FLAC / WAV)' },
                { value: 'flac', label: 'FLAC only' },
                { value: 'wav', label: 'WAV only' },
                { value: 'lossy', label: 'Lossy (MP3 / AAC)' },
              ]}
            />
            <Select<BitDepthFilter>
              size="sm"
              value={bitDepthFilter}
              onChange={setBitDepthFilter}
              options={[
                { value: 'any', label: 'Any Bit Depth' },
                { value: '24', label: '24-bit Hi-Res' },
                { value: '16', label: '16-bit CD' },
              ]}
            />
            <Select<MinSpeedFilter>
              size="sm"
              value={minSpeedFilter}
              onChange={setMinSpeedFilter}
              options={[
                { value: '0', label: 'Any Speed' },
                { value: '100', label: '100+ KB/s' },
                { value: '500', label: '500+ KB/s' },
                { value: '1024', label: '1+ MB/s' },
                { value: '2048', label: '2+ MB/s' },
              ]}
            />
            <div className="min-w-[180px] flex-1">
              <Input
                size="sm"
                icon="folder"
                value={folderMatch}
                onChange={(e) => setFolderMatch(e.target.value)}
                placeholder="Match folder or filename…"
              />
            </div>
            <label
              style={{ borderRadius: 'var(--r-sm)' }}
              className="flex h-8 cursor-pointer items-center gap-2 bg-[var(--pd-surface-3)] px-3"
            >
              <span className="pd-caption text-[var(--pd-ink-1)]">Free slots only</span>
              <Toggle
                checked={freeSlotsOnly}
                onChange={setFreeSlotsOnly}
                aria-label="Free slots only"
              />
            </label>
          </div>
        </Card>
      )}

      {/* Catalog Mode */}
      {sourceMode === 'catalog' && (
        <>
          {catalogError && (
            <Card
              radius="lg"
              padding="md"
              style={{
                backgroundColor: 'color-mix(in srgb, var(--pd-err) 12%, var(--pd-surface-2))',
                color: 'var(--pd-err)',
              }}
              className="pd-body-sm"
            >
              Catalog error: {(catalogError as Error).message}
            </Card>
          )}

          {catalogFetching && !catalogData && (
            <div className="space-y-6">
              <div className={`grid gap-4 ${gridClass}`}>
                {Array.from({ length: 6 }).map((_, i) => (
                  <div key={i} className="space-y-2">
                    <Skeleton className="aspect-square w-full" radius="md" />
                    <Skeleton className="h-3.5 w-3/4" radius="sm" />
                    <Skeleton className="h-3 w-1/2" radius="sm" />
                  </div>
                ))}
              </div>
            </div>
          )}

          {!catalogData && !catalogFetching && (
            <EmptyState
              icon="search"
              title="Search the music catalog"
              description="Cross-references Deezer & MusicBrainz against your local library in real time, or paste a Spotify, Apple Music, or Deezer playlist URL."
              action={
                <Button
                  variant="secondary"
                  size="md"
                  icon="playlist_add"
                  onClick={() => setPlaylistOpen(true)}
                >
                  Import Playlist
                </Button>
              }
            />
          )}

          {catalogData && (
            <div className="space-y-8">
              {catalogData.artists.length > 0 && (
                <section className="space-y-3">
                  <h2 className="pd-heading-sm text-[var(--pd-ink-1)]">Artists</h2>
                  <div className={`grid gap-4 ${gridClass}`}>
                    {catalogData.artists.map((art: CatalogArtistResult) => (
                      <button
                        key={`${art.provider}-${art.id}`}
                        type="button"
                        onClick={() => onOpenCatalogArtist(art.provider, art.id)}
                        onContextMenu={(e) =>
                          openCrateContextMenu(
                            e,
                            [
                              {
                                label: 'Open Artist',
                                icon: 'person',
                                onSelect: () => onOpenCatalogArtist(art.provider, art.id),
                              },
                              {
                                label: 'Copy Artist Name',
                                icon: 'content_copy',
                                onSelect: () =>
                                  void copyTextWithToast(art.name, 'Copied artist name'),
                              },
                            ],
                            art.name,
                          )
                        }
                        style={{ borderRadius: 'var(--r-lg)' }}
                        className="pd-press group flex flex-col p-2.5 text-left transition-colors hover:bg-[var(--pd-surface-2)]"
                      >
                        <div className="aspect-square w-full overflow-hidden rounded-full bg-[var(--pd-surface-2)]">
                          <CoverImage
                            src={art.image_url}
                            alt={art.name}
                            radius="pill"
                            fallbackIconName="person"
                            className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
                          />
                        </div>
                        <p className="pd-body-md mt-2.5 truncate font-medium text-[var(--pd-ink-1)]">
                          {art.name}
                        </p>
                        <p className="pd-caption truncate text-[var(--pd-ink-2)]">
                          {art.in_library ? 'In Library' : 'Artist'}
                        </p>
                      </button>
                    ))}
                  </div>
                </section>
              )}

              {catalogData.albums.length > 0 && (
                <section className="space-y-3">
                  <h2 className="pd-heading-sm text-[var(--pd-ink-1)]">Albums & Releases</h2>
                  <div className={`grid gap-4 ${gridClass}`}>
                    {catalogData.albums.map((alb: CatalogAlbumResult) => {
                      const total = alb.track_count ?? 0;
                      const complete = total > 0 && alb.owned_tracks >= total;
                      const albumJobs = findJobsForAlbum(jobs, {
                        catalogAlbumId: alb.id,
                        artist: alb.artist_name,
                        album: alb.title,
                      });
                      const albKey = albumOptimisticKey({
                        catalogAlbumId: alb.id,
                        artist: alb.artist_name,
                        album: alb.title,
                      });

                      return (
                        <div
                          key={`${alb.provider}-${alb.id}`}
                          style={{ borderRadius: 'var(--r-lg)' }}
                          className="group flex flex-col p-2.5 transition-colors hover:bg-[var(--pd-surface-2)]"
                        >
                          <button
                            type="button"
                            onClick={() =>
                              onOpenCatalogAlbum(alb.provider, alb.id, alb.local_album_id)
                            }
                            onContextMenu={(e) =>
                              openCrateContextMenu(
                                e,
                                [
                                  {
                                    label: 'Open Release',
                                    icon: 'album',
                                    onSelect: () =>
                                      onOpenCatalogAlbum(alb.provider, alb.id, alb.local_album_id),
                                  },
                                  ...(!complete
                                    ? [
                                        {
                                          label: 'Grab Missing Tracks',
                                          icon: 'download',
                                          onSelect: () => void grabAlbumMissing(alb),
                                        },
                                      ]
                                    : []),
                                  { type: 'separator' },
                                  {
                                    label: 'Copy Release Title',
                                    icon: 'content_copy',
                                    onSelect: () =>
                                      void copyTextWithToast(
                                        `${alb.artist_name} — ${alb.title}`,
                                        'Copied release title',
                                      ),
                                  },
                                  ...(alb.local_album_id && !isNativeMobile()
                                    ? [
                                        { type: 'separator' as const },
                                        {
                                          label: 'Reveal in Explorer',
                                          icon: 'folder_open',
                                          onSelect: () => {
                                            void api
                                              .revealInExplorer({ album_id: alb.local_album_id! })
                                              .catch(() => {});
                                          },
                                        },
                                      ]
                                    : []),
                                ],
                                alb.title,
                              )
                            }
                            className="pd-press text-left"
                          >
                            <div
                              style={{ borderRadius: 'var(--r-md)' }}
                              className="relative aspect-square overflow-hidden bg-[var(--pd-surface-2)]"
                            >
                              <CoverImage
                                src={alb.cover_url}
                                alt={alb.title}
                                radius="md"
                                className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
                              />
                              <span
                                style={{ borderRadius: 'var(--r-pill)' }}
                                className="pd-micro absolute left-2 top-2 bg-black/65 px-2 py-0.5 text-white backdrop-blur-md"
                              >
                                {alb.release_type}
                              </span>
                            </div>
                            <p className="pd-body-md mt-2.5 truncate font-medium text-[var(--pd-ink-1)]">
                              {alb.title}
                            </p>
                            <p className="pd-caption pd-tabular truncate text-[var(--pd-ink-2)]">
                              {alb.artist_name}
                              {alb.release_date ? ` · ${alb.release_date.slice(0, 4)}` : ''}
                            </p>
                          </button>

                          <div className="mt-auto pt-2.5">
                            <InlineAlbumAction
                              complete={complete}
                              ownedTracks={alb.owned_tracks}
                              totalTracks={total}
                              albumJobs={albumJobs}
                              optimisticQueued={!!optimisticKeys[albKey]}
                              variant="card"
                              onGrabMissing={() => grabAlbumMissing(alb)}
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </section>
              )}

              {catalogData.tracks.length > 0 && (
                <section className="space-y-3">
                  <h2 className="pd-heading-sm text-[var(--pd-ink-1)]">Tracks</h2>
                  <Card radius="xl" padding="none" className="overflow-hidden">
                    <div className="divide-y divide-[var(--pd-hairline)]">
                      {catalogData.tracks.map((tr: CatalogTrackResult) => {
                        const job = findJobForTrack(jobs, {
                          catalogTrackId: tr.id,
                          artist: tr.artist_name,
                          track: tr.title,
                        });
                        const tKey = trackOptimisticKey({
                          catalogTrackId: tr.id,
                          artist: tr.artist_name,
                          track: tr.title,
                        });
                        const isLossyOwned =
                          Boolean(tr.local_track_id) &&
                          (tr.local_quality_tier === 'lossy_upgradeable' ||
                            tr.local_codec?.toLowerCase() === 'mp3');

                        return (
                          <div
                            key={`${tr.provider}-${tr.id}`}
                            onContextMenu={(e) =>
                              openCrateContextMenu(
                                e,
                                [
                                  ...(tr.local_track_id || tr.preview_url
                                    ? [
                                        {
                                          label: tr.local_track_id
                                            ? 'Play Track'
                                            : 'Play 30s Preview',
                                          icon: 'play_arrow',
                                          onSelect: () => {
                                            if (tr.local_track_id) {
                                              playTrack({
                                                title: tr.title,
                                                artist: tr.artist_name,
                                                album: tr.album_title,
                                                coverUrl: tr.cover_url,
                                                srcUrl:
                                                  mediaUrl(
                                                    `/api/v1/stream/local/${tr.local_track_id}`,
                                                  ) ?? '',
                                              });
                                            } else if (tr.preview_url) {
                                              playTrack({
                                                title: tr.title,
                                                artist: tr.artist_name,
                                                album: tr.album_title,
                                                coverUrl: tr.cover_url,
                                                srcUrl: tr.preview_url,
                                                isPreview: true,
                                              });
                                            }
                                          },
                                        },
                                      ]
                                    : []),
                                  ...(tr.local_track_id
                                    ? [
                                        {
                                          label: 'Mastering Details',
                                          icon: 'graphic_eq',
                                          onSelect: () =>
                                            openForLocalTrack({
                                              localTrackId: tr.local_track_id!,
                                              title: tr.title,
                                              artist: tr.artist_name,
                                              album: tr.album_title,
                                            }),
                                        },
                                      ]
                                    : [
                                        {
                                          label: 'Grab Track',
                                          icon: 'download',
                                          onSelect: () => enqueueTrack(tr),
                                        },
                                        {
                                          label: 'Choose Source…',
                                          icon: 'tune',
                                          onSelect: () => enqueueTrack(tr, true),
                                        },
                                      ]),
                                  { type: 'separator' },
                                  {
                                    label: 'Copy Track Title',
                                    icon: 'content_copy',
                                    onSelect: () =>
                                      void copyTextWithToast(
                                        `${tr.artist_name} — ${tr.title}`,
                                        'Copied track',
                                      ),
                                  },
                                  ...(tr.local_track_id && !isNativeMobile()
                                    ? [
                                        { type: 'separator' as const },
                                        {
                                          label: 'Reveal in Explorer',
                                          icon: 'folder_open',
                                          onSelect: () => {
                                            void api
                                              .revealInExplorer({ track_id: tr.local_track_id! })
                                              .catch(() => {});
                                          },
                                        },
                                      ]
                                    : []),
                                ],
                                tr.title,
                              )
                            }
                            className="flex min-h-[54px] items-center gap-3 px-4 py-2 transition-colors hover:bg-[var(--pd-surface-3)]"
                          >
                            <button
                              type="button"
                              onClick={() => {
                                if (tr.local_track_id) {
                                  playTrack({
                                    title: tr.title,
                                    artist: tr.artist_name,
                                    album: tr.album_title,
                                    coverUrl: tr.cover_url,
                                    srcUrl:
                                      mediaUrl(`/api/v1/stream/local/${tr.local_track_id}`) ?? '',
                                  });
                                } else if (tr.preview_url) {
                                  playTrack({
                                    title: tr.title,
                                    artist: tr.artist_name,
                                    album: tr.album_title,
                                    coverUrl: tr.cover_url,
                                    srcUrl: tr.preview_url,
                                    isPreview: true,
                                  });
                                }
                              }}
                              disabled={!tr.local_track_id && !tr.preview_url}
                              style={{ borderRadius: 'var(--r-sm)' }}
                              className="pd-press group relative h-10 w-10 shrink-0 overflow-hidden bg-[var(--pd-surface-3)] disabled:opacity-40"
                              title={tr.local_track_id ? 'Play local file' : 'Play 30s preview'}
                            >
                              <CoverImage
                                src={tr.cover_url}
                                alt={tr.title}
                                radius="sm"
                                fallbackIconSize={18}
                              />
                              <div className="absolute inset-0 flex items-center justify-center bg-black/55 opacity-0 transition-opacity group-hover:opacity-100">
                                <Icon name="play_arrow" size={18} filled className="text-white" />
                              </div>
                            </button>

                            <div className="min-w-0 flex-1">
                              <p className="pd-body-md truncate font-medium text-[var(--pd-ink-1)]">
                                {tr.title}
                              </p>
                              <p className="pd-caption truncate text-[var(--pd-ink-2)]">
                                {tr.artist_name} · {tr.album_title}
                              </p>
                            </div>

                            <span className="pd-caption pd-tabular hidden w-12 text-right text-[var(--pd-ink-3)] sm:inline">
                              {fmtMs(tr.duration_ms)}
                            </span>

                            <InlineTrackAction
                              owned={!!tr.local_track_id}
                              ownedSlot={
                                tr.local_track_id ? (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      openForLocalTrack({
                                        localTrackId: tr.local_track_id!,
                                        title: tr.title,
                                        artist: tr.artist_name,
                                        album: tr.album_title,
                                      })
                                    }
                                    className="pd-press"
                                  >
                                    {isLossyOwned ? (
                                      <Badge tone="warn">Upgrade</Badge>
                                    ) : studioTelemetry ? (
                                      <Badge
                                        tone={
                                          tr.local_quality_tier === 'hires_verified'
                                            ? 'hires'
                                            : 'ok'
                                        }
                                      >
                                        {tr.local_codec?.toUpperCase() || 'FLAC'}
                                      </Badge>
                                    ) : (
                                      <Badge tone="ok" icon="check">
                                        Owned
                                      </Badge>
                                    )}
                                  </button>
                                ) : undefined
                              }
                              job={job}
                              optimisticQueued={!!optimisticKeys[tKey]}
                              onDownload={() => enqueueTrack(tr)}
                              onChooseSource={() => enqueueTrack(tr, true)}
                            />
                          </div>
                        );
                      })}
                    </div>
                  </Card>
                </section>
              )}
            </div>
          )}
        </>
      )}

      {/* Raw Manual Soulseek Peers Mode */}
      {sourceMode === 'peers' && (
        <>
          {peerSearchMut.error && (
            <Card
              radius="lg"
              padding="md"
              style={{
                backgroundColor: 'color-mix(in srgb, var(--pd-err) 12%, var(--pd-surface-2))',
                color: 'var(--pd-err)',
              }}
              className="pd-body-sm"
            >
              {(peerSearchMut.error as Error).message}
            </Card>
          )}

          {!peerResult && !peerSearchMut.isPending && (
            <EmptyState
              icon="hub"
              title="Direct Soulseek peer search"
              description="Query peers unfiltered and rank by verified quality tier, free slots, and upload speed. Open Filters to narrow by codec, bit depth, speed, or folder."
              action={
                <Button
                  variant="secondary"
                  size="md"
                  icon="tune"
                  onClick={() => setProFiltersOpen(true)}
                >
                  Open Pro Filters
                </Button>
              }
            />
          )}

          {peerResult && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Badge tone="hires" icon="graphic_eq">
                    Ceiling: {peerResult.swarm_ceiling_label}
                  </Badge>
                  <span className="pd-caption pd-tabular text-[var(--pd-ink-2)]">
                    Showing {filteredCandidates.length} of {peerResult.total_results} results
                  </span>
                </div>
                {activeProFilterCount > 0 && (
                  <Button size="sm" variant="ghost" onClick={resetProFilters}>
                    Clear Filters
                  </Button>
                )}
              </div>

              {filteredCandidates.length === 0 ? (
                <EmptyState
                  icon="filter_alt_off"
                  title="No peers match your filters"
                  description="Try relaxing your codec, bit depth, or minimum speed filters."
                  action={
                    <Button variant="secondary" size="sm" onClick={resetProFilters}>
                      Reset Filters
                    </Button>
                  }
                />
              ) : (
                <Card radius="xl" padding="none" className="overflow-hidden">
                  <div className="divide-y divide-[var(--pd-hairline)]">
                    {filteredCandidates.slice(0, 80).map((c, idx) => {
                      const base = c.filename.split(/[\\/]/).pop() ?? c.filename;
                      const cleanName = base.replace(/\.[^.]+$/, '');
                      const job = findJobForTrack(jobs, {
                        artist: 'Soulseek Direct',
                        track: cleanName,
                      });
                      const tKey = trackOptimisticKey({
                        artist: 'Soulseek Direct',
                        track: cleanName,
                      });

                      return (
                        <div
                          key={`${c.username}-${c.filename}-${idx}`}
                          onContextMenu={(e) =>
                            openCrateContextMenu(
                              e,
                              [
                                {
                                  label: 'Grab File',
                                  icon: 'download',
                                  onSelect: () => grabDirectCandidate(c),
                                },
                                { type: 'separator' },
                                {
                                  label: 'Copy Filename',
                                  icon: 'content_copy',
                                  onSelect: () => void copyTextWithToast(base, 'Copied filename'),
                                },
                                {
                                  label: 'Copy Peer Name',
                                  icon: 'person',
                                  onSelect: () =>
                                    void copyTextWithToast(c.username, 'Copied peer name'),
                                },
                              ],
                              base,
                            )
                          }
                          className="flex min-h-[54px] items-center gap-3 px-4 py-2 transition-colors hover:bg-[var(--pd-surface-3)]"
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-2">
                              <p className="pd-body-md truncate font-medium text-[var(--pd-ink-1)]">
                                {base}
                              </p>
                              {c.is_outlier_suspect && (
                                <Badge tone="warn" icon="warning">
                                  Outlier
                                </Badge>
                              )}
                            </div>
                            <p className="pd-caption pd-tabular truncate text-[var(--pd-ink-2)]">
                              <span className="selectable">{c.username}</span> ·{' '}
                              {c.codec.toUpperCase()}
                              {c.bit_depth ? ` ${c.bit_depth}-bit` : ''}
                              {c.sample_rate ? ` / ${(c.sample_rate / 1000).toFixed(1)} kHz` : ''}
                              {c.bitrate_kbps ? ` ${c.bitrate_kbps} kbps` : ''} · {fmtBytes(c.size)}{' '}
                              ·{' '}
                              <span
                                style={{
                                  color: c.has_free_slot ? 'var(--pd-ok)' : 'var(--pd-warn)',
                                }}
                              >
                                {c.has_free_slot ? 'Free slot' : `Queue ${c.queue_length}`}
                              </span>{' '}
                              · {fmtSpeed(c.upload_speed_bps)}
                            </p>
                          </div>
                          <InlineTrackAction
                            job={job}
                            optimisticQueued={!!optimisticKeys[tKey]}
                            idleLabel="Grab"
                            onDownload={() => grabDirectCandidate(c)}
                          />
                        </div>
                      );
                    })}
                  </div>
                </Card>
              )}
            </div>
          )}
        </>
      )}

      <PlaylistImportModal open={playlistOpen} onClose={() => setPlaylistOpen(false)} />
    </div>
  );
}
