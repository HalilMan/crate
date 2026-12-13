import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Bell,
  BellRing,
  CheckCircle2,
  CloudOff,
  Disc3,
  Download,
  EyeOff,
  Link2,
  Play,
  SlidersHorizontal,
} from 'lucide-react';
import { api } from '../api/client';
import type { DownloadJob, ForensicsReport } from '../api/types';
import { usePlayerStore } from '../components/MiniPlayerBar';
import { QualityBadge } from '../components/QualityBadge';
import { SkeletonBox, TrackListSkeleton } from '../components/Skeletons';
import { useAmbientArtworkColor } from '../lib/artworkColor';
import { mediaUrl, useConnectionStore } from '../state/connection';
import {
  findJobForTrack,
  useDownloadsUiStore,
  useEnqueueDownloads,
  useLiveDownloadJobs,
} from '../state/downloadsUi';
import { getPublicAlbumOffline, useOfflineQueueStore } from '../state/offlineQueue';
import { hapticMedium, hapticSuccess, hapticTap } from './mobileNative';
import type { MobileCertPayload } from './MobileSheets';

function fmtMs(ms?: number | null): string {
  if (!ms) return '—';
  const s = Math.floor(ms / 1000);
  return `${Math.floor(s / 60)}:${(s % 60).toString().padStart(2, '0')}`;
}

export function MobileAlbumView({
  mode,
  localAlbumId,
  catalogProvider,
  catalogId,
  onOpenLocalArtist,
  onOpenPicker,
  onOpenCert,
}: {
  mode: 'local' | 'catalog' | 'offline';
  localAlbumId?: number;
  catalogProvider?: string;
  catalogId?: string;
  onOpenLocalArtist?: (artistId: number) => void;
  onOpenPicker: (job: DownloadJob) => void;
  onOpenCert: (cert: MobileCertPayload) => void;
}) {
  const pcStatus = useConnectionStore((s) => s.pcStatus);
  const isOnline = pcStatus === 'online' && mode !== 'offline';
  const playTrack = usePlayerStore((s) => s.playTrack);
  const pushToast = useDownloadsUiStore((s) => s.pushToast);
  const enqueueMut = useEnqueueDownloads();
  const enqueueOffline = useOfflineQueueStore((s) => s.enqueueOffline);
  const { data: jobs = [] } = useLiveDownloadJobs();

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
    queryKey: ['mobile-album-catalog', mode, resolvedProvider, resolvedId, localAlbumId],
    queryFn: () =>
      mode === 'offline' || !isOnline
        ? getPublicAlbumOffline(resolvedProvider!, resolvedId!)
        : api.getCatalogAlbum(resolvedProvider!, resolvedId!, localAlbumId),
    enabled: !!resolvedProvider && !!resolvedId,
  });

  const catAlbum = catalogQuery.data?.album;
  const effectiveLocalId = localAlbumId ?? catAlbum?.local_album_id ?? null;
  const catTracks = catalogQuery.data?.tracks ?? [];
  const missingTracks = catTracks.filter((t) => !t.local_track_id);
  const title = catAlbum?.title ?? localQuery.data?.album.title ?? 'Album';
  const artistName = catAlbum?.artist_name ?? localQuery.data?.album.artist_name ?? '';
  const localArtistId = localQuery.data?.album.artist_id ?? null;
  const coverSrc =
    catAlbum?.cover_url ??
    (effectiveLocalId ? mediaUrl(`/api/v1/artwork/album/${effectiveLocalId}`) : null);
  const albumAmbientRgb = useAmbientArtworkColor(coverSrc);

  const handleGrabMissing = async () => {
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
      hapticSuccess();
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
  };

  return (
    <div className="space-y-4">
      <div
        className="flex gap-3.5 rounded-2xl border border-[#f3efe6]/[0.08] bg-[#151412] p-3.5"
        style={
          albumAmbientRgb
            ? {
                backgroundImage: `radial-gradient(ellipse 85% 95% at 15% 25%, rgba(${albumAmbientRgb}, 0.14), transparent 72%)`,
              }
            : undefined
        }
      >
        <div className="h-24 w-24 shrink-0 overflow-hidden rounded-xl bg-[#1b1917] ring-1 ring-[#f3efe6]/[0.10]">
          {coverSrc ? (
            <img src={coverSrc} alt={title} className="h-full w-full object-cover" />
          ) : (
            <div className="flex h-full w-full items-center justify-center text-[#6e675e]">
              <Disc3 className="h-8 w-8" />
            </div>
          )}
        </div>
        <div className="min-w-0 flex-1">
          <h1 className="line-clamp-2 text-[18px] font-semibold leading-tight tracking-[-0.02em] text-[#f3efe6]">
            {title}
          </h1>
          <button
            type="button"
            disabled={!localArtistId || !onOpenLocalArtist}
            onClick={() => localArtistId && onOpenLocalArtist?.(localArtistId)}
            className="mt-0.5 truncate text-[13.5px] text-[#a8a095] disabled:opacity-100"
          >
            {artistName}
          </button>
          <p className="mt-1 font-mono-spec text-[11.5px] text-[#6e675e]">
            {catTracks.length > 0
              ? `${catTracks.length - missingTracks.length}/${catTracks.length} OWNED`
              : `${localQuery.data?.tracks.length ?? 0} LOCAL TRACKS`}
          </p>

          {(missingTracks.length > 0 || (!isOnline && catTracks.length > 0)) && (
            <button
              type="button"
              onClick={() => void handleGrabMissing()}
              className="crate-press mt-2.5 inline-flex items-center gap-1.5 rounded-xl bg-[#e8482c] px-3.5 py-2 font-mono-spec text-[11.5px] font-medium uppercase text-[#f3efe6]"
            >
              {isOnline ? <Download className="h-3.5 w-3.5" /> : <CloudOff className="h-3.5 w-3.5" />}
              {isOnline ? `Grab Missing (${missingTracks.length})` : `Queue Album Offline (${catTracks.length})`}
            </button>
          )}
          {isOnline && catTracks.length > 0 && missingTracks.length === 0 && (
            <span className="mt-2.5 inline-flex items-center gap-1 font-mono-spec text-[11.5px] text-[#5ea87a]">
              <CheckCircle2 className="h-3.5 w-3.5" /> Complete
            </span>
          )}
        </div>
      </div>

      {catalogQuery.isLoading && <TrackListSkeleton rows={6} />}

      {catTracks.length > 0 ? (
        <div className="space-y-2">
          {catTracks.map((t) => {
            const job = isOnline
              ? findJobForTrack(jobs, {
                  catalogTrackId: t.id,
                  artist: t.artist_name || artistName,
                  track: t.title,
                })
              : undefined;
            const active =
              job &&
              ['queued', 'awaiting_selection', 'searching', 'downloading', 'verifying', 'importing'].includes(
                job.status,
              );

            return (
              <div
                key={t.id}
                className="flex items-center gap-2.5 rounded-2xl border border-[#f3efe6]/[0.08] bg-[#151412] px-3 py-2.5"
              >
                <button
                  type="button"
                  disabled={!t.local_track_id && !t.preview_url}
                  onClick={() => {
                    if (t.local_track_id && isOnline) {
                      playTrack({
                        title: t.title,
                        artist: t.artist_name || artistName,
                        album: title,
                        coverUrl: coverSrc,
                        srcUrl: mediaUrl(`/api/v1/stream/local/${t.local_track_id}`) ?? '',
                      });
                    } else if (t.preview_url) {
                      playTrack({
                        title: t.title,
                        artist: t.artist_name || artistName,
                        album: title,
                        coverUrl: coverSrc,
                        srcUrl: t.preview_url,
                        isPreview: true,
                      });
                    }
                  }}
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#1b1917] font-mono-spec text-[12px] text-[#a8a095]"
                >
                  {t.local_track_id || t.preview_url ? (
                    <Play className="h-3.5 w-3.5 translate-x-0.5 text-[#e8482c]" />
                  ) : (
                    t.track_number
                  )}
                </button>

                <div className="min-w-0 flex-1">
                  <p className="truncate text-[14px] font-medium text-[#f3efe6]">{t.title}</p>
                  <div className="flex items-center gap-2 font-mono-spec text-[11px] text-[#6e675e]">
                    <span>{fmtMs(t.duration_ms)}</span>
                    {t.shared_from_album_title && (
                      <span className="inline-flex items-center gap-1 truncate text-[#a8a095]">
                        <Link2 className="h-3 w-3 text-[#e8482c]" />
                        {t.shared_from_album_title}
                      </span>
                    )}
                  </div>
                </div>

                {t.local_track_id && isOnline ? (
                  <button
                    type="button"
                    onClick={async () => {
                      hapticTap();
                      try {
                        const res = await api.auditLocalTrack(t.local_track_id!);
                        onOpenCert({
                          title: t.title,
                          artist: t.artist_name || artistName,
                          album: title,
                          report: res.report,
                        });
                      } catch {
                        // ignore
                      }
                    }}
                  >
                    <QualityBadge tier={t.local_quality_tier} codec={t.local_codec} />
                  </button>
                ) : active && job ? (
                  <button
                    type="button"
                    onClick={() => onOpenPicker(job)}
                    className="crate-press shrink-0 rounded-xl border border-[#e8482c]/40 bg-[#e8482c]/15 px-3 py-2 font-mono-spec text-[11px] uppercase text-[#e8482c]"
                  >
                    {job.status === 'downloading'
                      ? `${Math.round(job.progress * 100)}%`
                      : job.status === 'awaiting_selection'
                        ? 'Pick'
                        : job.status}
                  </button>
                ) : (
                  <div className="flex shrink-0 items-center gap-1.5">
                    <button
                      type="button"
                      onClick={async () => {
                        const item = {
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
                        };
                        if (!isOnline) {
                          hapticSuccess();
                          await enqueueOffline([item]);
                          pushToast({ title: `Queued offline: ${t.title}`, subtitle: artistName });
                        } else {
                          hapticMedium();
                          enqueueMut.mutate({ items: [item] });
                        }
                      }}
                      className="crate-press flex h-9 items-center gap-1 rounded-xl bg-[#e8482c] px-3 font-mono-spec text-[11px] font-medium uppercase text-[#f3efe6]"
                    >
                      <Download className="h-3.5 w-3.5" />
                      {isOnline ? 'Grab' : 'Queue'}
                    </button>
                    {isOnline && (
                      <button
                        type="button"
                        onClick={() => {
                          hapticTap();
                          enqueueMut.mutate({
                            items: [
                              {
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
                                require_selection: true,
                              },
                            ],
                            openPickerIfManual: true,
                          });
                        }}
                        className="crate-press flex h-9 w-9 items-center justify-center rounded-xl border border-[#f3efe6]/[0.08] bg-[#1b1917] text-[#a8a095]"
                        aria-label="Pick source"
                      >
                        <SlidersHorizontal className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      ) : (
        <div className="space-y-2">
          {(localQuery.data?.tracks ?? []).map((t) => (
            <div
              key={t.id}
              className="flex items-center gap-2.5 rounded-2xl border border-[#f3efe6]/[0.08] bg-[#151412] px-3 py-2.5"
            >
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
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#1b1917]"
              >
                <Play className="h-3.5 w-3.5 translate-x-0.5 text-[#e8482c]" />
              </button>
              <div className="min-w-0 flex-1">
                <p className="truncate text-[14px] font-medium text-[#f3efe6]">{t.title}</p>
                <p className="font-mono-spec text-[11px] text-[#6e675e]">
                  #{t.track_number ?? '—'} · {fmtMs(t.duration_ms)}
                </p>
              </div>
              <button
                type="button"
                onClick={async () => {
                  hapticTap();
                  let rep: ForensicsReport | null = null;
                  if (t.audit_json) {
                    try {
                      rep = JSON.parse(t.audit_json) as ForensicsReport;
                    } catch {
                      rep = null;
                    }
                  }
                  if (!rep) {
                    const res = await api.auditLocalTrack(t.id);
                    rep = res.report;
                  }
                  onOpenCert({ title: t.title, artist: t.artist_name, album: title, report: rep });
                }}
              >
                <QualityBadge tier={t.quality_tier} codec={t.codec} />
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export function MobileArtistView({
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
  onOpenLocalAlbum: (id: number) => void;
  onOpenCatalogAlbum: (provider: string, id: string, localAlbumId?: number | null) => void;
}) {
  const qc = useQueryClient();
  const catalogQuery = useQuery({
    queryKey: ['catalog', 'artist', catalogProvider, catalogId, false],
    queryFn: () => api.getCatalogArtist(catalogProvider!, catalogId!, false),
    enabled: mode === 'catalog' && !!catalogProvider && !!catalogId,
  });

  const effectiveLocalId = localArtistId ?? catalogQuery.data?.artist.local_artist_id ?? undefined;
  const localQuery = useQuery({
    queryKey: ['library', 'artist', effectiveLocalId],
    queryFn: () => api.getArtistDetail(effectiveLocalId!),
    enabled: !!effectiveLocalId,
  });

  const patchMut = useMutation({
    mutationFn: (body: { track_discography?: boolean; is_local_only?: boolean }) =>
      api.patchArtist(effectiveLocalId!, body),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['library'] });
      qc.invalidateQueries({ queryKey: ['catalog'] });
      qc.invalidateQueries({ queryKey: ['missing'] });
    },
  });

  const artistName = localQuery.data?.artist.display_name ?? catalogQuery.data?.artist.name ?? 'Artist';
  const isTracked =
    localQuery.data?.artist.track_discography ?? catalogQuery.data?.artist.track_discography ?? false;
  const isLocalOnly = localQuery.data?.artist.is_local_only ?? false;
  const headerArt = effectiveLocalId
    ? mediaUrl(`/api/v1/artwork/artist/${effectiveLocalId}`)
    : (catalogQuery.data?.artist.image_url ?? null);
  const artistAmbientRgb = useAmbientArtworkColor(headerArt);

  const releases = catalogQuery.data
    ? [
        ...catalogQuery.data.albums,
        ...catalogQuery.data.eps,
        ...catalogQuery.data.singles,
      ]
    : [];

  return (
    <div className="space-y-4">
      {catalogQuery.isLoading && !localQuery.data && !catalogQuery.data ? (
        <div className="flex items-center gap-3.5 rounded-2xl border border-[#f3efe6]/[0.08] bg-[#151412] p-4">
          <SkeletonBox className="h-20 w-20 shrink-0 rounded-2xl" />
          <div className="flex-1 space-y-2">
            <SkeletonBox className="h-5 w-40 rounded" />
            <SkeletonBox className="h-3.5 w-28 rounded" />
          </div>
        </div>
      ) : (
        <div
          className="flex items-center gap-3.5 rounded-2xl border border-[#f3efe6]/[0.08] bg-[#151412] p-4"
          style={
            artistAmbientRgb
              ? {
                  backgroundImage: `radial-gradient(ellipse 85% 95% at 15% 25%, rgba(${artistAmbientRgb}, 0.14), transparent 72%)`,
                }
              : undefined
          }
        >
        <div className="h-20 w-20 shrink-0 overflow-hidden rounded-2xl bg-[#1b1917] ring-1 ring-[#f3efe6]/[0.10]">
          {headerArt ? (
            <img src={headerArt} alt={artistName} className="h-full w-full object-cover" />
          ) : (
            <div className="flex h-full w-full items-center justify-center text-[#6e675e]">
              <Disc3 className="h-7 w-7" />
            </div>
          )}
        </div>
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-[20px] font-semibold tracking-[-0.02em] text-[#f3efe6]">
            {artistName}
          </h1>
          {localQuery.data && (
            <p className="mt-0.5 font-mono-spec text-[11.5px] text-[#a8a095]">
              {localQuery.data.artist.album_count} RELEASES · {localQuery.data.artist.track_count} TRACKS
            </p>
          )}
          {effectiveLocalId && (
            <div className="mt-2.5 flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => {
                  hapticTap();
                  patchMut.mutate({ track_discography: !isTracked });
                }}
                className={`crate-press inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 font-mono-spec text-[11px] uppercase ${
                  isTracked
                    ? 'bg-[#e8482c] text-[#f3efe6]'
                    : 'border border-[#f3efe6]/[0.08] bg-[#1b1917] text-[#f3efe6]'
                }`}
              >
                {isTracked ? <BellRing className="h-3.5 w-3.5" /> : <Bell className="h-3.5 w-3.5" />}
                {isTracked ? 'Following' : 'Follow'}
              </button>
              <button
                type="button"
                onClick={() => {
                  hapticTap();
                  patchMut.mutate({ is_local_only: !isLocalOnly });
                }}
                className={`crate-press inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 font-mono-spec text-[11px] uppercase ${
                  isLocalOnly
                    ? 'border border-[#d98a36]/40 bg-[#d98a36]/15 text-[#d98a36]'
                    : 'border border-[#f3efe6]/[0.08] bg-[#1b1917] text-[#a8a095]'
                }`}
              >
                <EyeOff className="h-3.5 w-3.5" />
                {isLocalOnly ? 'Ignored' : 'Ignore'}
              </button>
            </div>
          )}
        </div>
      </div>
      )}

      {localQuery.data && localQuery.data.albums.length > 0 && (
        <section className="space-y-2">
          <h2 className="font-mono-spec text-[11.5px] uppercase tracking-wider text-[#a8a095]">
            In Your Shelf
          </h2>
          <div className="grid grid-cols-2 gap-3">
            {localQuery.data.albums.map((alb) => (
              <button
                key={alb.id}
                type="button"
                onClick={() => {
                  hapticTap();
                  onOpenLocalAlbum(alb.id);
                }}
                className="crate-press rounded-2xl border border-[#f3efe6]/[0.08] bg-[#151412] p-2 text-left"
              >
                <div className="aspect-square overflow-hidden rounded-xl bg-[#1b1917]">
                  <img
                    src={mediaUrl(`/api/v1/artwork/album/${alb.id}`) ?? ''}
                    alt={alb.title}
                    className="h-full w-full object-cover"
                    onError={(e) => {
                      e.currentTarget.style.display = 'none';
                    }}
                  />
                </div>
                <p className="mt-2 truncate text-[13.5px] font-medium text-[#f3efe6]">{alb.title}</p>
                <p className="font-mono-spec text-[11px] text-[#a8a095]">
                  {alb.effective_owned_tracks ?? alb.owned_tracks}
                  {alb.expected_tracks ? `/${alb.expected_tracks}` : ''} TRK
                </p>
              </button>
            ))}
          </div>
        </section>
      )}

      {releases.length > 0 && (
        <section className="space-y-2">
          <h2 className="font-mono-spec text-[11.5px] uppercase tracking-wider text-[#a8a095]">
            Discography
          </h2>
          <div className="grid grid-cols-2 gap-3">
            {releases.map((rel) => (
              <button
                key={rel.id}
                type="button"
                onClick={() => {
                  hapticTap();
                  onOpenCatalogAlbum(rel.provider, rel.id, rel.local_album_id);
                }}
                className="crate-press rounded-2xl border border-[#f3efe6]/[0.08] bg-[#151412] p-2 text-left"
              >
                <div className="aspect-square overflow-hidden rounded-xl bg-[#1b1917]">
                  {rel.cover_url ? (
                    <img src={rel.cover_url} alt={rel.title} className="h-full w-full object-cover" />
                  ) : (
                    <div className="flex h-full w-full items-center justify-center text-[#6e675e]">
                      <Disc3 className="h-7 w-7" />
                    </div>
                  )}
                </div>
                <p className="mt-2 truncate text-[13.5px] font-medium text-[#f3efe6]">{rel.title}</p>
                <p className="font-mono-spec text-[11px] uppercase text-[#a8a095]">
                  {rel.release_type}
                  {rel.track_count ? ` · ${rel.owned_tracks}/${rel.track_count}` : ''}
                </p>
              </button>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
