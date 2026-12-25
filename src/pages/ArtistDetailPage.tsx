import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../api/client';
import type { CatalogAlbumResult, LocalAlbum, LocalTrack } from '../api/types';
import { InlineAlbumAction } from '../components/InlineDownloadControl';
import { useCertificateModalStore } from '../components/MasteringCertificateModal';
import { usePlayerStore, type PlayerTrack } from '../components/MiniPlayerBar';
import { rgbTripletToHex, useAmbientArtworkColor } from '../lib/artworkColor';
import { isNativeMobile, mediaUrl } from '../state/connection';
import {
  albumOptimisticKey,
  findJobsForAlbum,
  useDownloadsUiStore,
  useEnqueueDownloads,
  useLiveDownloadJobs,
} from '../state/downloadsUi';
import { gridColsForCardSize, useUiPrefsStore, type CollectionLayout } from '../state/uiPrefs';
import {
  ArtworkLightbox,
  Badge,
  Button,
  Card,
  CoverImage,
  EmptyState,
  Icon,
  Segmented,
  Skeleton,
  TrackRow,
  copyTextWithToast,
  openCrateContextMenu,
  type ContextMenuEntry,
} from '../ui';

export type ArtistDiscographyTab =
  | 'overview'
  | 'albums'
  | 'singles_eps'
  | 'songs'
  | 'not_in_library';

interface UnifiedRelease {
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

function normalizeReleaseTitle(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/\s*[\(\[]\s*(deluxe|expanded|remaster(?:ed)?|explicit|clean|bonus|anniversary|edition|version)[^\)\]]*[\)\]]/gi, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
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

function fmtMs(ms?: number | null): string {
  if (!ms) return '—';
  const s = Math.floor(ms / 1000);
  return `${Math.floor(s / 60)}:${(s % 60).toString().padStart(2, '0')}`;
}

function formatTelemetrySpec(t: LocalTrack): string {
  if (t.bit_depth && t.sample_rate) {
    const khz = Number((t.sample_rate / 1000).toFixed(1));
    return `${t.bit_depth}/${khz}`;
  }
  if (t.bitrate_kbps) return `${t.bitrate_kbps}k`;
  return t.codec ? t.codec.toUpperCase() : 'FLAC';
}

function coerceTab(raw?: string): ArtistDiscographyTab {
  if (
    raw === 'overview' ||
    raw === 'albums' ||
    raw === 'singles_eps' ||
    raw === 'songs' ||
    raw === 'not_in_library'
  ) {
    return raw;
  }
  if (raw === 'album' || raw === 'extras') return 'albums';
  if (raw === 'ep' || raw === 'single') return 'singles_eps';
  return 'overview';
}

export function ArtistDetailPage({
  mode,
  localArtistId,
  catalogProvider,
  catalogId,
  discographyTab: controlledTab,
  onChangeDiscographyTab,
  onOpenLocalAlbum,
  onOpenCatalogAlbum,
}: {
  mode: 'local' | 'catalog';
  localArtistId?: number;
  catalogProvider?: string;
  catalogId?: string;
  discographyTab?: ArtistDiscographyTab;
  onChangeDiscographyTab?: (t: ArtistDiscographyTab) => void;
  onOpenLocalAlbum: (albumId: number) => void;
  onOpenCatalogAlbum: (provider: string, id: string, localAlbumId?: number | null) => void;
}) {
  const [localTab, setLocalTab] = useState<ArtistDiscographyTab>(coerceTab(controlledTab));
  const [avatarLightboxOpen, setAvatarLightboxOpen] = useState(false);
  const tab = controlledTab ? coerceTab(controlledTab) : localTab;
  const setTab = (next: ArtistDiscographyTab) => {
    setLocalTab(next);
    onChangeDiscographyTab?.(next);
  };

  const qc = useQueryClient();
  const optimisticKeys = useDownloadsUiStore((s) => s.optimisticKeys);
  const cardSize = useUiPrefsStore((s) => s.cardSize);
  const studioTelemetry = useUiPrefsStore((s) => s.studioTelemetry);
  const artistLayout = useUiPrefsStore((s) => s.artistLayout);
  const setArtistLayout = useUiPrefsStore((s) => s.setArtistLayout);
  const playTrack = usePlayerStore((s) => s.playTrack);
  const currentTrackUrl = usePlayerStore((s) => s.current?.srcUrl ?? null);
  const openForLocalTrack = useCertificateModalStore((s) => s.openForLocalTrack);
  const { data: jobs = [] } = useLiveDownloadJobs();
  const enqueueMut = useEnqueueDownloads();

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

  const effectiveLocalId = localArtistId ?? catalogQuery.data?.artist.local_artist_id ?? null;

  const localFromCatalogQuery = useQuery({
    queryKey: ['library', 'artist', effectiveLocalId],
    queryFn: () => api.getArtistDetail(effectiveLocalId!),
    enabled: !localArtistId && !!effectiveLocalId,
  });

  const localData = localDirectQuery.data ?? localFromCatalogQuery.data;

  const artistName =
    localData?.artist.display_name ?? catalogQuery.data?.artist.name ?? 'Artist';
  const isTracked =
    localData?.artist.track_discography ??
    catalogQuery.data?.artist.track_discography ??
    false;
  const isLocalOnly = localData?.artist.is_local_only ?? false;

  const songsQuery = useQuery({
    queryKey: ['library', 'artist-tracks', effectiveLocalId, artistName],
    queryFn: async () => {
      const tracks = await api.searchLocalTracks(artistName);
      const norm = artistName.trim().toLowerCase();
      return tracks
        .filter((t) =>
          effectiveLocalId
            ? t.artist_id === effectiveLocalId
            : t.artist_name.trim().toLowerCase() === norm,
        )
        .sort((a, b) => {
          const albCmp = a.album_title.localeCompare(b.album_title, undefined, {
            sensitivity: 'base',
          });
          if (albCmp !== 0) return albCmp;
          return (a.track_number ?? 999) - (b.track_number ?? 999);
        });
    },
    enabled: Boolean(effectiveLocalId && artistName && artistName !== 'Artist'),
  });

  const patchLocalMut = useMutation({
    mutationFn: (body: { track_discography?: boolean; is_local_only?: boolean }) =>
      api.patchArtist(localArtistId ?? catalogQuery.data!.artist.local_artist_id!, body),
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

  const handleToggleFollow = () => {
    if (effectiveLocalId) {
      patchLocalMut.mutate({ track_discography: !isTracked });
    } else if (catalogQuery.data?.artist) {
      followCatalogMut.mutate(!isTracked);
    }
  };
  const canFollow = Boolean(effectiveLocalId || catalogQuery.data?.artist);
  const followPending = patchLocalMut.isPending || followCatalogMut.isPending;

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

  // Merge local + catalog releases into ONE deduplicated list (zero duplicates!)
  const unifiedReleases = useMemo<UnifiedRelease[]>(() => {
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
    const result: UnifiedRelease[] = [];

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

        if (matchedLocal) {
          matchedLocalIds.add(matchedLocal.id);
        }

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

        const coverPrimary = matchedLocal
          ? mediaUrl(`/api/v1/artwork/album/${matchedLocal.id}?size=320`)
          : cat.cover_url;
        const coverFallback = matchedLocal
          ? (cat.cover_url ?? matchedLocal.cover_url ?? null)
          : null;

        result.push({
          key: `cat:${cat.provider}:${cat.id}`,
          title: matchedLocal?.title ?? cat.title,
          artistName: cat.artist_name || artistName,
          bucket,
          releaseTypeLabel: formatReleaseType(cat.release_type ?? matchedLocal?.release_type),
          year:
            cat.release_date?.slice(0, 4) ??
            (matchedLocal?.release_year ? String(matchedLocal.release_year) : null),
          coverPrimary,
          coverFallback,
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

    // Add any local-only releases that did not match a catalog entry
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

  const localSongs = songsQuery.data ?? [];
  const songsQueue = useMemo<PlayerTrack[]>(
    () =>
      localSongs.map((t) => ({
        title: t.title,
        artist: t.artist_name,
        album: t.album_title,
        coverUrl: mediaUrl(`/api/v1/artwork/album/${t.album_id}?size=320`),
        srcUrl: mediaUrl(`/api/v1/stream/local/${t.id}`) ?? '',
        localAlbumId: t.album_id,
        localArtistId: effectiveLocalId,
      })),
    [localSongs, effectiveLocalId],
  );

  const songsHaveActions = useMemo(
    () =>
      localSongs.some((t) => {
        const isLossy = t.quality_tier === 'lossy_upgradeable' || t.codec?.toLowerCase() === 'mp3';
        const isSuspect = t.quality_tier === 'suspect';
        return isLossy || isSuspect || studioTelemetry;
      }),
    [localSongs, studioTelemetry],
  );

  const headerArtPrimary = effectiveLocalId
    ? mediaUrl(`/api/v1/artwork/artist/${effectiveLocalId}`)
    : (catalogQuery.data?.artist.image_url ?? localData?.artist.image_url ?? null);
  const headerArtFallback = effectiveLocalId
    ? (catalogQuery.data?.artist.image_url ?? localData?.artist.image_url ?? null)
    : null;
  const ambientRgb = useAmbientArtworkColor(headerArtPrimary ?? headerArtFallback);

  // Feed Dynamic Color seed while viewing this artist (falls back to playing track on unmount)
  useEffect(() => {
    const setSeed = useUiPrefsStore.getState().setDynamicColorSeed;
    const hex = rgbTripletToHex(ambientRgb);
    if (hex) setSeed(hex, 'view');
    return () => {
      useUiPrefsStore.getState().setDynamicColorSeed(null, 'view');
    };
  }, [ambientRgb]);

  const gridClass = gridColsForCardSize(cardSize);
  const isInitialLoading =
    (localDirectQuery.isLoading || catalogQuery.isLoading) && !localData && !catalogQuery.data;

  const openRelease = (rel: UnifiedRelease) => {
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

  const buildReleaseContextMenu = (rel: UnifiedRelease): ContextMenuEntry[] => [
    {
      label: 'Open Album',
      icon: 'album',
      onSelect: () => openRelease(rel),
    },
    ...(rel.catalogAlbum && !rel.isComplete
      ? [
          {
            label: 'Grab Missing Tracks',
            icon: 'download',
            onSelect: () => void grabAlbumMissing(rel.catalogAlbum!),
          },
        ]
      : []),
    { type: 'separator' },
    {
      label: 'Copy Album Title',
      icon: 'content_copy',
      onSelect: () =>
        void copyTextWithToast(`${rel.artistName} — ${rel.title}`, 'Copied album title'),
    },
    ...(rel.localAlbum?.folder_path
      ? [
          {
            label: 'Copy Folder Path',
            icon: 'content_copy',
            onSelect: () =>
              void copyTextWithToast(rel.localAlbum!.folder_path, 'Copied folder path'),
          },
        ]
      : []),
    ...(rel.localAlbum && !isNativeMobile()
      ? [
          { type: 'separator' as const },
          {
            label: 'Reveal in Explorer',
            icon: 'folder_open',
            onSelect: () => {
              void api.revealInExplorer({ album_id: rel.localAlbum!.id }).catch(() => {});
            },
          },
        ]
      : []),
  ];

  const renderReleaseGrid = (items: UnifiedRelease[]) => (
    <div className={`grid gap-4 ${gridClass}`}>
      {items.map((rel) => {
        const cat = rel.catalogAlbum;
        const albumJobs = cat
          ? findJobsForAlbum(jobs, {
              catalogAlbumId: cat.id,
              artist: cat.artist_name,
              album: cat.title,
            })
          : [];
        const albKey = cat
          ? albumOptimisticKey({
              catalogAlbumId: cat.id,
              artist: cat.artist_name,
              album: cat.title,
            })
          : '';
        const showInlineAction = Boolean(cat && (!rel.isComplete || albumJobs.length > 0));

        return (
          <div
            key={rel.key}
            style={{ borderRadius: 'var(--r-xl)' }}
            className="group flex flex-col p-2 transition-colors hover:bg-[var(--pd-surface-2)]"
          >
            <button
              type="button"
              onClick={() => openRelease(rel)}
              onContextMenu={(e) =>
                openCrateContextMenu(e, buildReleaseContextMenu(rel), rel.title)
              }
              className="pd-press cursor-pointer text-left"
            >
              <div
                style={{ borderRadius: 'var(--r-md)' }}
                className="relative aspect-square w-full overflow-hidden bg-[var(--pd-surface-2)]"
              >
                <CoverImage
                  src={rel.coverPrimary}
                  fallbackSrc={rel.coverFallback}
                  alt={rel.title}
                  radius="md"
                  className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
                />
                {rel.inLibrary && rel.missingCount > 0 && (
                  <span className="absolute bottom-2 right-2">
                    <Badge tone="accent">{rel.missingCount} missing</Badge>
                  </span>
                )}
              </div>
              <p className="pd-body-md mt-2.5 truncate font-medium text-[var(--pd-ink-1)]">
                {rel.title}
              </p>
              <p className="pd-caption pd-tabular truncate text-[var(--pd-ink-2)]">
                {[
                  rel.year,
                  rel.releaseTypeLabel,
                  rel.totalTracks > 0
                    ? rel.inLibrary && rel.missingCount > 0
                      ? `${rel.ownedTracks}/${rel.totalTracks} tracks`
                      : `${rel.totalTracks} ${rel.totalTracks === 1 ? 'track' : 'tracks'}`
                    : null,
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </p>
            </button>

            {showInlineAction && cat && (
              <div className="mt-auto pt-2.5">
                <InlineAlbumAction
                  complete={rel.isComplete}
                  ownedTracks={rel.ownedTracks}
                  totalTracks={rel.totalTracks}
                  albumJobs={albumJobs}
                  optimisticQueued={!!optimisticKeys[albKey]}
                  variant="card"
                  onGrabMissing={() => void grabAlbumMissing(cat)}
                />
              </div>
            )}
          </div>
        );
      })}
    </div>
  );

  const renderReleaseList = (items: UnifiedRelease[]) => (
    <Card radius="xl" padding="none" className="overflow-hidden">
      <div className="divide-y divide-[var(--pd-hairline)]">
        {items.map((rel) => {
          const cat = rel.catalogAlbum;
          const albumJobs = cat
            ? findJobsForAlbum(jobs, {
                catalogAlbumId: cat.id,
                artist: cat.artist_name,
                album: cat.title,
              })
            : [];
          const albKey = cat
            ? albumOptimisticKey({
                catalogAlbumId: cat.id,
                artist: cat.artist_name,
                album: cat.title,
              })
            : '';
          const showInlineAction = Boolean(cat && (!rel.isComplete || albumJobs.length > 0));

          return (
            <div
              key={rel.key}
              onClick={() => openRelease(rel)}
              onContextMenu={(e) =>
                openCrateContextMenu(e, buildReleaseContextMenu(rel), rel.title)
              }
              className="group flex min-h-[58px] cursor-pointer items-center gap-3.5 px-4 py-2 transition-colors hover:bg-[var(--pd-surface-3)]/50"
            >
              <div
                style={{ borderRadius: 'var(--r-sm)' }}
                className="h-10 w-10 shrink-0 overflow-hidden bg-[var(--pd-surface-3)]"
              >
                <CoverImage
                  src={rel.coverPrimary}
                  fallbackSrc={rel.coverFallback}
                  alt={rel.title}
                  radius="sm"
                  className="h-full w-full object-cover"
                />
              </div>

              <div className="min-w-0 flex-1">
                <p className="pd-body-md truncate font-medium text-[var(--pd-ink-1)]">
                  {rel.title}
                </p>
                <p className="pd-caption truncate text-[var(--pd-ink-2)]">
                  {rel.releaseTypeLabel}
                  {rel.localAlbum?.paired_album_ids?.length ? ' · Paired' : ''}
                </p>
              </div>

              <span className="pd-caption pd-tabular hidden shrink-0 text-[var(--pd-ink-2)] sm:inline">
                {rel.year ?? '—'}
              </span>

              <span className="pd-caption pd-tabular shrink-0 text-[var(--pd-ink-3)] min-w-[72px] text-right">
                {rel.totalTracks > 0
                  ? rel.inLibrary && rel.missingCount > 0
                    ? `${rel.ownedTracks}/${rel.totalTracks} tracks`
                    : `${rel.totalTracks} ${rel.totalTracks === 1 ? 'track' : 'tracks'}`
                  : '—'}
              </span>

              <div
                className="flex shrink-0 items-center justify-end gap-2"
                onClick={(e) => e.stopPropagation()}
              >
                {showInlineAction && cat ? (
                  <InlineAlbumAction
                    complete={rel.isComplete}
                    ownedTracks={rel.ownedTracks}
                    totalTracks={rel.totalTracks}
                    albumJobs={albumJobs}
                    optimisticQueued={!!optimisticKeys[albKey]}
                    variant="card"
                    hideCount
                    onGrabMissing={() => void grabAlbumMissing(cat)}
                  />
                ) : (
                  <Icon
                    name="chevron_right"
                    size={20}
                    className="shrink-0 text-[var(--pd-ink-3)] transition-transform duration-150 group-hover:translate-x-0.5 group-hover:text-[var(--pd-ink-1)]"
                  />
                )}
              </div>
            </div>
          );
        })}
      </div>
    </Card>
  );

  const renderReleases = (items: UnifiedRelease[], emptyTitle: string, emptyDesc: string) => {
    if (items.length === 0) {
      return (
        <Card radius="xl" padding="lg">
          <EmptyState icon="album" title={emptyTitle} description={emptyDesc} />
        </Card>
      );
    }
    return artistLayout === 'list' ? renderReleaseList(items) : renderReleaseGrid(items);
  };

  const showLayoutToggle =
    tab === 'albums' || tab === 'singles_eps' || tab === 'not_in_library';

  if (isInitialLoading) {
    return (
      <div className="space-y-6">
        <Skeleton className="h-[152px] w-full" radius="xl" />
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
    );
  }

  return (
    <div className="space-y-6">
      {/* Artist Hero Header with matching subtle ambient artwork wash */}
      <Card
        radius="xl"
        padding="lg"
        style={{
          backgroundImage: ambientRgb
            ? `radial-gradient(ellipse 80% 110% at 14% 0%, rgba(${ambientRgb}, 0.28), transparent 68%), linear-gradient(180deg, rgba(${ambientRgb}, 0.11) 0%, transparent 100%)`
            : `radial-gradient(ellipse 80% 110% at 14% 0%, var(--pd-accent-soft), transparent 68%)`,
        }}
        className="relative overflow-hidden"
        onContextMenu={(e) =>
          openCrateContextMenu(
            e,
            [
              ...(canFollow
                ? [
                    {
                      label: isTracked ? 'Unfollow Artist' : 'Follow Artist',
                      icon: 'favorite',
                      onSelect: handleToggleFollow,
                    },
                    { type: 'separator' as const },
                  ]
                : []),
              {
                label: 'Copy Artist Name',
                icon: 'content_copy',
                onSelect: () => void copyTextWithToast(artistName, 'Copied artist name'),
              },
            ],
            artistName,
          )
        }
      >
        <div className="flex flex-col gap-5 sm:flex-row sm:items-center">
          <button
            type="button"
            disabled={!headerArtPrimary && !headerArtFallback}
            onClick={() => (headerArtPrimary || headerArtFallback) && setAvatarLightboxOpen(true)}
            data-pd-tooltip={headerArtPrimary || headerArtFallback ? 'View full size' : undefined}
            aria-label={`View full size photo of ${artistName}`}
            className="h-28 w-28 shrink-0 cursor-zoom-in overflow-hidden rounded-full bg-[var(--pd-surface-3)] transition-all duration-200 hover:ring-2 hover:ring-[var(--pd-hairline-strong)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--pd-accent)] disabled:cursor-default disabled:hover:ring-0"
          >
            <CoverImage
              src={headerArtPrimary}
              fallbackSrc={headerArtFallback}
              alt={artistName}
              radius="pill"
              loading="eager"
              fallbackIconName="person"
              fallbackIconSize={36}
            />
          </button>

          <div className="min-w-0 flex-1">
            <h1 className="pd-display-lg selectable truncate text-[var(--pd-ink-1)]">
              {artistName}
            </h1>
            <p className="pd-caption pd-tabular mt-1.5 text-[var(--pd-ink-2)]">
              {[
                localData
                  ? `${localData.artist.album_count} ${
                      localData.artist.album_count === 1 ? 'release' : 'releases'
                    } in library`
                  : null,
                localData ? `${localData.artist.track_count} tracks` : null,
                unifiedReleases.length > 0
                  ? `${unifiedReleases.length} total discography`
                  : null,
              ]
                .filter(Boolean)
                .join(' · ')}
            </p>
            {(canFollow || effectiveLocalId) && (
              <div className="mt-4 flex flex-wrap items-center gap-2">
                {canFollow && (
                  <Button
                    size="sm"
                    variant={isTracked ? 'primary' : 'secondary'}
                    icon="favorite"
                    iconFilled={isTracked}
                    loading={followPending}
                    onClick={handleToggleFollow}
                    data-pd-tooltip="Follow this artist for new releases & missing discography tracking"
                  >
                    {isTracked ? 'Following' : 'Follow'}
                  </Button>
                )}
                {effectiveLocalId && (
                  <Button
                    size="sm"
                    variant={isLocalOnly ? 'secondary' : 'ghost'}
                    icon="visibility_off"
                    onClick={() => patchLocalMut.mutate({ is_local_only: !isLocalOnly })}
                    data-pd-tooltip="Keep in your library without showing in Wanted"
                  >
                    {isLocalOnly ? 'Hidden from Wanted' : 'Hide from Wanted'}
                  </Button>
                )}
              </div>
            )}
          </div>
        </div>
      </Card>

      {/* Unified Horizontal PD1 Tabs + Grid/List View Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Segmented<ArtistDiscographyTab>
          size="md"
          value={tab}
          onChange={setTab}
          aria-label="Artist sections"
          options={[
            { value: 'overview', label: 'Overview' },
            { value: 'albums', label: 'Albums', badge: albumReleases.length },
            { value: 'singles_eps', label: 'Singles & EPs', badge: singleEpReleases.length },
            { value: 'songs', label: 'Songs', badge: localSongs.length },
            {
              value: 'not_in_library',
              label: 'Not in Library',
              badge:
                isResolvingCatalog && notInLibraryReleases.length === 0
                  ? undefined
                  : notInLibraryReleases.length,
            },
          ]}
        />

        {showLayoutToggle && (
          <Segmented<CollectionLayout>
            size="md"
            value={artistLayout}
            onChange={setArtistLayout}
            aria-label="Release layout"
            options={[
              { value: 'grid', icon: 'grid_view', tooltip: 'Grid view', ariaLabel: 'Grid view' },
              { value: 'list', icon: 'view_list', tooltip: 'List view', ariaLabel: 'List view' },
            ]}
          />
        )}
      </div>

      {/* Active Discography Tab Content */}
      <div key={tab} className="pd-view-enter">
        {/* TAB 1: OVERVIEW */}
        {tab === 'overview' && (
        <div className="space-y-8">
          {inLibraryReleases.length > 0 && (
            <section className="space-y-3">
              <div className="flex items-center justify-between gap-3">
                <h2 className="pd-heading-sm text-[var(--pd-ink-1)]">In Your Library</h2>
                {inLibraryReleases.length > 5 && (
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
              {renderReleaseGrid(inLibraryReleases.slice(0, 5))}
            </section>
          )}

          {notInLibraryReleases.length > 0 && (
            <section className="space-y-3">
              <div className="flex items-center justify-between gap-3">
                <h2 className="pd-heading-sm text-[var(--pd-ink-1)]">Not in Library</h2>
                {notInLibraryReleases.length > 5 && (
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
              {renderReleaseGrid(notInLibraryReleases.slice(0, 5))}
            </section>
          )}

          {inLibraryReleases.length === 0 && notInLibraryReleases.length === 0 && (
            <Card radius="xl" padding="lg">
              <EmptyState
                icon="album"
                title="No releases found"
                description="Nothing matched in your local library or the online catalog yet."
              />
            </Card>
          )}
        </div>
      )}

      {/* TAB 2: ALBUMS */}
      {tab === 'albums' &&
        renderReleases(
          albumReleases,
          'No albums found',
          `No full-length albums were found for ${artistName}.`,
        )}

      {/* TAB 3: SINGLES & EPS */}
      {tab === 'singles_eps' &&
        renderReleases(
          singleEpReleases,
          'No singles or EPs',
          `No singles or EPs were found for ${artistName}.`,
        )}

      {/* TAB 4: SONGS */}
      {tab === 'songs' &&
        (songsQuery.isLoading ? (
          <Card radius="xl" padding="md" className="space-y-2.5">
            {Array.from({ length: 6 }).map((_, i) => (
              <Skeleton key={i} className="h-12 w-full" radius="sm" />
            ))}
          </Card>
        ) : localSongs.length === 0 ? (
          <Card radius="xl" padding="lg">
            <EmptyState
              icon="music_note"
              title="No local songs yet"
              description="Owned tracks by this artist will appear here once imported into your library."
            />
          </Card>
        ) : (
          <Card radius="xl" padding="none" className="overflow-hidden">
            <div className="divide-y divide-[var(--pd-hairline)]">
              {localSongs.map((t, idx) => {
                const isLossy =
                  t.quality_tier === 'lossy_upgradeable' || t.codec?.toLowerCase() === 'mp3';
                const isSuspect = t.quality_tier === 'suspect';
                const trackSrcUrl = mediaUrl(`/api/v1/stream/local/${t.id}`) ?? '';
                const handlePlay = () => {
                  const target = songsQueue[idx];
                  if (target) playTrack(target, songsQueue);
                };

                return (
                  <TrackRow
                    key={t.id}
                    leading={
                      <div
                        style={{ borderRadius: 'var(--r-sm)' }}
                        className="h-10 w-10 shrink-0 overflow-hidden bg-[var(--pd-surface-3)]"
                      >
                        <CoverImage
                          src={mediaUrl(`/api/v1/artwork/album/${t.album_id}?size=320`)}
                          alt={t.album_title}
                          radius="sm"
                          className="h-full w-full object-cover"
                        />
                      </div>
                    }
                    title={t.title}
                    subtitle={t.album_title}
                    duration={fmtMs(t.duration_ms)}
                    hasActions={songsHaveActions}
                    active={Boolean(trackSrcUrl && currentTrackUrl === trackSrcUrl)}
                    onPlay={handlePlay}
                    onClick={handlePlay}
                    playLabel={`Play ${t.title}`}
                    onContextMenu={(e) =>
                      openCrateContextMenu(
                        e,
                        [
                          { label: 'Play Track', icon: 'play_arrow', onSelect: handlePlay },
                          {
                            label: 'Open Album',
                            icon: 'album',
                            onSelect: () => onOpenLocalAlbum(t.album_id),
                          },
                          {
                            label: 'Mastering Details',
                            icon: 'graphic_eq',
                            onSelect: () =>
                              openForLocalTrack({
                                localTrackId: t.id,
                                title: t.title,
                                artist: t.artist_name,
                                album: t.album_title,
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
                          ...(!isNativeMobile()
                            ? [
                                { type: 'separator' as const },
                                {
                                  label: 'Reveal in Explorer',
                                  icon: 'folder_open',
                                  onSelect: () => {
                                    void api.revealInExplorer({ track_id: t.id }).catch(() => {});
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
                          onClick={(e) => {
                            e.stopPropagation();
                            openForLocalTrack({
                              localTrackId: t.id,
                              title: t.title,
                              artist: t.artist_name,
                              album: t.album_title,
                              existingAuditJson: t.audit_json,
                            });
                          }}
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
                              {formatTelemetrySpec(t)}
                            </Badge>
                          )}
                        </button>
                      ) : null
                    }
                  />
                );
              })}
            </div>
          </Card>
        ))}

      {/* TAB 5: NOT IN LIBRARY */}
      {tab === 'not_in_library' &&
        (isResolvingCatalog && notInLibraryReleases.length === 0 ? (
          <div className="space-y-4">
            <div className="flex items-center gap-2 px-1">
              <Icon
                name="progress_activity"
                size={18}
                className="animate-spin text-[var(--pd-accent)]"
              />
              <span className="pd-caption text-[var(--pd-ink-2)]">
                Checking catalog discography for {artistName}…
              </span>
            </div>
            {artistLayout === 'list' ? (
              <Card radius="xl" padding="md" className="space-y-2.5">
                {Array.from({ length: 5 }).map((_, i) => (
                  <Skeleton key={i} className="h-12 w-full" radius="sm" />
                ))}
              </Card>
            ) : (
              <div className={`grid gap-4 ${gridClass}`}>
                {Array.from({ length: 5 }).map((_, i) => (
                  <div key={i} className="space-y-2 p-2">
                    <Skeleton className="aspect-square w-full" radius="md" />
                    <Skeleton className="h-3.5 w-3/4" radius="sm" />
                    <Skeleton className="h-3 w-1/2" radius="sm" />
                  </div>
                ))}
              </div>
            )}
          </div>
        ) : (
          renderReleases(
            notInLibraryReleases,
            catalogQuery.data
              ? 'Everything is in your library'
              : 'No additional catalog releases found',
            catalogQuery.data
              ? `All known catalog releases for ${artistName} are already owned.`
              : `No matching online catalog discography was found for ${artistName}.`,
          )
        ))}
      </div>

      <ArtworkLightbox
        open={avatarLightboxOpen}
        onClose={() => setAvatarLightboxOpen(false)}
        src={headerArtPrimary}
        previewSrc={headerArtPrimary}
        fallbackSrc={headerArtFallback}
        alt={artistName}
        title={artistName}
        subtitle="Artist"
        shape="circle"
      />
    </div>
  );
}
