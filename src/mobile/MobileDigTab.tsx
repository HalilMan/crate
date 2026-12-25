import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { api } from '../api/client';
import type {
  CatalogAlbumResult,
  CatalogTrackResult,
  DownloadJob,
  SoulseekCandidate,
} from '../api/types';
import { usePlayerStore } from '../components/MiniPlayerBar';
import { PlaylistImportModal } from '../components/PlaylistImportModal';
import { QualityBadge } from '../components/QualityBadge';
import { mediaUrl, useConnectionStore } from '../state/connection';
import {
  findJobForTrack,
  useDownloadsUiStore,
  useEnqueueDownloads,
  useLiveDownloadJobs,
} from '../state/downloadsUi';
import { searchPublicCatalogOffline, useOfflineQueueStore } from '../state/offlineQueue';
import { Badge, Button, Card, CoverImage, Icon, IconButton, SearchInput, Segmented } from '../ui';
import { hapticMedium } from './mobileNative';

export function MobileDigTab({
  onOpenCatalogArtist,
  onOpenCatalogAlbum,
  onOpenOfflineAlbum,
  onOpenPicker,
}: {
  onOpenCatalogArtist: (provider: string, id: string) => void;
  onOpenCatalogAlbum: (provider: string, id: string, localAlbumId?: number | null) => void;
  onOpenOfflineAlbum: (provider: string, id: string) => void;
  onOpenPicker: (job: DownloadJob) => void;
}) {
  const pcStatus = useConnectionStore((s) => s.pcStatus);
  const isOnline = pcStatus === 'online';
  const playTrack = usePlayerStore((s) => s.playTrack);
  const pushToast = useDownloadsUiStore((s) => s.pushToast);
  const enqueueMut = useEnqueueDownloads();
  const enqueueOffline = useOfflineQueueStore((s) => s.enqueueOffline);
  const { data: jobs = [] } = useLiveDownloadJobs();

  const [mode, setMode] = useState<'catalog' | 'peers'>('catalog');
  const [input, setInput] = useState('');
  const [submitted, setSubmitted] = useState('');
  const [playlistOpen, setPlaylistOpen] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    const t = window.setTimeout(() => {
      if (!submitted) inputRef.current?.focus();
    }, 150);
    return () => window.clearTimeout(t);
  }, [submitted]);

  const effectiveMode = isOnline ? mode : 'catalog';

  const catalogQuery = useQuery({
    queryKey: ['catalog', 'search', isOnline ? 'pc' : 'offline', submitted.trim().toLowerCase()],
    queryFn: () =>
      isOnline ? api.searchCatalog(submitted) : searchPublicCatalogOffline(submitted),
    enabled: effectiveMode === 'catalog' && submitted.trim().length > 0,
    staleTime: 10 * 60 * 1000,
    gcTime: 30 * 60 * 1000,
  });

  const peerSearchMut = useMutation({
    mutationFn: (q: string) => api.searchSoulseekDirect(q),
  });

  const handleSearch = (e?: React.FormEvent) => {
    e?.preventDefault();
    const trimmed = input.trim();
    if (!trimmed) return;
    setSubmitted(trimmed);
    if (effectiveMode === 'peers') {
      peerSearchMut.mutate(trimmed);
    }
  };

  const grabTrack = async (tr: CatalogTrackResult, pick = false) => {
    const payload = {
      target_artist: tr.artist_name,
      target_album: tr.album_title,
      target_track: tr.title,
      target_track_number: tr.track_number,
      target_disc_number: tr.disc_number,
      target_duration_ms: tr.duration_ms,
      target_isrc: tr.isrc,
      catalog_album_id: tr.album_id,
      catalog_track_id: tr.id,
      cover_url: tr.cover_url,
      require_selection: pick,
    };
    if (!isOnline) {
      hapticMedium();
      const added = await enqueueOffline([payload]);
      pushToast({
        title: added > 0 ? `Queued offline: ${tr.title}` : 'Already in offline queue',
        subtitle: tr.artist_name,
      });
      return;
    }
    if (!pick) hapticMedium();
    enqueueMut.mutate({ items: [payload], openPickerIfManual: pick });
  };

  const grabPeerCandidate = (c: SoulseekCandidate) => {
    const baseName = (c.filename.split(/[/\\]/).pop() ?? c.filename).replace(/\.[^.]+$/, '');
    const dirName = c.directory.split(/[/\\]/).filter(Boolean).pop() ?? 'Soulseek';
    hapticMedium();
    enqueueMut.mutate({
      items: [
        {
          target_artist: dirName,
          target_album: dirName,
          target_track: baseName,
          preferred_peer: c.username,
          preferred_remote_path: c.filename,
        },
      ],
      toastTitle: `Grabbing from ${c.username}`,
      toastSubtitle: baseName,
    });
  };

  const openAlbum = (al: CatalogAlbumResult) => {
    if (!isOnline) {
      onOpenOfflineAlbum(al.provider, al.id);
    } else {
      onOpenCatalogAlbum(al.provider, al.id, al.local_album_id);
    }
  };

  const data = catalogQuery.data;

  return (
    <div className="space-y-4">
      <form onSubmit={handleSearch} className="space-y-2.5">
        <div className="flex items-center gap-2">
          <SearchInput
            ref={inputRef}
            size="md"
            value={input}
            onValueChange={(v) => {
              setInput(v);
              if (!v) setSubmitted('');
            }}
            placeholder={
              effectiveMode === 'peers'
                ? 'Direct Soulseek file query…'
                : 'Artist, album, or track…'
            }
            className="min-w-0 flex-1"
          />
          <Button type="submit" variant="primary" size="md">
            Go
          </Button>
        </div>

        {/* Uniform locked 32px (sm) toolbar row */}
        <div className="flex items-center justify-between gap-2">
          {isOnline ? (
            <>
              <Segmented<'catalog' | 'peers'>
                size="sm"
                value={mode}
                onChange={setMode}
                options={[
                  { value: 'catalog', label: 'Catalog' },
                  { value: 'peers', label: 'Soulseek Peers' },
                ]}
              />
              <Button
                variant="secondary"
                size="sm"
                icon="playlist_play"
                onClick={() => setPlaylistOpen(true)}
              >
                Playlist
              </Button>
            </>
          ) : (
            <Badge tone="warn" icon="cloud_off">
              Offline Catalog Mode
            </Badge>
          )}
        </div>
      </form>

      {effectiveMode === 'catalog' && catalogQuery.isFetching && (
        <div className="flex items-center justify-center gap-2 py-10 text-[var(--pd-ink-2)]">
          <Icon name="progress_activity" size={20} className="animate-spin text-[var(--pd-accent)]" />
          <span className="pd-body-sm">
            Searching {isOnline ? 'Crate Catalog' : 'Deezer / iTunes'}…
          </span>
        </div>
      )}

      {effectiveMode === 'catalog' && data && !catalogQuery.isFetching && (
        <div className="space-y-5">
          {data.corrected_query && (
            <Card
              padding="sm"
              style={{
                backgroundColor: 'color-mix(in srgb, var(--pd-warn) 10%, var(--pd-surface-2))',
              }}
              className="pd-body-sm text-[var(--pd-ink-1)]"
            >
              Showing results for{' '}
              <span className="font-semibold text-[var(--pd-warn)]">{data.corrected_query}</span>
            </Card>
          )}

          {data.artists.length > 0 && isOnline && (
            <section className="space-y-2">
              <h3 className="pd-heading-sm text-[var(--pd-ink-1)]">Artists</h3>
              <div className="-mx-4 flex gap-3 overflow-x-auto px-4 pb-1">
                {data.artists.map((ar) => (
                  <button
                    key={ar.id}
                    type="button"
                    onClick={() => onOpenCatalogArtist(ar.provider, ar.id)}
                    className="pd-press flex w-24 shrink-0 flex-col items-center text-center"
                  >
                    <CoverImage
                      src={ar.image_url}
                      alt={ar.name}
                      radius="pill"
                      fallbackIconName="person"
                      className="h-20 w-20"
                    />
                    <p className="pd-caption mt-1.5 w-full truncate font-medium text-[var(--pd-ink-1)]">
                      {ar.name}
                    </p>
                  </button>
                ))}
              </div>
            </section>
          )}

          {data.albums.length > 0 && (
            <section className="space-y-2">
              <h3 className="pd-heading-sm text-[var(--pd-ink-1)]">Releases</h3>
              <div className="grid grid-cols-2 gap-3">
                {data.albums.slice(0, 8).map((al) => (
                  <Card
                    key={`${al.provider}-${al.id}`}
                    radius="xl"
                    padding="none"
                    interactive
                    onClick={() => openAlbum(al)}
                    className="p-2 text-left"
                  >
                    <CoverImage
                      src={al.cover_url}
                      alt={al.title}
                      radius="md"
                      className="aspect-square w-full"
                    />
                    <p className="pd-body-sm mt-2 truncate font-medium text-[var(--pd-ink-1)]">
                      {al.title}
                    </p>
                    <p className="pd-caption truncate text-[var(--pd-ink-2)]">{al.artist_name}</p>
                  </Card>
                ))}
              </div>
            </section>
          )}

          {data.tracks.length > 0 && (
            <section className="space-y-2">
              <h3 className="pd-heading-sm text-[var(--pd-ink-1)]">Tracks</h3>
              <div className="space-y-2">
                {data.tracks.map((tr) => {
                  const job = isOnline
                    ? findJobForTrack(jobs, {
                        catalogTrackId: tr.id,
                        artist: tr.artist_name,
                        track: tr.title,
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
                      key={`${tr.provider}-${tr.id}`}
                      padding="none"
                      className="flex items-center gap-2.5 p-2.5"
                    >
                      <button
                        type="button"
                        onClick={() => {
                          if (tr.local_track_id && isOnline) {
                            playTrack({
                              title: tr.title,
                              artist: tr.artist_name,
                              album: tr.album_title,
                              coverUrl: tr.cover_url,
                              srcUrl: mediaUrl(`/api/v1/stream/local/${tr.local_track_id}`) ?? '',
                            });
                          } else if (tr.preview_url) {
                            playTrack({
                              title: tr.title,
                              artist: tr.artist_name,
                              album: tr.album_title,
                              coverUrl: tr.cover_url,
                              srcUrl: tr.preview_url,
                              isPreview: true,
                            });
                          }
                        }}
                        disabled={!tr.local_track_id && !tr.preview_url}
                        className="relative h-11 w-11 shrink-0 overflow-hidden rounded-[8px] bg-[var(--pd-surface-3)]"
                      >
                        {tr.cover_url && (
                          <img
                            src={tr.cover_url}
                            alt={tr.title}
                            className="h-full w-full object-cover"
                          />
                        )}
                        {(tr.local_track_id || tr.preview_url) && (
                          <span className="absolute inset-0 flex items-center justify-center bg-black/40 text-white">
                            <Icon name="play_arrow" size={20} filled />
                          </span>
                        )}
                      </button>

                      <div className="min-w-0 flex-1">
                        <p className="pd-body-md truncate font-medium text-[var(--pd-ink-1)]">
                          {tr.title}
                        </p>
                        <p className="pd-caption truncate text-[var(--pd-ink-2)]">
                          {tr.artist_name} · {tr.album_title}
                        </p>
                      </div>

                      {tr.local_track_id && isOnline ? (
                        <QualityBadge tier={tr.local_quality_tier} codec={tr.local_codec} />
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
                            onClick={() => void grabTrack(tr, false)}
                          >
                            {isOnline ? 'Grab' : 'Queue'}
                          </Button>
                          {isOnline && (
                            <IconButton
                              icon="tune"
                              size="sm"
                              variant="secondary"
                              onClick={() => void grabTrack(tr, true)}
                              label="Pick source"
                            />
                          )}
                        </div>
                      )}
                    </Card>
                  );
                })}
              </div>
            </section>
          )}
        </div>
      )}

      {effectiveMode === 'peers' && (
        <div className="space-y-2.5">
          {peerSearchMut.isPending && (
            <div className="flex items-center justify-center gap-2 py-10 text-[var(--pd-ink-2)]">
              <Icon
                name="progress_activity"
                size={20}
                className="animate-spin text-[var(--pd-accent)]"
              />
              <span className="pd-body-sm">Querying Soulseek peers…</span>
            </div>
          )}
          {peerSearchMut.data && (
            <p className="pd-caption pd-tabular text-[var(--pd-ink-2)]">
              {peerSearchMut.data.candidates.length} ranked results ·{' '}
              {peerSearchMut.data.swarm_ceiling_label}
            </p>
          )}
          {(peerSearchMut.data?.candidates ?? []).map((c, idx) => (
            <Card
              key={`${c.username}-${c.filename}-${idx}`}
              padding="sm"
              className="flex items-center justify-between gap-2.5"
            >
              <div className="min-w-0 flex-1">
                <p className="pd-body-sm truncate font-medium text-[var(--pd-ink-1)]">
                  {c.filename.split(/[/\\]/).pop()}
                </p>
                <p className="pd-caption pd-tabular truncate text-[var(--pd-ink-2)]">
                  {c.username} · {c.codec.toUpperCase()}
                  {c.bit_depth ? ` ${c.bit_depth}b` : ''}
                  {c.sample_rate ? `/${Math.round(c.sample_rate / 1000)}k` : ''} ·{' '}
                  {c.has_free_slot ? 'Open' : `Q${c.queue_length}`}
                </p>
              </div>
              <Button variant="secondary" size="sm" onClick={() => grabPeerCandidate(c)}>
                Grab
              </Button>
            </Card>
          ))}
        </div>
      )}

      <PlaylistImportModal open={playlistOpen} onClose={() => setPlaylistOpen(false)} />
    </div>
  );
}
