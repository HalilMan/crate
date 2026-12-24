import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../api/client';
import type {
  HomeRecommendationItem,
  LocalAlbumSummary,
  MissingAlbumGroup,
  RadarRelease,
} from '../api/types';
import { isNativeMobile, mediaUrl } from '../state/connection';
import {
  albumOptimisticKey,
  findJobsForAlbum,
  useDownloadsUiStore,
  useEnqueueDownloads,
  useLiveDownloadJobs,
} from '../state/downloadsUi';
import { useUiPrefsStore } from '../state/uiPrefs';
import {
  Badge,
  Button,
  Card,
  CoverImage,
  EmptyState,
  Icon,
  IconButton,
  Segmented,
  Skeleton,
  copyTextWithToast,
  openCrateContextMenu,
  type ContextMenuEntry,
} from '../ui';

interface HighlightItem {
  id: string;
  badge: string;
  badgeIcon: string;
  title: string;
  subtitle: string;
  coverSrc?: string | null;
  coverFallback?: string | null;
  gradient: string;
  lightGradient: string;
  toneVar: string;
  actionLabel: string;
  actionIcon: string;
  onAction: () => void;
  onCardClick: () => void;
  menuItems: ContextMenuEntry[];
}

function HorizontalRail({
  children,
  itemCount,
}: {
  children: ReactNode;
  itemCount: number;
}) {
  const railRef = useRef<HTMLDivElement | null>(null);
  const [canScrollLeft, setCanScrollLeft] = useState(false);
  const [canScrollRight, setCanScrollRight] = useState(false);

  const updateScroll = useCallback(() => {
    const el = railRef.current;
    if (!el) {
      setCanScrollLeft(false);
      setCanScrollRight(false);
      return;
    }
    setCanScrollLeft(el.scrollLeft > 4);
    setCanScrollRight(el.scrollLeft + el.clientWidth < el.scrollWidth - 4);
  }, []);

  useEffect(() => {
    const el = railRef.current;
    if (!el) return;
    updateScroll();
    const ro = new ResizeObserver(updateScroll);
    ro.observe(el);
    return () => ro.disconnect();
  }, [itemCount, updateScroll]);

  const scrollByDir = (dir: -1 | 1) => {
    railRef.current?.scrollBy({ left: dir * 340, behavior: 'smooth' });
  };

  return (
    <div className="relative">
      {canScrollLeft && (
        <button
          type="button"
          aria-label="Scroll left"
          data-pd-tooltip="Scroll left"
          onClick={() => scrollByDir(-1)}
          style={{ borderRadius: 'var(--r-pill)' }}
          className="pd-glass pd-press absolute left-2 top-1/2 z-20 flex h-8 w-8 -translate-y-1/2 cursor-pointer items-center justify-center text-[var(--pd-ink-1)] transition-transform hover:scale-105"
        >
          <Icon name="chevron_left" size={18} />
        </button>
      )}
      {canScrollRight && (
        <button
          type="button"
          aria-label="Scroll right"
          data-pd-tooltip="Scroll right"
          onClick={() => scrollByDir(1)}
          style={{ borderRadius: 'var(--r-pill)' }}
          className="pd-glass pd-press absolute right-2 top-1/2 z-20 flex h-8 w-8 -translate-y-1/2 cursor-pointer items-center justify-center text-[var(--pd-ink-1)] transition-transform hover:scale-105"
        >
          <Icon name="chevron_right" size={18} />
        </button>
      )}

      <div
        ref={railRef}
        onScroll={updateScroll}
        style={
          canScrollLeft || canScrollRight
            ? (() => {
                const mask =
                  canScrollLeft && canScrollRight
                    ? 'linear-gradient(to right, transparent 0, black 32px, black calc(100% - 32px), transparent 100%)'
                    : canScrollLeft
                      ? 'linear-gradient(to right, transparent 0, black 32px, black 100%)'
                      : 'linear-gradient(to right, black 0, black calc(100% - 32px), transparent 100%)';
                return { maskImage: mask, WebkitMaskImage: mask };
              })()
            : undefined
        }
        className="pd-scrollbar-none flex gap-4 overflow-x-auto pb-1"
      >
        {children}
      </div>
    </div>
  );
}

export function DeskPage({
  onOpenDig,
  onOpenShelfTab,
  onOpenDownloads,
  onOpenLocalAlbum,
  onOpenCatalogAlbum,
}: {
  onOpenDig: () => void;
  onOpenShelfTab: (sub: 'collection' | 'wanted' | 'lab') => void;
  onOpenDownloads?: () => void;
  onOpenLocalAlbum: (id: number) => void;
  onOpenCatalogAlbum: (provider: string, id: string, localAlbumId?: number | null) => void;
}) {
  const qc = useQueryClient();
  const optimisticKeys = useDownloadsUiStore((s) => s.optimisticKeys);
  const pushToast = useDownloadsUiStore((s) => s.pushToast);
  const setDrawerOpen = useDownloadsUiStore((s) => s.setDrawerOpen);
  const studioTelemetry = useUiPrefsStore((s) => s.studioTelemetry);
  const theme = useUiPrefsStore((s) => s.theme);
  const isLight = theme === 'linen';
  const { data: jobs = [] } = useLiveDownloadJobs();
  const enqueueMut = useEnqueueDownloads();
  const [finishView, setFinishView] = useState<'incomplete' | 'discographies'>('incomplete');

  const { data: stats, isLoading: statsLoading } = useQuery({
    queryKey: ['library', 'stats'],
    queryFn: api.getLibraryStats,
    staleTime: 1000 * 60 * 2,
  });
  const { data: recentAlbums = [], isLoading: albumsLoading } = useQuery({
    queryKey: ['library', 'albums', 'recent', 12],
    queryFn: () => api.getAlbums({ sort: 'recent', limit: 12 }),
    staleTime: 1000 * 60 * 2,
  });
  const { data: audit } = useQuery({
    queryKey: ['audit', 'summary'],
    queryFn: api.getAuditSummary,
    staleTime: 1000 * 60 * 2,
  });
  const { data: missing } = useQuery({
    queryKey: ['missing', 'summary'],
    queryFn: api.getMissingSummary,
    staleTime: 1000 * 60 * 5,
  });
  const { data: settings } = useQuery({
    queryKey: ['settings'],
    queryFn: api.getSettings,
    staleTime: 1000 * 60 * 5,
  });
  const { data: radar } = useQuery({
    queryKey: ['radar', 'new-drops'],
    queryFn: api.getRadarDrops,
    staleTime: 1000 * 60 * 5,
  });
  const {
    data: recommendations,
    isLoading: recsLoading,
    isError: recsError,
  } = useQuery({
    queryKey: ['catalog', 'recommendations'],
    queryFn: async () => {
      const timeout = new Promise<null>((resolve) => {
        window.setTimeout(() => resolve(null), 10000);
      });
      const res = await Promise.race([api.getHomeRecommendations(false), timeout]);
      return res ?? { generated_at: Date.now(), recommended: [], discography_gaps: [] };
    },
    staleTime: 1000 * 60 * 15,
    retry: false,
  });

  const refreshRecsMut = useMutation({
    mutationFn: () => api.getHomeRecommendations(true),
    onSuccess: (res) => {
      qc.setQueryData(['catalog', 'recommendations'], res);
      pushToast({ title: 'Refreshed recommendations' });
    },
  });

  const refreshRadarMut = useMutation({
    mutationFn: api.refreshRadarDrops,
    onSuccess: (res) => {
      qc.setQueryData(['radar', 'new-drops'], res);
      pushToast({ title: 'Refreshed New Drops radar' });
    },
  });

  const dismissRadarMut = useMutation({
    mutationFn: api.dismissRadarDrop,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['radar', 'new-drops'] });
    },
  });

  const incompleteGroups = missing?.groups ?? [];
  const upgradeTracks = audit?.lossy_tracks ?? audit?.mp3_tracks ?? [];
  const radarReleases = radar?.releases ?? [];
  const recommendedAlbums = recommendations?.recommended ?? [];
  const discographyGaps = recommendations?.discography_gaps ?? [];
  const effectiveFinishView: 'incomplete' | 'discographies' =
    incompleteGroups.length === 0 && discographyGaps.length > 0
      ? 'discographies'
      : discographyGaps.length === 0
        ? 'incomplete'
        : finishView;

  const grabCatalogRecommendation = async (item: HomeRecommendationItem) => {
    const albKey = albumOptimisticKey({
      catalogAlbumId: item.id,
      artist: item.artist_name,
      album: item.title,
    });
    try {
      const detail = await api.getCatalogAlbum(item.provider, item.id);
      const missingTracks = detail.tracks.filter((t) => !t.local_track_id);
      const targets = missingTracks.length > 0 ? missingTracks : detail.tracks;
      if (!targets.length) return;
      enqueueMut.mutate({
        items: targets.map((t) => ({
          target_artist: t.artist_name || item.artist_name,
          target_album: detail.album.title,
          target_track: t.title,
          target_track_number: t.track_number,
          target_disc_number: t.disc_number,
          target_duration_ms: t.duration_ms,
          target_isrc: t.isrc,
          catalog_album_id: detail.album.id,
          catalog_track_id: t.id,
          cover_url: detail.album.cover_url ?? item.cover_url,
        })),
        albumKey: albKey,
        toastTitle: `Grabbing ${targets.length} tracks`,
        toastSubtitle: `${item.artist_name} · ${item.title}`,
      });
    } catch (err) {
      pushToast({
        title: 'Could not load release tracks',
        subtitle: (err as Error).message,
        tone: 'error',
      });
    }
  };

  const grabRadarRelease = async (rel: RadarRelease) => {
    const albKey = albumOptimisticKey({
      catalogAlbumId: rel.id,
      artist: rel.artist_name,
      album: rel.title,
    });
    const detail = await api.getCatalogAlbum(rel.provider, rel.id);
    const missingTracks = detail.tracks.filter((t) => !t.local_track_id);
    const targets = missingTracks.length > 0 ? missingTracks : detail.tracks;
    if (!targets.length) return;
    enqueueMut.mutate({
      items: targets.map((t) => ({
        target_artist: t.artist_name || rel.artist_name,
        target_album: detail.album.title,
        target_track: t.title,
        target_track_number: t.track_number,
        target_disc_number: t.disc_number,
        target_duration_ms: t.duration_ms,
        target_isrc: t.isrc,
        catalog_album_id: detail.album.id,
        catalog_track_id: t.id,
        cover_url: detail.album.cover_url ?? rel.cover_url,
      })),
      albumKey: albKey,
      toastTitle: `Grabbing ${targets.length} tracks`,
      toastSubtitle: `${rel.artist_name} · ${rel.title}`,
    });
  };

  const grabPack = (group: MissingAlbumGroup) => {
    const albKey = albumOptimisticKey({
      catalogAlbumId: group.catalog_album_id,
      artist: group.artist_name,
      album: group.album_title,
    });
    enqueueMut.mutate({
      items: group.tracks.map((t) => ({
        target_artist: t.artist_name,
        target_album: group.album_title,
        target_track: t.title,
        target_track_number: t.track_number,
        target_disc_number: t.disc_number,
        target_duration_ms: t.duration_ms,
        target_isrc: t.isrc,
        catalog_album_id: group.catalog_album_id,
        catalog_track_id: t.catalog_track_id,
        cover_url: group.cover_url,
        replace_local_track_id: t.replace_local_track_id,
      })),
      albumKey: albKey,
      toastTitle: `Hunting ${group.tracks.length}-track pack`,
      toastSubtitle: `${group.artist_name} · ${group.album_title}`,
    });
  };

  // Pick deterministic fallback shelf covers when a highlight slot has no pending item
  const fallbackShelfCovers = useMemo(() => {
    const pick = (idx: number): LocalAlbumSummary | undefined =>
      recentAlbums.length > 0 ? recentAlbums[idx % recentAlbums.length] : undefined;
    return [pick(0), pick(1), pick(2), pick(3)];
  }, [recentAlbums]);

  // Build the 4 Crate Highlights Hero Cards
  const highlights = useMemo<HighlightItem[]>(() => {
    const items: HighlightItem[] = [];

    // 1. New Drop Spotlight
    const topDrop = radarReleases[0];
    if (topDrop) {
      items.push({
        id: `drop-${topDrop.id}`,
        badge: topDrop.days_ago === 0 ? 'New Drop · Today' : `New Drop · ${topDrop.days_ago}d ago`,
        badgeIcon: 'podcasts',
        title: topDrop.title,
        subtitle: `${topDrop.artist_name} · ${topDrop.release_type}`,
        coverSrc: topDrop.cover_url,
        gradient:
          'linear-gradient(145deg, color-mix(in srgb, var(--pd-accent) 44%, #18181f) 0%, #14141a 100%)',
        lightGradient:
          'linear-gradient(145deg, color-mix(in srgb, var(--pd-accent) 18%, var(--pd-surface-2)) 0%, color-mix(in srgb, var(--pd-accent) 6%, var(--pd-surface-2)) 100%)',
        toneVar: 'var(--pd-accent)',
        actionLabel: 'Grab Release',
        actionIcon: 'download',
        onAction: () => void grabRadarRelease(topDrop),
        onCardClick: () => onOpenCatalogAlbum(topDrop.provider, topDrop.id),
        menuItems: [
          {
            label: 'Open Release',
            icon: 'album',
            onSelect: () => onOpenCatalogAlbum(topDrop.provider, topDrop.id),
          },
          {
            label: 'Grab Release',
            icon: 'download',
            onSelect: () => void grabRadarRelease(topDrop),
          },
          {
            label: 'Refresh Radar',
            icon: 'refresh',
            onSelect: () => refreshRadarMut.mutate(),
          },
          { type: 'separator' },
          {
            label: 'Dismiss Drop',
            icon: 'close',
            danger: true,
            onSelect: () => dismissRadarMut.mutate(topDrop.id),
          },
        ],
      });
    } else {
      const fb = fallbackShelfCovers[0];
      items.push({
        id: 'drop-fallback',
        badge: 'New Drops',
        badgeIcon: 'podcasts',
        title: 'Discover New Music',
        subtitle:
          (radar?.followed_artists ?? 0) > 0
            ? `${radar?.followed_artists} followed artists · All caught up`
            : 'Follow artists to catch new releases here',
        coverSrc: fb ? mediaUrl(`/api/v1/artwork/album/${fb.id}?size=320`) : null,
        coverFallback: fb?.cover_url,
        gradient:
          'linear-gradient(145deg, color-mix(in srgb, var(--pd-accent) 38%, #18181f) 0%, #14141a 100%)',
        lightGradient:
          'linear-gradient(145deg, color-mix(in srgb, var(--pd-accent) 16%, var(--pd-surface-2)) 0%, color-mix(in srgb, var(--pd-accent) 5%, var(--pd-surface-2)) 100%)',
        toneVar: 'var(--pd-accent)',
        actionLabel: 'Search Catalog',
        actionIcon: 'search',
        onAction: onOpenDig,
        onCardClick: onOpenDig,
        menuItems: [
          { label: 'Search Catalog', icon: 'search', onSelect: onOpenDig },
          { label: 'Refresh Radar', icon: 'refresh', onSelect: () => refreshRadarMut.mutate() },
        ],
      });
    }

    // 2. Almost Complete Record
    const almostGroup =
      [...incompleteGroups].sort((a, b) => a.tracks.length - b.tracks.length)[0] ?? null;
    if (almostGroup) {
      const left = almostGroup.tracks.length;
      items.push({
        id: `almost-${almostGroup.catalog_album_id}`,
        badge: `${left} track${left === 1 ? '' : 's'} left`,
        badgeIcon: 'playlist_add',
        title: almostGroup.album_title,
        subtitle: `${almostGroup.artist_name} · ${almostGroup.owned_count}/${almostGroup.total_count} owned`,
        coverSrc: almostGroup.cover_url,
        gradient:
          'linear-gradient(145deg, color-mix(in srgb, var(--pd-ok) 34%, #171a1c) 0%, #13151a 100%)',
        lightGradient:
          'linear-gradient(145deg, color-mix(in srgb, var(--pd-ok) 16%, var(--pd-surface-2)) 0%, color-mix(in srgb, var(--pd-ok) 5%, var(--pd-surface-2)) 100%)',
        toneVar: 'var(--pd-ok)',
        actionLabel: 'Complete Record',
        actionIcon: 'download',
        onAction: () => grabPack(almostGroup),
        onCardClick: () =>
          onOpenCatalogAlbum('deezer', almostGroup.catalog_album_id, almostGroup.local_album_id),
        menuItems: [
          {
            label: 'Open Album',
            icon: 'album',
            onSelect: () =>
              onOpenCatalogAlbum(
                'deezer',
                almostGroup.catalog_album_id,
                almostGroup.local_album_id,
              ),
          },
          {
            label: `Grab ${left} Missing`,
            icon: 'download',
            onSelect: () => grabPack(almostGroup),
          },
          {
            label: 'Open Wanted Queue',
            icon: 'checklist',
            onSelect: () => onOpenShelfTab('wanted'),
          },
        ],
      });
    } else {
      const fb = fallbackShelfCovers[1];
      items.push({
        id: 'almost-fallback',
        badge: 'Collection',
        badgeIcon: 'check_circle',
        title: 'All Records Complete',
        subtitle: stats ? `${stats.total_albums} albums indexed in your library` : 'Library synced',
        coverSrc: fb ? mediaUrl(`/api/v1/artwork/album/${fb.id}?size=320`) : null,
        coverFallback: fb?.cover_url,
        gradient:
          'linear-gradient(145deg, color-mix(in srgb, var(--pd-ok) 30%, #171a1c) 0%, #13151a 100%)',
        lightGradient:
          'linear-gradient(145deg, color-mix(in srgb, var(--pd-ok) 15%, var(--pd-surface-2)) 0%, color-mix(in srgb, var(--pd-ok) 4%, var(--pd-surface-2)) 100%)',
        toneVar: 'var(--pd-ok)',
        actionLabel: 'Open Library',
        actionIcon: 'library_music',
        onAction: () => onOpenShelfTab('collection'),
        onCardClick: () => onOpenShelfTab('collection'),
        menuItems: [
          {
            label: 'Open Library',
            icon: 'library_music',
            onSelect: () => onOpenShelfTab('collection'),
          },
          { label: 'Search Catalog', icon: 'search', onSelect: onOpenDig },
        ],
      });
    }

    // 3. Lossless Upgrade Spotlight
    const topUpgrade = upgradeTracks[0];
    if (topUpgrade) {
      const matchedAlbum = recentAlbums.find((a) => a.title === topUpgrade.album_title);
      items.push({
        id: `upgrade-${topUpgrade.id}`,
        badge: `Lossless Upgrade · ${upgradeTracks.length}`,
        badgeIcon: 'upgrade',
        title: topUpgrade.title,
        subtitle: `${topUpgrade.artist_name} · ${topUpgrade.album_title}`,
        coverSrc: matchedAlbum
          ? mediaUrl(`/api/v1/artwork/album/${matchedAlbum.id}?size=320`)
          : fallbackShelfCovers[2]
            ? mediaUrl(`/api/v1/artwork/album/${fallbackShelfCovers[2].id}?size=320`)
            : null,
        coverFallback: matchedAlbum?.cover_url ?? fallbackShelfCovers[2]?.cover_url,
        gradient:
          'linear-gradient(145deg, color-mix(in srgb, var(--pd-warn) 36%, #1c1915) 0%, #151418 100%)',
        lightGradient:
          'linear-gradient(145deg, color-mix(in srgb, var(--pd-warn) 18%, var(--pd-surface-2)) 0%, color-mix(in srgb, var(--pd-warn) 6%, var(--pd-surface-2)) 100%)',
        toneVar: 'var(--pd-warn)',
        actionLabel: 'Upgrade to Lossless',
        actionIcon: 'upgrade',
        onAction: () =>
          enqueueMut.mutate({
            items: [
              {
                target_artist: topUpgrade.artist_name,
                target_album: topUpgrade.album_title,
                target_track: topUpgrade.title,
                target_track_number: topUpgrade.track_number,
                target_disc_number: topUpgrade.disc_number,
                target_duration_ms: topUpgrade.duration_ms,
                target_isrc: topUpgrade.isrc,
                replace_local_track_id: topUpgrade.id,
                require_selection: settings?.manual_source_selection ?? false,
              },
            ],
            openPickerIfManual: true,
            toastTitle: 'Hunting lossless upgrade',
            toastSubtitle: `${topUpgrade.artist_name} · ${topUpgrade.title}`,
          }),
        onCardClick: () => onOpenShelfTab('lab'),
        menuItems: [
          {
            label: 'Open Mastering',
            icon: 'graphic_eq',
            onSelect: () => onOpenShelfTab('lab'),
          },
          {
            label: 'Copy Track Title',
            icon: 'content_copy',
            onSelect: () =>
              void copyTextWithToast(
                `${topUpgrade.artist_name} — ${topUpgrade.title}`,
                'Copied track',
              ),
          },
        ],
      });
    } else {
      const fb = fallbackShelfCovers[2];
      items.push({
        id: 'upgrade-fallback',
        badge: 'Mastering',
        badgeIcon: 'verified',
        title: 'Spotless Lossless',
        subtitle: 'Zero lossy tracks waiting for upgrade',
        coverSrc: fb ? mediaUrl(`/api/v1/artwork/album/${fb.id}?size=320`) : null,
        coverFallback: fb?.cover_url,
        gradient:
          'linear-gradient(145deg, color-mix(in srgb, var(--pd-warn) 28%, #1b1815) 0%, #141418 100%)',
        lightGradient:
          'linear-gradient(145deg, color-mix(in srgb, var(--pd-warn) 15%, var(--pd-surface-2)) 0%, color-mix(in srgb, var(--pd-warn) 5%, var(--pd-surface-2)) 100%)',
        toneVar: 'var(--pd-warn)',
        actionLabel: 'Open Mastering',
        actionIcon: 'graphic_eq',
        onAction: () => onOpenShelfTab('lab'),
        onCardClick: () => onOpenShelfTab('lab'),
        menuItems: [
          {
            label: 'Open Mastering',
            icon: 'graphic_eq',
            onSelect: () => onOpenShelfTab('lab'),
          },
        ],
      });
    }

    // 4. Vault / Verified Master Pick
    const masterPick =
      recentAlbums.find((a) => a.hires_count > 0 && a.mp3_count === 0) ??
      recentAlbums.find((a) => a.flac_count > 0 && a.mp3_count === 0) ??
      fallbackShelfCovers[3] ??
      recentAlbums[0];
    if (masterPick) {
      items.push({
        id: `vault-${masterPick.id}`,
        badge: masterPick.hires_count > 0 ? 'Verified Hi-Res Master' : 'From Your Vault',
        badgeIcon: 'album',
        title: masterPick.title,
        subtitle: `${masterPick.artist_name} · ${masterPick.effective_owned_tracks} tracks`,
        coverSrc: mediaUrl(`/api/v1/artwork/album/${masterPick.id}?size=320`),
        coverFallback: masterPick.cover_url,
        gradient:
          'linear-gradient(145deg, color-mix(in srgb, var(--pd-hires) 38%, #191622) 0%, #14131a 100%)',
        lightGradient:
          'linear-gradient(145deg, color-mix(in srgb, var(--pd-hires) 16%, var(--pd-surface-2)) 0%, color-mix(in srgb, var(--pd-hires) 5%, var(--pd-surface-2)) 100%)',
        toneVar: 'var(--pd-hires)',
        actionLabel: 'Open Record',
        actionIcon: 'arrow_forward',
        onAction: () => onOpenLocalAlbum(masterPick.id),
        onCardClick: () => onOpenLocalAlbum(masterPick.id),
        menuItems: [
          {
            label: 'Open Album',
            icon: 'album',
            onSelect: () => onOpenLocalAlbum(masterPick.id),
          },
          {
            label: 'Copy Album Title',
            icon: 'content_copy',
            onSelect: () =>
              void copyTextWithToast(
                `${masterPick.artist_name} — ${masterPick.title}`,
                'Copied album title',
              ),
          },
          ...(!isNativeMobile()
            ? [
                { type: 'separator' as const },
                {
                  label: 'Reveal in Explorer',
                  icon: 'folder_open',
                  onSelect: () => {
                    void api.revealInExplorer({ album_id: masterPick.id }).catch((err) =>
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
      });
    }

    return items;
  }, [
    radarReleases,
    radar?.followed_artists,
    incompleteGroups,
    upgradeTracks,
    recentAlbums,
    fallbackShelfCovers,
    stats,
    settings?.manual_source_selection,
    onOpenDig,
    onOpenCatalogAlbum,
    onOpenShelfTab,
    onOpenLocalAlbum,
    pushToast,
  ]);

  if (statsLoading && albumsLoading) {
    return (
      <div className="space-y-8">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <Skeleton key={i} className="h-[220px] w-full" radius="xl" />
          ))}
        </div>
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-6">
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
    <div className="space-y-9">
      {/* Section 1: Crate Highlights Hero Rail */}
      <section className="space-y-4">
        <div className="flex items-end justify-between gap-3">
          <div>
            <h1 className="pd-display-md text-[var(--pd-ink-1)]">Highlights</h1>
            <p className="pd-body-sm mt-0.5 text-[var(--pd-ink-2)]">
              Fresh drops, records close to completion, and picks from your vault.
            </p>
          </div>
          <Button variant="ghost" size="md" icon="search" onClick={onOpenDig}>
            Find music
          </Button>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {highlights.map((card) => (
            <div
              key={card.id}
              onClick={card.onCardClick}
              onContextMenu={(e) => openCrateContextMenu(e, card.menuItems, card.title)}
              style={{
                borderRadius: 'var(--r-xl)',
                padding: '16px',
                background: isLight ? card.lightGradient : card.gradient,
                border: isLight ? '1px solid var(--pd-hairline)' : undefined,
              }}
              className={`pd-highlight-card group relative flex min-h-[224px] cursor-pointer flex-col justify-between overflow-hidden ${
                isLight ? 'text-[var(--pd-ink-1)]' : 'text-white'
              }`}
            >
              {/* Softly layered full-bleed ambient cover art */}
              {card.coverSrc && (
                <>
                  <div
                    className={`pointer-events-none absolute inset-0 z-0 transition-transform duration-500 group-hover:scale-105 ${
                      isLight ? 'opacity-[0.14]' : 'opacity-[0.22]'
                    }`}
                  >
                    <CoverImage
                      src={card.coverSrc}
                      fallbackSrc={card.coverFallback}
                      alt=""
                      radius="none"
                      className="h-full w-full object-cover blur-[18px] saturate-150"
                    />
                  </div>
                  <div
                    className="pointer-events-none absolute inset-0 z-0"
                    style={{
                      background: isLight
                        ? 'linear-gradient(180deg, rgba(244,242,237,0.28) 0%, rgba(244,242,237,0.72) 55%, rgba(244,242,237,0.94) 100%)'
                        : 'linear-gradient(180deg, rgba(12,12,16,0.22) 0%, rgba(12,12,16,0.68) 60%, rgba(12,12,16,0.92) 100%)',
                    }}
                  />
                </>
              )}

              {/* Top row: aligned 32px badge + 32px menu button */}
              <div className="relative z-10 flex items-center justify-between gap-2">
                <span
                  style={
                    isLight
                      ? {
                          borderRadius: 'var(--r-pill)',
                          backgroundColor: `color-mix(in srgb, ${card.toneVar} 14%, rgba(255, 255, 255, 0.72))`,
                          color: card.toneVar,
                          boxShadow: `inset 0 0 0 1px color-mix(in srgb, ${card.toneVar} 20%, transparent)`,
                        }
                      : { borderRadius: 'var(--r-pill)' }
                  }
                  className={`pd-micro pd-tabular inline-flex h-8 max-w-[calc(100%-40px)] items-center gap-1.5 px-3 ${
                    isLight ? '' : 'bg-black/55 text-white/95'
                  }`}
                >
                  <Icon name={card.badgeIcon} size={16} filled />
                  <span className="truncate">{card.badge}</span>
                </span>

                <button
                  type="button"
                  aria-label="More options"
                  onClick={(e) => {
                    e.stopPropagation();
                    openCrateContextMenu(e, card.menuItems, card.title);
                  }}
                  style={{ borderRadius: 'var(--r-pill)' }}
                  className={`pd-press flex h-8 w-8 shrink-0 items-center justify-center transition-colors ${
                    isLight
                      ? 'bg-black/[0.06] text-[var(--pd-ink-2)] hover:bg-black/[0.12] hover:text-[var(--pd-ink-1)]'
                      : 'bg-black/55 text-white/85 hover:bg-black/75 hover:text-white'
                  }`}
                >
                  <Icon name="more_horiz" size={18} />
                </button>
              </div>

              {/* Bottom content: clean flex layout with cover thumbnail (no magic pr-24 offsets) */}
              <div className="relative z-10 mt-auto flex items-end justify-between gap-3 pt-8">
                <div className="min-w-0 flex-1">
                  <h2
                    className={`pd-display-md truncate ${
                      isLight ? 'text-[var(--pd-ink-1)]' : 'text-white'
                    }`}
                  >
                    {card.title}
                  </h2>
                  <p
                    className={`pd-caption mt-1 truncate ${
                      isLight ? 'text-[var(--pd-ink-2)]' : 'text-white/75'
                    }`}
                  >
                    {card.subtitle}
                  </p>
                  <div className="mt-3.5" onClick={(e) => e.stopPropagation()}>
                    <Button
                      size="sm"
                      variant={isLight ? 'secondary' : 'glassOnDark'}
                      icon={card.actionIcon}
                      onClick={card.onAction}
                      style={
                        isLight
                          ? {
                              borderRadius: 'var(--r-pill)',
                              backgroundColor: 'rgba(255, 255, 255, 0.78)',
                              borderColor: 'var(--pd-hairline)',
                              color: 'var(--pd-ink-1)',
                            }
                          : undefined
                      }
                    >
                      {card.actionLabel}
                    </Button>
                  </div>
                </div>

                {card.coverSrc && (
                  <div
                    style={{ borderRadius: 'var(--r-md)' }}
                    className={`pointer-events-none h-20 w-20 shrink-0 rotate-[4deg] overflow-hidden transition-transform duration-300 group-hover:rotate-[1deg] group-hover:scale-[1.04] ${
                      isLight ? 'shadow-lg ring-1 ring-black/10' : 'shadow-2xl ring-1 ring-white/15'
                    }`}
                  >
                    <CoverImage
                      src={card.coverSrc}
                      fallbackSrc={card.coverFallback}
                      alt={card.title}
                      radius="md"
                      className="h-full w-full object-cover"
                    />
                  </div>
                )}
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Section 2: Recently Added */}
      <section className="space-y-4">
        <div className="flex items-center justify-between gap-3">
          <div>
            <h2 className="pd-heading-sm text-[var(--pd-ink-1)]">Recently Added</h2>
            <p className="pd-caption mt-0.5 text-[var(--pd-ink-2)]">
              Newest records in your library.
            </p>
          </div>
          <Button
            variant="ghost"
            size="sm"
            iconRight="arrow_forward"
            onClick={() => onOpenShelfTab('collection')}
          >
            See all
          </Button>
        </div>

        {recentAlbums.length === 0 ? (
          <EmptyState
            icon="album"
            title="Your library is empty"
            description="Open Library to scan your music folders or dig for new releases."
            action={
              <Button variant="primary" size="md" icon="search" onClick={onOpenDig}>
                Search Catalog
              </Button>
            }
          />
        ) : (
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-6">
            {recentAlbums.map((alb) => {
              const isLossy = alb.mp3_count > 0 && alb.flac_count === 0;
              return (
                <button
                  key={alb.id}
                  type="button"
                  onClick={() => onOpenLocalAlbum(alb.id)}
                  onContextMenu={(e) =>
                    openCrateContextMenu(
                      e,
                      [
                        {
                          label: 'Open Album',
                          icon: 'album',
                          onSelect: () => onOpenLocalAlbum(alb.id),
                        },
                        { type: 'separator' },
                        {
                          label: 'Copy Album Title',
                          icon: 'content_copy',
                          onSelect: () =>
                            void copyTextWithToast(
                              `${alb.artist_name} — ${alb.title}`,
                              'Copied album title',
                            ),
                        },
                        ...(alb.folder_path
                          ? [
                              {
                                label: 'Copy Folder Path',
                                icon: 'content_copy',
                                onSelect: () =>
                                  void copyTextWithToast(alb.folder_path, 'Copied folder path'),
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
                                  void api.revealInExplorer({ album_id: alb.id }).catch((err) =>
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
                      alb.title,
                    )
                  }
                  style={{ borderRadius: 'var(--r-xl)' }}
                  className="pd-press group flex flex-col p-2 text-left transition-colors hover:bg-[var(--pd-surface-2)]"
                >
                  <div
                    style={{ borderRadius: 'var(--r-md)' }}
                    className="relative aspect-square w-full overflow-hidden bg-[var(--pd-surface-2)]"
                  >
                    <CoverImage
                      src={mediaUrl(`/api/v1/artwork/album/${alb.id}?size=320`)}
                      fallbackSrc={alb.cover_url}
                      alt={alb.title}
                      radius="md"
                      className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
                    />
                    {/* Layer 1: Only actionable states speak; Layer 3: Studio Telemetry */}
                    {isLossy ? (
                      <span className="absolute bottom-2 right-2">
                        <Badge tone="warn">Upgrade</Badge>
                      </span>
                    ) : studioTelemetry && alb.quality_summary ? (
                      <span className="absolute bottom-2 right-2">
                        <Badge tone={alb.hires_count > 0 ? 'hires' : 'ok'}>
                          {alb.quality_summary}
                        </Badge>
                      </span>
                    ) : null}
                  </div>
                  <p className="pd-body-md mt-2.5 truncate font-medium text-[var(--pd-ink-1)]">
                    {alb.title}
                  </p>
                  <p className="pd-caption truncate text-[var(--pd-ink-2)]">{alb.artist_name}</p>
                </button>
              );
            })}
          </div>
        )}
      </section>

      {/* Section 3: Recommended For You (Horizontal Rail with frosted arrows + edge fade) */}
      {(recommendedAlbums.length > 0 || (recsLoading && !recsError && recentAlbums.length > 0)) && (
        <section className="space-y-4">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h2 className="pd-heading-sm text-[var(--pd-ink-1)]">Recommended For You</h2>
              <p className="pd-caption mt-0.5 text-[var(--pd-ink-2)]">
                Unowned releases inspired by your followed and most-collected artists.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <IconButton
                size="sm"
                variant="ghost"
                icon="refresh"
                label="Refresh recommendations"
                disabled={refreshRecsMut.isPending}
                onClick={() => refreshRecsMut.mutate()}
              />
              <Button variant="ghost" size="sm" iconRight="arrow_forward" onClick={onOpenDig}>
                Explore
              </Button>
            </div>
          </div>

          {recsLoading && recommendedAlbums.length === 0 ? (
            <div className="flex gap-4 overflow-hidden">
              {Array.from({ length: 6 }).map((_, i) => (
                <div key={i} className="w-[184px] shrink-0 space-y-2">
                  <Skeleton className="aspect-square w-full" radius="md" />
                  <Skeleton className="h-3.5 w-3/4" radius="sm" />
                  <Skeleton className="h-3 w-1/2" radius="sm" />
                </div>
              ))}
            </div>
          ) : (
            <HorizontalRail itemCount={recommendedAlbums.length}>
              {recommendedAlbums.map((item) => {
                const albumJobs = findJobsForAlbum(jobs, {
                  catalogAlbumId: item.id,
                  artist: item.artist_name,
                  album: item.title,
                });
                const albKey = albumOptimisticKey({
                  catalogAlbumId: item.id,
                  artist: item.artist_name,
                  album: item.title,
                });
                const isQueued =
                  Boolean(optimisticKeys[albKey]) ||
                  albumJobs.some(
                    (j) =>
                      j.status === 'queued' ||
                      j.status === 'searching' ||
                      j.status === 'downloading' ||
                      j.status === 'verifying' ||
                      j.status === 'importing',
                  );

                return (
                  <Card
                    key={`${item.provider}-${item.id}`}
                    radius="lg"
                    padding="sm"
                    onContextMenu={(e) =>
                      openCrateContextMenu(
                        e,
                        [
                          {
                            label: 'Open Release',
                            icon: 'album',
                            onSelect: () => onOpenCatalogAlbum(item.provider, item.id),
                          },
                          {
                            label: 'Grab Release',
                            icon: 'download',
                            onSelect: () => void grabCatalogRecommendation(item),
                          },
                          { type: 'separator' },
                          {
                            label: 'Copy Album Title',
                            icon: 'content_copy',
                            onSelect: () =>
                              void copyTextWithToast(
                                `${item.artist_name} — ${item.title}`,
                                'Copied album title',
                              ),
                          },
                        ],
                        item.title,
                      )
                    }
                    className="group flex w-[188px] shrink-0 flex-col justify-between gap-2.5 p-2.5"
                  >
                    <button
                      type="button"
                      onClick={() => onOpenCatalogAlbum(item.provider, item.id)}
                      className="flex cursor-pointer flex-col text-left"
                    >
                      <div
                        style={{ borderRadius: 'var(--r-md)' }}
                        className="relative aspect-square w-full overflow-hidden bg-[var(--pd-surface-3)]"
                      >
                        <CoverImage
                          src={item.cover_url}
                          alt={item.title}
                          radius="md"
                          className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
                        />
                        {item.release_date && (
                          <span
                            style={{ borderRadius: 'var(--r-pill)' }}
                            className="pd-micro pd-tabular absolute left-2 top-2 bg-black/65 px-2 py-0.5 text-white"
                          >
                            {item.release_date.slice(0, 4)}
                          </span>
                        )}
                      </div>
                      <p className="pd-body-md mt-2.5 truncate font-medium text-[var(--pd-ink-1)]">
                        {item.title}
                      </p>
                      <p className="pd-caption truncate text-[var(--pd-ink-2)]">
                        {item.artist_name}
                      </p>
                      <p className="pd-micro mt-1 truncate text-[var(--pd-ink-3)]">{item.reason}</p>
                    </button>

                    <Button
                      size="sm"
                      variant="secondary"
                      fullWidth
                      icon={isQueued ? 'downloading' : 'download'}
                      onClick={() => {
                        if (isQueued) {
                          if (onOpenDownloads) onOpenDownloads();
                          else setDrawerOpen(true);
                        } else {
                          void grabCatalogRecommendation(item);
                        }
                      }}
                    >
                      {isQueued ? 'Hunting…' : 'Grab'}
                    </Button>
                  </Card>
                );
              })}
            </HorizontalRail>
          )}
        </section>
      )}

      {/* Section 4: Finish These Records (Incomplete Albums + Complete Your Discographies) */}
      <section className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="pd-heading-sm text-[var(--pd-ink-1)]">
              {effectiveFinishView === 'discographies'
                ? 'Complete Your Discographies'
                : 'Finish These Records'}
            </h2>
            <p className="pd-caption mt-0.5 text-[var(--pd-ink-2)]">
              {effectiveFinishView === 'discographies'
                ? 'Missing official releases from your top library artists.'
                : 'Incomplete albums ready for 1-click completion.'}
            </p>
          </div>
          <div className="flex items-center gap-2">
            {incompleteGroups.length > 0 && discographyGaps.length > 0 && (
              <Segmented<'incomplete' | 'discographies'>
                size="sm"
                value={effectiveFinishView}
                onChange={setFinishView}
                options={[
                  { value: 'incomplete', label: `Incomplete (${incompleteGroups.length})` },
                  { value: 'discographies', label: `Discographies (${discographyGaps.length})` },
                ]}
              />
            )}
            <Button
              variant="ghost"
              size="sm"
              iconRight="arrow_forward"
              onClick={() => onOpenShelfTab('wanted')}
            >
              See all
            </Button>
          </div>
        </div>

        {incompleteGroups.length === 0 && discographyGaps.length === 0 ? (
          <Card radius="xl" padding="lg" className="flex items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <Icon name="check_circle" size={22} filled style={{ color: 'var(--pd-ok)' }} />
              <div>
                <p className="pd-body-md font-medium text-[var(--pd-ink-1)]">
                  All tracked records are complete
                </p>
                <p className="pd-caption text-[var(--pd-ink-2)]">
                  Search the catalog to discover and hunt new releases.
                </p>
              </div>
            </div>
            <Button variant="secondary" size="md" icon="search" onClick={onOpenDig}>
              Search Catalog
            </Button>
          </Card>
        ) : effectiveFinishView === 'discographies' ? (
          <HorizontalRail itemCount={discographyGaps.length}>
            {discographyGaps.map((item) => {
              const albumJobs = findJobsForAlbum(jobs, {
                catalogAlbumId: item.id,
                artist: item.artist_name,
                album: item.title,
              });
              const albKey = albumOptimisticKey({
                catalogAlbumId: item.id,
                artist: item.artist_name,
                album: item.title,
              });
              const isQueued =
                Boolean(optimisticKeys[albKey]) ||
                albumJobs.some(
                  (j) =>
                    j.status === 'queued' ||
                    j.status === 'searching' ||
                    j.status === 'downloading' ||
                    j.status === 'verifying' ||
                    j.status === 'importing',
                );
              const year = item.release_date ? item.release_date.slice(0, 4) : null;

              return (
                <Card
                  key={`${item.provider}-${item.id}`}
                  radius="lg"
                  padding="md"
                  onContextMenu={(e) =>
                    openCrateContextMenu(
                      e,
                      [
                        {
                          label: 'Open Release',
                          icon: 'album',
                          onSelect: () => onOpenCatalogAlbum(item.provider, item.id),
                        },
                        {
                          label: 'Grab Release',
                          icon: 'download',
                          onSelect: () => void grabCatalogRecommendation(item),
                        },
                        { type: 'separator' },
                        {
                          label: 'Copy Album Title',
                          icon: 'content_copy',
                          onSelect: () =>
                            void copyTextWithToast(
                              `${item.artist_name} — ${item.title}`,
                              'Copied album title',
                            ),
                        },
                      ],
                      item.title,
                    )
                  }
                  className="flex w-[300px] shrink-0 flex-col justify-between gap-4"
                >
                  <button
                    type="button"
                    onClick={() => onOpenCatalogAlbum(item.provider, item.id)}
                    className="flex cursor-pointer items-center gap-3.5 text-left"
                  >
                    <div
                      style={{ borderRadius: 'var(--r-sm)' }}
                      className="h-14 w-14 shrink-0 overflow-hidden bg-[var(--pd-surface-3)]"
                    >
                      <CoverImage
                        src={item.cover_url}
                        alt={item.title}
                        radius="sm"
                        className="h-full w-full object-cover"
                      />
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="pd-body-md truncate font-medium text-[var(--pd-ink-1)]">
                        {item.title}
                      </p>
                      <p className="pd-caption truncate text-[var(--pd-ink-2)]">
                        {item.artist_name}
                      </p>
                      <p className="pd-micro pd-tabular mt-1 text-[var(--pd-accent)]">
                        {[
                          item.release_type === 'ep' ? 'EP' : 'Album',
                          year,
                          item.track_count ? `${item.track_count} tracks` : null,
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </p>
                    </div>
                  </button>

                  <Button
                    size="sm"
                    variant="secondary"
                    fullWidth
                    icon={isQueued ? 'downloading' : 'download'}
                    onClick={() => {
                      if (isQueued) {
                        if (onOpenDownloads) onOpenDownloads();
                        else setDrawerOpen(true);
                      } else {
                        void grabCatalogRecommendation(item);
                      }
                    }}
                  >
                    {isQueued ? 'Hunting…' : 'Grab Release'}
                  </Button>
                </Card>
              );
            })}
          </HorizontalRail>
        ) : (
          <HorizontalRail itemCount={incompleteGroups.length}>
            {incompleteGroups.slice(0, 10).map((group) => {
              const albumJobs = findJobsForAlbum(jobs, {
                catalogAlbumId: group.catalog_album_id,
                artist: group.artist_name,
                album: group.album_title,
              });
              const albKey = albumOptimisticKey({
                catalogAlbumId: group.catalog_album_id,
                artist: group.artist_name,
                album: group.album_title,
              });
              const isQueued =
                Boolean(optimisticKeys[albKey]) ||
                albumJobs.some(
                  (j) =>
                    j.status === 'queued' ||
                    j.status === 'searching' ||
                    j.status === 'downloading' ||
                    j.status === 'verifying' ||
                    j.status === 'importing',
                );

              return (
                <Card
                  key={group.catalog_album_id}
                  radius="lg"
                  padding="md"
                  onContextMenu={(e) =>
                    openCrateContextMenu(
                      e,
                      [
                        {
                          label: 'Open Album',
                          icon: 'album',
                          onSelect: () =>
                            onOpenCatalogAlbum(
                              'deezer',
                              group.catalog_album_id,
                              group.local_album_id,
                            ),
                        },
                        {
                          label: `Grab ${group.tracks.length} Missing`,
                          icon: 'download',
                          onSelect: () => grabPack(group),
                        },
                        { type: 'separator' },
                        {
                          label: 'Copy Album Title',
                          icon: 'content_copy',
                          onSelect: () =>
                            void copyTextWithToast(
                              `${group.artist_name} — ${group.album_title}`,
                              'Copied album title',
                            ),
                        },
                      ],
                      group.album_title,
                    )
                  }
                  className="flex w-[300px] shrink-0 flex-col justify-between gap-4"
                >
                  <button
                    type="button"
                    onClick={() =>
                      onOpenCatalogAlbum('deezer', group.catalog_album_id, group.local_album_id)
                    }
                    className="flex cursor-pointer items-center gap-3.5 text-left"
                  >
                    <div
                      style={{ borderRadius: 'var(--r-sm)' }}
                      className="h-14 w-14 shrink-0 overflow-hidden bg-[var(--pd-surface-3)]"
                    >
                      <CoverImage
                        src={group.cover_url}
                        alt={group.album_title}
                        radius="sm"
                        className="h-full w-full object-cover"
                      />
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="pd-body-md truncate font-medium text-[var(--pd-ink-1)]">
                        {group.album_title}
                      </p>
                      <p className="pd-caption truncate text-[var(--pd-ink-2)]">
                        {group.artist_name}
                      </p>
                      <p className="pd-micro pd-tabular mt-1 text-[var(--pd-accent)]">
                        {group.tracks.length} missing · {group.owned_count}/{group.total_count}{' '}
                        owned
                      </p>
                    </div>
                  </button>

                  <Button
                    size="sm"
                    variant="secondary"
                    fullWidth
                    icon={isQueued ? 'downloading' : 'download'}
                    onClick={() => {
                      if (isQueued) {
                        if (onOpenDownloads) onOpenDownloads();
                        else setDrawerOpen(true);
                      } else {
                        grabPack(group);
                      }
                    }}
                  >
                    {isQueued ? 'Hunting…' : `Grab ${group.tracks.length} Missing`}
                  </Button>
                </Card>
              );
            })}

            {/* Trailing See all N card */}
            <button
              type="button"
              onClick={() => onOpenShelfTab('wanted')}
              style={{
                borderRadius: 'var(--r-lg)',
              }}
              className="pd-press flex w-[180px] shrink-0 cursor-pointer flex-col items-center justify-center gap-2 bg-[var(--pd-surface-2)] p-5 text-center transition-colors hover:bg-[var(--pd-surface-3)]"
            >
              <span
                style={{
                  borderRadius: 'var(--r-pill)',
                  backgroundColor: 'var(--pd-surface-3)',
                }}
                className="flex h-10 w-10 items-center justify-center text-[var(--pd-ink-1)]"
              >
                <Icon name="arrow_forward" size={20} />
              </span>
              <span className="pd-body-sm pd-tabular font-semibold text-[var(--pd-ink-1)]">
                See all {incompleteGroups.length}
              </span>
              <span className="pd-caption text-[var(--pd-ink-2)]">Open Wanted</span>
            </button>
          </HorizontalRail>
        )}
      </section>
    </div>
  );
}
