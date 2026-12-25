import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../api/client';
import { isNativeMobile, mediaUrl } from '../state/connection';
import type { LocalTrack, MissingTrackItem } from '../api/types';
import { InlineAlbumAction, InlineTrackAction } from '../components/InlineDownloadControl';
import { useCertificateModalStore } from '../components/MasteringCertificateModal';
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
import {
  gridColsForCardSize,
  useUiPrefsStore,
  type CollectionLayout,
  type ShelfViewMode,
} from '../state/uiPrefs';
import {
  Badge,
  Button,
  Card,
  Checkbox,
  ConfirmModal,
  CoverImage as PdCoverImage,
  EmptyState,
  Icon,
  IconButton,
  SearchInput,
  Segmented,
  Select,
  Skeleton,
  copyTextWithToast as pdCopyTextWithToast,
  openCrateContextMenu as pdOpenCrateContextMenu,
} from '../ui';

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
type MasteringFilter = 'suspect' | 'lossy' | 'all';

function formatReleaseType(raw?: string | null): string {
  const clean = (raw ?? '').trim().toLowerCase();
  if (!clean || clean === 'unknown') return 'Release';
  if (clean === 'ep') return 'EP';
  if (clean === 'album') return 'Album';
  if (clean === 'single') return 'Single';
  if (clean === 'compilation') return 'Compilation';
  return clean.charAt(0).toUpperCase() + clean.slice(1);
}

export function ShelfPage({
  subTab,
  collectionView: controlledCollectionView,
  albumSort: controlledAlbumSort,
  collectionScope: controlledCollectionScope,
  searchText: controlledSearchText,
  onChangeCollectionView,
  onPatchCollectionState,
  onOpenLocalAlbum,
  onOpenCatalogAlbum,
  onOpenLocalArtist,
}: {
  subTab: 'collection' | 'wanted' | 'lab';
  collectionView?: ShelfViewMode;
  albumSort?: AlbumSortMode;
  collectionScope?: CollectionFilter;
  searchText?: string;
  onChangeSubTab?: (t: 'collection' | 'wanted' | 'lab') => void;
  onChangeCollectionView?: (v: ShelfViewMode) => void;
  onPatchCollectionState?: (patch: {
    albumSort?: AlbumSortMode;
    collectionScope?: CollectionFilter;
    searchText?: string;
  }) => void;
  onOpenLocalAlbum: (id: number) => void;
  onOpenCatalogAlbum?: (provider: string, id: string, localAlbumId?: number | null) => void;
  onOpenLocalArtist: (id: number) => void;
}) {
  const qc = useQueryClient();
  const { scanning, scanProgress } = useRealtimeStore();
  const optimisticKeys = useDownloadsUiStore((s) => s.optimisticKeys);
  const pushToast = useDownloadsUiStore((s) => s.pushToast);
  const openForLocalTrack = useCertificateModalStore((s) => s.openForLocalTrack);
  const { defaultShelfView, cardSize, studioTelemetry, libraryLayout, setLibraryLayout } =
    useUiPrefsStore();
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
  const [collapsedWanted, setCollapsedWanted] = useState<Record<string, boolean>>({});
  const [labFilter, setLabFilter] = useState<MasteringFilter | null>(null);
  const [diagCopied, setDiagCopied] = useState(false);
  const [confirmApproveSuspectOpen, setConfirmApproveSuspectOpen] = useState(false);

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

  const patchArtistMut = useMutation({
    mutationFn: ({
      id,
      track_discography,
    }: {
      id: number;
      name: string;
      track_discography: boolean;
    }) => api.patchArtist(id, { track_discography }),
    onSuccess: (_res, vars) => {
      qc.invalidateQueries({ queryKey: ['library'] });
      qc.invalidateQueries({ queryKey: ['catalog'] });
      qc.invalidateQueries({ queryKey: ['missing'] });
      pushToast({
        title: vars.track_discography ? `Following ${vars.name}` : `Unfollowed ${vars.name}`,
        subtitle: vars.track_discography
          ? 'Tracking new releases & missing discography'
          : 'Stopped tracking new releases',
      });
    },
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
    const list = artists.filter((a) => {
      if (q && !a.display_name.toLowerCase().includes(q)) return false;
      if (collectionScope === 'following') return a.track_discography;
      if (collectionScope === 'ignored') return a.is_local_only;
      if (collectionScope === 'upgradeable') return a.mp3_count > 0;
      if (collectionScope === 'incomplete') {
        return incompleteArtistNames.has(a.display_name.trim().toLowerCase());
      }
      return true;
    });
    // Always sort followed artists to the top, preserving alphabetical order within each group
    return [...list].sort((a, b) => {
      if (a.track_discography !== b.track_discography) {
        return a.track_discography ? -1 : 1;
      }
      return a.display_name.localeCompare(b.display_name, undefined, { sensitivity: 'base' });
    });
  }, [artists, searchText, collectionScope, incompleteArtistNames]);

  const missingGroups = missingData?.groups ?? [];
  const allMissingTracks = useMemo(() => missingGroups.flatMap((g) => g.tracks), [missingGroups]);
  const checkedMissingTracks = useMemo(
    () => allMissingTracks.filter((t) => selectedMissing[t.catalog_track_id] ?? true),
    [allMissingTracks, selectedMissing],
  );
  const allWantedCollapsed =
    missingGroups.length > 0 && missingGroups.every((g) => Boolean(collapsedWanted[g.catalog_album_id]));

  const toggleAllWantedCollapsed = () => {
    if (allWantedCollapsed) {
      setCollapsedWanted({});
    } else {
      const next: Record<string, boolean> = {};
      for (const g of missingGroups) next[g.catalog_album_id] = true;
      setCollapsedWanted(next);
    }
  };

  const suspectCount = auditData?.suspect_tracks.length ?? 0;
  const effectiveLabFilter: MasteringFilter =
    labFilter ?? (suspectCount > 0 ? 'suspect' : 'lossy');

  const toggleGroup = (tracks: MissingTrackItem[], on: boolean) => {
    setSelectedMissing((prev) => {
      const next = { ...prev };
      for (const t of tracks) next[t.catalog_track_id] = on;
      return next;
    });
  };

  const gridClass = gridColsForCardSize(cardSize);
  const unverifiedFlacCount = auditData?.unverified_flac_count ?? 0;

  const pageHeading =
    subTab === 'wanted'
      ? {
          title: 'Wanted',
          subtitle: 'Missing tracks from albums you own and artists you follow.',
        }
      : subTab === 'lab'
        ? {
            title: 'Mastering',
            subtitle:
              'Spectral and bit-depth checks for your files. Replaced files go to your Trash folder.',
          }
        : {
            title: 'Library',
            subtitle: 'Your local albums and artists.',
          };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="pd-display-md text-[var(--pd-ink-1)]">{pageHeading.title}</h1>
          <p className="pd-body-sm mt-0.5 text-[var(--pd-ink-2)]">{pageHeading.subtitle}</p>
        </div>

        {subTab === 'wanted' && (
          <div className="flex shrink-0 items-center gap-2">
            {missingGroups.length > 1 && (
              <IconButton
                size="md"
                variant="secondary"
                icon={allWantedCollapsed ? 'unfold_more' : 'unfold_less'}
                label={allWantedCollapsed ? 'Expand all' : 'Collapse all'}
                onClick={toggleAllWantedCollapsed}
              />
            )}
            <Button
              size="md"
              variant="secondary"
              icon="sensors"
              loading={scanMissingMut.isPending}
              onClick={() => scanMissingMut.mutate()}
            >
              Scan
            </Button>
            <Button
              size="md"
              variant="primary"
              icon="download"
              disabled={checkedMissingTracks.length === 0}
              loading={enqueueMut.isPending}
              onClick={() =>
                enqueueMut.mutate({
                  items: checkedMissingTracks.map((t) => toMissingInput(t)),
                  toastTitle: `Queued ${checkedMissingTracks.length} tracks`,
                  toastSubtitle: 'Hunting via Soulseek Complete Pack + failover',
                })
              }
            >
              Grab Selected ({checkedMissingTracks.length})
            </Button>
            <IconButton
              size="md"
              variant="secondary"
              icon="more_horiz"
              label="Wanted actions"
              onClick={(e) => {
                const rect = e.currentTarget.getBoundingClientRect();
                pdOpenCrateContextMenu(
                  {
                    preventDefault: () => {},
                    stopPropagation: () => {},
                    clientX: rect.left,
                    clientY: rect.bottom + 6,
                  } as unknown as MouseEvent,
                  [
                    ...(suspectJobCount > 0
                      ? [
                          {
                            label: `Approve Suspect (${suspectJobCount})`,
                            icon: 'check_circle',
                            disabled: approveAllSuspectMut.isPending,
                            onSelect: () => setConfirmApproveSuspectOpen(true),
                          },
                          { type: 'separator' as const },
                        ]
                      : []),
                    {
                      label: diagCopied ? 'Copied Diagnostics' : 'Copy Diagnostics',
                      icon: diagCopied ? 'check' : 'content_paste',
                      disabled: diagMut.isPending,
                      onSelect: () => diagMut.mutate(),
                    },
                  ],
                  'Wanted',
                );
              }}
            />
          </div>
        )}

        {subTab === 'lab' && (
          <Button
            size="md"
            variant="primary"
            icon="graphic_eq"
            disabled={unverifiedFlacCount === 0}
            loading={batchAuditMut.isPending}
            onClick={() => batchAuditMut.mutate()}
          >
            Audit unverified ({unverifiedFlacCount})
          </Button>
        )}
      </div>

      {/* TAB 1: COLLECTION */}
      {subTab === 'collection' && (
        <div className="space-y-5">
          {/* Uniform 38px (md) Toolbar — clean fit at 900px without orphan wrapping */}
          <div className="flex flex-wrap items-center gap-2">
            <Segmented<ShelfViewMode>
              size="md"
              value={collectionView}
              onChange={setCollectionView}
              options={[
                { value: 'albums', label: 'Albums', badge: albums.length },
                { value: 'artists', label: 'Artists', badge: artists.length },
              ]}
            />

            <Select<CollectionFilter>
              size="md"
              value={collectionScope}
              onChange={setCollectionScope}
              aria-label="Filter collection scope"
              options={[
                { value: 'all', label: 'All' },
                { value: 'incomplete', label: 'Incomplete' },
                { value: 'following', label: 'Following' },
                { value: 'upgradeable', label: 'Upgradeable' },
                { value: 'ignored', label: 'Ignored' },
              ]}
            />

            {collectionView === 'albums' && (
              <Select<AlbumSortMode>
                size="md"
                value={albumSort}
                onChange={setAlbumSort}
                aria-label="Sort albums"
                options={[
                  { value: 'recent', label: 'Recently Added' },
                  { value: 'alpha', label: 'A–Z' },
                  { value: 'year', label: 'Release Year' },
                  { value: 'incomplete', label: 'Incomplete First' },
                ]}
              />
            )}

            <div className="min-w-0 flex-1">
              <SearchInput
                size="md"
                data-crate-search="true"
                value={searchText}
                onValueChange={setSearchText}
                placeholder={
                  collectionView === 'albums' ? 'Filter albums...' : 'Filter artists...'
                }
              />
            </div>

            <Segmented<CollectionLayout>
              size="md"
              value={libraryLayout}
              onChange={setLibraryLayout}
              aria-label="Library layout"
              options={[
                { value: 'grid', icon: 'grid_view', tooltip: 'Grid view', ariaLabel: 'Grid view' },
                { value: 'list', icon: 'view_list', tooltip: 'List view', ariaLabel: 'List view' },
              ]}
            />

            <IconButton
              size="md"
              variant="secondary"
              icon="refresh"
              label={scanning ? `Scanning library (${scanProgress?.scanned ?? 0})` : 'Rescan library'}
              disabled={scanning || scanLibMut.isPending}
              iconClassName={scanning || scanLibMut.isPending ? 'animate-spin' : undefined}
              onClick={() => scanLibMut.mutate()}
            />
          </div>

          <div key={collectionView} className="pd-view-enter">
          {collectionView === 'albums' ? (
            albumsLoading ? (
              <div className={`grid gap-4 ${gridClass}`}>
                {Array.from({ length: 12 }).map((_, i) => (
                  <div key={i} className="space-y-2">
                    <Skeleton className="aspect-square w-full" radius="md" />
                    <Skeleton className="h-3.5 w-3/4" radius="sm" />
                    <Skeleton className="h-3 w-1/2" radius="sm" />
                  </div>
                ))}
              </div>
            ) : filteredAlbums.length === 0 ? (
              <EmptyState
                icon="album"
                title="No albums match your filter"
                description="Try clearing your search or switching the collection scope."
                action={
                  (searchText || collectionScope !== 'all') && (
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => {
                        setSearchText('');
                        setCollectionScope('all');
                      }}
                    >
                      Reset Filters
                    </Button>
                  )
                }
              />
            ) : libraryLayout === 'list' ? (
              <Card radius="xl" padding="none" className="overflow-hidden">
                <div className="divide-y divide-[var(--pd-hairline)]">
                  {filteredAlbums.map((alb) => {
                    const total = alb.expected_tracks ?? 0;
                    const missingCount =
                      !alb.artist_is_local_only && total > alb.effective_owned_tracks
                        ? total - alb.effective_owned_tracks
                        : 0;
                    const isLossy = alb.mp3_count > 0 && alb.flac_count === 0;

                    return (
                      <div
                        key={alb.id}
                        onClick={() => onOpenLocalAlbum(alb.id)}
                        onContextMenu={(e) =>
                          pdOpenCrateContextMenu(
                            e,
                            [
                              {
                                label: 'Open Album',
                                icon: 'album',
                                onSelect: () => onOpenLocalAlbum(alb.id),
                              },
                              { type: 'separator' },
                              {
                                label: 'Copy Album Title',
                                icon: 'content_copy',
                                onSelect: () =>
                                  void pdCopyTextWithToast(
                                    `${alb.artist_name} — ${alb.title}`,
                                    'Copied album title',
                                  ),
                              },
                              ...(alb.folder_path
                                ? [
                                    {
                                      label: 'Copy Folder Path',
                                      icon: 'content_copy',
                                      onSelect: () =>
                                        void pdCopyTextWithToast(
                                          alb.folder_path,
                                          'Copied folder path',
                                        ),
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
                                        void api
                                          .revealInExplorer({ album_id: alb.id })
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
                            alb.title,
                          )
                        }
                        className="group flex min-h-[58px] cursor-pointer items-center gap-3.5 px-4 py-2 transition-colors hover:bg-[var(--pd-surface-3)]/50"
                      >
                        <div
                          style={{ borderRadius: 'var(--r-sm)' }}
                          className="h-10 w-10 shrink-0 overflow-hidden bg-[var(--pd-surface-3)]"
                        >
                          <PdCoverImage
                            src={mediaUrl(`/api/v1/artwork/album/${alb.id}?size=320`)}
                            fallbackSrc={alb.cover_url}
                            alt={alb.title}
                            radius="sm"
                            className="h-full w-full object-cover"
                          />
                        </div>

                        <div className="min-w-0 flex-1">
                          <div className="flex min-w-0 items-center gap-2">
                            <p className="pd-body-md truncate font-medium text-[var(--pd-ink-1)]">
                              {alb.title}
                            </p>
                            {missingCount > 0 && (
                              <Badge tone="accent">{missingCount} missing</Badge>
                            )}
                            {isLossy && <Badge tone="warn">Upgrade</Badge>}
                            {!missingCount && !isLossy && studioTelemetry && alb.quality_summary && (
                              <Badge tone={alb.hires_count > 0 ? 'hires' : 'ok'}>
                                {alb.quality_summary}
                              </Badge>
                            )}
                          </div>
                          <p className="pd-caption truncate text-[var(--pd-ink-2)]">
                            {alb.artist_name}
                          </p>
                        </div>

                        <span className="pd-caption pd-tabular hidden shrink-0 text-[var(--pd-ink-2)] sm:inline">
                          {alb.release_year ?? '—'}
                        </span>

                        <span className="pd-caption pd-tabular min-w-[76px] shrink-0 text-right text-[var(--pd-ink-3)]">
                          {alb.effective_owned_tracks}
                          {total > 0 && total !== alb.effective_owned_tracks ? `/${total}` : ''}{' '}
                          {alb.effective_owned_tracks === 1 && !total ? 'track' : 'tracks'}
                        </span>

                        <Icon
                          name="chevron_right"
                          size={20}
                          className="shrink-0 text-[var(--pd-ink-3)] transition-transform duration-150 group-hover:translate-x-0.5 group-hover:text-[var(--pd-ink-1)]"
                        />
                      </div>
                    );
                  })}
                </div>
              </Card>
            ) : (
              <div className={`grid gap-4 ${gridClass}`}>
                {filteredAlbums.map((alb) => {
                  const total = alb.expected_tracks ?? 0;
                  const missingCount =
                    !alb.artist_is_local_only && total > alb.effective_owned_tracks
                      ? total - alb.effective_owned_tracks
                      : 0;
                  const isLossy = alb.mp3_count > 0 && alb.flac_count === 0;

                  return (
                    <button
                      key={alb.id}
                      type="button"
                      onClick={() => onOpenLocalAlbum(alb.id)}
                      onContextMenu={(e) =>
                        pdOpenCrateContextMenu(
                          e,
                          [
                            {
                              label: 'Open Album',
                              icon: 'album',
                              onSelect: () => onOpenLocalAlbum(alb.id),
                            },
                            { type: 'separator' },
                            {
                              label: 'Copy Album Title',
                              icon: 'content_copy',
                              onSelect: () =>
                                void pdCopyTextWithToast(
                                  `${alb.artist_name} — ${alb.title}`,
                                  'Copied album title',
                                ),
                            },
                            ...(alb.folder_path
                              ? [
                                  {
                                    label: 'Copy Folder Path',
                                    icon: 'content_copy',
                                    onSelect: () =>
                                      void pdCopyTextWithToast(
                                        alb.folder_path,
                                        'Copied folder path',
                                      ),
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
                                      void api
                                        .revealInExplorer({ album_id: alb.id })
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
                          alb.title,
                        )
                      }
                      style={{ borderRadius: 'var(--r-xl)' }}
                      className="pd-press group flex flex-col p-2 text-left transition-colors hover:bg-[var(--pd-surface-2)]"
                    >
                      <div
                        style={{ borderRadius: 'var(--r-md)' }}
                        className="relative aspect-square w-full overflow-hidden bg-[var(--pd-surface-2)]"
                      >
                        <PdCoverImage
                          src={mediaUrl(`/api/v1/artwork/album/${alb.id}?size=320`)}
                          fallbackSrc={alb.cover_url}
                          alt={alb.title}
                          radius="md"
                          className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
                        />
                        {/* 3-Layer Progressive Disclosure: stack missing + Upgrade cleanly without overlap */}
                        {(missingCount > 0 ||
                          isLossy ||
                          (studioTelemetry && alb.quality_summary)) && (
                          <div className="absolute inset-x-2 bottom-2 flex flex-wrap items-center justify-end gap-1.5">
                            {missingCount > 0 && (
                              <Badge tone="accent">{missingCount} missing</Badge>
                            )}
                            {isLossy && <Badge tone="warn">Upgrade</Badge>}
                            {!missingCount && !isLossy && studioTelemetry && alb.quality_summary && (
                              <Badge tone={alb.hires_count > 0 ? 'hires' : 'ok'}>
                                {alb.quality_summary}
                              </Badge>
                            )}
                          </div>
                        )}
                      </div>
                      <p className="pd-body-md mt-2.5 truncate font-medium text-[var(--pd-ink-1)]">
                        {alb.title}
                      </p>
                      <p className="pd-caption pd-tabular truncate text-[var(--pd-ink-2)]">
                        {alb.artist_name}
                        {alb.release_year ? ` · ${alb.release_year}` : ''}
                      </p>
                    </button>
                  );
                })}
              </div>
            )
          ) : artistsLoading ? (
            <div className={`grid gap-4 ${gridClass}`}>
              {Array.from({ length: 12 }).map((_, i) => (
                <div key={i} className="space-y-2">
                  <Skeleton className="aspect-square w-full" radius="md" />
                  <Skeleton className="h-3.5 w-3/4" radius="sm" />
                  <Skeleton className="h-3 w-1/2" radius="sm" />
                </div>
              ))}
            </div>
          ) : filteredArtists.length === 0 ? (
            <EmptyState
              icon="person"
              title="No artists match your filter"
              description="Try clearing your search or switching the collection scope."
              action={
                (searchText || collectionScope !== 'all') && (
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => {
                      setSearchText('');
                      setCollectionScope('all');
                    }}
                  >
                    Reset Filters
                  </Button>
                )
              }
            />
          ) : libraryLayout === 'list' ? (
            <Card radius="xl" padding="none" className="overflow-hidden">
              <div className="divide-y divide-[var(--pd-hairline)]">
                {filteredArtists.map((artist) => (
                  <div
                    key={artist.id}
                    onClick={() => onOpenLocalArtist(artist.id)}
                    onContextMenu={(e) =>
                      pdOpenCrateContextMenu(
                        e,
                        [
                          {
                            label: 'Open Artist',
                            icon: 'person',
                            onSelect: () => onOpenLocalArtist(artist.id),
                          },
                          {
                            label: artist.track_discography
                              ? 'Unfollow Artist'
                              : 'Follow Artist',
                            icon: 'favorite',
                            onSelect: () =>
                              patchArtistMut.mutate({
                                id: artist.id,
                                name: artist.display_name,
                                track_discography: !artist.track_discography,
                              }),
                          },
                          { type: 'separator' },
                          {
                            label: 'Copy Artist Name',
                            icon: 'content_copy',
                            onSelect: () =>
                              void pdCopyTextWithToast(artist.display_name, 'Copied artist name'),
                          },
                        ],
                        artist.display_name,
                      )
                    }
                    className="group flex min-h-[58px] cursor-pointer items-center gap-3.5 px-4 py-2 transition-colors hover:bg-[var(--pd-surface-3)]/50"
                  >
                    <div className="h-10 w-10 shrink-0 overflow-hidden rounded-full bg-[var(--pd-surface-3)]">
                      <PdCoverImage
                        src={mediaUrl(`/api/v1/artwork/artist/${artist.id}?size=320`)}
                        fallbackSrc={artist.image_url}
                        alt={artist.display_name}
                        radius="pill"
                        fallbackIconName="person"
                        className="h-full w-full object-cover"
                      />
                    </div>

                    <div className="min-w-0 flex-1">
                      <p className="pd-body-md truncate font-medium text-[var(--pd-ink-1)]">
                        {artist.display_name}
                      </p>
                      <p className="pd-caption pd-tabular truncate text-[var(--pd-ink-2)]">
                        {artist.album_count} {artist.album_count === 1 ? 'album' : 'albums'}
                      </p>
                    </div>

                    <div className="flex shrink-0 items-center gap-3">
                      {artist.track_discography ? (
                        <Badge tone="accent" icon="favorite">
                          Following
                        </Badge>
                      ) : artist.is_local_only ? (
                        <Badge tone="neutral" icon="visibility_off">
                          Ignored
                        </Badge>
                      ) : null}

                      <span className="pd-caption pd-tabular min-w-[76px] shrink-0 text-right text-[var(--pd-ink-3)]">
                        {artist.track_count} {artist.track_count === 1 ? 'track' : 'tracks'}
                      </span>

                      <Icon
                        name="chevron_right"
                        size={20}
                        className="shrink-0 text-[var(--pd-ink-3)] transition-transform duration-150 group-hover:translate-x-0.5 group-hover:text-[var(--pd-ink-1)]"
                      />
                    </div>
                  </div>
                ))}
              </div>
            </Card>
          ) : (
            <div className={`grid gap-4 ${gridClass}`}>
              {filteredArtists.map((artist) => (
                <button
                  key={artist.id}
                  type="button"
                  onClick={() => onOpenLocalArtist(artist.id)}
                  onContextMenu={(e) =>
                    pdOpenCrateContextMenu(
                      e,
                      [
                        {
                          label: 'Open Artist',
                          icon: 'person',
                          onSelect: () => onOpenLocalArtist(artist.id),
                        },
                        {
                          label: artist.track_discography
                            ? 'Unfollow Artist'
                            : 'Follow Artist',
                          icon: 'favorite',
                          onSelect: () =>
                            patchArtistMut.mutate({
                              id: artist.id,
                              name: artist.display_name,
                              track_discography: !artist.track_discography,
                            }),
                        },
                        { type: 'separator' },
                        {
                          label: 'Copy Artist Name',
                          icon: 'content_copy',
                          onSelect: () =>
                            void pdCopyTextWithToast(artist.display_name, 'Copied artist name'),
                        },
                      ],
                      artist.display_name,
                    )
                  }
                  style={{ borderRadius: 'var(--r-xl)' }}
                  className="pd-press group flex flex-col p-2 text-left transition-colors hover:bg-[var(--pd-surface-2)]"
                >
                  <div className="relative aspect-square w-full overflow-hidden rounded-full bg-[var(--pd-surface-2)]">
                    <PdCoverImage
                      src={mediaUrl(`/api/v1/artwork/artist/${artist.id}?size=320`)}
                      fallbackSrc={artist.image_url}
                      alt={artist.display_name}
                      radius="pill"
                      fallbackIconName="person"
                      className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
                    />
                  </div>
                  <div className="mt-2.5 flex min-w-0 items-center gap-1.5">
                    <p className="pd-body-md min-w-0 truncate font-medium leading-[1.25] text-[var(--pd-ink-1)]">
                      {artist.display_name}
                    </p>
                    {artist.track_discography && (
                      <span
                        data-pd-tooltip="Following"
                        aria-label="Following"
                        className="inline-flex h-[14px] w-[14px] shrink-0 translate-y-[0.5px] items-center justify-center leading-none"
                      >
                        <Icon
                          name="favorite"
                          size={14}
                          filled
                          className="leading-none text-[var(--pd-accent)]"
                        />
                      </span>
                    )}
                    {artist.is_local_only && (
                      <span
                        data-pd-tooltip="Hidden from Wanted"
                        aria-label="Hidden from Wanted"
                        className="inline-flex h-[14px] w-[14px] shrink-0 translate-y-[0.5px] items-center justify-center leading-none"
                      >
                        <Icon
                          name="visibility_off"
                          size={14}
                          className="leading-none text-[var(--pd-ink-3)]"
                        />
                      </span>
                    )}
                  </div>
                  <p className="pd-caption pd-tabular truncate text-[var(--pd-ink-2)]">
                    {artist.album_count} {artist.album_count === 1 ? 'album' : 'albums'} ·{' '}
                    {artist.track_count} tracks
                  </p>
                </button>
              ))}
            </div>
          )}
          </div>
        </div>
      )}

      {/* TAB 2: WANTED QUEUE */}
      {subTab === 'wanted' && (
        <div className="space-y-5">
          {missingLoading ? (
            <div className="space-y-3">
              <Skeleton className="h-24 w-full" radius="xl" />
              <Skeleton className="h-24 w-full" radius="xl" />
            </div>
          ) : missingGroups.length === 0 ? (
            <Card radius="xl" padding="lg">
              <EmptyState
                icon="auto_awesome"
                title="Zero missing tracks detected"
                description="Your followed artists and paired albums are complete. Run a fresh scan anytime to check for new drops."
                action={
                  <Button
                    size="md"
                    variant="secondary"
                    icon="sensors"
                    loading={scanMissingMut.isPending}
                    onClick={() => scanMissingMut.mutate()}
                  >
                    Scan Missing Now
                  </Button>
                }
              />
            </Card>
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

                const isCollapsed = Boolean(collapsedWanted[group.catalog_album_id]);
                const toggleCollapse = () =>
                  setCollapsedWanted((prev) => ({
                    ...prev,
                    [group.catalog_album_id]: !prev[group.catalog_album_id],
                  }));
                const openWantedAlbum = () => {
                  if (group.local_album_id) {
                    onOpenLocalAlbum(group.local_album_id);
                  } else if (onOpenCatalogAlbum) {
                    onOpenCatalogAlbum('deezer', group.catalog_album_id, group.local_album_id);
                  }
                };
                const matchedLocalArtist = artists.find(
                  (ar) =>
                    ar.display_name.trim().toLowerCase() ===
                    group.artist_name.trim().toLowerCase(),
                );
                const grabGroupMissing = () => {
                  const targets = checkedGroup.length ? checkedGroup : group.tracks;
                  enqueueMut.mutate({
                    items: targets.map((t) => toMissingInput(t)),
                    albumKey: albKey,
                    toastTitle: `Hunting ${targets.length}-track pack`,
                    toastSubtitle: `${group.artist_name} · ${group.album_title}`,
                  });
                };

                return (
                  <Card
                    key={group.catalog_album_id}
                    radius="xl"
                    padding="none"
                    className="overflow-hidden"
                  >
                    <div
                      onContextMenu={(e) =>
                        pdOpenCrateContextMenu(
                          e,
                          [
                            {
                              label: 'Open Album',
                              icon: 'album',
                              onSelect: openWantedAlbum,
                            },
                            ...(matchedLocalArtist
                              ? [
                                  {
                                    label: 'Open Artist',
                                    icon: 'person',
                                    onSelect: () => onOpenLocalArtist(matchedLocalArtist.id),
                                  },
                                ]
                              : []),
                            {
                              label: `Grab Missing (${checkedGroup.length || group.tracks.length})`,
                              icon: 'download',
                              onSelect: grabGroupMissing,
                            },
                            { type: 'separator' },
                            {
                              label: 'Copy Album Title',
                              icon: 'content_copy',
                              onSelect: () =>
                                void pdCopyTextWithToast(
                                  `${group.artist_name} — ${group.album_title}`,
                                  'Copied album title',
                                ),
                            },
                          ],
                          group.album_title,
                        )
                      }
                      className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5"
                    >
                      <div className="flex min-w-0 flex-1 items-center gap-3">
                        <Checkbox
                          checked={allChecked}
                          indeterminate={!allChecked && checkedGroup.length > 0}
                          aria-label={`Select all missing tracks in ${group.album_title}`}
                          onChange={(next) => toggleGroup(group.tracks, next)}
                        />
                        <button
                          type="button"
                          onClick={openWantedAlbum}
                          data-pd-tooltip={`Open ${group.album_title}`}
                          className="group/wanted flex min-w-0 items-center gap-3 text-left cursor-pointer"
                        >
                          <PdCoverImage
                            src={group.cover_url}
                            alt={group.album_title}
                            radius="sm"
                            className="h-11 w-11 shrink-0 transition-transform duration-200 group-hover/wanted:scale-[1.03]"
                          />
                          <div className="min-w-0">
                            <p className="pd-body-md truncate font-semibold text-[var(--pd-ink-1)] group-hover/wanted:underline">
                              {group.album_title}
                            </p>
                            <p className="pd-caption pd-tabular truncate text-[var(--pd-ink-2)]">
                              {group.artist_name} · {formatReleaseType(group.release_type)} ·{' '}
                              {group.owned_count}/{group.total_count} owned
                            </p>
                          </div>
                        </button>
                        <button
                          type="button"
                          aria-expanded={!isCollapsed}
                          aria-label={isCollapsed ? 'Expand album tracks' : 'Collapse album tracks'}
                          onClick={toggleCollapse}
                          className="h-9 min-w-[24px] flex-1 cursor-pointer"
                        />
                      </div>
                      <div className="flex shrink-0 items-center gap-2">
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
                            onGrabMissing={grabGroupMissing}
                          />
                        </div>
                        <button
                          type="button"
                          aria-expanded={!isCollapsed}
                          aria-label={isCollapsed ? 'Expand album tracks' : 'Collapse album tracks'}
                          data-pd-tooltip={isCollapsed ? 'Expand tracks' : 'Collapse tracks'}
                          onClick={toggleCollapse}
                          style={{
                            width: 'var(--pd-h-sm)',
                            height: 'var(--pd-h-sm)',
                            borderRadius: 'var(--r-pill)',
                          }}
                          className="pd-press inline-flex shrink-0 cursor-pointer items-center justify-center text-[var(--pd-ink-2)] transition-colors hover:bg-[var(--pd-surface-3)] hover:text-[var(--pd-ink-1)]"
                        >
                          <Icon
                            name="expand_more"
                            size={18}
                            className={`transition-transform duration-200 ${
                              isCollapsed ? '-rotate-90' : 'rotate-0'
                            }`}
                          />
                        </button>
                      </div>
                    </div>

                    <div
                      style={{
                        transition: 'grid-template-rows var(--pd-dur-decel) var(--pd-ease-decel)',
                      }}
                      className={`grid ${isCollapsed ? 'grid-rows-[0fr]' : 'grid-rows-[1fr]'}`}
                    >
                      <div className="overflow-hidden">
                        <div
                          style={{ borderTop: '1px solid var(--pd-hairline)' }}
                          className="divide-y divide-[var(--pd-hairline)]"
                        >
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
                                className="flex min-h-[48px] items-center gap-3 px-5 py-2 transition-colors hover:bg-[var(--pd-surface-3)]/50"
                              >
                                <Checkbox
                                  checked={checked}
                                  aria-label={`Select ${tr.title}`}
                                  onChange={(next) =>
                                    setSelectedMissing((p) => ({
                                      ...p,
                                      [tr.catalog_track_id]: next,
                                    }))
                                  }
                                />
                                <span className="pd-caption pd-tabular w-11 shrink-0 text-center text-[var(--pd-ink-3)]">
                                  {tr.track_number}
                                </span>
                                <span className="pd-body-md min-w-0 flex-1 truncate font-medium text-[var(--pd-ink-1)]">
                                  {tr.title}
                                </span>
                                <span className="pd-caption pd-tabular w-12 shrink-0 text-right text-[var(--pd-ink-3)]">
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
                    </div>
                  </Card>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* TAB 3: MASTERING LAB */}
      {subTab === 'lab' && (
        <div className="space-y-6">
          {auditLoading || !auditData ? (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <Skeleton className="h-24 w-full" radius="xl" />
              <Skeleton className="h-24 w-full" radius="xl" />
              <Skeleton className="h-24 w-full" radius="xl" />
              <Skeleton className="h-24 w-full" radius="xl" />
            </div>
          ) : (
            <>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                {(
                  [
                    {
                      label: '24-Bit Hi-Res Masters',
                      count: auditData.verified_hires_count,
                      color: 'var(--pd-hires)',
                      target: 'all' as MasteringFilter,
                      active: effectiveLabFilter === 'all',
                      tip: 'Show all audited items',
                    },
                    {
                      label: 'Verified 16-Bit CD',
                      count: auditData.verified_cd_count,
                      color: 'var(--pd-ok)',
                      target: 'all' as MasteringFilter,
                      active: effectiveLabFilter === 'all',
                      tip: 'Show all audited items',
                    },
                    {
                      label: 'Upgradeable Lossy',
                      count: lossyTracks.length,
                      color: 'var(--pd-warn)',
                      target: 'lossy' as MasteringFilter,
                      active: effectiveLabFilter === 'lossy',
                      tip: 'Filter to Lossy Upgrades',
                    },
                    {
                      label: 'Suspect / Upsampled',
                      count: auditData.suspect_tracks.length,
                      color: 'var(--pd-err)',
                      target: 'suspect' as MasteringFilter,
                      active: effectiveLabFilter === 'suspect',
                      tip: 'Filter to Suspect files',
                    },
                  ] as const
                ).map((kpi) => (
                  <button
                    key={kpi.label}
                    type="button"
                    onClick={() => setLabFilter(kpi.target)}
                    data-pd-tooltip={kpi.tip}
                    style={{
                      borderRadius: 'var(--r-xl)',
                      backgroundColor: 'var(--pd-surface-2)',
                      boxShadow: kpi.active
                        ? `inset 0 0 0 1.5px ${kpi.color}`
                        : 'inset 0 0 0 1px var(--pd-hairline)',
                    }}
                    className="pd-press flex min-h-[96px] cursor-pointer flex-col justify-between p-4 text-left transition-colors hover:bg-[var(--pd-surface-3)]/70"
                  >
                    <p className="pd-caption leading-snug text-[var(--pd-ink-2)]">{kpi.label}</p>
                    <p
                      style={{ color: kpi.color }}
                      className="pd-display-md pd-tabular mt-2"
                    >
                      {kpi.count.toLocaleString()}
                    </p>
                  </button>
                ))}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3">
                <Segmented<MasteringFilter>
                  size="md"
                  value={effectiveLabFilter}
                  onChange={setLabFilter}
                  aria-label="Filter mastering list"
                  options={[
                    { value: 'suspect', label: 'Suspect', badge: auditData.suspect_tracks.length },
                    { value: 'lossy', label: 'Lossy Upgrades', badge: lossyTracks.length },
                    {
                      value: 'all',
                      label: 'All',
                      badge: auditData.suspect_tracks.length + lossyTracks.length,
                    },
                  ]}
                />

                {lossyTracks.length > 0 && effectiveLabFilter !== 'suspect' && (
                  <Button
                    size="md"
                    variant="secondary"
                    icon="upgrade"
                    loading={enqueueMut.isPending}
                    onClick={() =>
                      enqueueMut.mutate({
                        items: lossyTracks.map((tr) => toUpgradeInput(tr)),
                        toastTitle: `Queued ${lossyTracks.length} lossless upgrades`,
                        toastSubtitle: 'Hunting verified lossless replacements via Soulseek',
                      })
                    }
                  >
                    Hunt Lossless Upgrades ({lossyTracks.length})
                  </Button>
                )}
              </div>

              <div key={effectiveLabFilter} className="pd-view-enter space-y-6">
              {(effectiveLabFilter === 'suspect' || effectiveLabFilter === 'all') && (
                <section className="space-y-3">
                  {effectiveLabFilter === 'all' && (
                    <h2 className="pd-heading-sm pd-tabular text-[var(--pd-ink-1)]">
                      Suspect / Transcoded Files ({auditData.suspect_tracks.length})
                    </h2>
                  )}
                  {auditData.suspect_tracks.length === 0 ? (
                    <Card radius="xl" padding="lg">
                      <EmptyState
                        icon="verified"
                        title="No suspect files flagged"
                        description="Every audited lossless track passed spectral verification."
                      />
                    </Card>
                  ) : (
                    <Card radius="xl" padding="none" className="overflow-hidden">
                      <div className="divide-y divide-[var(--pd-hairline)]">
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
                          const specSuffix =
                            studioTelemetry && tr.bit_depth && tr.sample_rate
                              ? ` · ${tr.bit_depth}/${(tr.sample_rate / 1000).toFixed(1)}`
                              : '';

                          return (
                            <div
                              key={tr.id}
                              className="flex min-h-[60px] flex-wrap items-center gap-3 px-5 py-2.5 transition-colors hover:bg-[var(--pd-surface-3)]/50"
                            >
                              <button
                                type="button"
                                onClick={() => onOpenLocalAlbum(tr.album_id)}
                                data-pd-tooltip={`Open ${tr.album_title}`}
                                className="pd-press h-9 w-9 shrink-0 cursor-pointer overflow-hidden rounded-[var(--r-sm)] bg-[var(--pd-surface-3)]"
                              >
                                <PdCoverImage
                                  src={mediaUrl(`/api/v1/artwork/album/${tr.album_id}?size=160`)}
                                  alt={tr.album_title}
                                  radius="sm"
                                  className="h-9 w-9 object-cover"
                                />
                              </button>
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
                                data-pd-tooltip="Open Mastering Certificate"
                                className="min-w-[180px] flex-1 cursor-pointer text-left"
                              >
                                <p className="pd-body-md truncate font-medium text-[var(--pd-ink-1)] hover:underline">
                                  {tr.title}
                                </p>
                                <p className="pd-caption mt-0.5 truncate text-[var(--pd-ink-2)]">
                                  {tr.artist_name} · {tr.album_title}
                                </p>
                              </button>
                              <div className="flex shrink-0 items-center justify-end gap-2">
                                <Badge tone="warn" icon="warning">
                                  Suspect{specSuffix}
                                </Badge>
                                <IconButton
                                  size="sm"
                                  variant="secondary"
                                  icon="graphic_eq"
                                  label="Mastering Certificate"
                                  onClick={() =>
                                    openForLocalTrack({
                                      localTrackId: tr.id,
                                      title: tr.title,
                                      artist: tr.artist_name,
                                      album: tr.album_title,
                                      existingAuditJson: tr.audit_json,
                                    })
                                  }
                                />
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
                            </div>
                          );
                        })}
                      </div>
                    </Card>
                  )}
                </section>
              )}

              {(effectiveLabFilter === 'lossy' || effectiveLabFilter === 'all') && (
                <section className="space-y-3">
                  {effectiveLabFilter === 'all' && (
                    <h2 className="pd-heading-sm pd-tabular text-[var(--pd-ink-1)]">
                      Lossy Upgrade Hunt ({lossyTracks.length})
                    </h2>
                  )}

                  {lossyTracks.length === 0 ? (
                    <Card radius="xl" padding="lg">
                      <EmptyState
                        icon="verified"
                        title="All checked tracks are lossless"
                        description="No MP3, AAC, or OGG files waiting for a lossless upgrade."
                      />
                    </Card>
                  ) : (
                    <Card radius="xl" padding="none" className="overflow-hidden">
                      <div className="divide-y divide-[var(--pd-hairline)]">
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
                          const codecLabel = studioTelemetry
                            ? `${tr.codec?.toUpperCase() || 'Lossy'}${
                                tr.bitrate_kbps ? ` ${tr.bitrate_kbps}k` : ''
                              }`
                            : null;

                          return (
                            <div
                              key={tr.id}
                              className="flex min-h-[60px] flex-wrap items-center gap-3 px-5 py-2.5 transition-colors hover:bg-[var(--pd-surface-3)]/50"
                            >
                              <button
                                type="button"
                                onClick={() => onOpenLocalAlbum(tr.album_id)}
                                data-pd-tooltip={`Open ${tr.album_title}`}
                                className="pd-press h-9 w-9 shrink-0 cursor-pointer overflow-hidden rounded-[var(--r-sm)] bg-[var(--pd-surface-3)]"
                              >
                                <PdCoverImage
                                  src={mediaUrl(`/api/v1/artwork/album/${tr.album_id}?size=160`)}
                                  alt={tr.album_title}
                                  radius="sm"
                                  className="h-9 w-9 object-cover"
                                />
                              </button>
                              <button
                                type="button"
                                onClick={() => onOpenLocalAlbum(tr.album_id)}
                                data-pd-tooltip={`Open ${tr.album_title}`}
                                className="min-w-[180px] flex-1 cursor-pointer text-left"
                              >
                                <p className="pd-body-md truncate font-medium text-[var(--pd-ink-1)] hover:underline">
                                  {tr.title}
                                </p>
                                <p className="pd-caption mt-0.5 truncate text-[var(--pd-ink-2)]">
                                  {tr.artist_name} · {tr.album_title}
                                </p>
                              </button>
                              <div className="flex shrink-0 items-center justify-end gap-2">
                                {codecLabel && <Badge tone="warn">{codecLabel}</Badge>}
                                <IconButton
                                  size="sm"
                                  variant="secondary"
                                  icon="graphic_eq"
                                  label="Mastering Certificate"
                                  onClick={() =>
                                    openForLocalTrack({
                                      localTrackId: tr.id,
                                      title: tr.title,
                                      artist: tr.artist_name,
                                      album: tr.album_title,
                                      existingAuditJson: tr.audit_json,
                                    })
                                  }
                                />
                                <InlineTrackAction
                                  job={job}
                                  optimisticQueued={!!optimisticKeys[tKey]}
                                  idleLabel="Upgrade"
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
                            </div>
                          );
                        })}
                      </div>
                    </Card>
                  )}
                </section>
              )}
              </div>
            </>
          )}
        </div>
      )}

      <ConfirmModal
        open={confirmApproveSuspectOpen}
        onClose={() => setConfirmApproveSuspectOpen(false)}
        onConfirm={() => {
          setConfirmApproveSuspectOpen(false);
          approveAllSuspectMut.mutate();
        }}
        title={`Approve ${suspectJobCount} suspect ${suspectJobCount === 1 ? 'file' : 'files'}?`}
        description="These downloads failed spectral verification and may be upsampled or transcoded. Importing them anyway will add them to your library."
        confirmLabel={`Import ${suspectJobCount} anyway`}
        loading={approveAllSuspectMut.isPending}
      />
    </div>
  );
}
