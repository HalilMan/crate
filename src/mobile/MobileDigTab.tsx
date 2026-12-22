import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import {
  CircleNotch as Loader2,
  CloudSlash as CloudOff,
  DownloadSimple as Download,
  MagnifyingGlass as Search,
  Play,
  Playlist as ListMusic,
  SlidersHorizontal,
  VinylRecord as Disc3,
  X,
} from '@phosphor-icons/react';
import { api } from '../api/client';
import type { CatalogAlbumResult, CatalogTrackResult, DownloadJob, SoulseekCandidate } from '../api/types';
import { usePlayerStore } from '../components/MiniPlayerBar';
import { PlaylistImportModal } from '../components/PlaylistImportModal';
import { QualityBadge } from '../components/QualityBadge';
import { SegmentedControl } from '../components/SegmentedControl';
import { mediaUrl, useConnectionStore } from '../state/connection';
import {
  findJobForTrack,
  useDownloadsUiStore,
  useEnqueueDownloads,
  useLiveDownloadJobs,
} from '../state/downloadsUi';
import { searchPublicCatalogOffline, useOfflineQueueStore } from '../state/offlineQueue';
import { hapticMedium, hapticSuccess, hapticTap } from './mobileNative';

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
    queryKey: ['mobile-dig', isOnline ? 'pc' : 'offline', submitted],
    queryFn: () =>
      isOnline ? api.searchCatalog(submitted) : searchPublicCatalogOffline(submitted),
    enabled: effectiveMode === 'catalog' && submitted.trim().length > 0,
  });

  const peerSearchMut = useMutation({
    mutationFn: (q: string) => api.searchSoulseekDirect(q),
  });

  const handleSearch = (e?: React.FormEvent) => {
    e?.preventDefault();
    const trimmed = input.trim();
    if (!trimmed) return;
    hapticTap();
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
      hapticSuccess();
      const added = await enqueueOffline([payload]);
      pushToast({
        title: added > 0 ? `Queued offline: ${tr.title}` : 'Already in offline queue',
        subtitle: tr.artist_name,
      });
      return;
    }
    hapticMedium();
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
    hapticTap();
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
        <div className="flex items-center gap-2 rounded-2xl border border-hairline bg-rail px-3.5 py-2.5 focus-within:border-accent/60">
          <Search className="h-4.5 w-4.5 shrink-0 text-ink-2" />
          <input
            ref={inputRef}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder={
              effectiveMode === 'peers'
                ? 'Direct Soulseek file query…'
                : 'Artist, album, or track (typo-tolerant)…'
            }
            className="min-w-0 flex-1 bg-transparent text-[15px] text-ink placeholder:text-muted focus:outline-none"
          />
          {input && (
            <button
              type="button"
              onClick={() => {
                setInput('');
                setSubmitted('');
              }}
              className="rounded-lg p-1 text-muted"
            >
              <X className="h-4 w-4" />
            </button>
          )}
          <button
            type="submit"
            className="crate-press shrink-0 rounded-xl bg-accent px-3 py-1.5 text-[11.5px] font-medium text-accent-ink"
          >
            Go
          </button>
        </div>

        <div className="flex items-center justify-between gap-2">
          {isOnline ? (
            <>
              <SegmentedControl<'catalog' | 'peers'>
                size="sm"
                value={mode}
                onChange={(next) => {
                  hapticTap();
                  setMode(next);
                }}
                options={[
                  { value: 'catalog', label: 'Catalog' },
                  { value: 'peers', label: 'Soulseek Peers' },
                ]}
              />
              <button
                type="button"
                onClick={() => {
                  hapticTap();
                  setPlaylistOpen(true);
                }}
                className="crate-press inline-flex items-center gap-1.5 rounded-xl border border-hairline bg-rail px-2.5 py-1.5 text-[11px] text-ink"
              >
                <ListMusic className="h-3.5 w-3.5 text-sage" />
                Playlist
              </button>
            </>
          ) : (
            <div className="inline-flex items-center gap-1.5 rounded-xl border border-brass/30 bg-brass/10 px-3 py-1.5 text-[11px] uppercase text-brass font-medium">
              <CloudOff className="h-3.5 w-3.5" /> Offline Catalog Mode
            </div>
          )}
        </div>
      </form>

      {effectiveMode === 'catalog' && catalogQuery.isFetching && (
        <div className="flex items-center justify-center gap-2 py-10 text-[12px] text-ink-2">
          <Loader2 className="h-4 w-4 animate-spin text-accent" />
          Searching {isOnline ? 'Crate Catalog' : 'Deezer / iTunes'}…
        </div>
      )}

      {effectiveMode === 'catalog' && data && !catalogQuery.isFetching && (
        <div className="space-y-5">
          {data.corrected_query && (
            <div className="rounded-xl border border-brass/30 bg-brass/10 px-3.5 py-2 text-[12.5px] text-ink">
              Showing results for <span className="font-semibold text-brass">{data.corrected_query}</span>
            </div>
          )}

          {data.artists.length > 0 && isOnline && (
            <section className="space-y-2">
              <h3 className=" text-[11.5px] uppercase tracking-wider text-ink-2">
                Artists
              </h3>
              <div className="-mx-4 flex gap-3 overflow-x-auto px-4 pb-1">
                {data.artists.map((ar) => (
                  <button
                    key={ar.id}
                    type="button"
                    onClick={() => {
                      hapticTap();
                      onOpenCatalogArtist(ar.provider, ar.id);
                    }}
                    className="crate-press flex w-24 shrink-0 flex-col items-center text-center"
                  >
                    <div className="h-20 w-20 overflow-hidden rounded-full border border-hairline bg-rail">
                      {ar.image_url ? (
                        <img src={ar.image_url} alt={ar.name} className="h-full w-full object-cover" />
                      ) : (
                        <div className="flex h-full w-full items-center justify-center text-muted">
                          <Disc3 className="h-6 w-6" />
                        </div>
                      )}
                    </div>
                    <p className="mt-1.5 w-full truncate text-[12.5px] font-medium text-ink">
                      {ar.name}
                    </p>
                  </button>
                ))}
              </div>
            </section>
          )}

          {data.albums.length > 0 && (
            <section className="space-y-2">
              <h3 className=" text-[11.5px] uppercase tracking-wider text-ink-2">
                Releases
              </h3>
              <div className="grid grid-cols-2 gap-3">
                {data.albums.slice(0, 8).map((al) => (
                  <button
                    key={`${al.provider}-${al.id}`}
                    type="button"
                    onClick={() => openAlbum(al)}
                    className="crate-press rounded-2xl border border-hairline bg-rail p-2 text-left"
                  >
                    <div className="aspect-square overflow-hidden rounded-xl bg-desk">
                      {al.cover_url ? (
                        <img src={al.cover_url} alt={al.title} className="h-full w-full object-cover" />
                      ) : (
                        <div className="flex h-full w-full items-center justify-center text-muted">
                          <Disc3 className="h-7 w-7" />
                        </div>
                      )}
                    </div>
                    <p className="mt-2 truncate text-[13.5px] font-medium text-ink">
                      {al.title}
                    </p>
                    <p className="truncate text-[12px] text-ink-2">{al.artist_name}</p>
                  </button>
                ))}
              </div>
            </section>
          )}

          {data.tracks.length > 0 && (
            <section className="space-y-2">
              <h3 className=" text-[11.5px] uppercase tracking-wider text-ink-2">
                Tracks
              </h3>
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
                    ['queued', 'awaiting_selection', 'searching', 'downloading', 'verifying', 'importing'].includes(
                      job.status,
                    );

                  return (
                    <div
                      key={`${tr.provider}-${tr.id}`}
                      className="flex items-center gap-2.5 rounded-2xl border border-hairline bg-rail p-2.5"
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
                        className="relative h-11 w-11 shrink-0 overflow-hidden rounded-xl bg-desk"
                      >
                        {tr.cover_url && (
                          <img src={tr.cover_url} alt={tr.title} className="h-full w-full object-cover" />
                        )}
                        {(tr.local_track_id || tr.preview_url) && (
                          <span className="absolute inset-0 flex items-center justify-center bg-black/35 text-ink">
                            <Play className="h-4 w-4 translate-x-0.5" />
                          </span>
                        )}
                      </button>

                      <div className="min-w-0 flex-1">
                        <p className="truncate text-[14px] font-medium text-ink">{tr.title}</p>
                        <p className="truncate text-[12px] text-ink-2">
                          {tr.artist_name} · {tr.album_title}
                        </p>
                      </div>

                      {tr.local_track_id && isOnline ? (
                        <QualityBadge tier={tr.local_quality_tier} codec={tr.local_codec} />
                      ) : active && job ? (
                        <button
                          type="button"
                          onClick={() => onOpenPicker(job)}
                          className="crate-press shrink-0 rounded-xl border border-accent/40 bg-accent/15 px-3 py-2 text-[11px] text-accent"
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
                            onClick={() => void grabTrack(tr, false)}
                            className="crate-press flex h-10 items-center gap-1 rounded-xl bg-accent px-3 text-[11.5px] font-medium text-accent-ink"
                          >
                            <Download className="h-3.5 w-3.5" />
                            {isOnline ? 'Grab' : 'Queue'}
                          </button>
                          {isOnline && (
                            <button
                              type="button"
                              onClick={() => void grabTrack(tr, true)}
                              className="crate-press flex h-10 w-10 items-center justify-center rounded-xl border border-hairline bg-desk text-ink-2"
                              aria-label="Pick source"
                            >
                              <SlidersHorizontal className="h-4 w-4" />
                            </button>
                          )}
                        </div>
                      )}
                    </div>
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
            <div className="flex items-center justify-center gap-2 py-10 text-[12px] text-ink-2">
              <Loader2 className="h-4 w-4 animate-spin text-accent" />
              Querying Soulseek peers…
            </div>
          )}
          {peerSearchMut.data && (
            <p className="text-[11.5px] uppercase text-ink-2 font-medium">
              {peerSearchMut.data.candidates.length} ranked results · {peerSearchMut.data.swarm_ceiling_label}
            </p>
          )}
          {(peerSearchMut.data?.candidates ?? []).map((c, idx) => (
            <div
              key={`${c.username}-${c.filename}-${idx}`}
              className="flex items-center justify-between gap-2.5 rounded-2xl border border-hairline bg-rail p-3"
            >
              <div className="min-w-0 flex-1">
                <p className="truncate text-[13.5px] font-medium text-ink">
                  {c.filename.split(/[/\\]/).pop()}
                </p>
                <p className="truncate font-mono-spec text-[11.5px] text-ink-2">
                  {c.username} · {c.codec.toUpperCase()}
                  {c.bit_depth ? ` ${c.bit_depth}B` : ''}
                  {c.sample_rate ? `/${Math.round(c.sample_rate / 1000)}K` : ''} ·{' '}
                  {c.has_free_slot ? 'OPEN' : `Q${c.queue_length}`}
                </p>
              </div>
              <button
                type="button"
                onClick={() => grabPeerCandidate(c)}
                className="crate-press shrink-0 rounded-xl bg-accent px-3.5 py-2 text-[11.5px] font-medium text-accent-ink"
              >
                Grab
              </button>
            </div>
          ))}
        </div>
      )}

      <PlaylistImportModal open={playlistOpen} onClose={() => setPlaylistOpen(false)} />
    </div>
  );
}
