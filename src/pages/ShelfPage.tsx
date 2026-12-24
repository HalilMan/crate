import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../api/client';
import { isNativeMobile, mediaUrl } from '../state/connection';
import type { LocalTrack, MissingTrackItem } from '../api/types';
import { InlineAlbumAction, InlineTrackAction } from '../components/InlineDownloadControl';
import { useCertificateModalStore } from '../components/MasteringCertificateModal';
import { usePlayerStore } from '../components/MiniPlayerBar';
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
import {
  Badge,
  Button,
  Card,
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
  const { defaultShelfView, cardSize, studioTelemetry } = useUiPrefsStore();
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
          <h1 className="pd-display-md text-[var(--pd-ink-1)]">Library</h1>
          <p className="pd-body-sm mt-0.5 text-[var(--pd-ink-2)]">
            Your local collection, wanted releases, and mastering lab.
          </p>
        </div>

        <Segmented<'collection' | 'wanted' | 'lab'>
          size="md"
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
              label: 'Wanted',
              badge: missingData?.total_missing_tracks ?? 0,
            },
            { value: 'lab', label: 'Mastering' },
          ]}
        />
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

            <div className="min-w-[160px] flex-1">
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

            <Button
              size="md"
              variant="secondary"
              icon="refresh"
              loading={scanning || scanLibMut.isPending}
              onClick={() => scanLibMut.mutate()}
            >
              {scanning ? `Scanning (${scanProgress?.scanned ?? 0})` : 'Rescan'}
            </Button>
          </div>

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
                      style={{ borderRadius: 'var(--r-lg)' }}
                      className="pd-press group flex flex-col p-2.5 text-left transition-colors hover:bg-[var(--pd-surface-2)]"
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
                        {/* 3-Layer Progressive Disclosure: Layer 1 calm, Layer 3 Studio Telemetry */}
                        {missingCount > 0 ? (
                          <span className="absolute bottom-2 right-2">
                            <Badge tone="accent">{missingCount} missing</Badge>
                          </span>
                        ) : isLossy ? (
                          <span className="absolute bottom-2 right-2">
                            <Badge tone="warn">Upgrade</Badge>
                          </span>
                        ) : studioTelemetry && alb.quality_summary ? (
                          <span className="absolute bottom-2 right-2">
                            <Badge tone={alb.hires_count > 0 ? 'hires' : 'ok'}>
                              {alb.quality_summary}
                            </Badge>
                          </span>
                        ) : null}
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
            />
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
                  style={{ borderRadius: 'var(--r-lg)' }}
                  className="pd-press group flex flex-col p-2.5 text-left transition-colors hover:bg-[var(--pd-surface-2)]"
                >
                  <div
                    style={{ borderRadius: 'var(--r-md)' }}
                    className="relative aspect-square w-full overflow-hidden bg-[var(--pd-surface-2)]"
                  >
                    <PdCoverImage
                      src={mediaUrl(`/api/v1/artwork/artist/${artist.id}?size=320`)}
                      fallbackSrc={artist.image_url}
                      alt={artist.display_name}
                      radius="md"
                      fallbackIconName="person"
                      className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
                    />
                    {artist.is_local_only && (
                      <span className="absolute left-2 top-2">
                        <Badge tone="neutral" icon="visibility_off">
                          Ignored
                        </Badge>
                      </span>
                    )}
                    {artist.track_discography && (
                      <span className="absolute right-2 top-2">
                        <Badge tone="accent" icon="favorite">
                          Following
                        </Badge>
                      </span>
                    )}
                  </div>
                  <p className="pd-body-md mt-2.5 truncate font-medium text-[var(--pd-ink-1)]">
                    {artist.display_name}
                  </p>
                  <p className="pd-caption pd-tabular truncate text-[var(--pd-ink-2)]">
                    {artist.album_count} {artist.album_count === 1 ? 'album' : 'albums'} ·{' '}
                    {artist.track_count} tracks
                  </p>
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {/* TAB 2: WANTED QUEUE */}
      {subTab === 'wanted' && (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="pd-body-sm text-[var(--pd-ink-2)]">
              Incomplete albums &amp; followed-artist releases cross-referenced with Noctis album pairing.
            </p>
            <div className="flex flex-wrap items-center gap-2">
              {suspectJobCount > 0 && (
                <Button
                  size="md"
                  variant="secondary"
                  icon="check_circle"
                  loading={approveAllSuspectMut.isPending}
                  onClick={() => approveAllSuspectMut.mutate()}
                >
                  Approve Suspect ({suspectJobCount})
                </Button>
              )}
              <Button
                size="md"
                variant="secondary"
                icon="sensors"
                loading={scanMissingMut.isPending}
                onClick={() => scanMissingMut.mutate()}
              >
                Scan Missing Now
              </Button>
              <Button
                size="md"
                variant="ghost"
                icon={diagCopied ? 'check' : 'content_paste'}
                loading={diagMut.isPending}
                onClick={() => diagMut.mutate()}
              >
                {diagCopied ? 'Copied Diagnostics' : 'Copy Diagnostics'}
              </Button>
              {checkedMissingTracks.length > 0 && (
                <Button
                  size="md"
                  variant="primary"
                  icon="download"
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
              )}
            </div>
          </div>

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

                return (
                  <Card
                    key={group.catalog_album_id}
                    radius="xl"
                    padding="none"
                    className="overflow-hidden"
                  >
                    <div
                      style={{ borderBottom: '1px solid var(--pd-hairline)' }}
                      className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5"
                    >
                      <div className="flex min-w-0 items-center gap-3">
                        <button
                          type="button"
                          role="checkbox"
                          aria-checked={allChecked}
                          aria-label={`Select all missing tracks in ${group.album_title}`}
                          onClick={() => toggleGroup(group.tracks, !allChecked)}
                          style={{ height: 'var(--pd-h-sm)', width: 'var(--pd-h-sm)' }}
                          className="pd-press flex shrink-0 items-center justify-center rounded-lg cursor-pointer hover:bg-[var(--pd-surface-3)]"
                        >
                          <span
                            style={{
                              backgroundColor: allChecked
                                ? 'var(--pd-accent)'
                                : 'var(--pd-surface-3)',
                              borderColor: allChecked
                                ? 'var(--pd-accent)'
                                : 'var(--pd-hairline-strong)',
                              color: 'var(--pd-accent-ink)',
                            }}
                            className="flex h-[18px] w-[18px] items-center justify-center rounded-[5px] border transition-colors"
                          >
                            {allChecked && <Icon name="check" size={14} filled />}
                          </span>
                        </button>
                        <PdCoverImage
                          src={group.cover_url}
                          alt={group.album_title}
                          radius="sm"
                          className="h-11 w-11 shrink-0"
                        />
                        <div className="min-w-0">
                          <p className="pd-body-md truncate font-semibold text-[var(--pd-ink-1)]">
                            {group.album_title}
                          </p>
                          <p className="pd-caption pd-tabular truncate text-[var(--pd-ink-2)]">
                            {group.artist_name} ·{' '}
                            {group.release_type.charAt(0).toUpperCase() +
                              group.release_type.slice(1).toLowerCase()}{' '}
                            · {group.owned_count}/{group.total_count} owned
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

                    <div className="divide-y divide-[var(--pd-hairline)]">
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
                            className="flex min-h-[48px] items-center gap-2.5 px-5 py-2 transition-colors hover:bg-[var(--pd-surface-3)]/50"
                          >
                            <button
                              type="button"
                              role="checkbox"
                              aria-checked={checked}
                              aria-label={`Select ${tr.title}`}
                              onClick={() =>
                                setSelectedMissing((p) => ({
                                  ...p,
                                  [tr.catalog_track_id]: !checked,
                                }))
                              }
                              style={{ height: 'var(--pd-h-sm)', width: 'var(--pd-h-sm)' }}
                              className="pd-press flex shrink-0 items-center justify-center rounded-lg cursor-pointer hover:bg-[var(--pd-surface-3)]"
                            >
                              <span
                                style={{
                                  backgroundColor: checked
                                    ? 'var(--pd-accent)'
                                    : 'var(--pd-surface-3)',
                                  borderColor: checked
                                    ? 'var(--pd-accent)'
                                    : 'var(--pd-hairline-strong)',
                                  color: 'var(--pd-accent-ink)',
                                }}
                                className="flex h-[18px] w-[18px] items-center justify-center rounded-[5px] border transition-colors"
                              >
                                {checked && <Icon name="check" size={14} filled />}
                              </span>
                            </button>
                            <span className="pd-caption pd-tabular w-7 shrink-0 text-right text-[var(--pd-ink-3)]">
                              {tr.track_number}
                            </span>
                            {tr.preview_url && (
                              <IconButton
                                size="sm"
                                variant="secondary"
                                pill
                                icon="play_arrow"
                                filled
                                label="Play 30s preview"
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
                              />
                            )}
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
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="pd-body-sm text-[var(--pd-ink-2)]">
              Read-only FFT spectral &amp; 24-bit LSB integrity inspection. Replaced lossy or fake files move safely to{' '}
              <code className="selectable text-[var(--pd-ink-1)]">.trash</code>.
            </p>
            <Button
              size="md"
              variant="primary"
              icon="graphic_eq"
              loading={batchAuditMut.isPending}
              onClick={() => batchAuditMut.mutate()}
            >
              Audit 30 Unverified FLACs
            </Button>
          </div>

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
                <Card radius="xl" padding="md">
                  <p className="pd-caption text-[var(--pd-ink-2)]">24-Bit Hi-Res Masters</p>
                  <p className="pd-display-md pd-tabular mt-1 text-[var(--pd-hires)]">
                    {auditData.verified_hires_count}
                  </p>
                </Card>
                <Card radius="xl" padding="md">
                  <p className="pd-caption text-[var(--pd-ink-2)]">Verified 16-Bit CD</p>
                  <p className="pd-display-md pd-tabular mt-1 text-[var(--pd-ok)]">
                    {auditData.verified_cd_count}
                  </p>
                </Card>
                <Card radius="xl" padding="md">
                  <p className="pd-caption text-[var(--pd-ink-2)]">Upgradeable Lossy</p>
                  <p className="pd-display-md pd-tabular mt-1 text-[var(--pd-warn)]">
                    {lossyTracks.length}
                  </p>
                </Card>
                <Card radius="xl" padding="md">
                  <p className="pd-caption text-[var(--pd-ink-2)]">Suspect / Upsampled</p>
                  <p className="pd-display-md pd-tabular mt-1 text-[var(--pd-err)]">
                    {auditData.suspect_tracks.length}
                  </p>
                </Card>
              </div>

              {auditData.suspect_tracks.length > 0 && (
                <section className="space-y-3">
                  <h2 className="pd-heading-sm pd-tabular text-[var(--pd-ink-1)]">
                    Suspect / Transcoded Files ({auditData.suspect_tracks.length})
                  </h2>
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
                            className="flex min-h-[56px] flex-wrap items-center gap-3 px-5 py-2.5 transition-colors hover:bg-[var(--pd-surface-3)]/50"
                          >
                            <div className="min-w-[180px] flex-1">
                              <div className="flex flex-wrap items-center gap-2">
                                <p className="pd-body-md truncate font-medium text-[var(--pd-ink-1)]">
                                  {tr.title}
                                </p>
                                <Badge tone="warn" icon="warning">
                                  Suspect{specSuffix}
                                </Badge>
                              </div>
                              <p className="pd-caption truncate text-[var(--pd-ink-2)]">
                                {tr.artist_name} · {tr.album_title}
                              </p>
                            </div>
                            <div className="flex shrink-0 items-center gap-2">
                              <Button
                                size="sm"
                                variant="secondary"
                                icon="graphic_eq"
                                onClick={() =>
                                  openForLocalTrack({
                                    localTrackId: tr.id,
                                    title: tr.title,
                                    artist: tr.artist_name,
                                    album: tr.album_title,
                                    existingAuditJson: tr.audit_json,
                                  })
                                }
                              >
                                Certificate
                              </Button>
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
                </section>
              )}

              <section className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <h2 className="pd-heading-sm pd-tabular text-[var(--pd-ink-1)]">
                    Lossy Upgrade Hunt ({lossyTracks.length})
                  </h2>
                  {lossyTracks.length > 0 && (
                    <Button
                      size="sm"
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
                    <div className="max-h-[440px] divide-y divide-[var(--pd-hairline)] overflow-y-auto">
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
                          : 'Upgrade';

                        return (
                          <div
                            key={tr.id}
                            className="flex min-h-[56px] flex-wrap items-center gap-3 px-5 py-2.5 transition-colors hover:bg-[var(--pd-surface-3)]/50"
                          >
                            <div className="min-w-[180px] flex-1">
                              <div className="flex flex-wrap items-center gap-2">
                                <p className="pd-body-md truncate font-medium text-[var(--pd-ink-1)]">
                                  {tr.title}
                                </p>
                                <Badge tone="warn">{codecLabel}</Badge>
                              </div>
                              <p className="pd-caption truncate text-[var(--pd-ink-2)]">
                                {tr.artist_name} · {tr.album_title}
                              </p>
                            </div>
                            <div className="flex shrink-0 items-center gap-2">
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
            </>
          )}
        </div>
      )}
    </div>
  );
}
