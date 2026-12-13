import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { AlertTriangle, Disc3, ListMusic, Loader2, Play, Search } from 'lucide-react';
import { api } from '../api/client';
import { mediaUrl } from '../state/connection';
import type {
  CatalogAlbumResult,
  CatalogArtistResult,
  CatalogTrackResult,
  SoulseekCandidate,
  SoulseekSearchResponse,
} from '../api/types';
import type { DigPreset } from '../App';
import { DigIcon } from '../components/icons/CrateIcons';
import { InlineAlbumAction, InlineTrackAction } from '../components/InlineDownloadControl';
import { usePlayerStore } from '../components/MiniPlayerBar';
import { QualityBadge } from '../components/QualityBadge';
import { PlaylistImportModal } from '../components/PlaylistImportModal';
import { SegmentedControl } from '../components/SegmentedControl';
import { AlbumGridSkeleton, TrackListSkeleton } from '../components/Skeletons';
import {
  albumOptimisticKey,
  findJobForTrack,
  findJobsForAlbum,
  trackOptimisticKey,
  useDownloadsUiStore,
  useEnqueueDownloads,
  useLiveDownloadJobs,
} from '../state/downloadsUi';
import { gridColsForCardSize, useUiPrefsStore } from '../state/uiPrefs';

function fmtMs(ms: number): string {
  const s = Math.floor(ms / 1000);
  const m = Math.floor(s / 60);
  return `${m}:${(s % 60).toString().padStart(2, '0')}`;
}

function fmtBytes(n: number): string {
  if (n >= 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  return `${(n / 1024).toFixed(0)} KB`;
}

export function DigPage({
  focusNonce,
  preset,
  onOpenCatalogArtist,
  onOpenCatalogAlbum,
}: {
  focusNonce: number;
  preset?: DigPreset | null;
  onOpenCatalogArtist: (provider: string, id: string) => void;
  onOpenCatalogAlbum: (provider: string, id: string, localAlbumId?: number | null) => void;
}) {
  const [sourceMode, setSourceMode] = useState<'catalog' | 'peers'>('catalog');
  const [input, setInput] = useState('');
  const [catalogQuery, setCatalogQuery] = useState('');
  const [peerResult, setPeerResult] = useState<SoulseekSearchResponse | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const playTrack = usePlayerStore((s) => s.playTrack);
  const optimisticKeys = useDownloadsUiStore((s) => s.optimisticKeys);
  const cardSize = useUiPrefsStore((s) => s.cardSize);
  const { data: jobs = [] } = useLiveDownloadJobs();
  const enqueueMut = useEnqueueDownloads();

  useEffect(() => {
    inputRef.current?.focus();
    inputRef.current?.select();
  }, [focusNonce]);

  const { data: settings } = useQuery({
    queryKey: ['settings'],
    queryFn: api.getSettings,
  });

  const {
    data: catalogData,
    isFetching: catalogFetching,
    error: catalogError,
  } = useQuery({
    queryKey: ['catalog', 'search', catalogQuery],
    queryFn: () => api.searchCatalog(catalogQuery),
    enabled: sourceMode === 'catalog' && catalogQuery.trim().length >= 2,
  });

  const peerSearchMut = useMutation({
    mutationFn: (q: string) => api.searchSoulseekDirect(q),
    onSuccess: (res) => setPeerResult(res),
  });

  const lastPresetNonce = useRef<number | null>(null);
  useEffect(() => {
    if (!preset || preset.nonce === lastPresetNonce.current) return;
    lastPresetNonce.current = preset.nonce;
    const q = preset.query.trim();
    if (q.length < 2) return;
    setSourceMode(preset.mode);
    setInput(q);
    if (preset.mode === 'catalog') {
      setCatalogQuery(q);
    } else {
      peerSearchMut.mutate(q);
    }
  }, [preset, peerSearchMut]);

  const enqueueTrack = (t: CatalogTrackResult, choose?: boolean) => {
    const manual = choose ?? settings?.manual_source_selection ?? false;
    enqueueMut.mutate({
      items: [
        {
          target_artist: t.artist_name,
          target_album: t.album_title,
          target_track: t.title,
          target_track_number: t.track_number,
          target_disc_number: t.disc_number,
          target_duration_ms: t.duration_ms,
          target_isrc: t.isrc,
          catalog_album_id: t.album_id,
          catalog_track_id: t.id,
          cover_url: t.cover_url,
          require_selection: manual,
        },
      ],
      openPickerIfManual: true,
    });
  };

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

  const grabDirectCandidate = (c: SoulseekCandidate) => {
    const base = c.filename.split(/[\\/]/).pop() ?? c.filename;
    const cleanName = base.replace(/\.[^.]+$/, '');
    const albumName = c.directory.split(/[\\/]/).pop() || 'Singles';
    enqueueMut.mutate({
      items: [
        {
          target_artist: 'Soulseek Direct',
          target_album: albumName,
          target_track: cleanName,
          target_duration_ms: c.duration_sec ? c.duration_sec * 1000 : null,
          preferred_peer: c.username,
          preferred_remote_path: c.filename,
        },
      ],
    });
  };

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const q = input.trim();
    if (q.length < 2) return;
    if (sourceMode === 'catalog') {
      setCatalogQuery(q);
    } else {
      peerSearchMut.mutate(q);
    }
  };

  const isBusy = sourceMode === 'catalog' ? catalogFetching : peerSearchMut.isPending;
  const gridClass = gridColsForCardSize(cardSize);
  const [playlistOpen, setPlaylistOpen] = useState(false);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-[24px] font-semibold tracking-[-0.025em] text-[#f3efe6]">Dig</h1>
          <p className="text-[13px] text-[#a8a095]">
            Typo-tolerant catalog search and unfiltered Soulseek peer discovery.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setPlaylistOpen(true)}
            className="crate-press inline-flex items-center gap-1.5 rounded-xl border border-[#f3efe6]/[0.08] bg-[#151412] px-3 py-1.5 font-mono-spec text-[11.5px] uppercase text-[#f3efe6] hover:bg-[#1b1917]"
          >
            <ListMusic className="h-3.5 w-3.5 text-[#5ea87a]" />
            Import Playlist
          </button>
          <SegmentedControl<'catalog' | 'peers'>
            value={sourceMode}
            onChange={setSourceMode}
            options={[
              { value: 'catalog', label: 'Catalog' },
              { value: 'peers', label: 'Soulseek Peers' },
            ]}
          />
        </div>
      </div>

      <form onSubmit={submit} className="flex gap-2">
        <div className="relative flex-1">
          <DigIcon className="pointer-events-none absolute left-3.5 top-1/2 h-4.5 w-4.5 -translate-y-1/2 text-[#6e675e]" />
          <input
            ref={inputRef}
            data-crate-search="true"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder={
              sourceMode === 'catalog'
                ? 'Search artists, releases, or tracks (typo-tolerant)…'
                : 'Search raw Soulseek network peers (e.g. childish gambino have some love)…'
            }
            className="w-full rounded-xl border border-[#f3efe6]/[0.10] bg-[#151412] py-3 pl-10 pr-4 text-[14.5px] text-[#f3efe6] placeholder:text-[#6e675e] transition-colors duration-150 focus:border-[#e8482c]/60 focus:outline-none"
          />
        </div>
        <button
          type="submit"
          disabled={isBusy || input.trim().length < 2}
          className="crate-press inline-flex items-center gap-2 rounded-xl bg-[#e8482c] px-5 py-3 font-mono-spec text-[12px] font-medium uppercase text-[#f3efe6] hover:bg-[#d63b20] disabled:opacity-50"
        >
          {isBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Search className="h-4 w-4" />}
          <span className="hidden sm:inline">{sourceMode === 'catalog' ? 'Dig' : 'Hunt Peers'}</span>
        </button>
      </form>

      {sourceMode === 'catalog' && (
        <>
          {catalogError && (
            <div className="rounded-xl border border-[#e8482c]/30 bg-[#e8482c]/10 p-3.5 text-[13.5px] text-[#e8482c]">
              Catalog error: {(catalogError as Error).message}
            </div>
          )}

          {catalogFetching && !catalogData && (
            <div className="space-y-6">
              <AlbumGridSkeleton count={6} gridClass={`grid ${gridClass}`} />
              <TrackListSkeleton rows={6} />
            </div>
          )}

          {!catalogData && !catalogFetching && (
            <div className="rounded-xl border border-[#f3efe6]/[0.08] bg-[#151412] px-6 py-10 text-center text-[13.5px] text-[#a8a095]">
              Cross-references Deezer &amp; MusicBrainz against your local library in real time.
            </div>
          )}

          {catalogData && (
            <div className="space-y-8">
              {catalogData.artists.length > 0 && (
                <section>
                  <h2 className="mb-3 font-mono-spec text-[12px] uppercase tracking-wider text-[#a8a095]">
                    Artists
                  </h2>
                  <div className={`grid ${gridClass}`}>
                    {catalogData.artists.map((art: CatalogArtistResult) => (
                      <button
                        key={`${art.provider}-${art.id}`}
                        type="button"
                        onClick={() => onOpenCatalogArtist(art.provider, art.id)}
                        className="crate-card crate-press group rounded-xl p-2 text-left hover:bg-[#1b1917]"
                      >
                        <div className="aspect-square overflow-hidden rounded-full bg-[#151412] ring-1 ring-[#f3efe6]/[0.08]">
                          {art.image_url ? (
                            <img
                              src={art.image_url}
                              alt={art.name}
                              loading="lazy"
                              decoding="async"
                              className="h-full w-full object-cover transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] group-hover:scale-[1.03]"
                            />
                          ) : (
                            <div className="flex h-full w-full items-center justify-center text-[#6e675e]">
                              <Disc3 className="h-9 w-9" />
                            </div>
                          )}
                        </div>
                        <p className="mt-2.5 truncate text-[14px] font-medium text-[#f3efe6]">
                          {art.name}
                        </p>
                        <p
                          className={`font-mono-spec text-[12px] uppercase ${
                            art.in_library ? 'text-[#5ea87a]' : 'text-[#6e675e]'
                          }`}
                        >
                          {art.in_library ? 'In Archive' : 'Catalog'}
                        </p>
                      </button>
                    ))}
                  </div>
                </section>
              )}

              {catalogData.albums.length > 0 && (
                <section>
                  <h2 className="mb-3 font-mono-spec text-[12px] uppercase tracking-wider text-[#a8a095]">
                    Releases
                  </h2>
                  <div className={`grid ${gridClass}`}>
                    {catalogData.albums.map((alb: CatalogAlbumResult) => {
                      const total = alb.track_count ?? 0;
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
                            onClick={() =>
                              onOpenCatalogAlbum(alb.provider, alb.id, alb.local_album_id)
                            }
                            className="crate-press text-left"
                          >
                            <div className="relative aspect-square overflow-hidden rounded-lg bg-[#151412] ring-1 ring-[#f3efe6]/[0.08]">
                              {alb.cover_url ? (
                                <img
                                  src={alb.cover_url}
                                  alt={alb.title}
                                  className="h-full w-full object-cover transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] group-hover:scale-[1.03]"
                                />
                              ) : (
                                <div className="flex h-full w-full items-center justify-center text-[#6e675e]">
                                  <Disc3 className="h-9 w-9" />
                                </div>
                              )}
                              <span className="absolute left-2 top-2 rounded bg-[#0e0d0c]/85 px-1.5 py-0.5 font-mono-spec text-[11.5px] uppercase text-[#f3efe6]">
                                {alb.release_type}
                              </span>
                            </div>
                            <p className="mt-2 truncate text-[14px] font-medium text-[#f3efe6]">
                              {alb.title}
                            </p>
                            <p className="truncate text-[12.5px] text-[#a8a095]">
                              {alb.artist_name}
                              {alb.release_date ? ` · ${alb.release_date.slice(0, 4)}` : ''}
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

              {catalogData.tracks.length > 0 && (
                <section>
                  <h2 className="mb-2 font-mono-spec text-[12px] uppercase tracking-wider text-[#a8a095]">
                    Tracks
                  </h2>
                  <div className="divide-y divide-[#f3efe6]/[0.08] border-t border-b border-[#f3efe6]/[0.08]">
                    {catalogData.tracks.map((tr: CatalogTrackResult) => {
                      const job = findJobForTrack(jobs, {
                        catalogTrackId: tr.id,
                        artist: tr.artist_name,
                        track: tr.title,
                      });
                      const tKey = trackOptimisticKey({
                        catalogTrackId: tr.id,
                        artist: tr.artist_name,
                        track: tr.title,
                      });

                      return (
                        <div
                          key={`${tr.provider}-${tr.id}`}
                          className="flex h-12 items-center gap-3 px-2 transition-colors duration-150 hover:bg-[#1b1917]"
                        >
                          <button
                            type="button"
                            onClick={() => {
                              if (tr.local_track_id) {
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
                            className="crate-press group relative h-9 w-9 shrink-0 overflow-hidden rounded bg-[#151412] ring-1 ring-[#f3efe6]/[0.08] disabled:opacity-40"
                            title={tr.local_track_id ? 'Play local file' : 'Play 30s preview'}
                          >
                            {tr.cover_url && (
                              <img src={tr.cover_url} alt={tr.title} className="h-full w-full object-cover" />
                            )}
                            <div className="absolute inset-0 flex items-center justify-center bg-black/55 opacity-0 transition-opacity duration-150 group-hover:opacity-100">
                              <Play className="h-3.5 w-3.5 text-[#f3efe6]" />
                            </div>
                          </button>

                          <div className="min-w-0 flex-1">
                            <p className="truncate text-[14px] font-medium text-[#f3efe6]">
                              {tr.title}
                            </p>
                            <p className="truncate text-[12.5px] text-[#a8a095]">
                              {tr.artist_name} · {tr.album_title}
                            </p>
                          </div>

                          <span className="hidden w-14 text-right font-mono-spec text-[12px] text-[#6e675e] sm:inline">
                            {fmtMs(tr.duration_ms)}
                          </span>

                          <InlineTrackAction
                            owned={!!tr.local_track_id}
                            ownedSlot={
                              tr.local_track_id ? (
                                <QualityBadge
                                  tier={tr.local_quality_tier}
                                  codec={tr.local_codec}
                                  certTrack={{
                                    localTrackId: tr.local_track_id,
                                    title: tr.title,
                                    artist: tr.artist_name,
                                    album: tr.album_title,
                                  }}
                                />
                              ) : undefined
                            }
                            job={job}
                            optimisticQueued={!!optimisticKeys[tKey]}
                            onDownload={() => enqueueTrack(tr)}
                            onChooseSource={() => enqueueTrack(tr, true)}
                          />
                        </div>
                      );
                    })}
                  </div>
                </section>
              )}
            </div>
          )}
        </>
      )}

      {sourceMode === 'peers' && (
        <>
          {peerSearchMut.error && (
            <div className="rounded-xl border border-[#e8482c]/30 bg-[#e8482c]/10 p-3.5 text-[13.5px] text-[#e8482c]">
              {(peerSearchMut.error as Error).message}
            </div>
          )}

          {!peerResult && !peerSearchMut.isPending && (
            <div className="rounded-xl border border-[#f3efe6]/[0.08] bg-[#151412] px-6 py-10 text-center text-[13.5px] text-[#a8a095]">
              Direct Soulseek search queries peers unfiltered when strict filtering returns zero — ranked strictly by verified quality tier, free slots, and upload speed.
            </div>
          )}

          {peerResult && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#f3efe6]/[0.08] bg-[#151412] px-4 py-2.5 font-mono-spec text-[12px]">
                <span className="text-[#a8a095]">
                  SWARM CEILING:{' '}
                  <strong className="text-[#d4a853]">{peerResult.swarm_ceiling_label}</strong>
                </span>
                <span className="text-[#6e675e]">{peerResult.total_results} RANKED RESULTS</span>
              </div>

              <div className="divide-y divide-[#f3efe6]/[0.08] border-t border-b border-[#f3efe6]/[0.08]">
                {peerResult.candidates.slice(0, 80).map((c, idx) => {
                  const base = c.filename.split(/[\\/]/).pop() ?? c.filename;
                  const cleanName = base.replace(/\.[^.]+$/, '');
                  const job = findJobForTrack(jobs, {
                    artist: 'Soulseek Direct',
                    track: cleanName,
                  });
                  const tKey = trackOptimisticKey({
                    artist: 'Soulseek Direct',
                    track: cleanName,
                  });

                  return (
                    <div
                      key={`${c.username}-${c.filename}-${idx}`}
                      className="flex min-h-[48px] items-center gap-3 px-2 py-2 transition-colors duration-150 hover:bg-[#1b1917]"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <p className="truncate text-[14px] font-medium text-[#f3efe6]">{base}</p>
                          {c.is_outlier_suspect && (
                            <span className="inline-flex items-center gap-1 rounded border border-[#d98a36]/35 bg-[#d98a36]/12 px-1.5 py-0.5 font-mono-spec text-[11.5px] uppercase text-[#d98a36]">
                              <AlertTriangle className="h-3 w-3" /> Outlier
                            </span>
                          )}
                        </div>
                        <p className="truncate font-mono-spec text-[12px] text-[#a8a095]">
                          {c.username} · {c.codec.toUpperCase()}
                          {c.bit_depth ? ` ${c.bit_depth}B` : ''}
                          {c.sample_rate ? `/${(c.sample_rate / 1000).toFixed(1)}K` : ''}
                          {c.bitrate_kbps ? ` ${c.bitrate_kbps}K` : ''} · {fmtBytes(c.size)} ·{' '}
                          {c.has_free_slot ? (
                            <span className="text-[#5ea87a]">FREE SLOT</span>
                          ) : (
                            <span className="text-[#d98a36]">QUEUE {c.queue_length}</span>
                          )}{' '}
                          · {(c.upload_speed_bps / 1024).toFixed(0)} KB/S
                        </p>
                      </div>
                      <InlineTrackAction
                        job={job}
                        optimisticQueued={!!optimisticKeys[tKey]}
                        idleLabel="Grab"
                        onDownload={() => grabDirectCandidate(c)}
                      />
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </>
      )}

      <PlaylistImportModal open={playlistOpen} onClose={() => setPlaylistOpen(false)} />
    </div>
  );
}
