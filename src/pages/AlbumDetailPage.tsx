import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../api/client';
import { InlineAlbumAction, InlineTrackAction } from '../components/InlineDownloadControl';
import { useCertificateModalStore } from '../components/MasteringCertificateModal';
import { usePlayerStore, type PlayerTrack } from '../components/MiniPlayerBar';
import { rgbTripletToHex, useAmbientArtworkColor } from '../lib/artworkColor';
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
import { useUiPrefsStore } from '../state/uiPrefs';
import {
  ArtworkLightbox,
  Badge,
  Button,
  Card,
  CoverImage,
  EmptyState,
  Icon,
  IconButton,
  Modal,
  Skeleton,
  TrackRow,
  copyTextWithToast,
  openCrateContextMenu,
  type ContextMenuEntry,
} from '../ui';

function fmtMs(ms?: number | null): string {
  if (!ms) return '—';
  const s = Math.floor(ms / 1000);
  return `${Math.floor(s / 60)}:${(s % 60).toString().padStart(2, '0')}`;
}

function fmtTotalDuration(totalMs: number): string | null {
  if (!Number.isFinite(totalMs) || totalMs <= 0) return null;
  const totalMinutes = Math.round(totalMs / 60_000);
  if (totalMinutes < 1) return '< 1 min';
  const hours = Math.floor(totalMinutes / 60);
  const mins = totalMinutes % 60;
  if (hours > 0) {
    return mins > 0 ? `${hours} hr ${mins} min` : `${hours} hr`;
  }
  return `${totalMinutes} min`;
}

function formatReleaseType(raw?: string | null): string {
  const clean = (raw ?? '').trim().toLowerCase();
  if (!clean || clean === 'unknown') return 'Release';
  if (clean === 'ep') return 'EP';
  if (clean === 'album') return 'Album';
  if (clean === 'single') return 'Single';
  if (clean === 'compilation') return 'Compilation';
  return clean.charAt(0).toUpperCase() + clean.slice(1);
}

function formatTelemetrySpec(opts: {
  codec?: string | null;
  bitDepth?: number | null;
  sampleRate?: number | null;
  bitrateKbps?: number | null;
}): string {
  if (opts.bitDepth && opts.sampleRate) {
    const khz = Number((opts.sampleRate / 1000).toFixed(1));
    return `${opts.bitDepth}/${khz}`;
  }
  if (opts.bitrateKbps) {
    return `${opts.bitrateKbps}k`;
  }
  return opts.codec ? opts.codec.toUpperCase() : 'FLAC';
}

export function AlbumDetailPage({
  mode,
  localAlbumId,
  catalogProvider,
  catalogId,
  onOpenLocalArtist,
}: {
  mode: 'local' | 'catalog';
  localAlbumId?: number;
  catalogProvider?: string;
  catalogId?: string;
  onOpenLocalArtist?: (artistId: number) => void;
}) {
  const qc = useQueryClient();
  const [mergeModalOpen, setMergeModalOpen] = useState(false);
  const [lightboxOpen, setLightboxOpen] = useState(false);
  const [coverBroken, setCoverBroken] = useState(false);
  const [coverBust, setCoverBust] = useState(0);
  const playTrack = usePlayerStore((s) => s.playTrack);
  const currentTrackUrl = usePlayerStore((s) => s.current?.srcUrl ?? null);
  const openForLocalTrack = useCertificateModalStore((s) => s.openForLocalTrack);
  const optimisticKeys = useDownloadsUiStore((s) => s.optimisticKeys);
  const pushToast = useDownloadsUiStore((s) => s.pushToast);
  const studioTelemetry = useUiPrefsStore((s) => s.studioTelemetry);
  const { data: jobs = [] } = useLiveDownloadJobs();
  const enqueueMut = useEnqueueDownloads();

  const { data: settings } = useQuery({
    queryKey: ['settings'],
    queryFn: api.getSettings,
  });

  const localQuery = useQuery({
    queryKey: ['library', 'album', localAlbumId],
    queryFn: () => api.getAlbumDetail(localAlbumId!),
    enabled: !!localAlbumId,
  });

  const resolvedProvider =
    mode === 'catalog' ? catalogProvider : (localQuery.data?.album.catalog_provider ?? undefined);
  const resolvedId =
    mode === 'catalog' ? catalogId : (localQuery.data?.album.catalog_id ?? undefined);

  const catalogQuery = useQuery({
    queryKey: [
      'catalog',
      'album',
      resolvedProvider?.trim().toLowerCase(),
      resolvedId?.trim().toLowerCase(),
      localAlbumId ?? null,
    ],
    queryFn: () => api.getCatalogAlbum(resolvedProvider!, resolvedId!, localAlbumId),
    enabled: !!resolvedProvider && !!resolvedId,
    staleTime: 30 * 60 * 1000,
    gcTime: 60 * 60 * 1000,
  });

  const catAlbum = catalogQuery.data?.album;
  const effectiveLocalAlbumId = localAlbumId ?? catAlbum?.local_album_id ?? null;

  const pairsQuery = useQuery({
    queryKey: ['library', 'album-pairs', effectiveLocalAlbumId],
    queryFn: () => api.getAlbumPairs(effectiveLocalAlbumId!),
    enabled: !!effectiveLocalAlbumId,
  });

  const addPairMut = useMutation({
    mutationFn: (pairedId: number) => api.addAlbumPair(effectiveLocalAlbumId!, pairedId),
    onSuccess: () => {
      setMergeModalOpen(false);
      qc.invalidateQueries({ queryKey: ['library'] });
      qc.invalidateQueries({ queryKey: ['catalog'] });
      qc.invalidateQueries({ queryKey: ['missing'] });
      pushToast({ title: 'Editions merged', subtitle: 'Shared track ownership updated' });
    },
  });

  const removePairMut = useMutation({
    mutationFn: (otherId: number) => api.removeAlbumPair(effectiveLocalAlbumId!, otherId),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['library'] });
      qc.invalidateQueries({ queryKey: ['catalog'] });
      qc.invalidateQueries({ queryKey: ['missing'] });
    },
  });

  const revealMut = useMutation({
    mutationFn: () => api.revealInExplorer({ album_id: effectiveLocalAlbumId! }),
    onError: (err) =>
      pushToast({
        title: 'Could not open Explorer',
        subtitle: (err as Error).message,
        tone: 'error',
      }),
  });

  const fixCoverMut = useMutation({
    mutationFn: () => api.fixAlbumCover(effectiveLocalAlbumId!),
    onSuccess: () => {
      setCoverBroken(false);
      setCoverBust((v) => v + 1);
      qc.invalidateQueries({ queryKey: ['library'] });
      qc.invalidateQueries({ queryKey: ['catalog'] });
      pushToast({
        title: 'Saved cover.jpg',
        subtitle: 'Updated folder cover without touching audio',
      });
    },
    onError: (err) =>
      pushToast({ title: 'Cover fetch failed', subtitle: (err as Error).message, tone: 'error' }),
  });

  const catTracks = catalogQuery.data?.tracks ?? [];
  const localTracks = localQuery.data?.tracks ?? [];
  const missingTracks = catTracks.filter((t) => !t.local_track_id);

  const title = catAlbum?.title ?? localQuery.data?.album.title ?? 'Album';
  const artistName = catAlbum?.artist_name ?? localQuery.data?.album.artist_name ?? '';
  const releaseType = formatReleaseType(catAlbum?.release_type ?? localQuery.data?.album.release_type);
  const localArtistId = localQuery.data?.album.artist_id ?? null;
  const localFolderPath = localQuery.data?.album.folder_path ?? null;
  const localArtUrl = effectiveLocalAlbumId
    ? mediaUrl(
        `/api/v1/artwork/album/${effectiveLocalAlbumId}${coverBust ? `?v=${coverBust}` : ''}`,
      )
    : null;
  const catalogCoverUrl = catAlbum?.cover_url ?? localQuery.data?.album.cover_url ?? null;
  const coverPrimary = effectiveLocalAlbumId ? localArtUrl : catalogCoverUrl;
  const coverFallback = effectiveLocalAlbumId ? catalogCoverUrl : null;
  const coverSrc = coverPrimary ?? coverFallback;
  const ambientRgb = useAmbientArtworkColor(coverSrc);
  const needsCoverFix =
    !!effectiveLocalAlbumId && (!localQuery.data?.album.cover_path || coverBroken);

  // Feed Dynamic Color seed while viewing this album (falls back to playing track on unmount)
  useEffect(() => {
    const setSeed = useUiPrefsStore.getState().setDynamicColorSeed;
    const hex = rgbTripletToHex(ambientRgb);
    if (hex) setSeed(hex, 'view');
    return () => {
      useUiPrefsStore.getState().setDynamicColorSeed(null, 'view');
    };
  }, [ambientRgb]);

  const totalCount =
    catAlbum?.track_count ?? (catTracks.length > 0 ? catTracks.length : localTracks.length);
  const ownedCount =
    catAlbum?.owned_tracks ??
    localQuery.data?.album.effective_owned_tracks ??
    localQuery.data?.album.owned_tracks ??
    0;
  const isComplete = totalCount > 0 && missingTracks.length === 0 && catTracks.length > 0;

  const totalDurationMs = useMemo(() => {
    const srcList = catTracks.length > 0 ? catTracks : localTracks;
    return srcList.reduce((acc, t) => acc + (t.duration_ms ?? 0), 0);
  }, [catTracks, localTracks]);
  const totalDurationLabel = fmtTotalDuration(totalDurationMs);

  const releaseYear =
    catAlbum?.release_date?.slice(0, 4) ??
    (localQuery.data?.album.release_year ? String(localQuery.data.album.release_year) : null);

  // Build album playback queue (preferring local streams, falling back to 30s previews)
  const playableQueue = useMemo<PlayerTrack[]>(() => {
    const albumMeta = {
      localAlbumId: effectiveLocalAlbumId,
      catalogProvider: resolvedProvider ?? null,
      catalogId: resolvedId ?? null,
      localArtistId,
      catalogArtistProvider: catAlbum?.provider ?? null,
      catalogArtistId: catAlbum?.artist_id ?? null,
    };
    if (catTracks.length > 0) {
      return catTracks
        .filter((t) => t.local_track_id || t.preview_url)
        .map((t) => ({
          title: t.title,
          artist: t.artist_name,
          album: title,
          coverUrl: coverSrc,
          srcUrl: t.local_track_id
            ? (mediaUrl(`/api/v1/stream/local/${t.local_track_id}`) ?? '')
            : (t.preview_url ?? ''),
          isPreview: !t.local_track_id,
          ...albumMeta,
        }));
    }
    return localTracks.map((t) => ({
      title: t.title,
      artist: t.artist_name,
      album: title,
      coverUrl: coverSrc,
      srcUrl: mediaUrl(`/api/v1/stream/local/${t.id}`) ?? '',
      ...albumMeta,
    }));
  }, [
    catTracks,
    localTracks,
    title,
    coverSrc,
    effectiveLocalAlbumId,
    resolvedProvider,
    resolvedId,
    localArtistId,
    catAlbum?.provider,
    catAlbum?.artist_id,
  ]);

  const hasLocalPlayable = playableQueue.some((t) => !t.isPreview);

  const albumJobs = findJobsForAlbum(jobs, {
    catalogAlbumId: catAlbum?.id,
    artist: artistName,
    album: title,
  });
  const albumOptKey = albumOptimisticKey({
    catalogAlbumId: catAlbum?.id,
    artist: artistName,
    album: title,
  });

  const pairs = pairsQuery.data?.pairs ?? [];
  const pairCandidates = pairsQuery.data?.candidates ?? [];
  const isInitialLoading =
    (localQuery.isLoading || catalogQuery.isLoading) && !localQuery.data && !catalogQuery.data;
  const loadFailed =
    (localQuery.isError || catalogQuery.isError) && !localQuery.data && !catalogQuery.data;
  const loadErrorMsg =
    (localQuery.error as Error | null)?.message ??
    (catalogQuery.error as Error | null)?.message ??
    'Could not load album details.';

  const grabMissingAlbum = () => {
    if (!catAlbum || missingTracks.length === 0) return;
    enqueueMut.mutate({
      items: missingTracks.map((t) => ({
        target_artist: t.artist_name,
        target_album: catAlbum.title,
        target_track: t.title,
        target_track_number: t.track_number,
        target_disc_number: t.disc_number,
        target_duration_ms: t.duration_ms,
        target_isrc: t.isrc,
        catalog_album_id: catAlbum.id,
        catalog_track_id: t.id,
        cover_url: catAlbum.cover_url,
      })),
      albumKey: albumOptKey,
      toastTitle: `Hunting ${missingTracks.length}-track pack`,
      toastSubtitle: `${artistName} · ${catAlbum.title}`,
    });
  };

  const handlePlayAlbum = () => {
    if (playableQueue.length === 0) return;
    playTrack(playableQueue[0]!, playableQueue);
  };

  const housekeepingMenuEntries: ContextMenuEntry[] = [
    ...(effectiveLocalAlbumId && !isNativeMobile()
      ? [
          {
            label: 'Reveal in Explorer',
            icon: 'folder_open',
            onSelect: () => revealMut.mutate(),
          },
        ]
      : []),
    ...(needsCoverFix
      ? [
          {
            label: 'Fix Cover Art',
            icon: 'image',
            onSelect: () => fixCoverMut.mutate(),
          },
        ]
      : []),
    ...(effectiveLocalAlbumId && pairCandidates.length > 0
      ? [
          {
            label: 'Merge with another edition',
            icon: 'link',
            onSelect: () => setMergeModalOpen(true),
          },
        ]
      : []),
    { type: 'separator' },
    {
      label: 'Copy Album Title',
      icon: 'content_copy',
      onSelect: () =>
        void copyTextWithToast(
          artistName ? `${artistName} — ${title}` : title,
          'Copied album title',
        ),
    },
    ...(localFolderPath
      ? [
          {
            label: 'Copy Folder Path',
            icon: 'content_copy',
            onSelect: () => void copyTextWithToast(localFolderPath, 'Copied folder path'),
          },
        ]
      : []),
  ];

  // Primary CTA decision (strictly 1 primary pill per view)
  const showPrimaryPlay = hasLocalPlayable || (playableQueue.length > 0 && missingTracks.length === 0);

  if (isInitialLoading) {
    return (
      <div className="space-y-6">
        <Skeleton className="h-[208px] w-full" radius="xl" />
        <Card radius="xl" padding="md" className="space-y-3">
          {Array.from({ length: 8 }).map((_, i) => (
            <Skeleton key={i} className="h-[44px] w-full" radius="sm" />
          ))}
        </Card>
      </div>
    );
  }

  if (loadFailed) {
    return (
      <Card radius="xl" padding="lg">
        <EmptyState
          icon="error"
          title="Could not load this album"
          description={loadErrorMsg}
          action={
            <Button
              size="md"
              variant="primary"
              icon="refresh"
              onClick={() => {
                if (localAlbumId) void localQuery.refetch();
                if (resolvedProvider && resolvedId) void catalogQuery.refetch();
              }}
            >
              Retry
            </Button>
          }
        />
      </Card>
    );
  }

  // Build single clean metadata line: year · track count · total duration
  const metaParts: string[] = [];
  if (releaseYear) metaParts.push(releaseYear);
  if (totalCount > 0) metaParts.push(`${totalCount} ${totalCount === 1 ? 'track' : 'tracks'}`);
  if (totalDurationLabel) metaParts.push(totalDurationLabel);

  // Only reserve right-hand TrackRow action column when at least one row has an action or badge
  const catListHasActions = catTracks.some((t) => {
    if (!t.local_track_id) return true;
    if (t.shared_from_album_title) return true;
    const isLossy =
      t.local_quality_tier === 'lossy_upgradeable' || t.local_codec?.toLowerCase() === 'mp3';
    const isSuspect = t.local_quality_tier === 'suspect';
    if (isLossy || isSuspect || studioTelemetry) return true;
    const job = findJobForTrack(jobs, {
      catalogTrackId: t.id,
      artist: t.artist_name,
      track: t.title,
    });
    const tKey = trackOptimisticKey({
      catalogTrackId: t.id,
      artist: t.artist_name,
      track: t.title,
    });
    return Boolean(job || optimisticKeys[tKey]);
  });

  const localListHasActions = localTracks.some((t) => {
    const isLossy = t.quality_tier === 'lossy_upgradeable' || t.codec?.toLowerCase() === 'mp3';
    const isSuspect = t.quality_tier === 'suspect';
    return isLossy || isSuspect || studioTelemetry;
  });

  return (
    <div className="space-y-6">
      {/* Noctis-inspired Album Hero Header with soft ambient cover-art gradient wash */}
      <div
        onContextMenu={(e) =>
          openCrateContextMenu(
            e,
            [
              ...(catAlbum && missingTracks.length > 0
                ? [
                    {
                      label: `Grab ${missingTracks.length} Missing Tracks`,
                      icon: 'download',
                      onSelect: grabMissingAlbum,
                    },
                  ]
                : []),
              ...housekeepingMenuEntries,
            ],
            title,
          )
        }
        style={{
          borderRadius: 'var(--r-xl)',
          backgroundColor: 'var(--pd-surface-2)',
          backgroundImage: ambientRgb
            ? `radial-gradient(ellipse 80% 110% at 14% 0%, rgba(${ambientRgb}, 0.34), transparent 68%), linear-gradient(180deg, rgba(${ambientRgb}, 0.14) 0%, transparent 100%)`
            : `radial-gradient(ellipse 80% 110% at 14% 0%, var(--pd-accent-soft), transparent 68%)`,
        }}
        className="relative overflow-hidden p-6"
      >
        <div className="relative flex flex-col gap-6 sm:flex-row sm:items-end">
          {/* Crisp square cover (click to zoom) */}
          <button
            type="button"
            disabled={!coverSrc}
            onClick={() => coverSrc && setLightboxOpen(true)}
            data-pd-tooltip={coverSrc ? 'View full size' : undefined}
            aria-label={`View full size cover for ${title}`}
            style={{
              borderRadius: '12px',
              boxShadow: '0 14px 32px rgba(0, 0, 0, 0.32)',
            }}
            className="h-40 w-40 shrink-0 cursor-zoom-in overflow-hidden bg-[var(--pd-surface-3)] transition-all duration-200 hover:ring-2 hover:ring-[var(--pd-hairline-strong)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--pd-accent)] disabled:cursor-default disabled:hover:ring-0 sm:h-44 sm:w-44"
          >
            <CoverImage
              src={coverPrimary}
              fallbackSrc={coverFallback}
              alt={title}
              radius="md"
              loading="eager"
              fallbackIconSize={44}
              onPrimaryErrorChange={setCoverBroken}
            />
          </button>

          <div className="min-w-0 flex-1">
            <span className="pd-caption font-medium text-[var(--pd-ink-2)]">{releaseType}</span>
            <h1 className="pd-display-lg selectable mt-1 truncate text-[var(--pd-ink-1)]">
              {title}
            </h1>

            {/* Clickable artist name + single clean metadata line */}
            <p className="pd-body-sm pd-tabular mt-1.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[var(--pd-ink-2)]">
              {localArtistId && onOpenLocalArtist ? (
                <button
                  type="button"
                  onClick={() => onOpenLocalArtist(localArtistId)}
                  className="cursor-pointer font-semibold text-[var(--pd-ink-1)] hover:underline"
                >
                  {artistName}
                </button>
              ) : (
                <span className="font-semibold text-[var(--pd-ink-1)]">{artistName}</span>
              )}
              {metaParts.length > 0 && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>{metaParts.join(' · ')}</span>
                </>
              )}
            </p>

            {/* Merged / Paired editions chips */}
            {effectiveLocalAlbumId && pairs.length > 0 && (
              <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                {pairs.map((p) => (
                  <span
                    key={p.album_id}
                    style={{ borderRadius: 'var(--r-pill)' }}
                    className="pd-caption inline-flex h-8 items-center gap-1.5 bg-[var(--pd-surface-3)]/85 pl-3 pr-0.5 text-[var(--pd-ink-1)]"
                  >
                    <Icon name="link" size={14} style={{ color: 'var(--pd-accent)' }} />
                    <span className="max-w-[200px] truncate">{p.title}</span>
                    {!p.is_auto && (
                      <IconButton
                        size="sm"
                        variant="ghost"
                        pill
                        icon="close"
                        label={`Unmerge ${p.title}`}
                        onClick={() => removePairMut.mutate(p.album_id)}
                        className="hover:text-[var(--pd-err)]"
                      />
                    )}
                  </span>
                ))}
              </div>
            )}

            {/* Primary action FIRST + housekeeping tucked into ••• menu */}
            <div className="mt-5 flex flex-wrap items-center gap-2.5">
              {showPrimaryPlay && playableQueue.length > 0 && (
                <Button
                  size="md"
                  variant="primary"
                  icon="play_arrow"
                  iconFilled
                  onClick={handlePlayAlbum}
                >
                  {hasLocalPlayable ? 'Play' : 'Preview'}
                </Button>
              )}

              {catAlbum && (!isComplete || albumJobs.length > 0) && (
                <div className="[&>div]:mt-0 [&>button]:mt-0">
                  <InlineAlbumAction
                    complete={isComplete}
                    ownedTracks={ownedCount}
                    totalTracks={totalCount}
                    missingCount={missingTracks.length}
                    albumJobs={albumJobs}
                    optimisticQueued={!!optimisticKeys[albumOptKey]}
                    variant="header"
                    tone={showPrimaryPlay ? 'secondary' : 'primary'}
                    onGrabMissing={grabMissingAlbum}
                  />
                </div>
              )}

              {!showPrimaryPlay && playableQueue.length > 0 && (
                <Button
                  size="md"
                  variant="secondary"
                  icon="play_arrow"
                  iconFilled
                  onClick={handlePlayAlbum}
                >
                  Preview
                </Button>
              )}

              <IconButton
                size="md"
                variant="secondary"
                icon="more_horiz"
                label="Album actions"
                onClick={(e) => {
                  const rect = e.currentTarget.getBoundingClientRect();
                  openCrateContextMenu(
                    {
                      preventDefault: () => {},
                      stopPropagation: () => {},
                      clientX: rect.left,
                      clientY: rect.bottom + 6,
                    } as unknown as MouseEvent,
                    housekeepingMenuEntries,
                    title,
                  );
                }}
              />
            </div>
          </div>
        </div>
      </div>

      {/* Unified Tracklist on shared PD1 TrackRow */}
      <Card radius="xl" padding="none" className="overflow-hidden">
        {catTracks.length > 0 ? (
          <div className="divide-y divide-[var(--pd-hairline)]">
            {catTracks.map((t) => {
              const job = findJobForTrack(jobs, {
                catalogTrackId: t.id,
                artist: t.artist_name,
                track: t.title,
              });
              const tKey = trackOptimisticKey({
                catalogTrackId: t.id,
                artist: t.artist_name,
                track: t.title,
              });
              const isLossy =
                t.local_quality_tier === 'lossy_upgradeable' ||
                t.local_codec?.toLowerCase() === 'mp3';
              const isSuspect = t.local_quality_tier === 'suspect';
              const trackSrcUrl = t.local_track_id
                ? (mediaUrl(`/api/v1/stream/local/${t.local_track_id}`) ?? '')
                : (t.preview_url ?? '');
              const canPlay = Boolean(trackSrcUrl);

              const handlePlayThis = () => {
                if (!canPlay) return;
                playTrack(
                  {
                    title: t.title,
                    artist: t.artist_name,
                    album: title,
                    coverUrl: coverSrc,
                    srcUrl: trackSrcUrl,
                    isPreview: !t.local_track_id,
                    localAlbumId: effectiveLocalAlbumId,
                    catalogProvider: resolvedProvider ?? null,
                    catalogId: resolvedId ?? null,
                    localArtistId,
                    catalogArtistProvider: catAlbum?.provider ?? null,
                    catalogArtistId: catAlbum?.artist_id ?? null,
                  },
                  playableQueue,
                );
              };

              return (
                <TrackRow
                  key={t.id}
                  trackNumber={t.track_number}
                  title={t.title}
                  duration={fmtMs(t.duration_ms)}
                  hasActions={catListHasActions}
                  active={Boolean(trackSrcUrl && currentTrackUrl === trackSrcUrl)}
                  muted={!t.local_track_id || job?.status === 'failed'}
                  onPlay={canPlay ? handlePlayThis : undefined}
                  playLabel={t.local_track_id ? `Play ${t.title}` : `Play 30s preview of ${t.title}`}
                  onContextMenu={(e) =>
                    openCrateContextMenu(
                      e,
                      [
                        ...(canPlay
                          ? [
                              {
                                label: t.local_track_id ? 'Play Track' : 'Play 30s Preview',
                                icon: 'play_arrow',
                                onSelect: handlePlayThis,
                              },
                            ]
                          : []),
                        ...(t.local_track_id
                          ? [
                              {
                                label: 'Mastering Details',
                                icon: 'graphic_eq',
                                onSelect: () =>
                                  openForLocalTrack({
                                    localTrackId: t.local_track_id!,
                                    title: t.title,
                                    artist: t.artist_name,
                                    album: title,
                                  }),
                              },
                            ]
                          : [
                              {
                                label: 'Grab Track',
                                icon: 'download',
                                onSelect: () =>
                                  enqueueMut.mutate({
                                    items: [
                                      {
                                        target_artist: t.artist_name,
                                        target_album: title,
                                        target_track: t.title,
                                        target_track_number: t.track_number,
                                        target_disc_number: t.disc_number,
                                        target_duration_ms: t.duration_ms,
                                        target_isrc: t.isrc,
                                        catalog_album_id: catAlbum?.id,
                                        catalog_track_id: t.id,
                                        cover_url: catAlbum?.cover_url,
                                        require_selection: settings?.manual_source_selection ?? false,
                                      },
                                    ],
                                    openPickerIfManual: true,
                                  }),
                              },
                            ]),
                        { type: 'separator' },
                        {
                          label: 'Copy Track Title',
                          icon: 'content_copy',
                          onSelect: () =>
                            void copyTextWithToast(`${t.artist_name} — ${t.title}`, 'Copied track'),
                        },
                        ...(t.local_track_id && !isNativeMobile()
                          ? [
                              { type: 'separator' as const },
                              {
                                label: 'Reveal in Explorer',
                                icon: 'folder_open',
                                onSelect: () => {
                                  void api
                                    .revealInExplorer({ track_id: t.local_track_id! })
                                    .catch((err) =>
                                      pushToast({
                                        title: 'Could not open Explorer',
                                        subtitle: (err as Error).message,
                                        tone: 'error',
                                      }),
                                    );
                                },
                              },
                            ]
                          : []),
                      ],
                      t.title,
                    )
                  }
                  actions={
                    t.local_track_id &&
                    !t.shared_from_album_title &&
                    !isLossy &&
                    !isSuspect &&
                    !studioTelemetry &&
                    !job &&
                    !optimisticKeys[tKey] ? null : (
                    <InlineTrackAction
                      owned={!!t.local_track_id}
                      ownedSlot={
                        t.local_track_id ? (
                          <div className="flex items-center gap-1.5">
                            {t.shared_from_album_title && (
                              <Badge tone="neutral" icon="link">
                                Shared
                              </Badge>
                            )}
                            {/* Layer 1: Only actionable states speak; Layer 2: Click opens Cert; Layer 3: Studio Telemetry */}
                            {(isLossy || isSuspect || studioTelemetry) && (
                              <button
                                type="button"
                                onClick={() =>
                                  openForLocalTrack({
                                    localTrackId: t.local_track_id!,
                                    title: t.title,
                                    artist: t.artist_name,
                                    album: title,
                                  })
                                }
                                className="pd-press cursor-pointer"
                                data-pd-tooltip="Open Mastering Details"
                              >
                                {isSuspect ? (
                                  <Badge tone="warn" icon="warning">
                                    Suspect
                                  </Badge>
                                ) : isLossy ? (
                                  <Badge tone="warn">Upgrade</Badge>
                                ) : (
                                  <Badge
                                    tone={
                                      t.local_quality_tier === 'hires_verified' ? 'hires' : 'ok'
                                    }
                                  >
                                    {t.local_codec?.toUpperCase() || 'FLAC'}
                                  </Badge>
                                )}
                              </button>
                            )}
                          </div>
                        ) : undefined
                      }
                      job={job}
                      optimisticQueued={!!optimisticKeys[tKey]}
                      idleLabel="Grab"
                      onDownload={() =>
                        enqueueMut.mutate({
                          items: [
                            {
                              target_artist: t.artist_name,
                              target_album: title,
                              target_track: t.title,
                              target_track_number: t.track_number,
                              target_disc_number: t.disc_number,
                              target_duration_ms: t.duration_ms,
                              target_isrc: t.isrc,
                              catalog_album_id: catAlbum?.id,
                              catalog_track_id: t.id,
                              cover_url: catAlbum?.cover_url,
                              require_selection: settings?.manual_source_selection ?? false,
                            },
                          ],
                          openPickerIfManual: true,
                        })
                      }
                      onChooseSource={() =>
                        enqueueMut.mutate({
                          items: [
                            {
                              target_artist: t.artist_name,
                              target_album: title,
                              target_track: t.title,
                              target_track_number: t.track_number,
                              target_disc_number: t.disc_number,
                              target_duration_ms: t.duration_ms,
                              target_isrc: t.isrc,
                              catalog_album_id: catAlbum?.id,
                              catalog_track_id: t.id,
                              cover_url: catAlbum?.cover_url,
                              require_selection: true,
                            },
                          ],
                          openPickerIfManual: true,
                        })
                      }
                    />
                    )
                  }
                />
              );
            })}
          </div>
        ) : (
          <div className="divide-y divide-[var(--pd-hairline)]">
            {localTracks.map((t) => {
              const isLossy =
                t.quality_tier === 'lossy_upgradeable' || t.codec?.toLowerCase() === 'mp3';
              const isSuspect = t.quality_tier === 'suspect';
              const specLabel = formatTelemetrySpec({
                codec: t.codec,
                bitDepth: t.bit_depth,
                sampleRate: t.sample_rate,
                bitrateKbps: t.bitrate_kbps,
              });
              const trackSrcUrl = mediaUrl(`/api/v1/stream/local/${t.id}`) ?? '';

              const handlePlayLocal = () => {
                playTrack(
                  {
                    title: t.title,
                    artist: t.artist_name,
                    album: title,
                    coverUrl: coverSrc,
                    srcUrl: trackSrcUrl,
                    localAlbumId: effectiveLocalAlbumId,
                    catalogProvider: resolvedProvider ?? null,
                    catalogId: resolvedId ?? null,
                    localArtistId,
                    catalogArtistProvider: catAlbum?.provider ?? null,
                    catalogArtistId: catAlbum?.artist_id ?? null,
                  },
                  playableQueue,
                );
              };

              return (
                <TrackRow
                  key={t.id}
                  trackNumber={t.track_number ?? '—'}
                  title={t.title}
                  duration={fmtMs(t.duration_ms)}
                  hasActions={localListHasActions}
                  active={Boolean(trackSrcUrl && currentTrackUrl === trackSrcUrl)}
                  onPlay={handlePlayLocal}
                  playLabel={`Play ${t.title}`}
                  onContextMenu={(e) =>
                    openCrateContextMenu(
                      e,
                      [
                        {
                          label: 'Play Track',
                          icon: 'play_arrow',
                          onSelect: handlePlayLocal,
                        },
                        {
                          label: 'Mastering Details',
                          icon: 'graphic_eq',
                          onSelect: () =>
                            openForLocalTrack({
                              localTrackId: t.id,
                              title: t.title,
                              artist: t.artist_name,
                              album: title,
                              existingAuditJson: t.audit_json,
                            }),
                        },
                        { type: 'separator' },
                        {
                          label: 'Copy Track Title',
                          icon: 'content_copy',
                          onSelect: () =>
                            void copyTextWithToast(`${t.artist_name} — ${t.title}`, 'Copied track'),
                        },
                        ...(t.file_path
                          ? [
                              {
                                label: 'Copy File Path',
                                icon: 'content_copy',
                                onSelect: () =>
                                  void copyTextWithToast(t.file_path, 'Copied file path'),
                              },
                            ]
                          : []),
                        ...(!isNativeMobile()
                          ? [
                              { type: 'separator' as const },
                              {
                                label: 'Reveal in Explorer',
                                icon: 'folder_open',
                                onSelect: () => {
                                  void api.revealInExplorer({ track_id: t.id }).catch((err) =>
                                    pushToast({
                                      title: 'Could not open Explorer',
                                      subtitle: (err as Error).message,
                                      tone: 'error',
                                    }),
                                  );
                                },
                              },
                            ]
                          : []),
                      ],
                      t.title,
                    )
                  }
                  actions={
                    isSuspect || isLossy || studioTelemetry ? (
                      <button
                        type="button"
                        onClick={() =>
                          openForLocalTrack({
                            localTrackId: t.id,
                            title: t.title,
                            artist: t.artist_name,
                            album: title,
                            existingAuditJson: t.audit_json,
                          })
                        }
                        className="pd-press cursor-pointer"
                        data-pd-tooltip="Open Mastering Details"
                      >
                        {isSuspect ? (
                          <Badge tone="warn" icon="warning">
                            Suspect
                          </Badge>
                        ) : isLossy ? (
                          <Badge tone="warn">Upgrade</Badge>
                        ) : (
                          <Badge tone={t.quality_tier === 'hires_verified' ? 'hires' : 'ok'}>
                            {specLabel}
                          </Badge>
                        )}
                      </button>
                    ) : null
                  }
                />
              );
            })}
          </div>
        )}
      </Card>

      {/* Merge with another edition modal */}
      <Modal
        open={mergeModalOpen}
        onClose={() => setMergeModalOpen(false)}
        title="Merge with another edition"
        subtitle={`Share owned tracks between "${title}" and a deluxe, bonus, or alternate edition.`}
        maxWidth="sm"
      >
        {pairCandidates.length === 0 ? (
          <p className="pd-body-sm text-[var(--pd-ink-2)]">
            No other local editions by {artistName || 'this artist'} were found.
          </p>
        ) : (
          <div className="space-y-1">
            {pairCandidates.map((cand) => (
              <button
                key={cand.id}
                type="button"
                onClick={() => addPairMut.mutate(cand.id)}
                disabled={addPairMut.isPending}
                style={{ borderRadius: 'var(--r-sm)' }}
                className="flex h-10 w-full cursor-pointer items-center justify-between gap-3 px-3 text-left text-[13px] font-medium text-[var(--pd-ink-1)] transition-colors hover:bg-[var(--pd-glass-hover)] disabled:opacity-50"
              >
                <span className="truncate">{cand.title}</span>
                <span className="pd-caption pd-tabular shrink-0 text-[var(--pd-ink-3)]">
                  {cand.owned_tracks} {cand.owned_tracks === 1 ? 'track' : 'tracks'}
                </span>
              </button>
            ))}
          </div>
        )}
      </Modal>

      <ArtworkLightbox
        open={lightboxOpen}
        onClose={() => setLightboxOpen(false)}
        src={coverPrimary}
        previewSrc={coverPrimary}
        fallbackSrc={coverFallback}
        alt={title}
        title={title}
        subtitle={artistName || undefined}
        shape="square"
      />
    </div>
  );
}
