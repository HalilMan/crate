import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../api/client';
import { InlineAlbumAction, InlineTrackAction } from '../components/InlineDownloadControl';
import { useCertificateModalStore } from '../components/MasteringCertificateModal';
import { usePlayerStore } from '../components/MiniPlayerBar';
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
  Badge,
  Button,
  Card,
  CoverImage,
  Icon,
  Skeleton,
  copyTextWithToast,
  openCrateContextMenu,
} from '../ui';

function fmtMs(ms?: number | null): string {
  if (!ms) return '—';
  const s = Math.floor(ms / 1000);
  return `${Math.floor(s / 60)}:${(s % 60).toString().padStart(2, '0')}`;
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
  const [pairPopoverOpen, setPairPopoverOpen] = useState(false);
  const [coverBroken, setCoverBroken] = useState(false);
  const [coverBust, setCoverBust] = useState(0);
  const playTrack = usePlayerStore((s) => s.playTrack);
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
  const missingTracks = catTracks.filter((t) => !t.local_track_id);

  const title = catAlbum?.title ?? localQuery.data?.album.title ?? 'Album';
  const artistName = catAlbum?.artist_name ?? localQuery.data?.album.artist_name ?? '';
  const rawReleaseType = catAlbum?.release_type ?? localQuery.data?.album.release_type ?? 'Release';
  const releaseType =
    rawReleaseType && rawReleaseType.toLowerCase() !== 'unknown' ? rawReleaseType : 'Release';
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

  if (isInitialLoading) {
    return (
      <div className="space-y-6">
        <Skeleton className="h-[184px] w-full" radius="xl" />
        <Card radius="xl" padding="md" className="space-y-3">
          {Array.from({ length: 8 }).map((_, i) => (
            <Skeleton key={i} className="h-[42px] w-full" radius="sm" />
          ))}
        </Card>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Album Hero Header */}
      <Card
        radius="xl"
        padding="lg"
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
              ...(needsCoverFix
                ? [
                    {
                      label: 'Fix Cover Art',
                      icon: 'image',
                      onSelect: () => fixCoverMut.mutate(),
                    },
                  ]
                : []),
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
              ...(effectiveLocalAlbumId && !isNativeMobile()
                ? [
                    { type: 'separator' as const },
                    {
                      label: 'Reveal in Explorer',
                      icon: 'folder_open',
                      onSelect: () => revealMut.mutate(),
                    },
                  ]
                : []),
            ],
            title,
          )
        }
        className="relative overflow-visible"
      >
        <div className="flex flex-col gap-5 sm:flex-row sm:items-center">
          <div
            style={{ borderRadius: 'var(--r-md)' }}
            className="h-36 w-36 shrink-0 overflow-hidden bg-[var(--pd-surface-3)]"
          >
            <CoverImage
              src={coverPrimary}
              fallbackSrc={coverFallback}
              alt={title}
              radius="md"
              loading="eager"
              fallbackIconSize={40}
              onPrimaryErrorChange={setCoverBroken}
            />
          </div>

          <div className="min-w-0 flex-1">
            <span className="pd-caption text-[var(--pd-ink-2)]">{releaseType}</span>
            <h1 className="pd-display-lg selectable mt-1 truncate text-[var(--pd-ink-1)]">
              {title}
            </h1>
            <p className="pd-body-sm pd-tabular mt-1.5 text-[var(--pd-ink-2)]">
              {localArtistId && onOpenLocalArtist ? (
                <button
                  type="button"
                  onClick={() => onOpenLocalArtist(localArtistId)}
                  className="font-medium text-[var(--pd-ink-1)] hover:underline"
                >
                  {artistName}
                </button>
              ) : (
                <span className="font-medium text-[var(--pd-ink-1)]">{artistName}</span>
              )}
              {catAlbum?.release_date ? ` · ${catAlbum.release_date.slice(0, 4)}` : ''}
              {totalCount > 0 ? ` · ${totalCount} tracks` : ''}
            </p>

            {/* Uniform 32px action bar */}
            {effectiveLocalAlbumId &&
              (!isNativeMobile() || needsCoverFix || pairCandidates.length > 0) && (
                <div className="mt-3.5 flex flex-wrap items-center gap-2">
                  {!isNativeMobile() && (
                    <Button
                      size="sm"
                      variant="secondary"
                      icon="folder_open"
                      loading={revealMut.isPending}
                      onClick={() => revealMut.mutate()}
                    >
                      Reveal in Explorer
                    </Button>
                  )}
                  {needsCoverFix && (
                    <Button
                      size="sm"
                      variant="secondary"
                      icon="image"
                      loading={fixCoverMut.isPending}
                      onClick={() => fixCoverMut.mutate()}
                    >
                      Fix Cover Art
                    </Button>
                  )}
                  {pairCandidates.length > 0 && (
                    <div className="relative">
                      <Button
                        size="sm"
                        variant="secondary"
                        icon="link"
                        onClick={() => setPairPopoverOpen((v) => !v)}
                        title="Share tracks with a deluxe, bonus, or sister release"
                      >
                        Pair with Album…
                      </Button>
                      {pairPopoverOpen && (
                        <div
                          style={{ borderRadius: 'var(--r-lg)', padding: '8px' }}
                          className="pd-glass pd-pop-in absolute left-0 top-10 z-30 w-76"
                        >
                          <p className="pd-micro px-2.5 py-1 text-[var(--pd-ink-3)]">
                            Share tracks with {artistName || 'artist'} album
                          </p>
                          <div className="max-h-56 space-y-0.5 overflow-y-auto">
                            {pairCandidates.map((cand) => (
                              <button
                                key={cand.id}
                                type="button"
                                onClick={() => addPairMut.mutate(cand.id)}
                                disabled={addPairMut.isPending}
                                style={{ borderRadius: 'var(--r-sm)' }}
                                className="flex h-9 w-full items-center justify-between gap-2 px-2.5 text-left text-[13px] text-[var(--pd-ink-1)] transition-colors hover:bg-[var(--pd-glass-hover)]"
                              >
                                <span className="truncate">{cand.title}</span>
                                <span className="pd-caption pd-tabular shrink-0 text-[var(--pd-ink-3)]">
                                  {cand.owned_tracks} tracks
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

            {/* Paired Albums */}
            {effectiveLocalAlbumId && pairs.length > 0 && (
              <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                {pairs.map((p) => (
                  <span
                    key={p.album_id}
                    style={{ borderRadius: 'var(--r-pill)' }}
                    className="pd-caption inline-flex h-6 items-center gap-1.5 bg-[var(--pd-surface-3)] px-2.5 text-[var(--pd-ink-1)]"
                  >
                    <Icon name="link" size={14} style={{ color: 'var(--pd-accent)' }} />
                    <span>{p.title}</span>
                    {!p.is_auto && (
                      <button
                        type="button"
                        onClick={() => removePairMut.mutate(p.album_id)}
                        className="text-[var(--pd-ink-3)] hover:text-[var(--pd-err)]"
                        aria-label={`Unpair ${p.title}`}
                        data-pd-tooltip="Unpair album"
                      >
                        <Icon name="close" size={14} />
                      </button>
                    )}
                  </span>
                ))}
              </div>
            )}

            {catAlbum && (
              <div className="mt-3.5">
                <InlineAlbumAction
                  complete={isComplete}
                  ownedTracks={ownedCount}
                  totalTracks={totalCount}
                  missingCount={missingTracks.length}
                  albumJobs={albumJobs}
                  optimisticQueued={!!optimisticKeys[albumOptKey]}
                  variant="header"
                  onGrabMissing={grabMissingAlbum}
                />
              </div>
            )}
          </div>
        </div>
      </Card>

      {/* Tracklist (3-Layer Progressive Disclosure) */}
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

              return (
                <div
                  key={t.id}
                  onContextMenu={(e) =>
                    openCrateContextMenu(
                      e,
                      [
                        ...(t.local_track_id || t.preview_url
                          ? [
                              {
                                label: t.local_track_id ? 'Play Track' : 'Play 30s Preview',
                                icon: 'play_arrow',
                                onSelect: () => {
                                  if (t.local_track_id) {
                                    playTrack({
                                      title: t.title,
                                      artist: t.artist_name,
                                      album: title,
                                      coverUrl: coverSrc,
                                      srcUrl:
                                        mediaUrl(`/api/v1/stream/local/${t.local_track_id}`) ?? '',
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
                  className="group flex min-h-[52px] items-center gap-3 px-4 py-1.5 transition-colors hover:bg-[var(--pd-surface-3)]"
                >
                  <div className="relative flex w-8 shrink-0 items-center justify-center">
                    <span className="pd-caption pd-tabular text-[var(--pd-ink-3)] group-hover:opacity-0">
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
                      className="pd-press absolute inset-0 flex items-center justify-center opacity-0 transition-opacity group-hover:opacity-100 disabled:hidden"
                      aria-label={t.local_track_id ? `Play ${t.title}` : `Play 30s preview of ${t.title}`}
                      data-pd-tooltip={t.local_track_id ? 'Play local file' : 'Play 30s preview'}
                    >
                      <Icon
                        name="play_arrow"
                        size={20}
                        filled
                        style={{ color: 'var(--pd-accent)' }}
                      />
                    </button>
                  </div>

                  <div className="min-w-0 flex-1">
                    <p className="pd-body-md truncate font-medium text-[var(--pd-ink-1)]">
                      {t.title}
                    </p>
                  </div>

                  <span className="pd-caption pd-tabular w-12 text-right text-[var(--pd-ink-3)]">
                    {fmtMs(t.duration_ms)}
                  </span>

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
                              className="pd-press"
                              title="Open Mastering Details"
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
                </div>
              );
            })}
          </div>
        ) : (
          <div className="divide-y divide-[var(--pd-hairline)]">
            {(localQuery.data?.tracks ?? []).map((t) => {
              const isLossy =
                t.quality_tier === 'lossy_upgradeable' || t.codec?.toLowerCase() === 'mp3';
              const isSuspect = t.quality_tier === 'suspect';
              const specLabel = formatTelemetrySpec({
                codec: t.codec,
                bitDepth: t.bit_depth,
                sampleRate: t.sample_rate,
                bitrateKbps: t.bitrate_kbps,
              });

              return (
                <div
                  key={t.id}
                  onContextMenu={(e) =>
                    openCrateContextMenu(
                      e,
                      [
                        {
                          label: 'Play Track',
                          icon: 'play_arrow',
                          onSelect: () =>
                            playTrack({
                              title: t.title,
                              artist: t.artist_name,
                              album: title,
                              coverUrl: coverSrc,
                              srcUrl: mediaUrl(`/api/v1/stream/local/${t.id}`) ?? '',
                            }),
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
                  className="group flex min-h-[52px] items-center gap-3 px-4 py-1.5 transition-colors hover:bg-[var(--pd-surface-3)]"
                >
                  <div className="relative flex w-8 shrink-0 items-center justify-center">
                    <span className="pd-caption pd-tabular text-[var(--pd-ink-3)] group-hover:opacity-0">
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
                      className="pd-press absolute inset-0 flex items-center justify-center opacity-0 transition-opacity group-hover:opacity-100"
                    >
                      <Icon
                        name="play_arrow"
                        size={20}
                        filled
                        style={{ color: 'var(--pd-accent)' }}
                      />
                    </button>
                  </div>

                  <p className="pd-body-md min-w-0 flex-1 truncate font-medium text-[var(--pd-ink-1)]">
                    {t.title}
                  </p>

                  <span className="pd-caption pd-tabular w-12 text-right text-[var(--pd-ink-3)]">
                    {fmtMs(t.duration_ms)}
                  </span>

                  {/* Layer 1: Calm by default; Layer 2: Click opens Cert; Layer 3: Studio Telemetry */}
                  {(isSuspect || isLossy || studioTelemetry) && (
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
                      className="pd-press"
                      title="Open Mastering Details"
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
                  )}
                </div>
              );
            })}
          </div>
        )}
      </Card>
    </div>
  );
}
