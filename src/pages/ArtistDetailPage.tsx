import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Bell, BellRing, Disc3, EyeOff } from 'lucide-react';
import { api } from '../api/client';
import { mediaUrl } from '../state/connection';
import type { CatalogAlbumResult } from '../api/types';
import { InlineAlbumAction } from '../components/InlineDownloadControl';
import { SegmentedControl } from '../components/SegmentedControl';
import { AlbumGridSkeleton, DetailHeaderSkeleton } from '../components/Skeletons';
import { useAmbientArtworkColor } from '../lib/artworkColor';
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
  onOpenLocalAlbum,
  onOpenCatalogAlbum,
}: {
  mode: 'local' | 'catalog';
  localArtistId?: number;
  catalogProvider?: string;
  catalogId?: string;
  onOpenLocalAlbum: (albumId: number) => void;
  onOpenCatalogAlbum: (provider: string, id: string, localAlbumId?: number | null) => void;
}) {
  const [tab, setTab] = useState<'album' | 'ep' | 'single' | 'extras'>('album');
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

  const headerArt = effectiveLocalId
    ? mediaUrl(`/api/v1/artwork/artist/${effectiveLocalId}`)
    : (catalogQuery.data?.artist.image_url ?? null);
  const ambientRgb = useAmbientArtworkColor(headerArt);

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
        className="relative overflow-hidden rounded-2xl border border-[#f3efe6]/[0.08] bg-[#151412] p-6"
        style={
          ambientRgb
            ? {
                backgroundImage: `radial-gradient(ellipse 80% 90% at 15% 20%, rgba(${ambientRgb}, 0.14), transparent 70%)`,
              }
            : undefined
        }
      >
        {headerArt && (
          <img
            src={headerArt}
            alt=""
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 h-full w-full scale-110 object-cover opacity-[0.14] blur-3xl"
          />
        )}
        <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-[#151412] via-[#151412]/70 to-transparent" />

        <div className="relative flex flex-col gap-4 sm:flex-row sm:items-center">
          <div className="h-24 w-24 shrink-0 overflow-hidden rounded-2xl bg-[#1b1917] ring-1 ring-[#f3efe6]/[0.10]">
            {headerArt ? (
              <img src={headerArt} alt={artistName} className="h-full w-full object-cover" />
            ) : (
              <div className="flex h-full w-full items-center justify-center text-[#6e675e]">
                <Disc3 className="h-9 w-9" />
              </div>
            )}
          </div>
          <div className="min-w-0 flex-1">
            <h1 className="truncate text-[24px] font-semibold tracking-[-0.025em] text-[#f3efe6]">
              {artistName}
            </h1>
            {localData && (
              <p className="mt-1 font-mono-spec text-[12.5px] text-[#a8a095]">
                {localData.artist.album_count} LOCAL RELEASES · {localData.artist.track_count} TRACKS
              </p>
            )}
            {effectiveLocalId && (
              <div className="mt-3 flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => patchLocalMut.mutate({ track_discography: !isTracked })}
                  title="Automatically check for missing albums, EPs & singles by this artist"
                  className={`crate-press inline-flex items-center gap-1.5 rounded-xl px-3.5 py-1.5 font-mono-spec text-[12px] uppercase ${
                    isTracked
                      ? 'bg-[#e8482c] text-[#f3efe6] hover:bg-[#d63b20]'
                      : 'border border-[#f3efe6]/[0.08] bg-[#1b1917] text-[#f3efe6] hover:bg-[#24211e]'
                  }`}
                >
                  {isTracked ? (
                    <BellRing className="h-3.5 w-3.5" />
                  ) : (
                    <Bell className="h-3.5 w-3.5" />
                  )}
                  {isTracked ? 'Following Releases' : 'Follow Releases'}
                </button>
                <button
                  type="button"
                  onClick={() => patchLocalMut.mutate({ is_local_only: !isLocalOnly })}
                  title="Keep in your library without flagging missing tracks — great for Vault, leaks & bootlegs"
                  className={`crate-press inline-flex items-center gap-1.5 rounded-xl px-3.5 py-1.5 font-mono-spec text-[12px] uppercase ${
                    isLocalOnly
                      ? 'border border-[#d98a36]/40 bg-[#d98a36]/15 text-[#d98a36]'
                      : 'border border-[#f3efe6]/[0.08] bg-[#1b1917] text-[#a8a095] hover:bg-[#24211e] hover:text-[#f3efe6]'
                  }`}
                >
                  <EyeOff className="h-3.5 w-3.5" />
                  {isLocalOnly ? 'Ignored in Missing' : 'Ignore in Missing'}
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      {localData && localData.albums.length > 0 && (
        <section>
          <h2 className="mb-3 font-mono-spec text-[12px] uppercase tracking-wider text-[#a8a095]">
            In Your Shelf
          </h2>
          <div className={`grid ${gridClass}`}>
            {localData.albums.map((alb) => (
              <button
                key={alb.id}
                type="button"
                onClick={() => onOpenLocalAlbum(alb.id)}
                className="crate-card crate-press group rounded-xl p-2 text-left hover:bg-[#1b1917]"
              >
                <div className="aspect-square overflow-hidden rounded-lg bg-[#151412] ring-1 ring-[#f3efe6]/[0.08]">
                  <img
                    src={mediaUrl(`/api/v1/artwork/album/${alb.id}?size=320`) ?? ''}
                    alt={alb.title}
                    loading="lazy"
                    decoding="async"
                    onError={(e) => {
                      e.currentTarget.style.display = 'none';
                    }}
                    className="h-full w-full object-cover transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] group-hover:scale-[1.03]"
                  />
                </div>
                <p className="mt-2 truncate text-[14px] font-medium text-[#f3efe6]">{alb.title}</p>
                <p className="font-mono-spec text-[12px] text-[#a8a095]">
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
            <h2 className="font-mono-spec text-[12px] uppercase tracking-wider text-[#a8a095]">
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
                  className="crate-card group flex flex-col rounded-xl p-2 hover:bg-[#1b1917]"
                >
                  <button
                    type="button"
                    onClick={() => onOpenCatalogAlbum(alb.provider, alb.id, alb.local_album_id)}
                    className="crate-press text-left"
                  >
                    <div className="aspect-square overflow-hidden rounded-lg bg-[#151412] ring-1 ring-[#f3efe6]/[0.08]">
                      {alb.cover_url && (
                        <img
                          src={alb.cover_url}
                          alt={alb.title}
                          loading="lazy"
                          decoding="async"
                          className="h-full w-full object-cover transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] group-hover:scale-[1.03]"
                        />
                      )}
                    </div>
                    <p className="mt-2 truncate text-[14px] font-medium text-[#f3efe6]">
                      {alb.title}
                    </p>
                    <p className="font-mono-spec text-[12px] text-[#a8a095]">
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
