import { useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowCounterClockwise,
  ArrowsClockwise,
  ArrowsInSimple,
  ArrowsOutSimple,
  ArrowUpRight,
  Broadcast,
  MagnifyingGlass,
  Pause,
  Play,
  User,
  VinylRecord,
  X,
} from '@phosphor-icons/react';
import { api } from '../api/client';
import { CoverImage } from './CoverImage';
import { mediaUrl } from '../state/connection';
import { useDownloadsUiStore } from '../state/downloadsUi';
import { useUiPrefsStore } from '../state/uiPrefs';
import { DigIcon, RotaryDialIcon, TransferTapeIcon } from './icons/CrateIcons';

interface PaletteEntry {
  id: string;
  section: 'Dig Search' | 'Albums' | 'Artists' | 'Quick Actions';
  title: string;
  subtitle: string;
  rightBadge?: string;
  thumb?: string | null;
  icon?: ReactNode;
  run: () => void;
}

export function CommandPalette({
  onOpenLocalAlbum,
  onOpenLocalArtist,
  onJumpToDig,
}: {
  onOpenLocalAlbum: (id: number) => void;
  onOpenLocalArtist: (id: number) => void;
  onJumpToDig: (query: string, mode: 'catalog' | 'peers') => void;
}) {
  const qc = useQueryClient();
  const {
    commandPaletteOpen,
    closeCommandPalette,
    openSettings,
    uiZoom,
    zoomIn,
    zoomOut,
    resetZoom,
  } = useUiPrefsStore();
  const setDrawerOpen = useDownloadsUiStore((s) => s.setDrawerOpen);
  const pushToast = useDownloadsUiStore((s) => s.pushToast);

  const [query, setQuery] = useState('');
  const [selectedIndex, setSelectedIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);

  const { data: albums = [] } = useQuery({
    queryKey: ['library', 'albums', 'recent'],
    queryFn: () => api.getAlbums({ sort: 'recent' }),
    enabled: commandPaletteOpen,
  });

  const { data: artists = [] } = useQuery({
    queryKey: ['library', 'artists', ''],
    queryFn: () => api.getArtists(),
    enabled: commandPaletteOpen,
  });

  const { data: slskd } = useQuery({
    queryKey: ['slskd'],
    queryFn: api.getSlskdStatus,
    enabled: commandPaletteOpen,
  });

  const scanLibMut = useMutation({
    mutationFn: api.triggerLibraryScan,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['library'] });
      pushToast({ title: 'Library rescan started', subtitle: 'Indexing folders cleanly' });
    },
  });

  const scanMissingMut = useMutation({
    mutationFn: () => api.scanMissing(true),
    onSuccess: (res) => {
      qc.setQueryData(['missing', 'summary'], res);
      pushToast({
        title: `Missing scan finished`,
        subtitle: `${res.total_missing_tracks} missing across ${res.groups.length} releases`,
      });
    },
  });

  const pauseMut = useMutation({
    mutationFn: () => (slskd?.paused_by_user ? api.resumeSlskd() : api.pauseSlskd()),
    onSuccess: (res) => {
      qc.setQueryData(['slskd'], res);
      pushToast({
        title: res.paused_by_user ? 'Soulseek engine paused' : 'Soulseek engine resumed',
        subtitle: res.paused_by_user ? 'Safe to launch Nicotine+' : 'Listening on configured port',
      });
    },
  });

  useEffect(() => {
    if (commandPaletteOpen) {
      setQuery('');
      setSelectedIndex(0);
      requestAnimationFrame(() => inputRef.current?.focus());
    }
  }, [commandPaletteOpen]);

  const entries = useMemo<PaletteEntry[]>(() => {
    const trimmed = query.trim();
    const q = trimmed.toLowerCase();
    const list: PaletteEntry[] = [];

    if (trimmed.length >= 2) {
      list.push(
        {
          id: 'dig-catalog',
          section: 'Dig Search',
          title: `Search Catalog for "${trimmed}"`,
          subtitle: 'Typo-tolerant Deezer & MusicBrainz match against local shelf',
          rightBadge: 'CATALOG',
          icon: <DigIcon className="h-4 w-4 text-accent" />,
          run: () => {
            closeCommandPalette();
            onJumpToDig(trimmed, 'catalog');
          },
        },
        {
          id: 'dig-peers',
          section: 'Dig Search',
          title: `Hunt Soulseek Peers for "${trimmed}"`,
          subtitle: 'Direct raw slskd swarm query sorted by verified quality & speed',
          rightBadge: 'PEERS',
          icon: <ArrowUpRight size={16} weight="regular" className="text-brass" />,
          run: () => {
            closeCommandPalette();
            onJumpToDig(trimmed, 'peers');
          },
        },
      );
    }

    const matchedAlbums = albums
      .filter((a) => !q || a.title.toLowerCase().includes(q) || a.artist_name.toLowerCase().includes(q))
      .slice(0, q ? 8 : 5);

    for (const a of matchedAlbums) {
      list.push({
        id: `album-${a.id}`,
        section: 'Albums',
        title: a.title,
        subtitle: `${a.artist_name}${a.release_year ? ` · ${a.release_year}` : ''} · ${a.effective_owned_tracks}${a.expected_tracks ? `/${a.expected_tracks}` : ''} TRK`,
        rightBadge: a.quality_summary,
        thumb: mediaUrl(`/api/v1/artwork/album/${a.id}?size=320`),
        icon: <VinylRecord size={16} weight="regular" className="text-ink-2" />,
        run: () => {
          closeCommandPalette();
          onOpenLocalAlbum(a.id);
        },
      });
    }

    const matchedArtists = artists
      .filter((ar) => !q || ar.display_name.toLowerCase().includes(q))
      .slice(0, q ? 6 : 4);

    for (const ar of matchedArtists) {
      list.push({
        id: `artist-${ar.id}`,
        section: 'Artists',
        title: ar.display_name,
        subtitle: `${ar.album_count} releases · ${ar.track_count} tracks`,
        rightBadge: ar.track_discography ? 'FOLLOWING' : ar.is_local_only ? 'IGNORED' : undefined,
        thumb: mediaUrl(`/api/v1/artwork/artist/${ar.id}?size=320`),
        icon: <User size={16} weight="regular" className="text-ink-2" />,
        run: () => {
          closeCommandPalette();
          onOpenLocalArtist(ar.id);
        },
      });
    }

    const actions: PaletteEntry[] = [
      {
        id: 'act-scan-lib',
        section: 'Quick Actions',
        title: 'Scan Library Folder',
        subtitle: 'Index newly dropped albums and tracks on disk',
        rightBadge: 'SCAN',
        icon: <ArrowsClockwise size={16} weight="regular" className="text-ink-2" />,
        run: () => {
          closeCommandPalette();
          scanLibMut.mutate();
        },
      },
      {
        id: 'act-scan-missing',
        section: 'Quick Actions',
        title: 'Scan Missing Releases',
        subtitle: 'Check followed artists & incomplete albums against catalog',
        rightBadge: 'WANTED',
        icon: <Broadcast size={16} weight="regular" className="text-ink-2" />,
        run: () => {
          closeCommandPalette();
          scanMissingMut.mutate();
        },
      },
      {
        id: 'act-slskd',
        section: 'Quick Actions',
        title: slskd?.paused_by_user ? 'Resume Soulseek Engine' : 'Pause Soulseek for Nicotine+',
        subtitle: slskd?.paused_by_user
          ? 'Restart background slskd transfers'
          : 'Pause slskd so Nicotine+ can share the same Soulseek account',
        rightBadge: slskd?.paused_by_user ? 'RESUME' : 'PAUSE',
        icon: slskd?.paused_by_user ? (
          <Play size={16} weight="fill" className="text-sage" />
        ) : (
          <Pause size={16} weight="fill" className="text-amber" />
        ),
        run: () => {
          closeCommandPalette();
          pauseMut.mutate();
        },
      },
      {
        id: 'act-drawer',
        section: 'Quick Actions',
        title: 'Open Tape Deck (Transfers)',
        subtitle: 'Inspect active hunts, speed, and Pick Source controls',
        icon: <TransferTapeIcon className="h-4 w-4 text-accent" />,
        run: () => {
          closeCommandPalette();
          setDrawerOpen(true);
        },
      },
      {
        id: 'act-settings',
        section: 'Quick Actions',
        title: 'Open Settings Modal',
        subtitle: 'Appearance, UI zoom, Soulseek daemon, and Caddy config',
        rightBadge: 'CTRL+,',
        icon: <RotaryDialIcon className="h-4 w-4 text-ink-2" />,
        run: () => {
          closeCommandPalette();
          openSettings('appearance');
        },
      },
      {
        id: 'act-zoom-in',
        section: 'Quick Actions',
        title: `Zoom In (${uiZoom}%)`,
        subtitle: 'Scale UI up cleanly',
        rightBadge: 'CTRL++',
        icon: <ArrowsOutSimple size={16} weight="regular" className="text-ink-2" />,
        run: () => zoomIn(),
      },
      {
        id: 'act-zoom-out',
        section: 'Quick Actions',
        title: `Zoom Out (${uiZoom}%)`,
        subtitle: 'Scale UI down cleanly',
        rightBadge: 'CTRL+-',
        icon: <ArrowsInSimple size={16} weight="regular" className="text-ink-2" />,
        run: () => zoomOut(),
      },
      {
        id: 'act-zoom-reset',
        section: 'Quick Actions',
        title: 'Reset UI Zoom to 100%',
        subtitle: 'Restore default scale',
        rightBadge: 'CTRL+0',
        icon: <ArrowCounterClockwise size={16} weight="regular" className="text-ink-2" />,
        run: () => resetZoom(),
      },
    ];

    for (const act of actions) {
      if (!q || act.title.toLowerCase().includes(q) || act.subtitle.toLowerCase().includes(q)) {
        list.push(act);
      }
    }

    return list;
  }, [
    query,
    albums,
    artists,
    slskd?.paused_by_user,
    uiZoom,
    closeCommandPalette,
    onJumpToDig,
    onOpenLocalAlbum,
    onOpenLocalArtist,
    openSettings,
    setDrawerOpen,
    zoomIn,
    zoomOut,
    resetZoom,
    scanLibMut,
    scanMissingMut,
    pauseMut,
  ]);

  useEffect(() => {
    setSelectedIndex((idx) => (entries.length === 0 ? 0 : Math.min(idx, entries.length - 1)));
  }, [entries.length]);

  useEffect(() => {
    if (!commandPaletteOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        closeCommandPalette();
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        setSelectedIndex((i) => (entries.length ? (i + 1) % entries.length : 0));
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setSelectedIndex((i) => (entries.length ? (i - 1 + entries.length) % entries.length : 0));
      } else if (e.key === 'Enter' && entries[selectedIndex]) {
        e.preventDefault();
        entries[selectedIndex]!.run();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [commandPaletteOpen, entries, selectedIndex, closeCommandPalette]);

  useEffect(() => {
    const activeEl = listRef.current?.querySelector(`[data-palette-idx="${selectedIndex}"]`);
    if (activeEl instanceof HTMLElement) {
      activeEl.scrollIntoView({ block: 'nearest' });
    }
  }, [selectedIndex]);

  if (!commandPaletteOpen) return null;

  let lastSection = '';

  return (
    <div
      onClick={closeCommandPalette}
      className="crate-backdrop-in fixed inset-0 z-[75] flex items-center justify-center overflow-hidden bg-black/75 p-4 sm:p-6 backdrop-blur-sm"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="crate-modal-in flex max-h-full min-h-0 w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-hairline-strong bg-rail shadow-2xl"
      >
        <div className="flex shrink-0 items-center gap-3 border-b border-hairline px-4 py-3.5">
          <MagnifyingGlass size={18} weight="regular" className="shrink-0 text-accent" />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setSelectedIndex(0);
            }}
            placeholder="Jump to album, artist, action, or press Enter to Dig…"
            className="w-full bg-transparent text-[15px] text-ink placeholder:text-muted focus:outline-none"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery('')}
              className="crate-press rounded-lg px-2 py-1 text-[12px] text-ink-2 hover:bg-hover hover:text-ink"
            >
              Clear
            </button>
          )}
          <button
            type="button"
            onClick={closeCommandPalette}
            className="crate-press rounded-lg p-1.5 text-ink-2 hover:bg-hover hover:text-ink"
            aria-label="Close search"
          >
            <X size={16} weight="regular" />
          </button>
        </div>

        <div ref={listRef} className="min-h-0 flex-1 overflow-y-auto px-2 py-2">
          {entries.length === 0 ? (
            <div className="py-10 text-center text-[13.5px] text-muted">
              Type at least 2 characters to search Catalog &amp; Soulseek Peers.
            </div>
          ) : (
            entries.map((item, idx) => {
              const showHeader = item.section !== lastSection;
              lastSection = item.section;
              const active = idx === selectedIndex;

              return (
                <div key={item.id}>
                  {showHeader && (
                    <p className="px-3 pt-2.5 pb-1 text-[12px] uppercase tracking-wider text-muted font-medium">
                      {item.section}
                    </p>
                  )}
                  <button
                    type="button"
                    data-palette-idx={idx}
                    onMouseEnter={() => setSelectedIndex(idx)}
                    onClick={item.run}
                    className={`crate-press flex w-full items-center gap-3 rounded-xl px-3 py-2 text-left transition-colors duration-100 ${
                      active ? 'bg-hover' : 'hover:bg-desk'
                    }`}
                  >
                    <div className="relative flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-desk ring-1 ring-hairline-strong">
                      {item.thumb ? (
                        <CoverImage
                          src={item.thumb}
                          alt=""
                          loading="eager"
                          className="h-full w-full object-cover"
                          fallbackIcon={item.icon}
                        />
                      ) : (
                        item.icon
                      )}
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[14px] font-medium text-ink">{item.title}</p>
                      <p className="truncate text-[12.5px] text-ink-2">{item.subtitle}</p>
                    </div>
                    {item.rightBadge && (
                      <span className="shrink-0 rounded-md border border-hairline bg-rail px-2 py-0.5 text-[12px] text-ink-2">
                        {item.rightBadge}
                      </span>
                    )}
                  </button>
                </div>
              );
            })
          )}
        </div>

        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-hairline bg-desk/60 px-4 py-2 text-[12px] text-muted">
          <div className="flex items-center gap-3">
            <span>↑↓ Navigate</span>
            <span>↵ Open / Dig</span>
            <span>Esc Close</span>
          </div>
          <span>Zoom {uiZoom}% (Ctrl +/-/0)</span>
        </div>
      </div>
    </div>
  );
}
