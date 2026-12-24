import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../api/client';
import type { CatalogAlbumResult } from '../api/types';
import { InlineAlbumAction } from '../components/InlineDownloadControl';
import { isNativeMobile, mediaUrl } from '../state/connection';
import {
  albumOptimisticKey,
  findJobsForAlbum,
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
  Segmented,
  Skeleton,
  copyTextWithToast,
  openCrateContextMenu,
} from '../ui';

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
  discographyTab?: 'album' | 'ep' | 'single' | 'extras';
  onChangeDiscographyTab?: (t: 'album' | 'ep' | 'single' | 'extras') => void;
  onOpenLocalAlbum: (albumId: number) => void;
  onOpenCatalogAlbum: (provider: string, id: string, localAlbumId?: number | null) => void;
}) {
  const [localTab, setLocalTab] = useState<'album' | 'ep' | 'single' | 'extras'>(
    controlledTab ?? 'album',
  );
  const tab = controlledTab ?? localTab;
  const setTab = (next: 'album' | 'ep' | 'single' | 'extras') => {
    setLocalTab(next);
    onChangeDiscographyTab?.(next);
  };
  const qc = useQueryClient();
  const optimisticKeys = useDownloadsUiStore((s) => s.optimisticKeys);
  const cardSize = useUiPrefsStore((s) => s.cardSize);
  const { data: jobs = [] } = useLiveDownloadJobs();
  const enqueueMut = useEnqueueDownloads();

  const localDirectQuery = useQuery({
    queryKey: ['library', 'artist', localArtistId],
    queryFn: () => api.getArtistDetail(localArtistId!),
    enabled: !!localArtistId,
  });

  const resolvedProvider =
    mode === 'catalog'
      ? catalogProvider
      : localDirectQuery.data?.artist.deezer_id
        ? 'deezer'
        : localDirectQuery.data?.artist.itunes_id
          ? 'itunes'
          : undefined;
  const resolvedCatalogId =
    mode === 'catalog'
      ? catalogId
      : (localDirectQuery.data?.artist.deezer_id ??
        localDirectQuery.data?.artist.itunes_id ??
        undefined);

  const catalogQuery = useQuery({
    queryKey: ['catalog', 'artist', resolvedProvider, resolvedCatalogId],
    queryFn: () => api.getCatalogArtist(resolvedProvider!, resolvedCatalogId!, true),
    enabled: !!resolvedProvider && !!resolvedCatalogId,
  });

  const effectiveLocalId = localArtistId ?? catalogQuery.data?.artist.local_artist_id ?? null;

  const localFromCatalogQuery = useQuery({
    queryKey: ['library', 'artist', effectiveLocalId],
    queryFn: () => api.getArtistDetail(effectiveLocalId!),
    enabled: !localArtistId && !!effectiveLocalId,
  });

  const localData = localDirectQuery.data ?? localFromCatalogQuery.data;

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

  const artistName =
    localData?.artist.display_name ?? catalogQuery.data?.artist.name ?? 'Artist';
  const isTracked =
    localData?.artist.track_discography ??
    catalogQuery.data?.artist.track_discography ??
    false;
  const isLocalOnly = localData?.artist.is_local_only ?? false;

  const headerArtPrimary = effectiveLocalId
    ? mediaUrl(`/api/v1/artwork/artist/${effectiveLocalId}`)
    : (catalogQuery.data?.artist.image_url ?? localData?.artist.image_url ?? null);
  const headerArtFallback = effectiveLocalId
    ? (catalogQuery.data?.artist.image_url ?? localData?.artist.image_url ?? null)
    : null;

  const catalogLists = catalogQuery.data
    ? {
        album: catalogQuery.data.albums,
        ep: catalogQuery.data.eps,
        single: catalogQuery.data.singles,
        extras: catalogQuery.data.extras,
      }
    : null;

  const gridClass = gridColsForCardSize(cardSize);
  const isInitialLoading =
    (localDirectQuery.isLoading || catalogQuery.isLoading) && !localData && !catalogQuery.data;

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
    <div className="space-y-8">
      {/* Artist Hero Header */}
      <Card
        radius="xl"
        padding="lg"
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
          <div className="h-28 w-28 shrink-0 overflow-hidden rounded-full bg-[var(--pd-surface-3)]">
            <CoverImage
              src={headerArtPrimary}
              fallbackSrc={headerArtFallback}
              alt={artistName}
              radius="pill"
              loading="eager"
              fallbackIconName="person"
              fallbackIconSize={36}
            />
          </div>

          <div className="min-w-0 flex-1">
            <h1 className="pd-display-lg selectable truncate text-[var(--pd-ink-1)]">
              {artistName}
            </h1>
            {localData && (
              <p className="pd-caption pd-tabular mt-1.5 text-[var(--pd-ink-2)]">
                {localData.artist.album_count} local releases · {localData.artist.track_count}{' '}
                tracks
              </p>
            )}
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

      {/* In Your Library */}
      {localData && localData.albums.length > 0 && (
        <section className="space-y-3">
          <h2 className="pd-heading-sm text-[var(--pd-ink-1)]">In Your Library</h2>
          <div className={`grid gap-4 ${gridClass}`}>
            {localData.albums.map((alb) => {
              const owned = alb.effective_owned_tracks ?? alb.owned_tracks;
              const missingCount =
                alb.expected_tracks && alb.expected_tracks > owned
                  ? alb.expected_tracks - owned
                  : 0;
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
                              `${artistName} — ${alb.title}`,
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
                                  void api.revealInExplorer({ album_id: alb.id }).catch(() => {});
                                },
                              },
                            ]
                          : []),
                      ],
                      alb.title,
                    )
                  }
                  style={{ borderRadius: 'var(--r-lg)' }}
                  className="pd-press group flex flex-col p-2.5 text-left transition-colors hover:bg-[var(--pd-surface-2)]"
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
                    {missingCount > 0 && (
                      <span className="absolute bottom-2 right-2">
                        <Badge tone="accent">{missingCount} missing</Badge>
                      </span>
                    )}
                  </div>
                  <p className="pd-body-md mt-2.5 truncate font-medium text-[var(--pd-ink-1)]">
                    {alb.title}
                  </p>
                  <p className="pd-caption pd-tabular truncate text-[var(--pd-ink-2)]">
                    {owned}
                    {alb.expected_tracks ? `/${alb.expected_tracks}` : ''} tracks
                    {alb.paired_album_ids?.length ? ' · Paired' : ''}
                  </p>
                </button>
              );
            })}
          </div>
        </section>
      )}

      {/* Official Discography */}
      {catalogLists && (
        <section className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="pd-heading-sm text-[var(--pd-ink-1)]">Official Discography</h2>
            <Segmented<'album' | 'ep' | 'single' | 'extras'>
              size="sm"
              value={tab}
              onChange={setTab}
              options={[
                { value: 'album', label: 'Albums', badge: catalogLists.album.length },
                { value: 'ep', label: 'EPs', badge: catalogLists.ep.length },
                { value: 'single', label: 'Singles', badge: catalogLists.single.length },
                { value: 'extras', label: 'Extras', badge: catalogLists.extras.length },
              ]}
            />
          </div>

          <div className={`grid gap-4 ${gridClass}`}>
            {catalogLists[tab].map((alb) => {
              const total = alb.track_count && alb.track_count > 0 ? alb.track_count : 0;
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
                    onClick={() => onOpenCatalogAlbum(alb.provider, alb.id, alb.local_album_id)}
                    onContextMenu={(e) =>
                      openCrateContextMenu(
                        e,
                        [
                          {
                            label: 'Open Album',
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
                            label: 'Copy Album Title',
                            icon: 'content_copy',
                            onSelect: () =>
                              void copyTextWithToast(
                                `${alb.artist_name} — ${alb.title}`,
                                'Copied album title',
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
                      className="aspect-square overflow-hidden bg-[var(--pd-surface-2)]"
                    >
                      <CoverImage
                        src={alb.cover_url}
                        alt={alb.title}
                        radius="md"
                        className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
                      />
                    </div>
                    <p className="pd-body-md mt-2.5 truncate font-medium text-[var(--pd-ink-1)]">
                      {alb.title}
                    </p>
                    <p className="pd-caption pd-tabular truncate text-[var(--pd-ink-2)]">
                      {alb.release_date?.slice(0, 4) ?? '—'}
                      {total > 0 ? ` · ${total} tracks` : ''}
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
    </div>
  );
}
