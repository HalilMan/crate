import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowCircleUp,
  ArrowsClockwise,
  Broadcast,
  Check,
  CheckCircle,
  CheckSquare,
  CircleNotch,
  ClipboardText,
  Copy,
  DownloadSimple,
  EyeSlash,
  FolderOpen,
  Heart,
  MagnifyingGlass,
  Play,
  Square,
  VinylRecord,
  Waveform,
} from '@phosphor-icons/react';
import { api } from '../api/client';
import { isNativeMobile, mediaUrl } from '../state/connection';
import type { LocalTrack, MissingTrackItem } from '../api/types';
import { copyTextWithToast, openCrateContextMenu } from '../components/ContextMenu';
import { CoverImage } from '../components/CoverImage';
import { SelectDropdown } from '../components/HardwareControls';
import { MasteringOscIcon } from '../components/icons/CrateIcons';
import { InlineAlbumAction, InlineTrackAction } from '../components/InlineDownloadControl';
import { useCertificateModalStore } from '../components/MasteringCertificateModal';
import { usePlayerStore } from '../components/MiniPlayerBar';
import { QualityBadge } from '../components/QualityBadge';
import { SegmentedControl } from '../components/SegmentedControl';
import { AlbumGridSkeleton } from '../components/Skeletons';
import { useRealtimeStore } from '../api/ws';
import {
  albumOptimisticKey,
  findJobForTrack,
  findJobsForAlbum,
  trackOptimisticKey,
  useDownloadsUiStore,
  useEnqueueDownloads,
  useLiveDownloadJobs,
} from '../state/downloadsUi';
import { gridColsForCardSize, useUiPrefsStore, type ShelfViewMode } from '../state/uiPrefs';

function toMissingInput(t: MissingTrackItem, requireSelection = false) {
  return {
    target_artist: t.artist_name,
    target_album: t.album_title,
    target_track: t.title,
    target_track_number: t.track_number,
    target_disc_number: t.disc_number,
    target_duration_ms: t.duration_ms,
    target_isrc: t.isrc,
    catalog_album_id: t.catalog_album_id,
    catalog_track_id: t.catalog_track_id,
    cover_url: t.cover_url,
    replace_local_track_id: t.replace_local_track_id,
    require_selection: requireSelection,
  };
}

function toUpgradeInput(t: LocalTrack, requireSelection = false) {
  return {
    target_artist: t.artist_name,
    target_album: t.album_title,
    target_track: t.title,
    target_track_number: t.track_number,
    target_disc_number: t.disc_number,
    target_duration_ms: t.duration_ms,
    target_isrc: t.isrc,
    replace_local_track_id: t.id,
    require_selection: requireSelection,
  };
}

type AlbumSortMode = 'recent' | 'alpha' | 'year' | 'incomplete';
type CollectionFilter = 'all' | 'incomplete' | 'following' | 'upgradeable' | 'ignored';

export function ShelfPage({
  subTab,
  collectionView: controlledCollectionView,
  albumSort: controlledAlbumSort,
  collectionScope: controlledCollectionScope,
  searchText: controlledSearchText,
  onChangeSubTab,
  onChangeCollectionView,
  onPatchCollectionState,
  onOpenLocalAlbum,
  onOpenLocalArtist,
}: {
  subTab: 'collection' | 'wanted' | 'lab';
  collectionView?: ShelfViewMode;
  albumSort?: AlbumSortMode;
  collectionScope?: CollectionFilter;
  searchText?: string;
  onChangeSubTab: (t: 'collection' | 'wanted' | 'lab') => void;
  onChangeCollectionView?: (v: ShelfViewMode) => void;
  onPatchCollectionState?: (patch: {
    albumSort?: AlbumSortMode;
    collectionScope?: CollectionFilter;
    searchText?: string;
  }) => void;
  onOpenLocalAlbum: (id: number) => void;
  onOpenLocalArtist: (id: number) => void;
}) {
  const qc = useQueryClient();
  const playTrack = usePlayerStore((s) => s.playTrack);
  const { scanning, scanProgress } = useRealtimeStore();
  const optimisticKeys = useDownloadsUiStore((s) => s.optimisticKeys);
  const pushToast = useDownloadsUiStore((s) => s.pushToast);
  const openForLocalTrack = useCertificateModalStore((s) => s.openForLocalTrack);
  const { defaultShelfView, cardSize } = useUiPrefsStore();
  const { data: jobs = [] } = useLiveDownloadJobs();
  const enqueueMut = useEnqueueDownloads();

  const [localCollectionView, setLocalCollectionView] = useState<ShelfViewMode>(
    controlledCollectionView ?? defaultShelfView,
  );
  const [localAlbumSort, setLocalAlbumSort] = useState<AlbumSortMode>(
    controlledAlbumSort ?? 'recent',
  );
  const [localSearchText, setLocalSearchText] = useState(controlledSearchText ?? '');
  const [localCollectionScope, setLocalCollectionScope] = useState<CollectionFilter>(
    controlledCollectionScope ?? 'all',
  );

  const collectionView = controlledCollectionView ?? localCollectionView;
  const albumSort = controlledAlbumSort ?? localAlbumSort;
  const searchText = controlledSearchText ?? localSearchText;
  const collectionScope = controlledCollectionScope ?? localCollectionScope;

  const setCollectionView = (next: ShelfViewMode) => {
    setLocalCollectionView(next);
    onChangeCollectionView?.(next);
  };
  const setAlbumSort = (next: AlbumSortMode) => {
    setLocalAlbumSort(next);
    onPatchCollectionState?.({ albumSort: next });
  };
  const setSearchText = (next: string) => {
    setLocalSearchText(next);
    onPatchCollectionState?.({ searchText: next });
  };
  const setCollectionScope = (next: CollectionFilter) => {
    setLocalCollectionScope(next);
    onPatchCollectionState?.({ collectionScope: next });
  };

  const [selectedMissing, setSelectedMissing] = useState<Record<string, boolean>>({});
  const [diagCopied, setDiagCopied] = useState(false);

  useEffect(() => {
    if (!controlledCollectionView) {
      setLocalCollectionView(defaultShelfView);
    }
  }, [defaultShelfView, controlledCollectionView]);

  const { data: albums = [], isLoading: albumsLoading } = useQuery({
    queryKey: ['library', 'albums', albumSort],
    queryFn: () => api.getAlbums({ sort: albumSort }),
  });
  const { data: artists = [], isLoading: artistsLoading } = useQuery({
    queryKey: ['library', 'artists', ''],
    queryFn: () => api.getArtists(),
  });
  const { data: missingData, isLoading: missingLoading } = useQuery({
    queryKey: ['missing', 'summary'],
    queryFn: api.getMissingSummary,
  });
  const { data: auditData, isLoading: auditLoading } = useQuery({
    queryKey: ['audit', 'summary'],
    queryFn: api.getAuditSummary,
  });
  const { data: settings } = useQuery({
    queryKey: ['settings'],
    queryFn: api.getSettings,
  });

  const scanLibMut = useMutation({
    mutationFn: api.triggerLibraryScan,
    onSuccess: () => qc.invalidateQueries({ queryKey: ['library'] }),
  });

  const scanMissingMut = useMutation({
    mutationFn: () => api.scanMissing(true),
    onSuccess: (res) => {
      qc.setQueryData(['missing', 'summary'], res);
      const next: Record<string, boolean> = {};
      for (const g of res.groups) {
        for (const t of g.tracks) next[t.catalog_track_id] = true;
      }
      setSelectedMissing(next);
    },
  });

  const diagMut = useMutation({
    mutationFn: () => api.getMissingDiagnostics(false),
    onSuccess: async (res) => {
      try {
        await navigator.clipboard.writeText(res.markdown);
        setDiagCopied(true);
        window.setTimeout(() => setDiagCopied(false), 2200);
        pushToast({
          title: `Copied diagnostics (${res.total_missing_tracks} tracks)`,
          subtitle: 'Markdown report copied to clipboard',
        });
      } catch (err) {
        pushToast({
          title: 'Clipboard copy failed',
          subtitle: (err as Error).message,
          tone: 'error',
        });
      }
    },
  });

  const batchAuditMut = useMutation({
    mutationFn: () => api.auditBatchFlacs(30),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['audit'] });
      qc.invalidateQueries({ queryKey: ['library'] });
    },
  });

  const approveAllSuspectMut = useMutation({
    mutationFn: api.approveAllSuspectJobs,
    onSuccess: (res) => {
      qc.invalidateQueries({ queryKey: ['downloads'] });
      qc.invalidateQueries({ queryKey: ['library'] });
      qc.invalidateQueries({ queryKey: ['catalog'] });
      qc.invalidateQueries({ queryKey: ['missing'] });
      qc.invalidateQueries({ queryKey: ['audit'] });
      pushToast({
        title: `Approved ${res.approved} suspect file${res.approved === 1 ? '' : 's'}`,
        subtitle: res.failed.length > 0 ? `${res.failed.length} failed to import` : 'Imported into your library',
      });
    },
  });

  const suspectJobCount = useMemo(
    () => jobs.filter((j) => j.status === 'needs_review').length,
    [jobs],
  );
  const lossyTracks = auditData?.lossy_tracks ?? auditData?.mp3_tracks ?? [];

  const incompleteArtistNames = useMemo(() => {
    const s = new Set<string>();
    for (const g of missingData?.groups ?? []) {
      s.add(g.artist_name.trim().toLowerCase());
    }
    return s;
  }, [missingData]);

  const incompleteAlbumIds = useMemo(() => {
    const s = new Set<number>();
    for (const g of missingData?.groups ?? []) {
      if (g.local_album_id != null) s.add(g.local_album_id);
    }
    return s;
  }, [missingData]);

  const filteredAlbums = useMemo(() => {
    const q = searchText.trim().toLowerCase();
    return albums.filter((al) => {
      if (q && !al.title.toLowerCase().includes(q) && !al.artist_name.toLowerCase().includes(q)) {
        return false;
      }
      if (collectionScope === 'following') return al.artist_track_discography;
      if (collectionScope === 'ignored') return al.artist_is_local_only;
      if (collectionScope === 'upgradeable') return al.mp3_count > 0;
      if (collectionScope === 'incomplete') {
        const expectedMiss =
          !al.artist_is_local_only &&
          al.expected_tracks != null &&
          al.expected_tracks > al.effective_owned_tracks;
        return expectedMiss || incompleteAlbumIds.has(al.id);
      }
      return true;
    });
  }, [albums, searchText, collectionScope, incompleteAlbumIds]);

  const filteredArtists = useMemo(() => {
    const q = searchText.trim().toLowerCase();
    return artists.filter((a) => {
      if (q && !a.display_name.toLowerCase().includes(q)) return false;
      if (collectionScope === 'following') return a.track_discography;
      if (collectionScope === 'ignored') return a.is_local_only;
      if (collectionScope === 'upgradeable') return a.mp3_count > 0;
      if (collectionScope === 'incomplete') {
        return incompleteArtistNames.has(a.display_name.trim().toLowerCase());
      }
      return true;
    });
  }, [artists, searchText, collectionScope, incompleteArtistNames]);

  const missingGroups = missingData?.groups ?? [];
  const allMissingTracks = useMemo(() => missingGroups.flatMap((g) => g.tracks), [missingGroups]);
  const checkedMissingTracks = useMemo(
    () => allMissingTracks.filter((t) => selectedMissing[t.catalog_track_id] ?? true),
    [allMissingTracks, selectedMissing],
  );

  const toggleGroup = (tracks: MissingTrackItem[], on: boolean) => {
    setSelectedMissing((prev) => {
      const next = { ...prev };
      for (const t of tracks) next[t.catalog_track_id] = on;
      return next;
    });
  };

  const gridClass = gridColsForCardSize(cardSize);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-[24px] font-semibold tracking-[-0.025em] text-ink">Shelf</h1>
          <p className="text-[13px] text-ink-2">
            Your local archive, wanted releases, and FFT mastering lab.
          </p>
        </div>

        <SegmentedControl<'collection' | 'wanted' | 'lab'>
          value={subTab}
          onChange={onChangeSubTab}
          options={[
            {
              value: 'collection',
              label: 'Collection',
              badge: collectionView === 'albums' ? albums.length : artists.length,
            },
            {
              value: 'wanted',
              label: 'Wanted Queue',
              badge: missingData?.total_missing_tracks ?? 0,
            },
            { value: 'lab', label: 'Mastering Lab' },
          ]}
        />
      </div>

      {/* TAB 1: COLLECTION */}
      {subTab === 'collection' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <SegmentedControl<ShelfViewMode>
              size="md"
              value={collectionView}
              onChange={setCollectionView}
              options={[
                { value: 'albums', label: 'Albums', badge: albums.length },
                { value: 'artists', label: 'Artists', badge: artists.length },
              ]}
            />

            <SelectDropdown<CollectionFilter>
              value={collectionScope}
              onChange={setCollectionScope}
              ariaLabel="Filter collection scope"
              surface="rail"
              className="w-[180px] shrink-0"
              options={[
                { value: 'all', label: 'Scope: All' },
                { value: 'incomplete', label: 'Scope: Incomplete' },
                { value: 'following', label: 'Scope: Following' },
                { value: 'upgradeable', label: 'Scope: Upgradeable' },
                { value: 'ignored', label: 'Scope: Ignored' },
              ]}
            />

            {collectionView === 'albums' && (
              <SelectDropdown<AlbumSortMode>
                value={albumSort}
                onChange={setAlbumSort}
                ariaLabel="Sort albums"
                surface="rail"
                className="w-[186px] shrink-0"
                options={[
                  { value: 'recent', label: 'Sort: Recently Added' },
                  { value: 'alpha', label: 'Sort: A–Z' },
                  { value: 'year', label: 'Sort: Release Year' },
                  { value: 'incomplete', label: 'Sort: Incomplete First' },
                ]}
              />
            )}

            <div className="relative min-w-[200px] flex-1">
              <MagnifyingGlass
                size={15}
                weight="regular"
                className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted"
              />
              <input
                data-crate-search="true"
                value={searchText}
                onChange={(e) => setSearchText(e.target.value)}
                placeholder={
                  collectionView === 'albums'
                    ? 'Filter albums or artists...'
                    : 'Filter artists...'
                }
                className="h-[34px] w-full rounded-[6px] border border-hairline bg-rail pl-9 pr-3 text-[13px] text-ink placeholder:text-muted transition-colors duration-150 focus:border-accent/50 focus:outline-none"
              />
            </div>

            <button
              type="button"
              onClick={() => scanLibMut.mutate()}
              disabled={scanning || scanLibMut.isPending}
              className="crate-press inline-flex h-[34px] shrink-0 items-center gap-1.5 rounded-[6px] border border-hairline bg-rail px-3 text-[13px] font-medium text-ink hover:border-hairline-strong hover:bg-desk disabled:opacity-50"
            >
              <ArrowsClockwise
                size={15}
                weight="regular"
                className={scanning ? 'animate-spin text-accent' : 'text-ink-2'}
              />
              {scanning ? `Scanning (${scanProgress?.scanned ?? 0})` : 'Rescan Disk'}
            </button>
          </div>

          {collectionView === 'albums' ? (
            albumsLoading ? (
              <AlbumGridSkeleton count={12} gridClass={gridClass} />
            ) : filteredAlbums.length === 0 ? (
              <div className="rounded-[8px] border border-hairline bg-rail py-10 text-center text-[13.5px] text-ink-2">
                No albums match your filter.
              </div>
            ) : (
              <div className={`grid ${gridClass}`}>
                {filteredAlbums.map((alb) => {
                  const total = alb.expected_tracks ?? 0;
                  const pct =
                    total > 0
                      ? Math.min(100, Math.round((alb.effective_owned_tracks / total) * 100))
                      : 100;
                  const hasMissing = !alb.artist_is_local_only && total > 0 && alb.effective_owned_tracks < total;

                  return (
                    <button
                      key={alb.id}
                      type="button"
                      onClick={() => onOpenLocalAlbum(alb.id)}
                      onContextMenu={(e) =>
                        openCrateContextMenu(e, [
                          {
                            label: 'Open Album',
                            icon: <VinylRecord size={14} weight="regular" />,
                            onSelect: () => onOpenLocalAlbum(alb.id),
                          },
                          { type: 'separator' },
                          {
                            label: 'Copy Album Title',
                            icon: <Copy size={14} weight="regular" />,
                            onSelect: () =>
                              void copyTextWithToast(
                                `${alb.artist_name} — ${alb.title}`,
                                'Copied album title',
                              ),
                          },
                          ...(alb.folder_path
                            ? [
                                {
                                  label: 'Copy Folder Path',
                                  icon: <Copy size={14} weight="regular" />,
                                  onSelect: () =>
                                    void copyTextWithToast(alb.folder_path, 'Copied folder path'),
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
                                    void api.revealInExplorer({ album_id: alb.id }).catch((err) =>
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
                      className="crate-card crate-press group rounded-[8px] p-2 text-left hover:bg-desk"
                    >
                      <div className="relative aspect-square overflow-hidden rounded-lg bg-rail ring-1 ring-hairline-strong">
                        <CoverImage
                          src={mediaUrl(`/api/v1/artwork/album/${alb.id}?size=320`)}
                          fallbackSrc={alb.cover_url}
                          alt={alb.title}
                          iconClassName="h-9 w-9"
                          className="h-full w-full object-cover transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] group-hover:scale-[1.03]"
                        />
                        <span
                          className={`absolute right-2 bottom-2 rounded border border-white/10 px-1.5 py-0.5 font-mono-spec text-[11.5px] font-medium leading-none backdrop-blur-md ${
                            alb.hires_count > 0 && alb.mp3_count === 0
                              ? 'bg-black/80 text-[#cdb37c]'
                              : alb.mp3_count > 0 && alb.flac_count === 0
                                ? 'bg-black/80 text-[#cf9d6b]'
                                : 'bg-black/80 text-[#7eab8f]'
                          }`}
                        >
                          {alb.quality_summary}
                        </span>
                      </div>
                      <p className="mt-2 truncate text-[14px] font-medium text-ink">
                        {alb.title}
                      </p>
                      <p className="truncate text-[12.5px] text-ink-2">
                        {alb.artist_name}
                        {alb.release_year ? ` · ${alb.release_year}` : ''}
                      </p>
                      {hasMissing ? (
                        <div className="mt-1.5 flex items-center gap-2">
                          <div className="h-1 flex-1 overflow-hidden rounded-full bg-ink/[0.06]">
                            <div
                              className="h-full rounded-full bg-accent"
                              style={{ width: `${pct}%` }}
                            />
                          </div>
                          <span className="font-mono-spec text-[12px] text-ink-2">
                            {alb.effective_owned_tracks}/{total}
                          </span>
                        </div>
                      ) : (
                        <p className="mt-1 font-mono-spec text-[11.5px] text-muted">
                          {alb.effective_owned_tracks}{' '}
                          {alb.effective_owned_tracks === 1 ? 'track' : 'tracks'}
                        </p>
                      )}
                    </button>
                  );
                })}
              </div>
            )
          ) : artistsLoading ? (
            <AlbumGridSkeleton count={12} gridClass={gridClass} />
          ) : (
            <div className={`grid ${gridClass}`}>
              {filteredArtists.map((artist) => {
                const losslessArtistPct =
                  artist.track_count > 0
                    ? Math.round(((artist.track_count - artist.mp3_count) / artist.track_count) * 100)
                    : 100;
                return (
                  <button
                    key={artist.id}
                    type="button"
                    onClick={() => onOpenLocalArtist(artist.id)}
                    onContextMenu={(e) =>
                      openCrateContextMenu(e, [
                        {
                          label: 'Open Artist',
                          icon: <VinylRecord size={14} weight="regular" />,
                          onSelect: () => onOpenLocalArtist(artist.id),
                        },
                        { type: 'separator' },
                        {
                          label: 'Copy Artist Name',
                          icon: <Copy size={14} weight="regular" />,
                          onSelect: () =>
                            void copyTextWithToast(artist.display_name, 'Copied artist name'),
                        },
                      ])
                    }
                    className="crate-card crate-press group rounded-[8px] p-2 text-left hover:bg-desk"
                  >
                    <div className="relative aspect-square overflow-hidden rounded-lg bg-rail ring-1 ring-hairline-strong">
                      <CoverImage
                        src={mediaUrl(`/api/v1/artwork/artist/${artist.id}?size=320`)}
                        fallbackSrc={artist.image_url}
                        alt={artist.display_name}
                        iconClassName="h-9 w-9"
                        className="h-full w-full object-cover transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] group-hover:scale-[1.03]"
                      />
                      {artist.is_local_only && (
                        <span className="absolute left-2 top-2 inline-flex items-center gap-1 rounded bg-black/80 px-2 py-0.5 font-mono-spec text-[11.5px] uppercase text-zinc-300">
                          <EyeSlash size={12} weight="regular" /> Ignored
                        </span>
                      )}
                      {artist.track_discography && (
                        <span className="absolute right-2 top-2 inline-flex items-center gap-1 rounded-[4px] border border-white/15 bg-black/80 px-2 py-0.5 font-mono-spec text-[11.5px] uppercase text-zinc-200">
                          <Heart size={12} weight="fill" />
                          Following
                        </span>
                      )}
                    </div>
                    <p className="mt-2 truncate text-[14px] font-medium text-ink">
                      {artist.display_name}
                    </p>
                    <p className="truncate text-[12px] text-ink-2">
                      {artist.album_count} REL · {artist.track_count} TRK
                      {artist.mp3_count > 0 ? ` · ${artist.mp3_count} MP3` : ''}
                    </p>
                    <div className="mt-1.5 h-1 w-full overflow-hidden rounded-full bg-ink/[0.06]">
                      <div
                        className="h-full rounded-full bg-sage"
                        style={{ width: `${losslessArtistPct}%` }}
                      />
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* TAB 2: WANTED QUEUE */}
      {subTab === 'wanted' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-[13px] text-ink-2">
              Incomplete albums &amp; followed-artist releases cross-referenced with Noctis album pairing.
            </p>
            <div className="flex flex-wrap items-center gap-2">
              {suspectJobCount > 0 && (
                <button
                  type="button"
                  onClick={() => approveAllSuspectMut.mutate()}
                  disabled={approveAllSuspectMut.isPending}
                  className="crate-press inline-flex h-[34px] items-center gap-1.5 rounded-[6px] border border-sage/35 bg-sage/15 px-3 text-[13px] font-medium text-sage hover:bg-sage/25 disabled:opacity-50"
                >
                  {approveAllSuspectMut.isPending ? (
                    <CircleNotch size={15} weight="regular" className="animate-spin" />
                  ) : (
                    <CheckCircle size={15} weight="regular" />
                  )}
                  Approve All Suspect ({suspectJobCount})
                </button>
              )}
              <button
                type="button"
                onClick={() => scanMissingMut.mutate()}
                disabled={scanMissingMut.isPending}
                className="crate-press inline-flex h-[34px] items-center gap-1.5 rounded-[6px] border border-hairline bg-rail px-3 text-[13px] font-medium text-ink hover:border-hairline-strong hover:bg-desk disabled:opacity-50"
              >
                {scanMissingMut.isPending ? (
                  <CircleNotch size={15} weight="regular" className="animate-spin text-accent" />
                ) : (
                  <Broadcast size={15} weight="regular" className="text-ink-2" />
                )}
                Scan Missing Now
              </button>
              <button
                type="button"
                onClick={() => diagMut.mutate()}
                disabled={diagMut.isPending}
                className="crate-press inline-flex h-[34px] items-center gap-1.5 rounded-[6px] border border-hairline bg-rail px-3 text-[13px] font-medium text-ink hover:border-hairline-strong hover:bg-desk disabled:opacity-50"
                title="Export missing-match breakdown as Markdown"
              >
                {diagMut.isPending ? (
                  <CircleNotch size={15} weight="regular" className="animate-spin text-accent" />
                ) : diagCopied ? (
                  <Check size={15} weight="regular" className="text-sage" />
                ) : (
                  <ClipboardText size={15} weight="regular" className="text-ink-2" />
                )}
                {diagCopied ? 'Copied Diagnostics' : 'Copy Diagnostics'}
              </button>
              {checkedMissingTracks.length > 0 && (
                <button
                  type="button"
                  onClick={() =>
                    enqueueMut.mutate({
                      items: checkedMissingTracks.map((t) => toMissingInput(t)),
                      toastTitle: `Queued ${checkedMissingTracks.length} tracks`,
                      toastSubtitle: 'Hunting via Soulseek Complete Pack + failover',
                    })
                  }
                  disabled={enqueueMut.isPending}
                  className="crate-press inline-flex h-[34px] items-center gap-1.5 rounded-[6px] bg-accent px-3.5 text-[13px] font-medium text-accent-ink hover:bg-accent/90 disabled:opacity-50"
                >
                  <DownloadSimple size={15} weight="regular" />
                  Grab Selected ({checkedMissingTracks.length})
                </button>
              )}
            </div>
          </div>

          {missingLoading ? (
            <div className="py-12 text-center text-[14px] text-muted">Loading wanted queue…</div>
          ) : missingGroups.length === 0 ? (
            <div className="rounded-[8px] border border-hairline bg-rail p-10 text-center text-[14px] text-ink-2">
              Zero missing tracks detected. Click{' '}
              <span className="font-medium text-ink">Scan Missing Now</span> to force a fresh Deezer check.
            </div>
          ) : (
            <div className="space-y-4">
              {missingGroups.map((group) => {
                const allChecked = group.tracks.every(
                  (t) => selectedMissing[t.catalog_track_id] ?? true,
                );
                const checkedGroup = group.tracks.filter(
                  (t) => selectedMissing[t.catalog_track_id] ?? true,
                );
                const albumJobs = findJobsForAlbum(jobs, {
                  catalogAlbumId: group.catalog_album_id,
                  artist: group.artist_name,
                  album: group.album_title,
                });
                const albKey = albumOptimisticKey({
                  catalogAlbumId: group.catalog_album_id,
                  artist: group.artist_name,
                  album: group.album_title,
                });

                return (
                  <div
                    key={group.catalog_album_id}
                    className="overflow-hidden rounded-[8px] border border-hairline bg-rail"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-hairline px-4 py-3">
                      <div className="flex items-center gap-3">
                        <button
                          type="button"
                          onClick={() => toggleGroup(group.tracks, !allChecked)}
                          className="crate-press text-accent"
                        >
                          {allChecked ? (
                            <CheckSquare size={18} weight="fill" />
                          ) : (
                            <Square size={18} weight="regular" className="text-muted" />
                          )}
                        </button>
                        {group.cover_url && (
                          <div className="h-11 w-11 shrink-0 overflow-hidden rounded-lg bg-desk ring-1 ring-hairline-strong">
                            <CoverImage
                              src={group.cover_url}
                              alt={group.album_title}
                              iconClassName="h-5 w-5"
                            />
                          </div>
                        )}
                        <div>
                          <p className="text-[14.5px] font-medium text-ink">
                            {group.album_title}
                          </p>
                          <p className="text-[12px] text-ink-2">
                            {group.artist_name} · {group.release_type.toUpperCase()} ·{' '}
                            {group.owned_count}/{group.total_count} OWNED
                          </p>
                        </div>
                      </div>
                      <div className="[&>div]:mt-0 [&>button]:mt-0">
                        <InlineAlbumAction
                          complete={false}
                          ownedTracks={group.owned_count}
                          totalTracks={group.total_count}
                          missingCount={checkedGroup.length || group.tracks.length}
                          albumJobs={albumJobs}
                          optimisticQueued={!!optimisticKeys[albKey]}
                          variant="header"
                          tone="secondary"
                          onGrabMissing={() => {
                            const targets = checkedGroup.length ? checkedGroup : group.tracks;
                            enqueueMut.mutate({
                              items: targets.map((t) => toMissingInput(t)),
                              albumKey: albKey,
                              toastTitle: `Hunting ${targets.length}-track pack`,
                              toastSubtitle: `${group.artist_name} · ${group.album_title}`,
                            });
                          }}
                        />
                      </div>
                    </div>

                    <div className="divide-y divide-hairline">
                      {group.tracks.map((tr) => {
                        const checked = selectedMissing[tr.catalog_track_id] ?? true;
                        const job = findJobForTrack(jobs, {
                          catalogTrackId: tr.catalog_track_id,
                          artist: tr.artist_name,
                          track: tr.title,
                        });
                        const tKey = trackOptimisticKey({
                          catalogTrackId: tr.catalog_track_id,
                          artist: tr.artist_name,
                          track: tr.title,
                        });

                        return (
                          <div
                            key={tr.catalog_track_id}
                            className="flex crate-track-row items-center py-1 gap-3 px-4 transition-colors duration-150 hover:bg-desk"
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={(e) =>
                                setSelectedMissing((p) => ({
                                  ...p,
                                  [tr.catalog_track_id]: e.target.checked,
                                }))
                              }
                              className="h-4 w-4 accent-accent"
                            />
                            <span className="w-7 text-right font-mono-spec text-[12px] text-muted">
                              {tr.track_number}
                            </span>
                            {tr.preview_url && (
                              <button
                                type="button"
                                onClick={() =>
                                  playTrack({
                                    title: tr.title,
                                    artist: tr.artist_name,
                                    album: tr.album_title,
                                    coverUrl: tr.cover_url,
                                    srcUrl: tr.preview_url!,
                                    isPreview: true,
                                  })
                                }
                                className="crate-press flex h-7 w-7 items-center justify-center rounded-full bg-desk text-ink-2 hover:bg-accent hover:text-accent-ink"
                                title="Play 30s preview"
                              >
                                <Play size={13} weight="fill" className="translate-x-0.5" />
                              </button>
                            )}
                            <span className="min-w-0 flex-1 truncate text-[14px] font-medium text-ink">
                              {tr.title}
                            </span>
                            <span className="w-14 text-right font-mono-spec text-[12px] text-muted">
                              {Math.floor(tr.duration_ms / 60000)}:
                              {Math.floor((tr.duration_ms % 60000) / 1000)
                                .toString()
                                .padStart(2, '0')}
                            </span>
                            <InlineTrackAction
                              job={job}
                              optimisticQueued={!!optimisticKeys[tKey]}
                              idleLabel="Grab"
                              onDownload={() =>
                                enqueueMut.mutate({
                                  items: [
                                    toMissingInput(
                                      tr,
                                      settings?.manual_source_selection ?? false,
                                    ),
                                  ],
                                  openPickerIfManual: true,
                                })
                              }
                              onChooseSource={() =>
                                enqueueMut.mutate({
                                  items: [toMissingInput(tr, true)],
                                  openPickerIfManual: true,
                                })
                              }
                            />
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* TAB 3: MASTERING LAB */}
      {subTab === 'lab' && (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-[13px] text-ink-2">
              Read-only FFT spectral &amp; 24-bit LSB integrity inspection. Replaced MP3/fake files move safely to <code className="text-ink">.trash</code>.
            </p>
            <button
              type="button"
              onClick={() => batchAuditMut.mutate()}
              disabled={batchAuditMut.isPending}
              className="crate-press inline-flex h-[34px] items-center gap-1.5 rounded-[6px] bg-accent px-3.5 text-[13px] font-medium text-accent-ink hover:bg-accent/90 disabled:opacity-50"
            >
              {batchAuditMut.isPending ? (
                <CircleNotch size={15} weight="regular" className="animate-spin" />
              ) : (
                <Waveform size={15} weight="regular" />
              )}
              Audit 30 Unverified FLACs
            </button>
          </div>

          {auditLoading || !auditData ? (
            <div className="py-12 text-center text-[14px] text-muted">
              Loading Mastering Lab telemetry…
            </div>
          ) : (
            <>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <div className="rounded-[8px] border border-hairline bg-rail p-4">
                  <p className="text-[12px] uppercase text-muted font-medium">
                    24-Bit Hi-Res Masters
                  </p>
                  <p className="mt-1 font-mono-spec text-[20px] font-medium text-brass">
                    {auditData.verified_hires_count}
                  </p>
                </div>
                <div className="rounded-[8px] border border-hairline bg-rail p-4">
                  <p className="text-[12px] uppercase text-muted font-medium">
                    Verified 16-Bit CD
                  </p>
                  <p className="mt-1 font-mono-spec text-[20px] font-medium text-sage">
                    {auditData.verified_cd_count}
                  </p>
                </div>
                <div className="rounded-[8px] border border-hairline bg-rail p-4">
                  <p className="text-[12px] uppercase text-muted font-medium">
                    Upgradeable Lossy
                  </p>
                  <p className="mt-1 font-mono-spec text-[20px] font-medium text-amber">
                    {lossyTracks.length}
                  </p>
                </div>
                <div className="rounded-[8px] border border-hairline bg-rail p-4">
                  <p className="text-[12px] uppercase text-muted font-medium">
                    Suspect / Upsampled
                  </p>
                  <p className="mt-1 font-mono-spec text-[20px] font-medium text-accent">
                    {auditData.suspect_tracks.length}
                  </p>
                </div>
              </div>

              {auditData.suspect_tracks.length > 0 && (
                <section className="space-y-2.5">
                  <h2 className=" text-[12px] uppercase tracking-wider text-accent">
                    Suspect / Transcoded Files ({auditData.suspect_tracks.length})
                  </h2>
                  <div className="divide-y divide-hairline rounded-[8px] border border-accent/25 bg-rail">
                    {auditData.suspect_tracks.map((tr) => {
                      const job = findJobForTrack(jobs, {
                        replaceLocalTrackId: tr.id,
                        artist: tr.artist_name,
                        track: tr.title,
                      });
                      const tKey = trackOptimisticKey({
                        replaceLocalTrackId: tr.id,
                        artist: tr.artist_name,
                        track: tr.title,
                      });

                      return (
                        <div
                          key={tr.id}
                          className="flex min-h-[48px] flex-wrap items-center gap-3 px-4 py-2 transition-colors duration-150 hover:bg-desk"
                        >
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-[14px] font-medium text-ink">
                              {tr.title}
                            </p>
                            <p className="truncate text-[12.5px] text-ink-2">
                              {tr.artist_name} · {tr.album_title}
                            </p>
                          </div>
                          <QualityBadge
                            tier={tr.quality_tier}
                            codec={tr.codec}
                            bitDepth={tr.bit_depth}
                            sampleRate={tr.sample_rate}
                            certTrack={{
                              localTrackId: tr.id,
                              title: tr.title,
                              artist: tr.artist_name,
                              album: tr.album_title,
                              existingAuditJson: tr.audit_json,
                            }}
                          />
                          <button
                            type="button"
                            onClick={() =>
                              openForLocalTrack({
                                localTrackId: tr.id,
                                title: tr.title,
                                artist: tr.artist_name,
                                album: tr.album_title,
                                existingAuditJson: tr.audit_json,
                              })
                            }
                            className="crate-press inline-flex h-[28px] items-center gap-1.5 rounded-[6px] border border-hairline bg-desk px-2.5 text-[12px] font-medium text-ink-2 hover:border-hairline-strong hover:bg-hover hover:text-ink"
                          >
                            <MasteringOscIcon className="h-3.5 w-3.5 text-brass" />
                            Certificate
                          </button>
                          <InlineTrackAction
                            job={job}
                            optimisticQueued={!!optimisticKeys[tKey]}
                            idleLabel="Replace"
                            onDownload={() =>
                              enqueueMut.mutate({
                                items: [
                                  toUpgradeInput(tr, settings?.manual_source_selection ?? false),
                                ],
                                openPickerIfManual: true,
                              })
                            }
                            onChooseSource={() =>
                              enqueueMut.mutate({
                                items: [toUpgradeInput(tr, true)],
                                openPickerIfManual: true,
                              })
                            }
                          />
                        </div>
                      );
                    })}
                  </div>
                </section>
              )}

              <section className="space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className=" text-[12px] uppercase tracking-wider text-ink-2">
                    Lossy Upgrade Hunt ({lossyTracks.length})
                  </h2>
                  {lossyTracks.length > 0 && (
                    <button
                      type="button"
                      onClick={() =>
                        enqueueMut.mutate({
                          items: lossyTracks.map((tr) => toUpgradeInput(tr)),
                          toastTitle: `Queued ${lossyTracks.length} lossless upgrades`,
                          toastSubtitle: 'Hunting verified lossless replacements via Soulseek',
                        })
                      }
                      disabled={enqueueMut.isPending}
                      className="crate-press inline-flex h-[28px] items-center gap-1.5 rounded-[6px] border border-hairline bg-rail px-3 text-[12px] font-medium text-ink hover:border-hairline-strong hover:bg-desk disabled:opacity-50"
                    >
                      <ArrowCircleUp size={14} weight="regular" className="text-accent" />
                      Hunt Lossless Upgrades ({lossyTracks.length})
                    </button>
                  )}
                </div>
                <div className="max-h-96 divide-y divide-hairline overflow-y-auto rounded-[8px] border border-hairline bg-rail">
                  {lossyTracks.map((tr) => {
                    const job = findJobForTrack(jobs, {
                      replaceLocalTrackId: tr.id,
                      artist: tr.artist_name,
                      track: tr.title,
                    });
                    const tKey = trackOptimisticKey({
                      replaceLocalTrackId: tr.id,
                      artist: tr.artist_name,
                      track: tr.title,
                    });

                    return (
                      <div
                        key={tr.id}
                        className="flex min-h-[48px] items-center gap-3 px-4 py-2 transition-colors duration-150 hover:bg-desk"
                      >
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-[14px] font-medium text-ink">
                            {tr.title}
                          </p>
                          <p className="truncate text-[12.5px] text-ink-2">
                            {tr.artist_name} · {tr.album_title}
                          </p>
                        </div>
                        <QualityBadge
                          tier={tr.quality_tier}
                          codec={tr.codec}
                          bitrateKbps={tr.bitrate_kbps}
                        />
                        <InlineTrackAction
                          job={job}
                          optimisticQueued={!!optimisticKeys[tKey]}
                          idleLabel="Upgrade to Lossless"
                          onDownload={() =>
                            enqueueMut.mutate({
                              items: [
                                toUpgradeInput(tr, settings?.manual_source_selection ?? false),
                              ],
                              openPickerIfManual: true,
                            })
                          }
                          onChooseSource={() =>
                            enqueueMut.mutate({
                              items: [toUpgradeInput(tr, true)],
                              openPickerIfManual: true,
                            })
                          }
                        />
                      </div>
                    );
                  })}
                </div>
              </section>
            </>
          )}
        </div>
      )}
    </div>
  );
}
