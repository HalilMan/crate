import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { CircleNotch, Copy, FolderOpen, MagnifyingGlass, Play, Playlist, VinylRecord, Warning } from '@phosphor-icons/react';
import { api } from '../api/client';
import { isNativeMobile, mediaUrl } from '../state/connection';
import type {
  CatalogAlbumResult,
  CatalogArtistResult,
  CatalogTrackResult,
  SoulseekCandidate,
  SoulseekSearchResponse,
} from '../api/types';
import type { DigPreset } from '../App';
import { copyTextWithToast, openCrateContextMenu } from '../components/ContextMenu';
import { CoverImage } from '../components/CoverImage';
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
  sourceMode: controlledSourceMode,
  initialQuery = '',
  onChangeSourceMode,
  onChangeQuery,
  onOpenCatalogArtist,
  onOpenCatalogAlbum,
}: {
  focusNonce: number;
  preset?: DigPreset | null;
  sourceMode?: 'catalog' | 'peers';
  initialQuery?: string;
  onChangeSourceMode?: (mode: 'catalog' | 'peers') => void;
  onChangeQuery?: (query: string, mode: 'catalog' | 'peers') => void;
  onOpenCatalogArtist: (provider: string, id: string) => void;
  onOpenCatalogAlbum: (provider: string, id: string, localAlbumId?: number | null) => void;
}) {
  const [localSourceMode, setLocalSourceMode] = useState<'catalog' | 'peers'>(
    controlledSourceMode ?? 'catalog',
  );
  const sourceMode = controlledSourceMode ?? localSourceMode;
  const setSourceMode = (next: 'catalog' | 'peers') => {
    setLocalSourceMode(next);
    onChangeSourceMode?.(next);
  };
  const [input, setInput] = useState(initialQuery);
  const [catalogQuery, setCatalogQuery] = useState(
    (controlledSourceMode ?? 'catalog') === 'catalog' ? initialQuery : '',
  );
  const [peerResult, setPeerResult] = useState<SoulseekSearchResponse | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setInput(initialQuery);
    if (sourceMode === 'catalog') {
      setCatalogQuery(initialQuery);
    }
  }, [initialQuery, sourceMode]);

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
    setLocalSourceMode(preset.mode);
    setInput(q);
    onChangeQuery?.(q, preset.mode);
    if (preset.mode === 'catalog') {
      setCatalogQuery(q);
    } else {
      peerSearchMut.mutate(q);
    }
  }, [preset, peerSearchMut, onChangeQuery]);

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
    onChangeQuery?.(q, sourceMode);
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
          <h1 className="text-[24px] font-semibold tracking-[-0.025em] text-ink">Dig</h1>
          <p className="text-[13px] text-ink-2">
            Typo-tolerant catalog search and unfiltered Soulseek peer discovery.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setPlaylistOpen(true)}
            className="crate-press inline-flex h-[34px] items-center gap-1.5 rounded-[6px] border border-hairline bg-rail px-3 text-[13px] font-medium text-ink hover:border-hairline-strong hover:bg-desk"
          >
            <Playlist size={15} weight="regular" className="text-sage" />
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
          <DigIcon className="pointer-events-none absolute left-3.5 top-1/2 h-4.5 w-4.5 -translate-y-1/2 text-muted" />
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
            className="h-[40px] w-full rounded-[6px] border border-hairline bg-rail pl-10 pr-4 text-[14px] text-ink placeholder:text-muted transition-colors duration-150 focus:border-accent/60 focus:outline-none"
          />
        </div>
        <button
          type="submit"
          disabled={isBusy || input.trim().length < 2}
          className="crate-press inline-flex h-[40px] items-center gap-2 rounded-[6px] bg-accent px-5 text-[13px] font-medium text-accent-ink hover:bg-accent/90 disabled:opacity-50"
        >
          {isBusy ? <CircleNotch size={16} weight="regular" className="animate-spin" /> : <MagnifyingGlass size={16} weight="regular" />}
          <span className="hidden sm:inline">{sourceMode === 'catalog' ? 'Dig' : 'Hunt Peers'}</span>
        </button>
      </form>

      {sourceMode === 'catalog' && (
        <>
          {catalogError && (
            <div className="rounded-xl border border-accent/30 bg-accent/10 p-3.5 text-[13.5px] text-accent">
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
            <div className="rounded-xl border border-hairline bg-rail px-6 py-10 text-center text-[13.5px] text-ink-2">
              Cross-references Deezer &amp; MusicBrainz against your local library in real time.
            </div>
          )}

          {catalogData && (
            <div className="space-y-8">
              {catalogData.artists.length > 0 && (
                <section>
                  <h2 className="mb-3 text-[12px] uppercase tracking-wider text-ink-2">
                    Artists
                  </h2>
                  <div className={`grid ${gridClass}`}>
                    {catalogData.artists.map((art: CatalogArtistResult) => (
                      <button
                        key={`${art.provider}-${art.id}`}
                        type="button"
                        onClick={() => onOpenCatalogArtist(art.provider, art.id)}
                        className="crate-card crate-press group rounded-xl p-2 text-left hover:bg-desk"
                      >
                        <div className="aspect-square overflow-hidden rounded-full bg-rail ring-1 ring-hairline-strong">
                          <CoverImage
                            src={art.image_url}
                            alt={art.name}
                            iconClassName="h-9 w-9"
                            className="h-full w-full object-cover transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] group-hover:scale-[1.03]"
                          />
                        </div>
                        <p className="mt-2.5 truncate text-[14px] font-medium text-ink">
                          {art.name}
                        </p>
                        <p
                          className={`font-mono-spec text-[12px] uppercase ${
                            art.in_library ? 'text-sage' : 'text-muted'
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
                  <h2 className="mb-3 text-[12px] uppercase tracking-wider text-ink-2">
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
                          className="crate-card group flex flex-col rounded-xl p-2 hover:bg-desk"
                        >
                          <button
                            type="button"
                            onClick={() =>
                              onOpenCatalogAlbum(alb.provider, alb.id, alb.local_album_id)
                            }
                            onContextMenu={(e) =>
                              openCrateContextMenu(e, [
                                {
                                  label: 'Open Release',
                                  icon: <VinylRecord size={14} weight="regular" />,
                                  onSelect: () =>
                                    onOpenCatalogAlbum(alb.provider, alb.id, alb.local_album_id),
                                },
                                { type: 'separator' },
                                {
                                  label: 'Copy Release Title',
                                  icon: <Copy size={14} weight="regular" />,
                                  onSelect: () =>
                                    void copyTextWithToast(
                                      `${alb.artist_name} — ${alb.title}`,
                                      'Copied release title',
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
                            <div className="relative aspect-square overflow-hidden rounded-lg bg-rail ring-1 ring-hairline-strong">
                              <CoverImage
                                src={alb.cover_url}
                                alt={alb.title}
                                iconClassName="h-9 w-9"
                                className="h-full w-full object-cover transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] group-hover:scale-[1.03]"
                              />
                              <span className="absolute left-2 top-2 rounded bg-black/80 px-1.5 py-0.5 font-mono-spec text-[11.5px] uppercase text-white">
                                {alb.release_type}
                              </span>
                            </div>
                            <p className="mt-2 truncate text-[14px] font-medium text-ink">
                              {alb.title}
                            </p>
                            <p className="truncate text-[12.5px] text-ink-2">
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
                  <h2 className="mb-2 text-[12px] uppercase tracking-wider text-ink-2">
                    Tracks
                  </h2>
                  <div className="divide-y divide-hairline border-t border-b border-hairline">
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
                          onContextMenu={(e) =>
                            openCrateContextMenu(e, [
                              {
                                label: 'Copy Track Title',
                                icon: <Copy size={14} weight="regular" />,
                                onSelect: () =>
                                  void copyTextWithToast(
                                    `${tr.artist_name} — ${tr.title}`,
                                    'Copied track',
                                  ),
                              },
                              ...(tr.local_track_id && !isNativeMobile()
                                ? [
                                    { type: 'separator' as const },
                                    {
                                      label: 'Reveal in Explorer',
                                      icon: <FolderOpen size={14} weight="regular" />,
                                      onSelect: () => {
                                        void api
                                          .revealInExplorer({ track_id: tr.local_track_id! })
                                          .catch(() => {});
                                      },
                                    },
                                  ]
                                : []),
                            ])
                          }
                          className="flex crate-track-row items-center py-1 gap-3 px-2 transition-colors duration-150 hover:bg-desk"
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
                            className="crate-press group relative h-9 w-9 shrink-0 overflow-hidden rounded bg-rail ring-1 ring-hairline-strong disabled:opacity-40"
                            title={tr.local_track_id ? 'Play local file' : 'Play 30s preview'}
                          >
                            <CoverImage
                              src={tr.cover_url}
                              alt={tr.title}
                              iconClassName="h-4 w-4"
                            />
                            <div className="absolute inset-0 flex items-center justify-center bg-black/55 opacity-0 transition-opacity duration-150 group-hover:opacity-100">
                              <Play size={14} weight="fill" className="text-ink" />
                            </div>
                          </button>

                          <div className="min-w-0 flex-1">
                            <p className="truncate text-[14px] font-medium text-ink">
                              {tr.title}
                            </p>
                            <p className="truncate text-[12.5px] text-ink-2">
                              {tr.artist_name} · {tr.album_title}
                            </p>
                          </div>

                          <span className="hidden w-14 text-right font-mono-spec text-[12px] text-muted sm:inline">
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
            <div className="rounded-xl border border-accent/30 bg-accent/10 p-3.5 text-[13.5px] text-accent">
              {(peerSearchMut.error as Error).message}
            </div>
          )}

          {!peerResult && !peerSearchMut.isPending && (
            <div className="rounded-xl border border-hairline bg-rail px-6 py-10 text-center text-[13.5px] text-ink-2">
              Direct Soulseek search queries peers unfiltered when strict filtering returns zero — ranked strictly by verified quality tier, free slots, and upload speed.
            </div>
          )}

          {peerResult && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-hairline bg-rail px-4 py-2.5 font-mono-spec text-[12px]">
                <span className="text-ink-2">
                  SWARM CEILING:{' '}
                  <strong className="text-brass">{peerResult.swarm_ceiling_label}</strong>
                </span>
                <span className="text-muted">{peerResult.total_results} RANKED RESULTS</span>
              </div>

              <div className="divide-y divide-hairline border-t border-b border-hairline">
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
                      className="flex min-h-[48px] items-center gap-3 px-2 py-2 transition-colors duration-150 hover:bg-desk"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <p className="truncate text-[14px] font-medium text-ink">{base}</p>
                          {c.is_outlier_suspect && (
                            <span className="inline-flex items-center gap-1 rounded border border-amber/35 bg-amber/12 px-1.5 py-0.5 text-[11.5px] uppercase text-amber font-medium">
                              <Warning size={12} weight="fill" /> Outlier
                            </span>
                          )}
                        </div>
                        <p className="truncate text-[12px] text-ink-2">
                          {c.username} · {c.codec.toUpperCase()}
                          {c.bit_depth ? ` ${c.bit_depth}B` : ''}
                          {c.sample_rate ? `/${(c.sample_rate / 1000).toFixed(1)}K` : ''}
                          {c.bitrate_kbps ? ` ${c.bitrate_kbps}K` : ''} · {fmtBytes(c.size)} ·{' '}
                          {c.has_free_slot ? (
                            <span className="text-sage">FREE SLOT</span>
                          ) : (
                            <span className="text-amber">QUEUE {c.queue_length}</span>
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
