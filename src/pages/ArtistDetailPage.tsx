import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Bell, BellRinging, Copy, EyeSlash, FolderOpen, VinylRecord } from '@phosphor-icons/react';
import { api } from '../api/client';
import { isNativeMobile, mediaUrl } from '../state/connection';
import type { CatalogAlbumResult } from '../api/types';
import { copyTextWithToast, openCrateContextMenu } from '../components/ContextMenu';
import { CoverImage } from '../components/CoverImage';
import { InlineAlbumAction } from '../components/InlineDownloadControl';
import { SegmentedControl } from '../components/SegmentedControl';
import { AlbumGridSkeleton, DetailHeaderSkeleton } from '../components/Skeletons';
import {
  albumOptimisticKey,
  findJobsForAlbum,
  useDownloadsUiStore,
  useEnqueueDownloads,
  useLiveDownloadJobs,
} from '../state/downloadsUi';
import { gridColsForCardSize, useUiPrefsStore } from '../state/uiPrefs';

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
      : (localDirectQuery.data?.artist.deezer_id ?? localDirectQuery.data?.artist.itunes_id ?? undefined);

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
        <DetailHeaderSkeleton />
        <AlbumGridSkeleton count={6} gridClass={gridClass} />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div
        onContextMenu={(e) =>
          openCrateContextMenu(e, [
            {
              label: 'Copy Artist Name',
              icon: <Copy size={14} weight="regular" />,
              onSelect: () => void copyTextWithToast(artistName, 'Copied artist name'),
            },
          ])
        }
        className="relative overflow-hidden rounded-[8px] border border-hairline bg-rail p-4 sm:p-5"
      >
        <div className="relative flex flex-col gap-4 sm:flex-row sm:items-center sm:gap-5">
          <div className="h-28 w-28 shrink-0 overflow-hidden rounded-[8px] bg-desk ring-1 ring-hairline-strong">
            <CoverImage
              src={headerArtPrimary}
              fallbackSrc={headerArtFallback}
              alt={artistName}
              loading="eager"
              iconClassName="h-9 w-9"
            />
          </div>
          <div className="min-w-0 flex-1">
            <h1 className="truncate text-[24px] font-semibold tracking-[-0.025em] text-ink">
              {artistName}
            </h1>
            {localData && (
              <p className="mt-1 font-mono-spec text-[12.5px] text-ink-2">
                {localData.artist.album_count} LOCAL RELEASES · {localData.artist.track_count} TRACKS
              </p>
            )}
            {effectiveLocalId && (
              <div className="mt-3 flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => patchLocalMut.mutate({ track_discography: !isTracked })}
                  title="Automatically check for missing albums, EPs & singles by this artist"
                  className={`crate-press inline-flex h-[28px] items-center gap-1.5 rounded-[6px] px-2.5 text-[12px] font-medium ${
                    isTracked
                      ? 'bg-accent text-accent-ink hover:bg-accent/90'
                      : 'border border-hairline bg-desk text-ink hover:border-hairline-strong hover:bg-hover'
                  }`}
                >
                  {isTracked ? (
                    <BellRinging size={14} weight="fill" />
                  ) : (
                    <Bell size={14} weight="regular" />
                  )}
                  {isTracked ? 'Following Releases' : 'Follow Releases'}
                </button>
                <button
                  type="button"
                  onClick={() => patchLocalMut.mutate({ is_local_only: !isLocalOnly })}
                  title="Keep in your library without flagging missing tracks — great for Vault, leaks & bootlegs"
                  className={`crate-press inline-flex h-[28px] items-center gap-1.5 rounded-[6px] px-2.5 text-[12px] font-medium ${
                    isLocalOnly
                      ? 'border border-amber/40 bg-amber/15 text-amber'
                      : 'border border-hairline bg-desk text-ink-2 hover:border-hairline-strong hover:bg-hover hover:text-ink'
                  }`}
                >
                  <EyeSlash size={14} weight="regular" />
                  {isLocalOnly ? 'Ignored in Missing' : 'Ignore in Missing'}
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      {localData && localData.albums.length > 0 && (
        <section>
          <h2 className="mb-3 text-[12px] uppercase tracking-wider text-ink-2">
            In Your Shelf
          </h2>
          <div className={`grid ${gridClass}`}>
            {localData.albums.map((alb) => (
              <button
                key={alb.id}
                type="button"
                onClick={() => onOpenLocalAlbum(alb.id)}
                onContextMenu={(e) =>
                  openCrateContextMenu(e, [
                    {
                      label: 'Open Album',
                      icon: <VinylRecord size={14} weight="regular" />,
                      onSelect: () => onOpenLocalAlbum(alb.id),
                    },
                    { type: 'separator' },
                    {
                      label: 'Copy Album Title',
                      icon: <Copy size={14} weight="regular" />,
                      onSelect: () =>
                        void copyTextWithToast(`${artistName} — ${alb.title}`, 'Copied album title'),
                    },
                    ...(alb.folder_path
                      ? [
                          {
                            label: 'Copy Folder Path',
                            icon: <Copy size={14} weight="regular" />,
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
                            icon: <FolderOpen size={14} weight="regular" />,
                            onSelect: () => {
                              void api.revealInExplorer({ album_id: alb.id }).catch(() => {});
                            },
                          },
                        ]
                      : []),
                  ])
                }
                className="crate-card crate-press group rounded-xl p-2 text-left hover:bg-desk"
              >
                <div className="aspect-square overflow-hidden rounded-lg bg-rail ring-1 ring-hairline-strong">
                  <CoverImage
                    src={mediaUrl(`/api/v1/artwork/album/${alb.id}?size=320`)}
                    fallbackSrc={alb.cover_url}
                    alt={alb.title}
                    iconClassName="h-9 w-9"
                    className="h-full w-full object-cover transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] group-hover:scale-[1.03]"
                  />
                </div>
                <p className="mt-2 truncate text-[14px] font-medium text-ink">{alb.title}</p>
                <p className="text-[12px] text-ink-2">
                  {alb.effective_owned_tracks ?? alb.owned_tracks}
                  {alb.expected_tracks ? `/${alb.expected_tracks}` : ''} TRK
                  {alb.paired_album_ids?.length ? ' · PAIRED' : ''}
                </p>
              </button>
            ))}
          </div>
        </section>
      )}

      {catalogLists && (
        <section className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className=" text-[12px] uppercase tracking-wider text-ink-2">
              Official Discography
            </h2>
            <SegmentedControl<'album' | 'ep' | 'single' | 'extras'>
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

          <div className={`grid ${gridClass}`}>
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
                  className="crate-card group flex flex-col rounded-xl p-2 hover:bg-desk"
                >
                  <button
                    type="button"
                    onClick={() => onOpenCatalogAlbum(alb.provider, alb.id, alb.local_album_id)}
                    onContextMenu={(e) =>
                      openCrateContextMenu(e, [
                        {
                          label: 'Open Album',
                          icon: <VinylRecord size={14} weight="regular" />,
                          onSelect: () =>
                            onOpenCatalogAlbum(alb.provider, alb.id, alb.local_album_id),
                        },
                        { type: 'separator' },
                        {
                          label: 'Copy Album Title',
                          icon: <Copy size={14} weight="regular" />,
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
                                icon: <FolderOpen size={14} weight="regular" />,
                                onSelect: () => {
                                  void api
                                    .revealInExplorer({ album_id: alb.local_album_id! })
                                    .catch(() => {});
                                },
                              },
                            ]
                          : []),
                      ])
                    }
                    className="crate-press text-left"
                  >
                    <div className="aspect-square overflow-hidden rounded-lg bg-rail ring-1 ring-hairline-strong">
                      <CoverImage
                        src={alb.cover_url}
                        alt={alb.title}
                        iconClassName="h-9 w-9"
                        className="h-full w-full object-cover transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] group-hover:scale-[1.03]"
                      />
                    </div>
                    <p className="mt-2 truncate text-[14px] font-medium text-ink">
                      {alb.title}
                    </p>
                    <p className="text-[12px] text-ink-2">
                      {alb.release_date?.slice(0, 4) ?? '—'}
                      {total > 0 ? ` · ${total} TRK` : ''}
                    </p>
                  </button>
                  <div className="mt-auto pt-2">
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
