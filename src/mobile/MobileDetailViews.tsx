import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../api/client';
import type { DownloadJob, ForensicsReport } from '../api/types';
import { usePlayerStore } from '../components/MiniPlayerBar';
import { QualityBadge } from '../components/QualityBadge';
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
import { ArtworkLightbox, Badge, Button, Card, CoverImage, Icon, IconButton, Skeleton } from '../ui';
import { hapticMedium } from './mobileNative';
import type { MobileCertPayload } from './MobileSheets';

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
  const [coverLightboxOpen, setCoverLightboxOpen] = useState(false);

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
  const ambientRgb = useAmbientArtworkColor(coverSrc);

  // Feed Dynamic Color seed while viewing this album (smooth 320ms fondu, resets on unmount)
  useEffect(() => {
    const setSeed = useUiPrefsStore.getState().setDynamicColorSeed;
    const hex = rgbTripletToHex(ambientRgb);
    if (hex) setSeed(hex, 'view');
    return () => {
      useUiPrefsStore.getState().setDynamicColorSeed(null, 'view');
    };
  }, [ambientRgb]);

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
  };

  return (
    <div className="space-y-4">
      <Card padding="md" className="flex gap-3.5">
        <button
          type="button"
          disabled={!coverSrc}
          onClick={() => coverSrc && setCoverLightboxOpen(true)}
          aria-label={`View full size cover for ${title}`}
          style={{ borderRadius: 'var(--r-md)' }}
          className="h-24 w-24 shrink-0 cursor-zoom-in overflow-hidden bg-[var(--pd-surface-3)] disabled:cursor-default"
        >
          <CoverImage src={coverSrc} alt={title} radius="md" className="h-full w-full object-cover" />
        </button>
        <div className="min-w-0 flex-1">
          <h1 className="pd-heading-sm selectable line-clamp-2 text-[var(--pd-ink-1)]">{title}</h1>
          <button
            type="button"
            disabled={!localArtistId || !onOpenLocalArtist}
            onClick={() => localArtistId && onOpenLocalArtist?.(localArtistId)}
            className="pd-body-sm mt-0.5 truncate text-[var(--pd-ink-2)] disabled:opacity-100"
          >
            {artistName}
          </button>
          <p className="pd-caption pd-tabular mt-1 text-[var(--pd-ink-3)]">
            {catTracks.length > 0
              ? `${catTracks.length - missingTracks.length}/${catTracks.length} owned`
              : `${localQuery.data?.tracks.length ?? 0} local tracks`}
          </p>

          {(missingTracks.length > 0 || (!isOnline && catTracks.length > 0)) && (
            <Button
              variant="primary"
              size="sm"
              icon={isOnline ? 'download' : 'cloud_off'}
              className="mt-2.5"
              onClick={() => void handleGrabMissing()}
            >
              {isOnline
                ? `Grab Missing (${missingTracks.length})`
                : `Queue Album Offline (${catTracks.length})`}
            </Button>
          )}
          {isOnline && catTracks.length > 0 && missingTracks.length === 0 && (
            <div className="mt-2.5">
              <Badge tone="ok" icon="check_circle">
                Complete
              </Badge>
            </div>
          )}
        </div>
      </Card>

      {catalogQuery.isLoading && (
        <div className="space-y-2">
          {Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className="flex items-center gap-3 px-2 py-1.5">
              <Skeleton className="h-4 w-5 shrink-0" radius="sm" />
              <div className="flex-1 space-y-1.5">
                <Skeleton className="h-3.5 w-2/3" radius="sm" />
                <Skeleton className="h-2.5 w-1/3" radius="sm" />
              </div>
              <Skeleton className="h-6 w-12 shrink-0" radius="sm" />
            </div>
          ))}
        </div>
      )}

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
              [
                'queued',
                'awaiting_selection',
                'searching',
                'downloading',
                'verifying',
                'importing',
              ].includes(job.status);

            return (
              <Card
                key={t.id}
                padding="none"
                className="flex items-center gap-2.5 px-3 py-2.5"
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
                  style={{ borderRadius: 'var(--r-sm)' }}
                  className="pd-caption pd-tabular flex h-8 w-8 shrink-0 items-center justify-center bg-[var(--pd-surface-3)] text-[var(--pd-ink-2)]"
                >
                  {t.local_track_id || t.preview_url ? (
                    <Icon name="play_arrow" size={18} filled className="text-[var(--pd-accent)]" />
                  ) : (
                    t.track_number
                  )}
                </button>

                <div className="min-w-0 flex-1">
                  <p className="pd-body-md truncate font-medium text-[var(--pd-ink-1)]">{t.title}</p>
                  <div className="pd-caption pd-tabular flex items-center gap-2 text-[var(--pd-ink-3)]">
                    <span>{fmtMs(t.duration_ms)}</span>
                    {t.shared_from_album_title && (
                      <span className="inline-flex items-center gap-1 truncate text-[var(--pd-ink-2)]">
                        <Icon name="link" size={14} className="text-[var(--pd-accent)]" />
                        {t.shared_from_album_title}
                      </span>
                    )}
                  </div>
                </div>

                {t.local_track_id && isOnline ? (
                  <button
                    type="button"
                    onClick={async () => {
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
                  <Button variant="secondary" size="sm" onClick={() => onOpenPicker(job)}>
                    {job.status === 'downloading'
                      ? `${Math.max(0, Math.min(100, Math.round(job.progress || 0)))}%`
                      : job.status === 'awaiting_selection'
                        ? 'Pick'
                        : job.status}
                  </Button>
                ) : (
                  <div className="flex shrink-0 items-center gap-1.5">
                    <Button
                      variant="secondary"
                      size="sm"
                      icon="download"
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
                          hapticMedium();
                          await enqueueOffline([item]);
                          pushToast({ title: `Queued offline: ${t.title}`, subtitle: artistName });
                        } else {
                          hapticMedium();
                          enqueueMut.mutate({ items: [item] });
                        }
                      }}
                    >
                      {isOnline ? 'Grab' : 'Queue'}
                    </Button>
                    {isOnline && (
                      <IconButton
                        icon="tune"
                        size="sm"
                        variant="secondary"
                        onClick={() => {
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
                        label="Pick source"
                      />
                    )}
                  </div>
                )}
              </Card>
            );
          })}
        </div>
      ) : (
        <div className="space-y-2">
          {(localQuery.data?.tracks ?? []).map((t) => (
            <Card
              key={t.id}
              padding="none"
              className="flex items-center gap-2.5 px-3 py-2.5"
            >
              <IconButton
                icon="play_arrow"
                filled
                size="sm"
                variant="secondary"
                onClick={() =>
                  playTrack({
                    title: t.title,
                    artist: t.artist_name,
                    album: title,
                    coverUrl: coverSrc,
                    srcUrl: mediaUrl(`/api/v1/stream/local/${t.id}`) ?? '',
                  })
                }
                label={`Play ${t.title}`}
              />
              <div className="min-w-0 flex-1">
                <p className="pd-body-md truncate font-medium text-[var(--pd-ink-1)]">{t.title}</p>
                <p className="pd-caption pd-tabular text-[var(--pd-ink-3)]">
                  #{t.track_number ?? '—'} · {fmtMs(t.duration_ms)}
                </p>
              </div>
              <button
                type="button"
                onClick={async () => {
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
            </Card>
          ))}
        </div>
      )}

      <ArtworkLightbox
        open={coverLightboxOpen}
        onClose={() => setCoverLightboxOpen(false)}
        src={coverSrc}
        previewSrc={coverSrc}
        alt={title}
        title={title}
        subtitle={artistName || undefined}
        shape="square"
      />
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
  const [avatarLightboxOpen, setAvatarLightboxOpen] = useState(false);
  const catalogQuery = useQuery({
    queryKey: [
      'catalog',
      'artist',
      catalogProvider?.trim().toLowerCase(),
      catalogId?.trim().toLowerCase(),
    ],
    queryFn: () => api.getCatalogArtist(catalogProvider!, catalogId!, false),
    enabled: mode === 'catalog' && !!catalogProvider && !!catalogId,
    staleTime: 30 * 60 * 1000,
    gcTime: 60 * 60 * 1000,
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

  const artistName =
    localQuery.data?.artist.display_name ?? catalogQuery.data?.artist.name ?? 'Artist';
  const isTracked =
    localQuery.data?.artist.track_discography ??
    catalogQuery.data?.artist.track_discography ??
    false;
  const isLocalOnly = localQuery.data?.artist.is_local_only ?? false;
  const headerArt = effectiveLocalId
    ? mediaUrl(`/api/v1/artwork/artist/${effectiveLocalId}`)
    : (catalogQuery.data?.artist.image_url ?? null);
  const ambientRgb = useAmbientArtworkColor(headerArt);

  // Feed Dynamic Color seed while viewing this artist (smooth 320ms fondu, resets on unmount)
  useEffect(() => {
    const setSeed = useUiPrefsStore.getState().setDynamicColorSeed;
    const hex = rgbTripletToHex(ambientRgb);
    if (hex) setSeed(hex, 'view');
    return () => {
      useUiPrefsStore.getState().setDynamicColorSeed(null, 'view');
    };
  }, [ambientRgb]);

  const releases = catalogQuery.data
    ? [...catalogQuery.data.albums, ...catalogQuery.data.eps, ...catalogQuery.data.singles]
    : [];

  return (
    <div className="space-y-4">
      {catalogQuery.isLoading && !localQuery.data && !catalogQuery.data ? (
        <Card padding="md" className="flex items-center gap-3.5">
          <Skeleton className="h-20 w-20 shrink-0" radius="md" />
          <div className="flex-1 space-y-2">
            <Skeleton className="h-5 w-40" radius="sm" />
            <Skeleton className="h-3.5 w-28" radius="sm" />
          </div>
        </Card>
      ) : (
        <Card padding="md" className="flex items-center gap-3.5">
          <button
            type="button"
            disabled={!headerArt}
            onClick={() => headerArt && setAvatarLightboxOpen(true)}
            aria-label={`View full size photo of ${artistName}`}
            style={{ borderRadius: 'var(--r-md)' }}
            className="h-20 w-20 shrink-0 cursor-zoom-in overflow-hidden bg-[var(--pd-surface-3)] disabled:cursor-default"
          >
            <CoverImage
              src={headerArt}
              alt={artistName}
              radius="md"
              fallbackIconName="person"
              className="h-full w-full object-cover"
            />
          </button>
          <div className="min-w-0 flex-1">
            <h1 className="pd-display-md selectable truncate text-[var(--pd-ink-1)]">
              {artistName}
            </h1>
            {localQuery.data && (
              <p className="pd-caption pd-tabular mt-0.5 text-[var(--pd-ink-2)]">
                {localQuery.data.artist.album_count} releases · {localQuery.data.artist.track_count}{' '}
                tracks
              </p>
            )}
            {effectiveLocalId && (
              <div className="mt-2.5 flex flex-wrap gap-2">
                <Button
                  variant={isTracked ? 'primary' : 'secondary'}
                  size="sm"
                  icon="favorite"
                  iconFilled={isTracked}
                  onClick={() => patchMut.mutate({ track_discography: !isTracked })}
                >
                  {isTracked ? 'Following' : 'Follow'}
                </Button>
                <Button
                  variant={isLocalOnly ? 'danger' : 'secondary'}
                  size="sm"
                  icon="visibility_off"
                  onClick={() => patchMut.mutate({ is_local_only: !isLocalOnly })}
                >
                  {isLocalOnly ? 'Ignored' : 'Ignore'}
                </Button>
              </div>
            )}
          </div>
        </Card>
      )}

      {localQuery.data && localQuery.data.albums.length > 0 && (
        <section className="space-y-2">
          <h2 className="pd-heading-sm text-[var(--pd-ink-1)]">In Your Library</h2>
          <div className="grid grid-cols-2 gap-3">
            {localQuery.data.albums.map((alb) => (
              <Card
                key={alb.id}
                padding="none"
                interactive
                onClick={() => onOpenLocalAlbum(alb.id)}
                className="p-2 text-left"
              >
                <CoverImage
                  src={mediaUrl(`/api/v1/artwork/album/${alb.id}`)}
                  alt={alb.title}
                  radius="md"
                  className="aspect-square w-full"
                />
                <p className="pd-body-sm mt-2 truncate font-medium text-[var(--pd-ink-1)]">
                  {alb.title}
                </p>
                <p className="pd-caption pd-tabular text-[var(--pd-ink-2)]">
                  {alb.effective_owned_tracks ?? alb.owned_tracks}
                  {alb.expected_tracks ? `/${alb.expected_tracks}` : ''} tracks
                </p>
              </Card>
            ))}
          </div>
        </section>
      )}

      {releases.length > 0 && (
        <section className="space-y-2">
          <h2 className="pd-heading-sm text-[var(--pd-ink-1)]">Discography</h2>
          <div className="grid grid-cols-2 gap-3">
            {releases.map((rel) => (
              <Card
                key={rel.id}
                padding="none"
                interactive
                onClick={() => onOpenCatalogAlbum(rel.provider, rel.id, rel.local_album_id)}
                className="p-2 text-left"
              >
                <CoverImage
                  src={rel.cover_url}
                  alt={rel.title}
                  radius="md"
                  className="aspect-square w-full"
                />
                <p className="pd-body-sm mt-2 truncate font-medium text-[var(--pd-ink-1)]">
                  {rel.title}
                </p>
                <p className="pd-caption pd-tabular text-[var(--pd-ink-2)]">
                  {rel.release_type}
                  {rel.track_count ? ` · ${rel.owned_tracks}/${rel.track_count}` : ''}
                </p>
              </Card>
            ))}
          </div>
        </section>
      )}

      <ArtworkLightbox
        open={avatarLightboxOpen}
        onClose={() => setAvatarLightboxOpen(false)}
        src={headerArt}
        previewSrc={headerArt}
        alt={artistName}
        title={artistName}
        subtitle="Artist"
        shape="circle"
      />
    </div>
  );
}
