import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { FolderOpen, ImagePlus, Link2, Loader2, Play, Plus, X } from 'lucide-react';
import { api } from '../api/client';
import { isNativeMobile, mediaUrl } from '../state/connection';
import { InlineAlbumAction, InlineTrackAction } from '../components/InlineDownloadControl';
import { usePlayerStore } from '../components/MiniPlayerBar';
import { QualityBadge } from '../components/QualityBadge';
import { DetailHeaderSkeleton, TrackListSkeleton } from '../components/Skeletons';
import { useAmbientArtworkColor } from '../lib/artworkColor';
import {
  albumOptimisticKey,
  findJobForTrack,
  findJobsForAlbum,
  trackOptimisticKey,
  useDownloadsUiStore,
  useEnqueueDownloads,
  useLiveDownloadJobs,
} from '../state/downloadsUi';

function fmtMs(ms?: number | null): string {
  if (!ms) return '—';
  const s = Math.floor(ms / 1000);
  return `${Math.floor(s / 60)}:${(s % 60).toString().padStart(2, '0')}`;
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
  const [pairPopoverOpen, setPairPopoverOpen] = useState(false);
  const [coverBroken, setCoverBroken] = useState(false);
  const [coverBust, setCoverBust] = useState(0);
  const playTrack = usePlayerStore((s) => s.playTrack);
  const optimisticKeys = useDownloadsUiStore((s) => s.optimisticKeys);
  const pushToast = useDownloadsUiStore((s) => s.pushToast);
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
    queryKey: ['catalog', 'album', resolvedProvider, resolvedId, localAlbumId],
    queryFn: () => api.getCatalogAlbum(resolvedProvider!, resolvedId!, localAlbumId),
    enabled: !!resolvedProvider && !!resolvedId,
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
      setPairPopoverOpen(false);
      qc.invalidateQueries({ queryKey: ['library'] });
      qc.invalidateQueries({ queryKey: ['catalog'] });
      qc.invalidateQueries({ queryKey: ['missing'] });
      pushToast({ title: 'Albums paired', subtitle: 'Shared track ownership updated' });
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
      pushToast({ title: 'Could not open Explorer', subtitle: (err as Error).message, tone: 'error' }),
  });

  const fixCoverMut = useMutation({
    mutationFn: () => api.fixAlbumCover(effectiveLocalAlbumId!),
    onSuccess: () => {
      setCoverBroken(false);
      setCoverBust((v) => v + 1);
      qc.invalidateQueries({ queryKey: ['library'] });
      qc.invalidateQueries({ queryKey: ['catalog'] });
      pushToast({ title: 'Saved cover.jpg', subtitle: 'Updated folder cover without touching audio' });
    },
    onError: (err) =>
      pushToast({ title: 'Cover fetch failed', subtitle: (err as Error).message, tone: 'error' }),
  });

  const catTracks = catalogQuery.data?.tracks ?? [];
  const missingTracks = catTracks.filter((t) => !t.local_track_id);

  const title = catAlbum?.title ?? localQuery.data?.album.title ?? 'Album';
  const artistName = catAlbum?.artist_name ?? localQuery.data?.album.artist_name ?? '';
  const localArtistId = localQuery.data?.album.artist_id ?? null;
  const localArtUrl = effectiveLocalAlbumId
    ? mediaUrl(
        `/api/v1/artwork/album/${effectiveLocalAlbumId}${coverBust ? `?v=${coverBust}` : ''}`,
      )
    : null;
  const coverSrc = coverBust > 0 ? localArtUrl : (catAlbum?.cover_url ?? localArtUrl);
  const ambientRgb = useAmbientArtworkColor(coverSrc);
  const needsCoverFix =
    !!effectiveLocalAlbumId && (!localQuery.data?.album.cover_path || coverBroken);

  const totalCount = catAlbum?.track_count ?? catTracks.length;
  const ownedCount =
    catAlbum?.owned_tracks ??
    localQuery.data?.album.effective_owned_tracks ??
    localQuery.data?.album.owned_tracks ??
    0;
  const isComplete = totalCount > 0 && missingTracks.length === 0 && catTracks.length > 0;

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

  if (isInitialLoading) {
    return (
      <div className="space-y-6">
        <DetailHeaderSkeleton />
        <TrackListSkeleton rows={8} />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Warm sleeve-tinted header */}
      <div
        className="relative overflow-visible rounded-2xl border border-[#f3efe6]/[0.08] bg-[#151412] p-6"
        style={
          ambientRgb
            ? {
                backgroundImage: `radial-gradient(ellipse 80% 90% at 15% 20%, rgba(${ambientRgb}, 0.14), transparent 72%)`,
              }
            : undefined
        }
      >
        <div className="pointer-events-none absolute inset-0 overflow-hidden rounded-2xl">
          {coverSrc && !coverBroken && (
            <img
              src={coverSrc}
              alt=""
              aria-hidden="true"
              className="h-full w-full scale-110 object-cover opacity-[0.12] blur-3xl"
            />
          )}
          <div className="absolute inset-0 bg-gradient-to-t from-[#151412] via-[#151412]/70 to-transparent" />
        </div>

        <div className="relative flex flex-col gap-5 sm:flex-row sm:items-end">
          <div className="h-32 w-32 shrink-0 overflow-hidden rounded-xl bg-[#1b1917] shadow-xl ring-1 ring-[#f3efe6]/[0.10]">
            {coverSrc && !coverBroken && (
              <img
                src={coverSrc}
                alt={title}
                onError={() => setCoverBroken(true)}
                className="h-full w-full object-cover"
              />
            )}
          </div>
          <div className="min-w-0 flex-1">
            <span className="font-mono-spec text-[12px] uppercase tracking-wider text-[#a8a095]">
              {catAlbum?.release_type ?? localQuery.data?.album.release_type ?? 'Release'}
            </span>
            <h1 className="mt-1 truncate text-[24px] font-semibold tracking-[-0.025em] text-[#f3efe6]">
              {title}
            </h1>
            <p className="mt-1 font-mono-spec text-[12.5px] text-[#a8a095]">
              {localArtistId && onOpenLocalArtist ? (
                <button
                  type="button"
                  onClick={() => onOpenLocalArtist(localArtistId)}
                  className="crate-press text-[#f3efe6] hover:text-[#e8482c] hover:underline"
                >
                  {artistName}
                </button>
              ) : (
                artistName
              )}
              {catAlbum?.release_date ? ` · ${catAlbum.release_date.slice(0, 4)}` : ''}
              {totalCount > 0 ? ` · ${totalCount} TRK` : ''}
            </p>

            {effectiveLocalAlbumId && (!isNativeMobile() || needsCoverFix) && (
              <div className="mt-3 flex flex-wrap items-center gap-2">
                {!isNativeMobile() && (
                  <button
                    type="button"
                    onClick={() => revealMut.mutate()}
                    disabled={revealMut.isPending}
                    className="crate-press inline-flex items-center gap-1.5 rounded-xl border border-[#f3efe6]/[0.08] bg-[#1b1917] px-3 py-1.5 font-mono-spec text-[11.5px] uppercase text-[#f3efe6] hover:bg-[#24211e]"
                  >
                    <FolderOpen className="h-3.5 w-3.5 text-[#a8a095]" />
                    Reveal in Explorer
                  </button>
                )}
                {needsCoverFix && (
                  <button
                    type="button"
                    onClick={() => fixCoverMut.mutate()}
                    disabled={fixCoverMut.isPending}
                    className="crate-press inline-flex items-center gap-1.5 rounded-xl border border-[#d4a853]/35 bg-[#d4a853]/12 px-3 py-1.5 font-mono-spec text-[11.5px] uppercase text-[#d4a853] hover:bg-[#d4a853]/20 disabled:opacity-50"
                  >
                    {fixCoverMut.isPending ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <ImagePlus className="h-3.5 w-3.5" />
                    )}
                    Fix Cover Art
                  </button>
                )}
              </div>
            )}

            {/* Noctis Paired Albums */}
            {effectiveLocalAlbumId && (
              <div className="relative mt-3 flex flex-wrap items-center gap-1.5">
                {pairs.map((p) => (
                  <span
                    key={p.album_id}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[#f3efe6]/[0.08] bg-[#1b1917] px-2.5 py-0.5 text-[12px] text-[#f3efe6]"
                  >
                    <Link2 className="h-3.5 w-3.5 text-[#e8482c]" />
                    <span>{p.title}</span>
                    <span className="font-mono-spec text-[11.5px] uppercase text-[#6e675e]">
                      {p.is_auto ? 'AUTO' : 'MANUAL'}
                    </span>
                    {!p.is_auto && (
                      <button
                        type="button"
                        onClick={() => removePairMut.mutate(p.album_id)}
                        className="crate-press rounded p-0.5 text-[#6e675e] hover:text-[#e8482c]"
                        title="Unpair album"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </span>
                ))}

                {pairCandidates.length > 0 && (
                  <div className="relative">
                    <button
                      type="button"
                      onClick={() => setPairPopoverOpen((v) => !v)}
                      title="Share tracks with a deluxe, bonus, or sister release so neither flags false missing tracks"
                      className="crate-press inline-flex items-center gap-1.5 rounded-lg border border-[#f3efe6]/[0.08] bg-[#1b1917] px-2.5 py-1 font-mono-spec text-[12px] uppercase text-[#a8a095] hover:border-[#f3efe6]/[0.18] hover:text-[#f3efe6]"
                    >
                      <Plus className="h-3.5 w-3.5 text-[#e8482c]" />
                      Pair with Album…
                    </button>
                    {pairPopoverOpen && (
                      <div className="crate-modal-in absolute left-0 top-8 z-30 w-76 rounded-xl border border-[#f3efe6]/[0.10] bg-[#151412] p-2 shadow-2xl">
                        <p className="px-2 py-1 font-mono-spec text-[12px] uppercase text-[#a8a095]">
                          Share tracks with {artistName || 'artist'} album
                        </p>
                        <div className="max-h-56 divide-y divide-[#f3efe6]/[0.06] overflow-y-auto">
                          {pairCandidates.map((cand) => (
                            <button
                              key={cand.id}
                              type="button"
                              onClick={() => addPairMut.mutate(cand.id)}
                              disabled={addPairMut.isPending}
                              className="crate-press flex w-full items-center justify-between gap-2 rounded-lg px-2 py-2 text-left text-[13px] text-[#f3efe6] hover:bg-[#24211e]"
                            >
                              <span className="truncate">{cand.title}</span>
                              <span className="shrink-0 font-mono-spec text-[12px] text-[#6e675e]">
                                {cand.owned_tracks} TRK
                              </span>
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

            {catAlbum && (
              <InlineAlbumAction
                complete={isComplete}
                ownedTracks={ownedCount}
                totalTracks={totalCount}
                missingCount={missingTracks.length}
                albumJobs={albumJobs}
                optimisticQueued={!!optimisticKeys[albumOptKey]}
                variant="header"
                onGrabMissing={() =>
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
                  })
                }
              />
            )}
          </div>
        </div>
      </div>

      {catTracks.length > 0 ? (
        <div className="divide-y divide-[#f3efe6]/[0.08] border-t border-b border-[#f3efe6]/[0.08]">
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

            return (
              <div
                key={t.id}
                className="group flex h-12 items-center gap-3 px-2 transition-colors duration-150 hover:bg-[#1b1917]"
              >
                <div className="relative flex w-8 shrink-0 items-center justify-center">
                  <span className="font-mono-spec text-[12px] text-[#6e675e] group-hover:opacity-0">
                    {t.track_number}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      if (t.local_track_id) {
                        playTrack({
                          title: t.title,
                          artist: t.artist_name,
                          album: title,
                          coverUrl: coverSrc,
                          srcUrl: mediaUrl(`/api/v1/stream/local/${t.local_track_id}`) ?? '',
                        });
                      } else if (t.preview_url) {
                        playTrack({
                          title: t.title,
                          artist: t.artist_name,
                          album: title,
                          coverUrl: coverSrc,
                          srcUrl: t.preview_url,
                          isPreview: true,
                        });
                      }
                    }}
                    disabled={!t.local_track_id && !t.preview_url}
                    className="crate-press absolute inset-0 flex items-center justify-center opacity-0 transition-opacity duration-150 group-hover:opacity-100 disabled:hidden"
                    title={t.local_track_id ? 'Play local file' : 'Play 30s preview'}
                  >
                    <Play className="h-4 w-4 translate-x-0.5 text-[#e8482c]" />
                  </button>
                </div>

                <p className="min-w-0 flex-1 truncate text-[14px] font-medium text-[#f3efe6]">
                  {t.title}
                </p>

                <span className="w-14 text-right font-mono-spec text-[12px] text-[#6e675e]">
                  {fmtMs(t.duration_ms)}
                </span>

                <InlineTrackAction
                  owned={!!t.local_track_id}
                  ownedSlot={
                    t.local_track_id ? (
                      <div className="flex items-center gap-1.5">
                        {t.shared_from_album_title && (
                          <span
                            className="inline-flex items-center gap-1 rounded-md border border-[#f3efe6]/[0.08] bg-[#1b1917] px-2 py-0.5 font-mono-spec text-[12px] text-[#a8a095]"
                            title={`Owned via paired release "${t.shared_from_album_title}"`}
                          >
                            <Link2 className="h-3 w-3 text-[#e8482c]" />
                            Shared · {t.shared_from_album_title}
                          </span>
                        )}
                        <QualityBadge
                          tier={t.local_quality_tier}
                          codec={t.local_codec}
                          certTrack={{
                            localTrackId: t.local_track_id,
                            title: t.title,
                            artist: t.artist_name,
                            album: title,
                          }}
                        />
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
              </div>
            );
          })}
        </div>
      ) : (
        <div className="divide-y divide-[#f3efe6]/[0.08] border-t border-b border-[#f3efe6]/[0.08]">
          {(localQuery.data?.tracks ?? []).map((t) => (
            <div
              key={t.id}
              className="group flex h-12 items-center gap-3 px-2 transition-colors duration-150 hover:bg-[#1b1917]"
            >
              <div className="relative flex w-8 shrink-0 items-center justify-center">
                <span className="font-mono-spec text-[12px] text-[#6e675e] group-hover:opacity-0">
                  {t.track_number ?? '—'}
                </span>
                <button
                  type="button"
                  onClick={() =>
                    playTrack({
                      title: t.title,
                      artist: t.artist_name,
                      album: title,
                      coverUrl: coverSrc,
                      srcUrl: mediaUrl(`/api/v1/stream/local/${t.id}`) ?? '',
                    })
                  }
                  className="crate-press absolute inset-0 flex items-center justify-center text-[#e8482c] opacity-0 transition-opacity duration-150 group-hover:opacity-100"
                >
                  <Play className="h-4 w-4 translate-x-0.5" />
                </button>
              </div>
              <p className="min-w-0 flex-1 truncate text-[14px] font-medium text-[#f3efe6]">
                {t.title}
              </p>
              <span className="w-14 text-right font-mono-spec text-[12px] text-[#6e675e]">
                {fmtMs(t.duration_ms)}
              </span>
              <QualityBadge
                tier={t.quality_tier}
                codec={t.codec}
                bitDepth={t.bit_depth}
                sampleRate={t.sample_rate}
                bitrateKbps={t.bitrate_kbps}
                certTrack={{
                  localTrackId: t.id,
                  title: t.title,
                  artist: t.artist_name,
                  album: title,
                  existingAuditJson: t.audit_json,
                }}
              />
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
