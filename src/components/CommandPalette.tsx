import { useEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../api/client';
import { mediaUrl } from '../state/connection';
import { useDownloadsUiStore } from '../state/downloadsUi';
import { useUiPrefsStore } from '../state/uiPrefs';
import { Badge, Button, CoverImage, Icon, IconButton, usePresence } from '../ui';

interface PaletteEntry {
  id: string;
  section: 'Search' | 'Albums' | 'Artists' | 'Quick Actions';
  title: string;
  subtitle: string;
  rightBadge?: string;
  thumb?: string | null;
  iconName: string;
  iconTone?: string;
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
    studioTelemetry,
    uiZoom,
    zoomIn,
    zoomOut,
    resetZoom,
  } = useUiPrefsStore();
  const setDrawerOpen = useDownloadsUiStore((s) => s.setDrawerOpen);
  const pushToast = useDownloadsUiStore((s) => s.pushToast);

  const [query, setQuery] = useState('');
  const [selectedIndex, setSelectedIndex] = useState(0);
  const { mounted, closing } = usePresence(commandPaletteOpen, 150);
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
        title: 'Missing scan finished',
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
          section: 'Search',
          title: `Search Catalog for "${trimmed}"`,
          subtitle: 'Typo-tolerant Deezer & MusicBrainz match against local library',
          rightBadge: 'Catalog',
          iconName: 'search',
          iconTone: 'text-[var(--pd-accent)]',
          run: () => {
            closeCommandPalette();
            onJumpToDig(trimmed, 'catalog');
          },
        },
        {
          id: 'dig-peers',
          section: 'Search',
          title: `Hunt Soulseek Peers for "${trimmed}"`,
          subtitle: 'Direct raw Soulseek swarm query sorted by verified quality & speed',
          rightBadge: 'Peers',
          iconName: 'travel_explore',
          iconTone: 'text-[var(--pd-hires)]',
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
      const trackCount = a.expected_tracks ?? a.effective_owned_tracks;
      list.push({
        id: `album-${a.id}`,
        section: 'Albums',
        title: a.title,
        subtitle: `${a.artist_name}${a.release_year ? ` · ${a.release_year}` : ''} · ${a.effective_owned_tracks}${a.expected_tracks ? `/${a.expected_tracks}` : ''} ${trackCount === 1 ? 'track' : 'tracks'}`,
        rightBadge: studioTelemetry ? a.quality_summary : undefined,
        thumb: mediaUrl(`/api/v1/artwork/album/${a.id}?size=320`),
        iconName: 'album',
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
        subtitle: `${ar.album_count} ${ar.album_count === 1 ? 'release' : 'releases'} · ${ar.track_count} ${ar.track_count === 1 ? 'track' : 'tracks'}`,
        rightBadge: ar.track_discography ? 'Following' : ar.is_local_only ? 'Ignored' : undefined,
        thumb: mediaUrl(`/api/v1/artwork/artist/${ar.id}?size=320`),
        iconName: 'person',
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
        rightBadge: 'Scan',
        iconName: 'refresh',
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
        rightBadge: 'Wanted',
        iconName: 'sensors',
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
          ? 'Restart background Soulseek transfers'
          : 'Pause Soulseek so Nicotine+ can share the same account',
        rightBadge: slskd?.paused_by_user ? 'Resume' : 'Pause',
        iconName: slskd?.paused_by_user ? 'play_arrow' : 'pause',
        iconTone: slskd?.paused_by_user ? 'text-[var(--pd-ok)]' : 'text-[var(--pd-warn)]',
        run: () => {
          closeCommandPalette();
          pauseMut.mutate();
        },
      },
      {
        id: 'act-drawer',
        section: 'Quick Actions',
        title: 'Open Downloads',
        subtitle: 'Inspect active transfers, speed, and Pick Source controls',
        rightBadge: 'T',
        iconName: 'download',
        iconTone: 'text-[var(--pd-accent)]',
        run: () => {
          closeCommandPalette();
          setDrawerOpen(true);
        },
      },
      {
        id: 'act-settings',
        section: 'Quick Actions',
        title: 'Open Settings',
        subtitle: 'Appearance, sidebar, library, Soulseek, and remote companion',
        rightBadge: 'Ctrl+,',
        iconName: 'settings',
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
        rightBadge: 'Ctrl++',
        iconName: 'zoom_in',
        run: () => zoomIn(),
      },
      {
        id: 'act-zoom-out',
        section: 'Quick Actions',
        title: `Zoom Out (${uiZoom}%)`,
        subtitle: 'Scale UI down cleanly',
        rightBadge: 'Ctrl+-',
        iconName: 'zoom_out',
        run: () => zoomOut(),
      },
      {
        id: 'act-zoom-reset',
        section: 'Quick Actions',
        title: 'Reset UI Zoom to 100%',
        subtitle: 'Restore default scale',
        rightBadge: 'Ctrl+0',
        iconName: 'restart_alt',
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
    studioTelemetry,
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

  if (!mounted) return null;

  let lastSection = '';

  return (
    <div
      onClick={closeCommandPalette}
      role="dialog"
      aria-modal="true"
      aria-label="Quick Search & Commands"
      className={`${
        closing ? 'pd-backdrop-out pointer-events-none' : 'pd-backdrop-in'
      } fixed inset-0 z-[75] flex items-center justify-center overflow-hidden bg-black/65 p-4 backdrop-blur-sm sm:p-6`}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{ borderRadius: 'var(--r-xl)' }}
        className={`pd-glass ${
          closing ? 'pd-pop-out' : 'pd-pop-in'
        } flex max-h-[82vh] min-h-0 w-full max-w-2xl flex-col overflow-hidden`}
      >
        <div
          style={{ borderBottom: '1px solid var(--pd-hairline)' }}
          className="flex shrink-0 items-center gap-3 px-4 py-3 transition-colors focus-within:border-b-[var(--pd-hairline-strong)]"
        >
          <Icon name="search" size={20} className="shrink-0 text-[var(--pd-accent)]" />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setSelectedIndex(0);
            }}
            placeholder="Search or jump to..."
            style={{ outline: 'none', boxShadow: 'none' }}
            className="pd-input-field selectable pd-body-md w-full bg-transparent text-[var(--pd-ink-1)] placeholder:text-[var(--pd-ink-3)] focus:outline-none"
          />
          {query && (
            <Button size="sm" variant="ghost" onClick={() => setQuery('')}>
              Clear
            </Button>
          )}
          <IconButton
            size="sm"
            variant="ghost"
            pill
            icon="close"
            label="Close search"
            onClick={closeCommandPalette}
          />
        </div>

        <div ref={listRef} className="min-h-0 flex-1 overflow-y-auto px-2.5 py-2 mr-1">
          {entries.length === 0 ? (
            <div className="pd-body-sm py-10 text-center text-[var(--pd-ink-3)]">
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
                    <p className="pd-caption px-3 pb-1 pt-2.5 font-semibold text-[var(--pd-ink-3)]">
                      {item.section}
                    </p>
                  )}
                  <button
                    type="button"
                    data-palette-idx={idx}
                    onMouseEnter={() => setSelectedIndex(idx)}
                    onClick={item.run}
                    style={{
                      borderRadius: 'var(--r-md)',
                      backgroundColor: active ? 'var(--pd-surface-3)' : 'transparent',
                    }}
                    className="pd-press flex w-full items-center gap-3 px-3 py-2 text-left transition-colors cursor-pointer"
                  >
                    {item.thumb ? (
                      <CoverImage src={item.thumb} alt="" radius="sm" className="h-9 w-9 shrink-0" />
                    ) : (
                      <div
                        style={{
                          borderRadius: 'var(--r-sm)',
                          backgroundColor: 'var(--pd-surface-3)',
                        }}
                        className="flex h-9 w-9 shrink-0 items-center justify-center"
                      >
                        <Icon
                          name={item.iconName}
                          size={18}
                          className={item.iconTone ?? 'text-[var(--pd-ink-2)]'}
                        />
                      </div>
                    )}
                    <div className="min-w-0 flex-1">
                      <p className="pd-body-sm truncate font-medium text-[var(--pd-ink-1)]">
                        {item.title}
                      </p>
                      <p className="pd-caption pd-tabular truncate text-[var(--pd-ink-2)]">
                        {item.subtitle}
                      </p>
                    </div>
                    {item.rightBadge && <Badge tone="neutral">{item.rightBadge}</Badge>}
                  </button>
                </div>
              );
            })
          )}
        </div>

        <div
          style={{ borderTop: '1px solid var(--pd-hairline)' }}
          className="pd-caption pd-tabular flex shrink-0 flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-[var(--pd-ink-3)]"
        >
          <div className="flex items-center gap-3">
            <span>↑↓ Navigate</span>
            <span>↵ Open</span>
            <span>Esc Close</span>
          </div>
          <span>Zoom {uiZoom}% (Ctrl +/-/0)</span>
        </div>
      </div>
    </div>
  );
}
