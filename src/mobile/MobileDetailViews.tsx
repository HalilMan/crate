import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../api/client';
import type {
  CatalogAlbumResult,
  DownloadJob,
  ForensicsReport,
  LocalAlbum,
  LocalTrack,
} from '../api/types';
import { usePlayerStore, type PlayerTrack } from '../components/MiniPlayerBar';
import { formatAudioSpec } from '../components/QualityBadge';
import { useAmbientArtworkColor } from '../lib/artworkColor';
import { mediaUrl, useConnectionStore } from '../state/connection';
import {
  findJobForTrack,
  useDownloadsUiStore,
  useEnqueueDownloads,
  useLiveDownloadJobs,
} from '../state/downloadsUi';
import { getPublicAlbumOffline, useOfflineQueueStore } from '../state/offlineQueue';
import { useUiPrefsStore } from '../state/uiPrefs';
import {
  ArtworkLightbox,
  Badge,
  Button,
  CoverImage,
  EmptyState,
  Icon,
  IconButton,
  MarqueeText,
  Skeleton,
  copyTextWithToast,
} from '../ui';
import { hapticMedium } from './mobileNative';
import {
  MobileActionSheet,
  type MobileActionSheetItem,
  type MobileCertPayload,
} from './MobileSheets';
import { useElasticRail } from './useElasticRail';
import { useLongPress } from './useLongPress';

export interface MobileHeaderActionConfig {
  label: string;
  onPress: () => void;
}

function rgbTripletToHex(rgb: string | null): string | null {
  if (!rgb) return null;
  const parts = rgb.split(',').map((p) => Number.parseInt(p.trim(), 10));
  if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) return null;
  const toHex = (n: number) => Math.max(0, Math.min(255, n)).toString(16).padStart(2, '0');
  return `#${toHex(parts[0])}${toHex(parts[1])}${toHex(parts[2])}`.toUpperCase();
}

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
  if (hours > 0) return mins > 0 ? `${hours} hr ${mins} min` : `${hours} hr`;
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

function normalizeReleaseTitle(raw: string): string {
  return raw
    .toLowerCase()
    .replace(
      /\s*[\(\[]\s*(deluxe|expanded|remaster(?:ed)?|explicit|clean|bonus|anniversary|edition|version)[^\)\]]*[\)\]]/gi,
      '',
    )
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function MobileLongPressTrackRow({
  trackNumber,
  title,
  subtitle,
  active,
  playing,
  muted,
  canPlay,
  onTap,
  onLongPress,
  trailing,
}: {
  trackNumber: number | string;
  title: string;
  subtitle: string;
  active?: boolean;
  playing?: boolean;
  muted?: boolean;
  canPlay?: boolean;
  onTap?: () => void;
  onLongPress: () => void;
  trailing?: ReactNode;
}) {
  const { pressing, handlers, consumeLongPress } = useLongPress({
    delayMs: 450,
    onLongPress,
  });

  return (
    <div
      {...handlers}
      role="button"
      tabIndex={0}
      onClick={() => {
        if (consumeLongPress()) return;
        if (canPlay && onTap) onTap();
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          if (canPlay && onTap) onTap();
        }
      }}
      style={{
        backgroundColor: pressing ? 'var(--pd-surface-2)' : undefined,
        WebkitTouchCallout: 'none',
      }}
      className={`flex min-h-[54px] w-full select-none items-center gap-3 py-2.5 text-left transition-colors ${
        canPlay ? 'cursor-pointer active:bg-[var(--pd-surface-2)]/70' : ''
      } ${muted ? 'opacity-70' : ''}`}
    >
      <div className="pd-caption pd-tabular flex w-7 shrink-0 items-center justify-center text-[var(--pd-ink-3)]">
        {active ? (
          <span
            className="pd-eq-bars"
            data-playing={playing ? 'true' : 'false'}
            aria-label={playing ? 'Playing' : 'Paused'}
          >
            <span className="pd-eq-bar" />
            <span className="pd-eq-bar" />
            <span className="pd-eq-bar" />
            <span className="pd-eq-bar" />
            <span className="pd-eq-bar" />
          </span>
        ) : (
          <span>{trackNumber}</span>
        )}
      </div>

      <div className="min-w-0 flex-1">
        <MarqueeText
          as="p"
          className={`pd-body-md font-medium ${
            active ? 'text-[var(--pd-accent)]' : 'text-[var(--pd-ink-1)]'
          }`}
        >
          {title}
        </MarqueeText>
        <p className="pd-caption pd-tabular truncate text-[var(--pd-ink-2)]">{subtitle}</p>
      </div>

      {trailing && (
        <div
          data-longpress-ignore="true"
          onClick={(e) => e.stopPropagation()}
          className="flex shrink-0 items-center gap-1.5"
        >
          {trailing}
        </div>
      )}
    </div>
  );
}

export function MobileAlbumView({
  mode,
  localAlbumId,
  catalogProvider,
  catalogId,
  onOpenLocalArtist,
  onOpenCatalogArtist,
  onOpenPicker,
  onOpenCert,
  onRegisterHeaderAction,
}: {
  mode: 'local' | 'catalog' | 'offline';
  localAlbumId?: number;
  catalogProvider?: string;
  catalogId?: string;
  onOpenLocalArtist?: (artistId: number) => void;
  onOpenCatalogArtist?: (provider: string, id: string) => void;
  onOpenPicker: (job: DownloadJob) => void;
  onOpenCert: (cert: MobileCertPayload) => void;
  onRegisterHeaderAction?: (action: MobileHeaderActionConfig | null) => void;
}) {
  const qc = useQueryClient();
  const pcStatus = useConnectionStore((s) => s.pcStatus);
  const isOnline = pcStatus === 'online' && mode !== 'offline';
  const studioTelemetry = useUiPrefsStore((s) => s.studioTelemetry);
  const playTrack = usePlayerStore((s) => s.playTrack);
  const currentTrackUrl = usePlayerStore((s) => s.current?.srcUrl ?? null);
  const isPlayerPlaying = usePlayerStore((s) => s.playing);
  const pushToast = useDownloadsUiStore((s) => s.pushToast);
  const enqueueMut = useEnqueueDownloads();
  const enqueueOffline = useOfflineQueueStore((s) => s.enqueueOffline);
  const { data: jobs = [] } = useLiveDownloadJobs();

  const [coverLightboxOpen, setCoverLightboxOpen] = useState(false);
  const [coverBust, setCoverBust] = useState(0);
  const [auditingTrackId, setAuditingTrackId] = useState<number | null>(null);
  const [menuTarget, setMenuTarget] = useState<{
    title: string;
    subtitle?: string;
    coverUrl?: string | null;
    actions: MobileActionSheetItem[];
  } | null>(null);

  const localQuery = useQuery({
    queryKey: ['library', 'album', localAlbumId],
    queryFn: () => api.getAlbumDetail(localAlbumId!),
    enabled: !!localAlbumId && isOnline,
  });

  const resolvedProvider =
    mode === 'catalog' || mode === 'offline'
      ? catalogProvider
      : (localQuery.data?.album.catalog_provider ?? undefined);
  const resolvedId =
    mode === 'catalog' || mode === 'offline'
      ? catalogId
      : (localQuery.data?.album.catalog_id ?? undefined);

  const catalogQuery = useQuery({
    queryKey: [
      'catalog',
      'album',
      mode === 'offline' || !isOnline ? 'offline' : 'pc',
      resolvedProvider?.trim().toLowerCase(),
      resolvedId?.trim().toLowerCase(),
      localAlbumId ?? null,
    ],
    queryFn: () =>
      mode === 'offline' || !isOnline
        ? getPublicAlbumOffline(resolvedProvider!, resolvedId!)
        : api.getCatalogAlbum(resolvedProvider!, resolvedId!, localAlbumId),
    enabled: !!resolvedProvider && !!resolvedId,
    staleTime: 30 * 60 * 1000,
    gcTime: 60 * 60 * 1000,
  });

  const fixCoverMut = useMutation({
    mutationFn: () => api.fixAlbumCover(effectiveLocalId!),
    onSuccess: () => {
      setCoverBust((v) => v + 1);
      qc.invalidateQueries({ queryKey: ['library'] });
      qc.invalidateQueries({ queryKey: ['catalog'] });
      pushToast({ title: 'Updated cover art', subtitle: title, tone: 'success' });
    },
    onError: (err) => {
      pushToast({
        title: 'Cover fetch failed',
        subtitle: (err as Error).message,
        tone: 'error',
      });
    },
  });

  const trashAndRepickMut = useMutation({
    mutationFn: (jobId: string) => api.trashAndRepickJob(jobId),
    onSuccess: (job) => {
      qc.invalidateQueries({ queryKey: ['downloads'] });
      onOpenPicker(job);
    },
    onError: (err) => {
      pushToast({
        title: 'Trash & Repick failed',
        subtitle: (err as Error).message,
        tone: 'error',
      });
    },
  });

  const catAlbum = catalogQuery.data?.album;
  const effectiveLocalId = localAlbumId ?? catAlbum?.local_album_id ?? null;
  const catTracks = catalogQuery.data?.tracks ?? [];
  const localTracks = localQuery.data?.tracks ?? [];
  const localById = useMemo(() => {
    const map = new Map<number, LocalTrack>();
    for (const tr of localTracks) map.set(tr.id, tr);
    return map;
  }, [localTracks]);

  const missingTracks = catTracks.filter((t) => !t.local_track_id);
  const title = catAlbum?.title ?? localQuery.data?.album.title ?? 'Album';
  const artistName = catAlbum?.artist_name ?? localQuery.data?.album.artist_name ?? '';
  const releaseType = formatReleaseType(catAlbum?.release_type ?? localQuery.data?.album.release_type);
  const releaseYear =
    catAlbum?.release_date?.slice(0, 4) ??
    (localQuery.data?.album.release_year ? String(localQuery.data.album.release_year) : null);
  const localArtistId = localQuery.data?.album.artist_id ?? null;
  const localFolderPath = localQuery.data?.album.folder_path ?? null;

  const localArtUrl = effectiveLocalId
    ? mediaUrl(`/api/v1/artwork/album/${effectiveLocalId}${coverBust ? `?v=${coverBust}` : ''}`)
    : null;
  const catalogCoverUrl = catAlbum?.cover_url ?? localQuery.data?.album.cover_url ?? null;
  const coverPrimary = effectiveLocalId ? localArtUrl : catalogCoverUrl;
  const coverFallback = effectiveLocalId ? catalogCoverUrl : null;
  const coverSrc = coverPrimary ?? coverFallback;
  const ambientRgb = useAmbientArtworkColor(coverSrc);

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
  const totalDurationMs = useMemo(() => {
    const srcList = catTracks.length > 0 ? catTracks : localTracks;
    return srcList.reduce((acc, t) => acc + (t.duration_ms ?? 0), 0);
  }, [catTracks, localTracks]);
  const totalDurationLabel = fmtTotalDuration(totalDurationMs);

  const playableQueue = useMemo<PlayerTrack[]>(() => {
    const albumMeta = {
      localAlbumId: effectiveLocalId,
      catalogProvider: resolvedProvider ?? null,
      catalogId: resolvedId ?? null,
      localArtistId,
      catalogArtistProvider: catAlbum?.provider ?? null,
      catalogArtistId: catAlbum?.artist_id ?? null,
    };
    if (catTracks.length > 0) {
      return catTracks
        .filter((t) => (t.local_track_id && isOnline) || t.preview_url)
        .map((t) => ({
          title: t.title,
          artist: t.artist_name || artistName,
          album: title,
          coverUrl: coverSrc,
          srcUrl:
            t.local_track_id && isOnline
              ? (mediaUrl(`/api/v1/stream/local/${t.local_track_id}`) ?? '')
              : (t.preview_url ?? ''),
          isPreview: !(t.local_track_id && isOnline),
          localTrackId: t.local_track_id ?? null,
          ...albumMeta,
        }));
    }
    if (!isOnline) return [];
    return localTracks.map((t) => ({
      title: t.title,
      artist: t.artist_name || artistName,
      album: title,
      coverUrl: coverSrc,
      srcUrl: mediaUrl(`/api/v1/stream/local/${t.id}`) ?? '',
      localTrackId: t.id,
      ...albumMeta,
    }));
  }, [
    catTracks,
    localTracks,
    isOnline,
    artistName,
    title,
    coverSrc,
    effectiveLocalId,
    resolvedProvider,
    resolvedId,
    localArtistId,
    catAlbum?.provider,
    catAlbum?.artist_id,
  ]);

  const hasLocalPlayable = playableQueue.some((t) => !t.isPreview);

  const inspectTrackCertificate = useCallback(
    async (opts: {
      localTrackId: number;
      trackTitle: string;
      trackArtist: string;
      existingAuditJson?: string | null;
    }) => {
      if (opts.existingAuditJson) {
        try {
          const parsed = JSON.parse(opts.existingAuditJson) as ForensicsReport;
          onOpenCert({
            title: opts.trackTitle,
            artist: opts.trackArtist,
            album: title,
            report: parsed,
          });
          return;
        } catch {
          // fall through to live audit
        }
      }
      if (auditingTrackId !== null) return;
      setAuditingTrackId(opts.localTrackId);
      try {
        const res = await api.auditLocalTrack(opts.localTrackId);
        onOpenCert({
          title: opts.trackTitle,
          artist: opts.trackArtist,
          album: title,
          report: res.report,
        });
      } catch (err) {
        pushToast({
          title: 'Mastering audit failed',
          subtitle: (err as Error).message || 'Could not inspect audio file',
          tone: 'error',
        });
      } finally {
        setAuditingTrackId(null);
      }
    },
    [auditingTrackId, onOpenCert, pushToast, title],
  );

  const handleGrabMissing = useCallback(async () => {
    const targets = missingTracks.length ? missingTracks : catTracks;
    if (!targets.length) return;
    const inputs = targets.map((t) => ({
      target_artist: t.artist_name || artistName,
      target_album: title,
      target_track: t.title,
      target_track_number: t.track_number,
      target_disc_number: t.disc_number,
      target_duration_ms: t.duration_ms,
      target_isrc: t.isrc,
      catalog_album_id: catAlbum?.id,
      catalog_track_id: t.id,
      cover_url: catAlbum?.cover_url,
    }));
    if (!isOnline) {
      hapticMedium();
      const added = await enqueueOffline(inputs);
      pushToast({
        title: `Queued ${added} track${added === 1 ? '' : 's'} offline`,
        subtitle: title,
      });
      return;
    }
    hapticMedium();
    enqueueMut.mutate({
      items: inputs,
      toastTitle: `Grabbing ${inputs.length} missing tracks`,
      toastSubtitle: title,
    });
  }, [missingTracks, catTracks, artistName, title, catAlbum, isOnline, enqueueOffline, pushToast, enqueueMut]);

  const handlePlayAlbum = useCallback(() => {
    if (playableQueue.length === 0) return;
    playTrack(playableQueue[0]!, playableQueue);
  }, [playableQueue, playTrack]);

  const openAlbumOverflow = useCallback(() => {
    const actions: MobileActionSheetItem[] = [];
    if (playableQueue.length > 0) {
      actions.push({
        label: hasLocalPlayable ? 'Play Album' : 'Preview Album',
        icon: 'play_arrow',
        onSelect: handlePlayAlbum,
      });
    }
    if (missingTracks.length > 0 || (!isOnline && catTracks.length > 0)) {
      actions.push({
        label: isOnline
          ? `Grab Missing (${missingTracks.length})`
          : `Queue Album Offline (${catTracks.length})`,
        icon: isOnline ? 'download' : 'cloud_off',
        onSelect: () => void handleGrabMissing(),
      });
    }
    if (coverSrc) {
      actions.push({
        label: 'View Cover Full Size',
        icon: 'zoom_in',
        onSelect: () => setCoverLightboxOpen(true),
      });
    }
    if (effectiveLocalId && isOnline) {
      actions.push({
        label: 'Fix Cover Art',
        icon: 'image',
        onSelect: () => fixCoverMut.mutate(),
      });
    }
    actions.push({
      label: 'Copy Album Title',
      icon: 'content_copy',
      onSelect: () =>
        void copyTextWithToast(artistName ? `${artistName} — ${title}` : title, 'Copied album title'),
    });
    if (localFolderPath) {
      actions.push({
        label: 'Copy Folder Path',
        icon: 'folder_copy',
        onSelect: () => void copyTextWithToast(localFolderPath, 'Copied folder path'),
      });
    }
    setMenuTarget({
      title,
      subtitle: artistName || releaseType,
      coverUrl: coverSrc,
      actions,
    });
  }, [
    playableQueue.length,
    hasLocalPlayable,
    handlePlayAlbum,
    missingTracks.length,
    isOnline,
    catTracks.length,
    handleGrabMissing,
    coverSrc,
    effectiveLocalId,
    fixCoverMut,
    artistName,
    title,
    localFolderPath,
    releaseType,
  ]);

  // Register SINGLE top app bar overflow ⋮ button via stable ref (zero effect loops, zero duplicate ⋮ buttons)
  const albumOverflowRef = useRef(openAlbumOverflow);
  albumOverflowRef.current = openAlbumOverflow;
  useEffect(() => {
    if (!onRegisterHeaderAction) return;
    onRegisterHeaderAction({
      label: `More options for ${title}`,
      onPress: () => albumOverflowRef.current(),
    });
    return () => onRegisterHeaderAction(null);
  }, [onRegisterHeaderAction, title]);

  const canOpenArtist = Boolean(
    (localArtistId && onOpenLocalArtist) ||
      (catAlbum?.provider && catAlbum?.artist_id && onOpenCatalogArtist),
  );
  const handleArtistClick = () => {
    if (localArtistId && onOpenLocalArtist) {
      onOpenLocalArtist(localArtistId);
    } else if (catAlbum?.provider && catAlbum?.artist_id && onOpenCatalogArtist) {
      onOpenCatalogArtist(catAlbum.provider, catAlbum.artist_id);
    }
  };

  const metaParts: string[] = [];
  if (releaseYear) metaParts.push(releaseYear);
  if (releaseType) metaParts.push(releaseType);
  if (totalCount > 0) metaParts.push(`${totalCount} ${totalCount === 1 ? 'track' : 'tracks'}`);
  if (totalDurationLabel) metaParts.push(totalDurationLabel);

  const showPrimaryPlay =
    hasLocalPlayable || (playableQueue.length > 0 && missingTracks.length === 0);
  const isInitialLoading =
    localTracks.length === 0 &&
    catTracks.length === 0 &&
    (localQuery.isLoading || catalogQuery.isLoading);

  const openTrackMenu = (opts: {
    trackTitle: string;
    trackArtist: string;
    trackNumber?: number | null;
    discNumber?: number | null;
    durationMs?: number | null;
    isrc?: string | null;
    catalogTrackId?: string | null;
    localTrackId?: number | null;
    localQualityTier?: string | null;
    localCodec?: string | null;
    existingAuditJson?: string | null;
    canPlay: boolean;
    isPreview: boolean;
    onPlay: () => void;
    job?: DownloadJob;
  }) => {
    const actions: MobileActionSheetItem[] = [];
    const isLossy =
      opts.localQualityTier === 'lossy_upgradeable' || opts.localCodec?.toLowerCase() === 'mp3';
    const isSuspect = opts.localQualityTier === 'suspect';

    if (opts.canPlay) {
      actions.push({
        label: opts.isPreview ? 'Play 30s Preview' : 'Play',
        icon: 'play_arrow',
        onSelect: opts.onPlay,
      });
    }

    if (isOnline) {
      if (opts.job) {
        actions.push({
          label: 'Pick Source',
          icon: 'tune',
          onSelect: () => onOpenPicker(opts.job!),
        });
      } else {
        actions.push({
          label: 'Pick Source',
          icon: 'tune',
          onSelect: () => {
            enqueueMut.mutate({
              items: [
                {
                  target_artist: opts.trackArtist,
                  target_album: title,
                  target_track: opts.trackTitle,
                  target_track_number: opts.trackNumber ?? null,
                  target_disc_number: opts.discNumber ?? null,
                  target_duration_ms: opts.durationMs ?? null,
                  target_isrc: opts.isrc ?? null,
                  catalog_album_id: catAlbum?.id ?? null,
                  catalog_track_id: opts.catalogTrackId ?? null,
                  cover_url: catAlbum?.cover_url ?? coverSrc ?? null,
                  replace_local_track_id: opts.localTrackId ?? null,
                  require_selection: true,
                },
              ],
              openPickerIfManual: true,
            });
          },
        });
      }
    }

    if (opts.localTrackId && isOnline) {
      actions.push({
        label: 'Mastering Certificate',
        icon: 'graphic_eq',
        onSelect: () =>
          void inspectTrackCertificate({
            localTrackId: opts.localTrackId!,
            trackTitle: opts.trackTitle,
            trackArtist: opts.trackArtist,
            existingAuditJson: opts.existingAuditJson,
          }),
      });

      if (isLossy || isSuspect || !opts.job) {
        actions.push({
          label: isLossy ? 'Upgrade to Lossless' : 'Upgrade',
          icon: 'upgrade',
          onSelect: () => {
            hapticMedium();
            enqueueMut.mutate({
              items: [
                {
                  target_artist: opts.trackArtist,
                  target_album: title,
                  target_track: opts.trackTitle,
                  target_track_number: opts.trackNumber ?? null,
                  target_disc_number: opts.discNumber ?? null,
                  target_duration_ms: opts.durationMs ?? null,
                  target_isrc: opts.isrc ?? null,
                  catalog_album_id: catAlbum?.id ?? null,
                  catalog_track_id: opts.catalogTrackId ?? null,
                  cover_url: catAlbum?.cover_url ?? coverSrc ?? null,
                  replace_local_track_id: opts.localTrackId!,
                },
              ],
              toastTitle: `Upgrading ${opts.trackTitle}`,
              toastSubtitle: title,
            });
          },
        });
      }
    } else if (!opts.localTrackId) {
      actions.push({
        label: isOnline ? 'Grab Track' : 'Queue Offline',
        icon: isOnline ? 'download' : 'cloud_off',
        onSelect: async () => {
          const item = {
            target_artist: opts.trackArtist,
            target_album: title,
            target_track: opts.trackTitle,
            target_track_number: opts.trackNumber ?? null,
            target_disc_number: opts.discNumber ?? null,
            target_duration_ms: opts.durationMs ?? null,
            target_isrc: opts.isrc ?? null,
            catalog_album_id: catAlbum?.id ?? null,
            catalog_track_id: opts.catalogTrackId ?? null,
            cover_url: catAlbum?.cover_url ?? coverSrc ?? null,
          };
          if (!isOnline) {
            hapticMedium();
            await enqueueOffline([item]);
            pushToast({ title: `Queued offline: ${opts.trackTitle}`, subtitle: opts.trackArtist });
          } else {
            hapticMedium();
            enqueueMut.mutate({ items: [item] });
          }
        },
      });
    }

    actions.push({
      label: 'Copy Track Title',
      icon: 'content_copy',
      onSelect: () =>
        void copyTextWithToast(`${opts.trackArtist} — ${opts.trackTitle}`, 'Copied track'),
    });

    if (isOnline && (opts.job || opts.localTrackId)) {
      actions.push({
        label: 'Trash & Repick',
        icon: 'delete_sweep',
        destructive: true,
        onSelect: () => {
          if (opts.job) {
            trashAndRepickMut.mutate(opts.job.id);
          } else if (opts.localTrackId) {
            enqueueMut.mutate({
              items: [
                {
                  target_artist: opts.trackArtist,
                  target_album: title,
                  target_track: opts.trackTitle,
                  target_track_number: opts.trackNumber ?? null,
                  target_disc_number: opts.discNumber ?? null,
                  target_duration_ms: opts.durationMs ?? null,
                  target_isrc: opts.isrc ?? null,
                  catalog_album_id: catAlbum?.id ?? null,
                  catalog_track_id: opts.catalogTrackId ?? null,
                  cover_url: catAlbum?.cover_url ?? coverSrc ?? null,
                  replace_local_track_id: opts.localTrackId,
                  require_selection: true,
                },
              ],
              openPickerIfManual: true,
              toastTitle: `Repicking ${opts.trackTitle}`,
              toastSubtitle: 'Choose a fresh lossless source',
            });
          }
        },
      });
    }

    setMenuTarget({
      title: opts.trackTitle,
      subtitle: `${opts.trackArtist} · ${title}`,
      coverUrl: coverSrc,
      actions,
    });
  };

  const hasGrabAction = missingTracks.length > 0 || (!isOnline && catTracks.length > 0);
  const hasPlayAction = playableQueue.length > 0;
  const dualHeroActions = hasGrabAction && hasPlayAction;

  return (
    <div className="space-y-2">
      {/* Container-Free P1A Album Hero flowing seamlessly behind the transparent top bar */}
      <section
        style={{
          paddingTop: 'calc(var(--p1a-safe-top, env(safe-area-inset-top, 0px)) + var(--p1a-topbar-h, 56px) + 8px)',
          backgroundImage: ambientRgb
            ? `radial-gradient(ellipse 115% 100% at 50% 0%, rgba(${ambientRgb}, 0.34), transparent 76%)`
            : `radial-gradient(ellipse 115% 100% at 50% 0%, var(--pd-accent-soft), transparent 76%)`,
        }}
        className="-mx-4 px-4 pb-2"
      >
        <div className="flex items-start gap-4">
          <button
            type="button"
            disabled={!coverSrc}
            onClick={() => coverSrc && setCoverLightboxOpen(true)}
            aria-label={`View full size cover for ${title}`}
            style={{
              borderRadius: 'var(--r-md)',
              boxShadow: '0 10px 28px rgba(0, 0, 0, 0.34)',
            }}
            className="h-28 w-28 shrink-0 cursor-zoom-in overflow-hidden bg-[var(--pd-surface-2)] disabled:cursor-default"
          >
            <CoverImage
              src={coverPrimary}
              fallbackSrc={coverFallback}
              alt={title}
              radius="md"
              loading="eager"
              className="h-full w-full object-cover"
            />
          </button>

          <div className="min-w-0 flex-1 pt-0.5">
            <MarqueeText as="h1" className="pd-display-md selectable text-[var(--pd-ink-1)]">
              {title}
            </MarqueeText>
            <button
              type="button"
              disabled={!canOpenArtist}
              onClick={handleArtistClick}
              className={`pd-body-sm -my-2 inline-flex min-h-[44px] max-w-full items-center text-left font-medium ${
                canOpenArtist
                  ? 'cursor-pointer text-[var(--pd-ink-1)] hover:underline'
                  : 'text-[var(--pd-ink-2)]'
              }`}
            >
              <MarqueeText as="span" className="max-w-full">
                {artistName}
              </MarqueeText>
            </button>
            <p className="pd-caption pd-tabular mt-1 text-[var(--pd-ink-2)]">
              {metaParts.join(' · ')}
            </p>
            {effectiveLocalId && missingTracks.length > 0 && isOnline && (
              <p className="pd-micro pd-tabular mt-1 text-[var(--pd-accent)]">
                {missingTracks.length} {missingTracks.length === 1 ? 'track' : 'tracks'} missing
              </p>
            )}
          </div>
        </div>

        {/* Compact single-row 44px Hero Actions sitting snugly beneath cover */}
        {(hasPlayAction || hasGrabAction) && (
          <div className="mt-2.5 flex items-center gap-2">
            {showPrimaryPlay && hasPlayAction && (
              <Button
                variant="primary"
                size={dualHeroActions ? 'md' : 'lg'}
                icon="play_arrow"
                iconFilled
                onClick={handlePlayAlbum}
                style={
                  dualHeroActions
                    ? { height: 'var(--pd-h-lg)', paddingLeft: '16px', paddingRight: '16px', gap: '6px' }
                    : undefined
                }
                className={dualHeroActions ? 'shrink-0' : 'flex-1'}
              >
                {hasLocalPlayable ? 'Play' : 'Preview'}
              </Button>
            )}

            {hasGrabAction && (
              <Button
                variant={showPrimaryPlay ? 'secondary' : 'primary'}
                size={dualHeroActions ? 'md' : 'lg'}
                icon={isOnline ? 'download' : 'cloud_off'}
                onClick={() => void handleGrabMissing()}
                style={
                  dualHeroActions
                    ? { height: 'var(--pd-h-lg)', paddingLeft: '14px', paddingRight: '14px', gap: '6px' }
                    : undefined
                }
                className="min-w-0 flex-1"
              >
                {isOnline
                  ? `Grab Missing (${missingTracks.length})`
                  : `Queue Offline (${catTracks.length})`}
              </Button>
            )}

            {!showPrimaryPlay && hasPlayAction && (
              <Button
                variant="secondary"
                size="md"
                icon="play_arrow"
                iconFilled
                onClick={handlePlayAlbum}
                style={{
                  height: 'var(--pd-h-lg)',
                  paddingLeft: '14px',
                  paddingRight: '14px',
                  gap: '6px',
                  borderRadius: 'var(--r-pill)',
                }}
                className="shrink-0"
              >
                Preview
              </Button>
            )}
          </div>
        )}
      </section>

      {/* Only show skeletons when NEITHER local nor catalog tracks are loaded (prevents loading jump) */}
      {isInitialLoading ? (
        <div className="divide-y divide-[var(--pd-hairline)]">
          {Array.from({ length: 7 }).map((_, i) => (
            <div key={i} className="flex min-h-[54px] items-center gap-3 py-2.5">
              <Skeleton className="h-4 w-5 shrink-0" radius="sm" />
              <div className="flex-1 space-y-1.5">
                <Skeleton className="h-3.5 w-2/3" radius="sm" />
                <Skeleton className="h-2.5 w-1/3" radius="sm" />
              </div>
            </div>
          ))}
        </div>
      ) : (
        <section>
          {catTracks.length > 0 ? (
            <div className="divide-y divide-[var(--pd-hairline)]">
              {catTracks.map((t) => {
                const trackArtist = t.artist_name || artistName;
                const matchedLocal = t.local_track_id ? localById.get(t.local_track_id) : undefined;
                const job = isOnline
                  ? findJobForTrack(jobs, {
                      catalogTrackId: t.id,
                      artist: trackArtist,
                      track: t.title,
                    })
                  : undefined;
                const activeJob =
                  job &&
                  [
                    'queued',
                    'awaiting_selection',
                    'searching',
                    'downloading',
                    'verifying',
                    'importing',
                  ].includes(job.status);

                const trackSrcUrl =
                  t.local_track_id && isOnline
                    ? (mediaUrl(`/api/v1/stream/local/${t.local_track_id}`) ?? '')
                    : (t.preview_url ?? '');
                const canPlay = Boolean(trackSrcUrl);
                const isPlayingRow = Boolean(trackSrcUrl && currentTrackUrl === trackSrcUrl);

                const isLossy =
                  t.local_quality_tier === 'lossy_upgradeable' ||
                  t.local_codec?.toLowerCase() === 'mp3';
                const isSuspect = t.local_quality_tier === 'suspect';
                const isAuditing = Boolean(t.local_track_id && auditingTrackId === t.local_track_id);

                const handlePlay = () => {
                  if (!canPlay) return;
                  playTrack(
                    {
                      title: t.title,
                      artist: trackArtist,
                      album: title,
                      coverUrl: coverSrc,
                      srcUrl: trackSrcUrl,
                      isPreview: !(t.local_track_id && isOnline),
                      localTrackId: t.local_track_id ?? null,
                      localAlbumId: effectiveLocalId,
                      catalogProvider: resolvedProvider ?? null,
                      catalogId: resolvedId ?? null,
                      localArtistId,
                      catalogArtistProvider: catAlbum?.provider ?? null,
                      catalogArtistId: catAlbum?.artist_id ?? null,
                    },
                    playableQueue,
                  );
                };

                const subtitleParts = [fmtMs(t.duration_ms)];
                if (trackArtist) subtitleParts.push(trackArtist);
                if (t.shared_from_album_title) subtitleParts.push('Shared');

                let trailing: ReactNode = null;
                if (t.local_track_id && isOnline) {
                  if (isAuditing) {
                    trailing = (
                      <Icon
                        name="progress_activity"
                        size={18}
                        className="animate-spin text-[var(--pd-accent)]"
                      />
                    );
                  } else if (isSuspect || isLossy || studioTelemetry) {
                    const specLabel = formatAudioSpec(
                      matchedLocal?.codec ?? t.local_codec,
                      matchedLocal?.bit_depth,
                      matchedLocal?.sample_rate,
                      matchedLocal?.bitrate_kbps,
                    );
                    trailing = (
                      <button
                        type="button"
                        onClick={() =>
                          void inspectTrackCertificate({
                            localTrackId: t.local_track_id!,
                            trackTitle: t.title,
                            trackArtist,
                            existingAuditJson: matchedLocal?.audit_json,
                          })
                        }
                        className="pd-press inline-flex min-h-[44px] items-center"
                        aria-label={`Inspect mastering details for ${t.title}`}
                      >
                        {isSuspect ? (
                          <Badge tone="err" icon="warning">
                            Suspect
                          </Badge>
                        ) : isLossy ? (
                          <Badge tone="warn">Upgrade</Badge>
                        ) : (
                          <Badge tone={t.local_quality_tier === 'hires_verified' ? 'hires' : 'ok'}>
                            {specLabel}
                          </Badge>
                        )}
                      </button>
                    );
                  }
                } else if (activeJob && job) {
                  trailing = (
                    <Button
                      variant="secondary"
                      size="sm"
                      style={{ minHeight: '40px' }}
                      onClick={() => onOpenPicker(job)}
                    >
                      {job.status === 'downloading'
                        ? `${Math.max(0, Math.min(100, Math.round(job.progress || 0)))}%`
                        : job.status === 'awaiting_selection'
                          ? 'Pick'
                          : 'Active'}
                    </Button>
                  );
                } else if (!t.local_track_id) {
                  trailing = (
                    <IconButton
                      icon={isOnline ? 'download' : 'cloud_off'}
                      size="lg"
                      variant="secondary"
                      pill
                      label={isOnline ? `Grab ${t.title}` : `Queue ${t.title}`}
                      onClick={async () => {
                        const item = {
                          target_artist: trackArtist,
                          target_album: title,
                          target_track: t.title,
                          target_track_number: t.track_number,
                          target_disc_number: t.disc_number,
                          target_duration_ms: t.duration_ms,
                          target_isrc: t.isrc,
                          catalog_album_id: catAlbum?.id,
                          catalog_track_id: t.id,
                          cover_url: catAlbum?.cover_url,
                        };
                        if (!isOnline) {
                          hapticMedium();
                          await enqueueOffline([item]);
                          pushToast({ title: `Queued offline: ${t.title}`, subtitle: trackArtist });
                        } else {
                          hapticMedium();
                          enqueueMut.mutate({ items: [item] });
                        }
                      }}
                    />
                  );
                }

                return (
                  <MobileLongPressTrackRow
                    key={t.id}
                    trackNumber={t.track_number}
                    title={t.title}
                    subtitle={subtitleParts.join(' · ')}
                    active={isPlayingRow}
                    playing={isPlayingRow && isPlayerPlaying}
                    muted={!t.local_track_id && !activeJob}
                    canPlay={canPlay}
                    onTap={handlePlay}
                    onLongPress={() =>
                      openTrackMenu({
                        trackTitle: t.title,
                        trackArtist,
                        trackNumber: t.track_number,
                        discNumber: t.disc_number,
                        durationMs: t.duration_ms,
                        isrc: t.isrc,
                        catalogTrackId: t.id,
                        localTrackId: t.local_track_id,
                        localQualityTier: t.local_quality_tier,
                        localCodec: t.local_codec,
                        existingAuditJson: matchedLocal?.audit_json,
                        canPlay,
                        isPreview: !(t.local_track_id && isOnline),
                        onPlay: handlePlay,
                        job,
                      })
                    }
                    trailing={trailing}
                  />
                );
              })}
            </div>
          ) : (
            <div className="divide-y divide-[var(--pd-hairline)]">
              {localTracks.map((t) => {
                const trackArtist = t.artist_name || artistName;
                const trackSrcUrl = isOnline ? (mediaUrl(`/api/v1/stream/local/${t.id}`) ?? '') : '';
                const canPlay = Boolean(trackSrcUrl);
                const isPlayingRow = Boolean(trackSrcUrl && currentTrackUrl === trackSrcUrl);
                const isLossy =
                  t.quality_tier === 'lossy_upgradeable' || t.codec?.toLowerCase() === 'mp3';
                const isSuspect = t.quality_tier === 'suspect';
                const isAuditing = auditingTrackId === t.id;

                const handlePlay = () => {
                  if (!canPlay) return;
                  playTrack(
                    {
                      title: t.title,
                      artist: trackArtist,
                      album: title,
                      coverUrl: coverSrc,
                      srcUrl: trackSrcUrl,
                      localTrackId: t.id,
                      localAlbumId: effectiveLocalId,
                      catalogProvider: resolvedProvider ?? null,
                      catalogId: resolvedId ?? null,
                      localArtistId,
                    },
                    playableQueue,
                  );
                };

                const subtitleParts = [fmtMs(t.duration_ms)];
                if (trackArtist) subtitleParts.push(trackArtist);

                const specLabel = formatAudioSpec(
                  t.codec,
                  t.bit_depth,
                  t.sample_rate,
                  t.bitrate_kbps,
                );

                let trailing: ReactNode = null;
                if (isAuditing) {
                  trailing = (
                    <Icon
                      name="progress_activity"
                      size={18}
                      className="animate-spin text-[var(--pd-accent)]"
                    />
                  );
                } else if (isSuspect || isLossy || studioTelemetry) {
                  trailing = (
                    <button
                      type="button"
                      onClick={() =>
                        void inspectTrackCertificate({
                          localTrackId: t.id,
                          trackTitle: t.title,
                          trackArtist,
                          existingAuditJson: t.audit_json,
                        })
                      }
                      className="pd-press inline-flex min-h-[44px] items-center"
                      aria-label={`Inspect mastering details for ${t.title}`}
                    >
                      {isSuspect ? (
                        <Badge tone="err" icon="warning">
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
                  );
                }

                return (
                  <MobileLongPressTrackRow
                    key={t.id}
                    trackNumber={t.track_number ?? '—'}
                    title={t.title}
                    subtitle={subtitleParts.join(' · ')}
                    active={isPlayingRow}
                    playing={isPlayingRow && isPlayerPlaying}
                    canPlay={canPlay}
                    onTap={handlePlay}
                    onLongPress={() =>
                      openTrackMenu({
                        trackTitle: t.title,
                        trackArtist,
                        trackNumber: t.track_number,
                        discNumber: t.disc_number,
                        durationMs: t.duration_ms,
                        isrc: t.isrc,
                        localTrackId: t.id,
                        localQualityTier: t.quality_tier,
                        localCodec: t.codec,
                        existingAuditJson: t.audit_json,
                        canPlay,
                        isPreview: false,
                        onPlay: handlePlay,
                      })
                    }
                    trailing={trailing}
                  />
                );
              })}
            </div>
          )}
        </section>
      )}

      <MobileActionSheet
        open={Boolean(menuTarget)}
        onClose={() => setMenuTarget(null)}
        title={menuTarget?.title ?? ''}
        subtitle={menuTarget?.subtitle}
        coverUrl={menuTarget?.coverUrl}
        actions={menuTarget?.actions ?? []}
      />

      <ArtworkLightbox
        open={coverLightboxOpen}
        onClose={() => setCoverLightboxOpen(false)}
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

type MobileArtistTab = 'overview' | 'albums' | 'singles_eps' | 'not_in_library';

interface UnifiedArtistRelease {
  key: string;
  title: string;
  artistName: string;
  bucket: 'album' | 'single_ep';
  releaseTypeLabel: string;
  year: string | null;
  coverPrimary: string | null;
  coverFallback: string | null;
  localAlbum: LocalAlbum | null;
  catalogAlbum: CatalogAlbumResult | null;
  inLibrary: boolean;
  ownedTracks: number;
  totalTracks: number;
  missingCount: number;
  isComplete: boolean;
}

export function MobileArtistView({
  mode,
  localArtistId,
  catalogProvider,
  catalogId,
  onOpenLocalAlbum,
  onOpenCatalogAlbum,
  onRegisterHeaderAction,
}: {
  mode: 'local' | 'catalog';
  localArtistId?: number;
  catalogProvider?: string;
  catalogId?: string;
  onOpenLocalAlbum: (id: number) => void;
  onOpenCatalogAlbum: (provider: string, id: string, localAlbumId?: number | null) => void;
  onRegisterHeaderAction?: (action: MobileHeaderActionConfig | null) => void;
}) {
  const qc = useQueryClient();
  const enqueueMut = useEnqueueDownloads();
  const [tab, setTab] = useState<MobileArtistTab>('overview');
  const [avatarLightboxOpen, setAvatarLightboxOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const filterPillsRail = useElasticRail({ fadePx: 18 });

  const localDirectQuery = useQuery({
    queryKey: ['library', 'artist', localArtistId],
    queryFn: () => api.getArtistDetail(localArtistId!),
    enabled: !!localArtistId,
  });

  const directProvider =
    mode === 'catalog'
      ? catalogProvider
      : localDirectQuery.data?.artist.deezer_id
        ? 'deezer'
        : localDirectQuery.data?.artist.itunes_id
          ? 'itunes'
          : undefined;
  const directCatalogId =
    mode === 'catalog'
      ? catalogId
      : (localDirectQuery.data?.artist.deezer_id ??
        localDirectQuery.data?.artist.itunes_id ??
        undefined);

  const localArtistDisplayName = localDirectQuery.data?.artist.display_name?.trim() ?? '';
  const needsCatalogResolve = Boolean(
    localArtistId && !directCatalogId && localArtistDisplayName,
  );

  const resolvedCatalogMatchQuery = useQuery({
    queryKey: ['catalog', 'resolve-artist', localArtistId, localArtistDisplayName.toLowerCase()],
    queryFn: () => api.resolveCatalogArtistByName(localArtistDisplayName, localArtistId),
    enabled: needsCatalogResolve,
    staleTime: 10 * 60 * 1000,
    gcTime: 60 * 60 * 1000,
    retry: false,
  });

  const resolvedProvider = directProvider ?? resolvedCatalogMatchQuery.data?.provider;
  const resolvedCatalogId = directCatalogId ?? resolvedCatalogMatchQuery.data?.id;

  const catalogQuery = useQuery({
    queryKey: [
      'catalog',
      'artist',
      resolvedProvider?.trim().toLowerCase(),
      resolvedCatalogId?.trim().toLowerCase(),
    ],
    queryFn: () => api.getCatalogArtist(resolvedProvider!, resolvedCatalogId!, true),
    enabled: !!resolvedProvider && !!resolvedCatalogId,
    staleTime: 30 * 60 * 1000,
    gcTime: 60 * 60 * 1000,
    retry: 1,
  });

  const isResolvingCatalog =
    (needsCatalogResolve && resolvedCatalogMatchQuery.isLoading) ||
    (Boolean(resolvedProvider && resolvedCatalogId) && catalogQuery.isLoading);

  const effectiveLocalId = localArtistId ?? catalogQuery.data?.artist.local_artist_id ?? undefined;

  const localFromCatalogQuery = useQuery({
    queryKey: ['library', 'artist', effectiveLocalId],
    queryFn: () => api.getArtistDetail(effectiveLocalId!),
    enabled: !localArtistId && !!effectiveLocalId,
  });

  const localData = localDirectQuery.data ?? localFromCatalogQuery.data;

  const patchLocalMut = useMutation({
    mutationFn: (body: { track_discography?: boolean; is_local_only?: boolean }) =>
      api.patchArtist(effectiveLocalId!, body),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['library'] });
      qc.invalidateQueries({ queryKey: ['catalog'] });
      qc.invalidateQueries({ queryKey: ['missing'] });
    },
  });

  const followCatalogMut = useMutation({
    mutationFn: (nextFollow: boolean) =>
      api.followCatalogArtist({
        provider: resolvedProvider ?? 'deezer',
        catalog_id: resolvedCatalogId ?? '',
        name: artistName,
        image_url: catalogQuery.data?.artist.image_url ?? null,
        track_discography: nextFollow,
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['library'] });
      qc.invalidateQueries({ queryKey: ['catalog'] });
      qc.invalidateQueries({ queryKey: ['missing'] });
    },
  });

  const artistName =
    localData?.artist.display_name ?? catalogQuery.data?.artist.name ?? 'Artist';
  const isTracked =
    localData?.artist.track_discography ??
    catalogQuery.data?.artist.track_discography ??
    false;
  const isLocalOnly = localData?.artist.is_local_only ?? false;
  const canFollow = Boolean(effectiveLocalId || catalogQuery.data?.artist);
  const followPending = patchLocalMut.isPending || followCatalogMut.isPending;

  const handleToggleFollow = useCallback(() => {
    if (effectiveLocalId) {
      patchLocalMut.mutate({ track_discography: !isTracked });
    } else if (catalogQuery.data?.artist) {
      followCatalogMut.mutate(!isTracked);
    }
  }, [effectiveLocalId, patchLocalMut, isTracked, catalogQuery.data?.artist, followCatalogMut]);

  const headerArtPrimary = effectiveLocalId
    ? mediaUrl(`/api/v1/artwork/artist/${effectiveLocalId}`)
    : (catalogQuery.data?.artist.image_url ?? localData?.artist.image_url ?? null);
  const headerArtFallback = effectiveLocalId
    ? (catalogQuery.data?.artist.image_url ?? localData?.artist.image_url ?? null)
    : null;
  const headerArt = headerArtPrimary ?? headerArtFallback;
  const ambientRgb = useAmbientArtworkColor(headerArt);

  useEffect(() => {
    const setSeed = useUiPrefsStore.getState().setDynamicColorSeed;
    const hex = rgbTripletToHex(ambientRgb);
    if (hex) setSeed(hex, 'view');
    return () => {
      useUiPrefsStore.getState().setDynamicColorSeed(null, 'view');
    };
  }, [ambientRgb]);

  // Unified v2.0.3 deduplicated releases list
  const unifiedReleases = useMemo<UnifiedArtistRelease[]>(() => {
    const localAlbums = localData?.albums ?? [];
    const localById = new Map<number, LocalAlbum>();
    const localByCatalogId = new Map<string, LocalAlbum>();
    const localByNormTitle = new Map<string, LocalAlbum>();

    for (const loc of localAlbums) {
      localById.set(loc.id, loc);
      if (loc.catalog_id) localByCatalogId.set(loc.catalog_id, loc);
      const norm = normalizeReleaseTitle(loc.title);
      if (norm && !localByNormTitle.has(norm)) {
        localByNormTitle.set(norm, loc);
      }
    }

    const matchedLocalIds = new Set<number>();
    const seenCatalogIds = new Set<string>();
    const seenNormKeys = new Set<string>();
    const result: UnifiedArtistRelease[] = [];

    const catalogBuckets: Array<{ items: CatalogAlbumResult[]; bucket: 'album' | 'single_ep' }> =
      catalogQuery.data
        ? [
            { items: catalogQuery.data.albums, bucket: 'album' },
            { items: catalogQuery.data.eps, bucket: 'single_ep' },
            { items: catalogQuery.data.singles, bucket: 'single_ep' },
            { items: catalogQuery.data.extras, bucket: 'album' },
          ]
        : [];

    for (const { items, bucket } of catalogBuckets) {
      for (const cat of items) {
        if (seenCatalogIds.has(cat.id)) continue;
        const normTitle = normalizeReleaseTitle(cat.title);
        const normKey = `${bucket}:${normTitle}`;
        if (normTitle && seenNormKeys.has(normKey)) continue;

        seenCatalogIds.add(cat.id);
        if (normTitle) seenNormKeys.add(normKey);

        const matchedLocal =
          (cat.local_album_id ? localById.get(cat.local_album_id) : undefined) ??
          localByCatalogId.get(cat.id) ??
          (normTitle ? localByNormTitle.get(normTitle) : undefined) ??
          null;

        if (matchedLocal) matchedLocalIds.add(matchedLocal.id);

        const localOwned = matchedLocal
          ? (matchedLocal.effective_owned_tracks ?? matchedLocal.owned_tracks)
          : 0;
        const ownedTracks = Math.max(cat.owned_tracks, localOwned);
        const totalTracks = cat.track_count ?? matchedLocal?.expected_tracks ?? ownedTracks;
        const missingCount = totalTracks > ownedTracks ? totalTracks - ownedTracks : 0;
        const inLibrary = Boolean(matchedLocal) || ownedTracks > 0;
        const isComplete =
          (totalTracks > 0 && ownedTracks >= totalTracks) ||
          (Boolean(matchedLocal) && missingCount === 0);

        result.push({
          key: `cat:${cat.provider}:${cat.id}`,
          title: matchedLocal?.title ?? cat.title,
          artistName: cat.artist_name || artistName,
          bucket,
          releaseTypeLabel: formatReleaseType(cat.release_type ?? matchedLocal?.release_type),
          year:
            cat.release_date?.slice(0, 4) ??
            (matchedLocal?.release_year ? String(matchedLocal.release_year) : null),
          coverPrimary: matchedLocal
            ? mediaUrl(`/api/v1/artwork/album/${matchedLocal.id}?size=320`)
            : cat.cover_url,
          coverFallback: matchedLocal
            ? (cat.cover_url ?? matchedLocal.cover_url ?? null)
            : null,
          localAlbum: matchedLocal,
          catalogAlbum: cat,
          inLibrary,
          ownedTracks,
          totalTracks,
          missingCount,
          isComplete,
        });
      }
    }

    for (const loc of localAlbums) {
      if (matchedLocalIds.has(loc.id)) continue;
      const owned = loc.effective_owned_tracks ?? loc.owned_tracks;
      const total = loc.expected_tracks ?? owned;
      const missingCount = total > owned ? total - owned : 0;
      const bucket: 'album' | 'single_ep' =
        loc.release_type === 'ep' || loc.release_type === 'single' ? 'single_ep' : 'album';

      result.push({
        key: `local:${loc.id}`,
        title: loc.title,
        artistName: loc.artist_name || artistName,
        bucket,
        releaseTypeLabel: formatReleaseType(loc.release_type),
        year: loc.release_year ? String(loc.release_year) : null,
        coverPrimary: mediaUrl(`/api/v1/artwork/album/${loc.id}?size=320`),
        coverFallback: loc.cover_url ?? null,
        localAlbum: loc,
        catalogAlbum: null,
        inLibrary: true,
        ownedTracks: owned,
        totalTracks: total,
        missingCount,
        isComplete: missingCount === 0,
      });
    }

    return result.sort((a, b) => {
      const ya = a.year ? Number.parseInt(a.year, 10) : 0;
      const yb = b.year ? Number.parseInt(b.year, 10) : 0;
      if (yb !== ya) return yb - ya;
      if (a.inLibrary !== b.inLibrary) return a.inLibrary ? -1 : 1;
      return a.title.localeCompare(b.title, undefined, { sensitivity: 'base' });
    });
  }, [localData?.albums, catalogQuery.data, artistName]);

  const albumReleases = useMemo(
    () => unifiedReleases.filter((r) => r.bucket === 'album'),
    [unifiedReleases],
  );
  const singleEpReleases = useMemo(
    () => unifiedReleases.filter((r) => r.bucket === 'single_ep'),
    [unifiedReleases],
  );
  const inLibraryReleases = useMemo(
    () => unifiedReleases.filter((r) => r.inLibrary),
    [unifiedReleases],
  );
  const notInLibraryReleases = useMemo(
    () => unifiedReleases.filter((r) => !r.isComplete && Boolean(r.catalogAlbum)),
    [unifiedReleases],
  );

  // Register SINGLE top app bar overflow ⋮ button
  useEffect(() => {
    if (!onRegisterHeaderAction) return;
    onRegisterHeaderAction({
      label: `More options for ${artistName}`,
      onPress: () => setMenuOpen(true),
    });
    return () => onRegisterHeaderAction(null);
  }, [onRegisterHeaderAction, artistName]);

  const openRelease = (rel: UnifiedArtistRelease) => {
    if (rel.localAlbum) {
      onOpenLocalAlbum(rel.localAlbum.id);
    } else if (rel.catalogAlbum) {
      onOpenCatalogAlbum(
        rel.catalogAlbum.provider,
        rel.catalogAlbum.id,
        rel.catalogAlbum.local_album_id,
      );
    }
  };

  const grabReleaseMissing = async (cat: CatalogAlbumResult) => {
    const detail = await api.getCatalogAlbum(cat.provider, cat.id, cat.local_album_id);
    const missing = detail.tracks.filter((t) => !t.local_track_id);
    if (!missing.length) return;
    hapticMedium();
    enqueueMut.mutate({
      items: missing.map((t) => ({
        target_artist: t.artist_name || artistName,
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
      toastTitle: `Grabbing ${missing.length} missing tracks`,
      toastSubtitle: detail.album.title,
    });
  };

  const renderReleaseGrid = (items: UnifiedArtistRelease[]) => (
    <div className="grid grid-cols-2 gap-x-3 gap-y-4">
      {items.map((rel) => (
        <div key={rel.key} className="min-w-0">
          <button
            type="button"
            onClick={() => openRelease(rel)}
            className="pd-press w-full min-w-0 text-left"
          >
            <div className="relative aspect-square w-full overflow-hidden rounded-[12px] bg-[var(--pd-surface-2)]">
              <CoverImage
                src={rel.coverPrimary}
                fallbackSrc={rel.coverFallback}
                alt={rel.title}
                radius="md"
                className="h-full w-full object-cover"
              />
              {rel.inLibrary && rel.missingCount > 0 && (
                <span className="absolute bottom-2 left-2">
                  <Badge tone="accent">{rel.missingCount} missing</Badge>
                </span>
              )}
              {!rel.isComplete && rel.catalogAlbum && (
                <span
                  onClick={(e) => {
                    e.stopPropagation();
                    void grabReleaseMissing(rel.catalogAlbum!);
                  }}
                  role="button"
                  tabIndex={0}
                  aria-label={`Grab missing tracks for ${rel.title}`}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      e.stopPropagation();
                      void grabReleaseMissing(rel.catalogAlbum!);
                    }
                  }}
                  style={{
                    borderRadius: 'var(--r-pill)',
                    backgroundColor: 'color-mix(in srgb, var(--pd-surface-1) 86%, transparent)',
                    border: '1px solid var(--pd-hairline-strong)',
                  }}
                  className="pd-press absolute bottom-2 right-2 flex h-9 w-9 items-center justify-center text-[var(--pd-ink-1)] backdrop-blur-md"
                >
                  <Icon name="download" size={18} />
                </span>
              )}
            </div>
            <p className="pd-body-sm mt-2 truncate font-medium text-[var(--pd-ink-1)]">
              {rel.title}
            </p>
            <p className="pd-caption pd-tabular truncate text-[var(--pd-ink-2)]">
              {[
                rel.year,
                rel.releaseTypeLabel,
                rel.totalTracks > 0
                  ? rel.inLibrary && rel.missingCount > 0
                    ? `${rel.ownedTracks}/${rel.totalTracks}`
                    : `${rel.totalTracks} ${rel.totalTracks === 1 ? 'track' : 'tracks'}`
                  : null,
              ]
                .filter(Boolean)
                .join(' · ')}
            </p>
          </button>
        </div>
      ))}
    </div>
  );

  const isInitialLoading =
    (localDirectQuery.isLoading || catalogQuery.isLoading) && !localData && !catalogQuery.data;

  const artistOverflowActions: MobileActionSheetItem[] = [
    ...(canFollow
      ? [
          {
            label: isTracked ? 'Unfollow Artist' : 'Follow Artist',
            icon: 'favorite',
            onSelect: handleToggleFollow,
          },
        ]
      : []),
    ...(effectiveLocalId
      ? [
          {
            label: isLocalOnly ? 'Show in Wanted' : 'Hide from Wanted',
            icon: 'visibility_off',
            onSelect: () => patchLocalMut.mutate({ is_local_only: !isLocalOnly }),
          },
        ]
      : []),
    ...(headerArt
      ? [
          {
            label: 'View Artist Photo',
            icon: 'zoom_in',
            onSelect: () => setAvatarLightboxOpen(true),
          },
        ]
      : []),
    ...(resolvedProvider && resolvedCatalogId
      ? [
          {
            label: 'Refresh Discography',
            icon: 'refresh',
            onSelect: () => {
              void catalogQuery.refetch();
            },
          },
        ]
      : []),
    {
      label: 'Copy Artist Name',
      icon: 'content_copy',
      onSelect: () => void copyTextWithToast(artistName, 'Copied artist name'),
    },
  ];

  return (
    <div className="space-y-4">
      {/* Container-Free P1A Artist Hero flowing seamlessly behind the transparent top bar */}
      {isInitialLoading ? (
        <div
          style={{
            paddingTop: 'calc(var(--p1a-safe-top, env(safe-area-inset-top, 0px)) + var(--p1a-topbar-h, 56px) + 8px)',
          }}
          className="flex items-center gap-4 pb-2"
        >
          <Skeleton className="aspect-square h-[88px] w-[88px] shrink-0 rounded-full" radius="pill" />
          <div className="flex-1 space-y-2">
            <Skeleton className="h-6 w-44" radius="sm" />
            <Skeleton className="h-3.5 w-32" radius="sm" />
          </div>
        </div>
      ) : (
        <section
          style={{
            paddingTop: 'calc(var(--p1a-safe-top, env(safe-area-inset-top, 0px)) + var(--p1a-topbar-h, 56px) + 8px)',
            backgroundImage: ambientRgb
              ? `radial-gradient(ellipse 115% 100% at 50% 0%, rgba(${ambientRgb}, 0.34), transparent 76%)`
              : `radial-gradient(ellipse 115% 100% at 50% 0%, var(--pd-accent-soft), transparent 76%)`,
          }}
          className="-mx-4 px-4 pb-3"
        >
          <div className="flex items-center gap-4">
            <button
              type="button"
              disabled={!headerArt}
              onClick={() => headerArt && setAvatarLightboxOpen(true)}
              aria-label={`View full size photo of ${artistName}`}
              style={{
                boxShadow: '0 10px 26px rgba(0, 0, 0, 0.3)',
              }}
              className="h-[88px] w-[88px] shrink-0 cursor-zoom-in overflow-hidden rounded-full bg-[var(--pd-surface-2)] disabled:cursor-default"
            >
              <CoverImage
                src={headerArtPrimary}
                fallbackSrc={headerArtFallback}
                alt={artistName}
                radius="pill"
                loading="eager"
                fallbackIconName="person"
                fallbackIconSize={34}
                className="aspect-square h-full w-full rounded-full overflow-hidden object-cover"
              />
            </button>

            <div className="min-w-0 flex-1">
              <MarqueeText as="h1" className="pd-display-md selectable text-[var(--pd-ink-1)]">
                {artistName}
              </MarqueeText>
              <p className="pd-caption pd-tabular mt-1 text-[var(--pd-ink-2)]">
                {[
                  localData
                    ? `${localData.artist.album_count} in library · ${localData.artist.track_count} ${localData.artist.track_count === 1 ? 'track' : 'tracks'}`
                    : null,
                  unifiedReleases.length > 0
                    ? `${unifiedReleases.length} ${unifiedReleases.length === 1 ? 'release' : 'releases'}`
                    : null,
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </p>
            </div>
          </div>

          {canFollow && (
            <div className="mt-3.5 flex items-center gap-2">
              <Button
                variant={isTracked ? 'primary' : 'secondary'}
                size="lg"
                icon="favorite"
                iconFilled={isTracked}
                loading={followPending}
                style={{ borderRadius: 'var(--r-pill)' }}
                onClick={handleToggleFollow}
              >
                {isTracked ? 'Following' : 'Follow'}
              </Button>
            </div>
          )}
        </section>
      )}

      {/* Clean horizontally-scrollable sleek 32px P1A Pill Tabs (44px touch target via py-1.5) */}
      <div
        ref={filterPillsRail.railRef}
        {...filterPillsRail.railHandlers}
        style={filterPillsRail.railStyle}
        role="tablist"
        aria-label="Artist discography tabs"
        className="pd-scrollbar-none -mx-4 flex scroll-pl-4 scroll-pr-4 items-center gap-1.5 overflow-x-auto px-4"
      >
        {(
          [
            { value: 'overview', label: 'Overview' },
            { value: 'albums', label: 'Albums' },
            { value: 'singles_eps', label: 'Singles & EPs' },
            { value: 'not_in_library', label: 'Not in Library' },
          ] as const
        ).map((item) => {
          const active = tab === item.value;
          return (
            <button
              key={item.value}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setTab(item.value)}
              className="group inline-flex shrink-0 cursor-pointer items-center py-1.5"
            >
              <span
                style={{
                  borderRadius: 'var(--r-pill)',
                  backgroundColor: active ? 'var(--pd-accent-soft)' : 'var(--pd-surface-2)',
                  border: active
                    ? '1px solid color-mix(in srgb, var(--pd-accent) 34%, transparent)'
                    : '1px solid var(--pd-hairline)',
                  color: active ? 'var(--pd-accent)' : 'var(--pd-ink-2)',
                }}
                className={`pd-press inline-flex h-8 items-center whitespace-nowrap px-3 text-[12px] leading-none transition-colors ${
                  active ? 'font-semibold' : 'font-medium group-hover:text-[var(--pd-ink-1)]'
                }`}
              >
                {item.label}
              </span>
            </button>
          );
        })}
      </div>

      {/* Tab Content — strictly deduplicated unified releases */}
      <div key={tab} className="pd-view-enter">
        {tab === 'overview' && (
          <div className="space-y-6">
            {inLibraryReleases.length > 0 && (
              <section className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="pd-heading-sm text-[var(--pd-ink-1)]">In Your Library</h2>
                  {inLibraryReleases.length > 4 && (
                    <Button
                      size="sm"
                      variant="ghost"
                      iconRight="arrow_forward"
                      onClick={() => setTab('albums')}
                    >
                      See all
                    </Button>
                  )}
                </div>
                {renderReleaseGrid(inLibraryReleases.slice(0, 6))}
              </section>
            )}

            {notInLibraryReleases.length > 0 && (
              <section className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="pd-heading-sm text-[var(--pd-ink-1)]">Not in Library</h2>
                  {notInLibraryReleases.length > 4 && (
                    <Button
                      size="sm"
                      variant="ghost"
                      iconRight="arrow_forward"
                      onClick={() => setTab('not_in_library')}
                    >
                      See all ({notInLibraryReleases.length})
                    </Button>
                  )}
                </div>
                {renderReleaseGrid(notInLibraryReleases.slice(0, 6))}
              </section>
            )}

            {isResolvingCatalog && notInLibraryReleases.length === 0 && (
              <div className="flex items-center gap-2 py-2 text-[var(--pd-ink-2)]">
                <Icon
                  name="progress_activity"
                  size={18}
                  className="animate-spin text-[var(--pd-accent)]"
                />
                <span className="pd-caption">Loading full catalog discography…</span>
              </div>
            )}

            {!isInitialLoading &&
              !isResolvingCatalog &&
              inLibraryReleases.length === 0 &&
              notInLibraryReleases.length === 0 && (
                <EmptyState
                  icon="album"
                  title="No releases found"
                  description="Nothing matched in your library or the online catalog yet."
                />
              )}
          </div>
        )}

        {tab === 'albums' &&
          (albumReleases.length > 0 ? (
            renderReleaseGrid(albumReleases)
          ) : (
            <EmptyState
              icon="album"
              title="No albums found"
              description={`No full-length albums were found for ${artistName}.`}
            />
          ))}

        {tab === 'singles_eps' &&
          (singleEpReleases.length > 0 ? (
            renderReleaseGrid(singleEpReleases)
          ) : (
            <EmptyState
              icon="album"
              title="No singles or EPs"
              description={`No singles or EPs were found for ${artistName}.`}
            />
          ))}

        {tab === 'not_in_library' &&
          (isResolvingCatalog && notInLibraryReleases.length === 0 ? (
            <div className="space-y-3">
              <div className="flex items-center gap-2 text-[var(--pd-ink-2)]">
                <Icon
                  name="progress_activity"
                  size={18}
                  className="animate-spin text-[var(--pd-accent)]"
                />
                <span className="pd-caption">Checking catalog discography…</span>
              </div>
              <div className="grid grid-cols-2 gap-x-3 gap-y-4">
                {Array.from({ length: 4 }).map((_, i) => (
                  <div key={i} className="space-y-2">
                    <Skeleton className="aspect-square w-full" radius="md" />
                    <Skeleton className="h-3.5 w-3/4" radius="sm" />
                    <Skeleton className="h-3 w-1/2" radius="sm" />
                  </div>
                ))}
              </div>
            </div>
          ) : notInLibraryReleases.length > 0 ? (
            renderReleaseGrid(notInLibraryReleases)
          ) : (
            <EmptyState
              icon="check_circle"
              title={
                catalogQuery.data
                  ? 'Everything is in your library'
                  : 'No additional releases found'
              }
              description={
                catalogQuery.data
                  ? `All known catalog releases for ${artistName} are already owned.`
                  : `No matching online catalog discography was found for ${artistName}.`
              }
            />
          ))}
      </div>

      <MobileActionSheet
        open={menuOpen}
        onClose={() => setMenuOpen(false)}
        title={artistName}
        subtitle="Artist"
        coverUrl={headerArt}
        actions={artistOverflowActions}
      />

      <ArtworkLightbox
        open={avatarLightboxOpen}
        onClose={() => setAvatarLightboxOpen(false)}
        src={headerArtPrimary}
        previewSrc={headerArtPrimary}
        fallbackSrc={headerArtFallback}
        alt={artistName}
        title={artistName}
        subtitle="Artist"
        shape="square"
      />
    </div>
  );
}
