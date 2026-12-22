import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CircleNotch, Copy, FolderOpen, Image, LinkSimple, Play, Plus, X } from '@phosphor-icons/react';
import { api } from '../api/client';
import { isNativeMobile, mediaUrl } from '../state/connection';
import { copyTextWithToast, openCrateContextMenu } from '../components/ContextMenu';
import { CoverImage } from '../components/CoverImage';
import { InlineAlbumAction, InlineTrackAction } from '../components/InlineDownloadControl';
import { usePlayerStore } from '../components/MiniPlayerBar';
import { QualityBadge } from '../components/QualityBadge';
import { DetailHeaderSkeleton, TrackListSkeleton } from '../components/Skeletons';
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
      {/* Flush studio album header */}
      <div
        onContextMenu={(e) =>
          openCrateContextMenu(e, [
            {
              label: 'Copy Album Title',
              icon: <Copy size={14} weight="regular" />,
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
                    icon: <Copy size={14} weight="regular" />,
                    onSelect: () => void copyTextWithToast(localFolderPath, 'Copied folder path'),
                  },
                ]
              : []),
            ...(effectiveLocalAlbumId && !isNativeMobile()
              ? [
                  { type: 'separator' as const },
                  {
                    label: 'Reveal in Explorer',
                    icon: <FolderOpen size={14} weight="regular" />,
                    onSelect: () => revealMut.mutate(),
                  },
                ]
              : []),
          ])
        }
        className="relative overflow-visible rounded-[8px] border border-hairline bg-rail p-4 sm:p-5"
      >
        <div className="relative flex flex-col gap-4 sm:flex-row sm:items-center sm:gap-5">
          <div className="h-36 w-36 shrink-0 overflow-hidden rounded-[8px] bg-desk ring-1 ring-hairline-strong">
            <CoverImage
              src={coverPrimary}
              fallbackSrc={coverFallback}
              alt={title}
              loading="eager"
              iconClassName="h-10 w-10"
              onPrimaryErrorChange={setCoverBroken}
            />
          </div>
          <div className="min-w-0 flex-1">
            <span className="text-[12px] uppercase tracking-wider text-ink-2 font-medium">
              {catAlbum?.release_type ?? localQuery.data?.album.release_type ?? 'Release'}
            </span>
            <h1 className="mt-1 truncate text-[24px] font-semibold tracking-[-0.025em] text-ink">
              {title}
            </h1>
            <p className="mt-1 font-mono-spec text-[12.5px] text-ink-2">
              {localArtistId && onOpenLocalArtist ? (
                <button
                  type="button"
                  onClick={() => onOpenLocalArtist(localArtistId)}
                  className="crate-press text-ink hover:text-accent hover:underline"
                >
                  {artistName}
                </button>
              ) : (
                artistName
              )}
              {catAlbum?.release_date ? ` · ${catAlbum.release_date.slice(0, 4)}` : ''}
              {totalCount > 0 ? ` · ${totalCount} TRK` : ''}
            </p>

            {effectiveLocalAlbumId &&
              (!isNativeMobile() || needsCoverFix || pairCandidates.length > 0) && (
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  {!isNativeMobile() && (
                    <button
                      type="button"
                      onClick={() => revealMut.mutate()}
                      disabled={revealMut.isPending}
                      className="crate-press inline-flex h-[28px] shrink-0 items-center gap-1.5 rounded-[6px] border border-hairline bg-desk px-2.5 text-[12px] font-medium text-ink-2 hover:border-hairline-strong hover:bg-hover hover:text-ink disabled:opacity-50"
                    >
                      <FolderOpen size={14} weight="regular" />
                      Reveal in Explorer
                    </button>
                  )}
                  {needsCoverFix && (
                    <button
                      type="button"
                      onClick={() => fixCoverMut.mutate()}
                      disabled={fixCoverMut.isPending}
                      className="crate-press inline-flex h-[28px] shrink-0 items-center gap-1.5 rounded-[6px] border border-hairline bg-desk px-2.5 text-[12px] font-medium text-ink-2 hover:border-hairline-strong hover:bg-hover hover:text-ink disabled:opacity-50"
                    >
                      {fixCoverMut.isPending ? (
                        <CircleNotch size={14} weight="regular" className="animate-spin text-brass" />
                      ) : (
                        <Image size={14} weight="regular" className="text-brass" />
                      )}
                      Fix Cover Art
                    </button>
                  )}
                  {pairCandidates.length > 0 && (
                    <div className="relative">
                      <button
                        type="button"
                        onClick={() => setPairPopoverOpen((v) => !v)}
                        title="Share tracks with a deluxe, bonus, or sister release so neither flags false missing tracks"
                        className="crate-press inline-flex h-[28px] shrink-0 items-center gap-1.5 rounded-[6px] border border-hairline bg-desk px-2.5 text-[12px] font-medium text-ink-2 hover:border-hairline-strong hover:bg-hover hover:text-ink"
                      >
                        <Plus size={14} weight="regular" />
                        Pair with Album…
                      </button>
                      {pairPopoverOpen && (
                        <div className="crate-modal-in absolute left-0 top-8 z-30 w-76 rounded-[8px] border border-hairline-strong bg-rail p-2 shadow-2xl">
                          <p className="px-2 py-1 text-[12px] uppercase text-ink-2 font-medium">
                            Share tracks with {artistName || 'artist'} album
                          </p>
                          <div className="max-h-56 divide-y divide-hairline overflow-y-auto">
                            {pairCandidates.map((cand) => (
                              <button
                                key={cand.id}
                                type="button"
                                onClick={() => addPairMut.mutate(cand.id)}
                                disabled={addPairMut.isPending}
                                className="crate-press flex w-full items-center justify-between gap-2 rounded-[6px] px-2 py-2 text-left text-[13px] text-ink hover:bg-hover"
                              >
                                <span className="truncate">{cand.title}</span>
                                <span className="shrink-0 font-mono-spec text-[12px] text-muted">
                                  {cand.owned_tracks} trk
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

            {/* Noctis Paired Albums */}
            {effectiveLocalAlbumId && pairs.length > 0 && (
              <div className="mt-2 flex flex-wrap items-center gap-1.5">
                {pairs.map((p) => (
                  <span
                    key={p.album_id}
                    className="inline-flex h-[24px] items-center gap-1.5 rounded-[6px] border border-hairline bg-desk px-2 text-[12px] text-ink"
                  >
                    <LinkSimple size={13} weight="regular" className="text-accent" />
                    <span>{p.title}</span>
                    <span className="font-mono-spec text-[10.5px] uppercase text-muted">
                      {p.is_auto ? 'Auto' : 'Manual'}
                    </span>
                    {!p.is_auto && (
                      <button
                        type="button"
                        onClick={() => removePairMut.mutate(p.album_id)}
                        className="crate-press rounded p-0.5 text-muted hover:text-accent"
                        title="Unpair album"
                      >
                        <X size={12} weight="regular" />
                      </button>
                    )}
                  </span>
                ))}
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
        <div className="divide-y divide-hairline border-t border-b border-hairline">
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
                onContextMenu={(e) =>
                  openCrateContextMenu(e, [
                    ...(t.local_track_id || t.preview_url
                      ? [
                          {
                            label: t.local_track_id ? 'Play Track' : 'Play 30s Preview',
                            icon: <Play size={14} weight="fill" />,
                            onSelect: () => {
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
                            },
                          },
                          { type: 'separator' as const },
                        ]
                      : []),
                    {
                      label: 'Copy Track Title',
                      icon: <Copy size={14} weight="regular" />,
                      onSelect: () =>
                        void copyTextWithToast(`${t.artist_name} — ${t.title}`, 'Copied track'),
                    },
                    ...(t.local_track_id && !isNativeMobile()
                      ? [
                          { type: 'separator' as const },
                          {
                            label: 'Reveal in Explorer',
                            icon: <FolderOpen size={14} weight="regular" />,
                            onSelect: () => {
                              void api.revealInExplorer({ track_id: t.local_track_id! }).catch((err) =>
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
                  ])
                }
                className="group flex crate-track-row items-center py-1 gap-3 px-2 transition-colors duration-150 hover:bg-desk"
              >
                <div className="relative flex w-8 shrink-0 items-center justify-center">
                  <span className="font-mono-spec text-[12px] text-muted group-hover:opacity-0">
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
                    <Play size={15} weight="fill" className="translate-x-0.5 text-accent" />
                  </button>
                </div>

                <p className="min-w-0 flex-1 truncate text-[14px] font-medium text-ink">
                  {t.title}
                </p>

                <span className="w-14 text-right font-mono-spec text-[12px] text-muted">
                  {fmtMs(t.duration_ms)}
                </span>

                <InlineTrackAction
                  owned={!!t.local_track_id}
                  ownedSlot={
                    t.local_track_id ? (
                      <div className="flex items-center gap-1.5">
                        {t.shared_from_album_title && (
                          <span
                            className="inline-flex items-center gap-1 rounded-md border border-hairline bg-desk px-2 py-0.5 text-[12px] text-ink-2"
                            title={`Owned via paired release "${t.shared_from_album_title}"`}
                          >
                            <LinkSimple size={12} weight="regular" className="text-accent" />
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
        <div className="divide-y divide-hairline border-t border-b border-hairline">
          {(localQuery.data?.tracks ?? []).map((t) => (
            <div
              key={t.id}
              onContextMenu={(e) =>
                openCrateContextMenu(e, [
                  {
                    label: 'Play Track',
                    icon: <Play size={14} weight="fill" />,
                    onSelect: () =>
                      playTrack({
                        title: t.title,
                        artist: t.artist_name,
                        album: title,
                        coverUrl: coverSrc,
                        srcUrl: mediaUrl(`/api/v1/stream/local/${t.id}`) ?? '',
                      }),
                  },
                  { type: 'separator' },
                  {
                    label: 'Copy Track Title',
                    icon: <Copy size={14} weight="regular" />,
                    onSelect: () =>
                      void copyTextWithToast(`${t.artist_name} — ${t.title}`, 'Copied track'),
                  },
                  ...(t.file_path
                    ? [
                        {
                          label: 'Copy File Path',
                          icon: <Copy size={14} weight="regular" />,
                          onSelect: () => void copyTextWithToast(t.file_path, 'Copied file path'),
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
                ])
              }
              className="group flex crate-track-row items-center py-1 gap-3 px-2 transition-colors duration-150 hover:bg-desk"
            >
              <div className="relative flex w-8 shrink-0 items-center justify-center">
                <span className="font-mono-spec text-[12px] text-muted group-hover:opacity-0">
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
                  className="crate-press absolute inset-0 flex items-center justify-center text-accent opacity-0 transition-opacity duration-150 group-hover:opacity-100"
                >
                  <Play size={15} weight="fill" className="translate-x-0.5" />
                </button>
              </div>
              <p className="min-w-0 flex-1 truncate text-[14px] font-medium text-ink">
                {t.title}
              </p>
              <span className="w-14 text-right font-mono-spec text-[12px] text-muted">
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
