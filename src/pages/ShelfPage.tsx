import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Activity,
  ArrowUpCircle,
  Bell,
  Check,
  CheckCircle2,
  CheckSquare,
  ClipboardCopy,
  Disc3,
  Download,
  EyeOff,
  Loader2,
  Play,
  Radar,
  RefreshCw,
  Search,
  Square,
} from 'lucide-react';
import { api } from '../api/client';
import { mediaUrl } from '../state/connection';
import type { LocalTrack, MissingTrackItem } from '../api/types';
import { MasteringOscIcon } from '../components/icons/CrateIcons';
import { InlineAlbumAction, InlineTrackAction } from '../components/InlineDownloadControl';
import { useCertificateModalStore } from '../components/MasteringCertificateModal';
import { usePlayerStore } from '../components/MiniPlayerBar';
import { QualityBadge } from '../components/QualityBadge';
import { SegmentedControl } from '../components/SegmentedControl';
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
  onChangeSubTab,
  onOpenLocalAlbum,
  onOpenLocalArtist,
}: {
  subTab: 'collection' | 'wanted' | 'lab';
  onChangeSubTab: (t: 'collection' | 'wanted' | 'lab') => void;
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

  const [collectionView, setCollectionView] = useState<ShelfViewMode>(defaultShelfView);
  const [albumSort, setAlbumSort] = useState<AlbumSortMode>('recent');
  const [searchText, setSearchText] = useState('');
  const [collectionScope, setCollectionScope] = useState<CollectionFilter>('all');

  const [selectedMissing, setSelectedMissing] = useState<Record<string, boolean>>({});
  const [diagCopied, setDiagCopied] = useState(false);

  useEffect(() => {
    setCollectionView(defaultShelfView);
  }, [defaultShelfView]);

  const { data: stats } = useQuery({
    queryKey: ['library', 'stats'],
    queryFn: api.getLibraryStats,
  });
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
          <h1 className="text-[24px] font-semibold tracking-[-0.025em] text-[#f3efe6]">Shelf</h1>
          <p className="text-[13px] text-[#a8a095]">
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
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-3">
              <SegmentedControl<ShelfViewMode>
                size="sm"
                value={collectionView}
                onChange={setCollectionView}
                options={[
                  { value: 'albums', label: 'Albums', badge: albums.length },
                  { value: 'artists', label: 'Artists', badge: artists.length },
                ]}
              />

              {collectionView === 'albums' && (
                <select
                  value={albumSort}
                  onChange={(e) => setAlbumSort(e.target.value as AlbumSortMode)}
                  className="rounded-xl border border-[#f3efe6]/[0.08] bg-[#151412] px-3 py-1.5 font-mono-spec text-[12px] text-[#f3efe6] focus:border-[#e8482c]/50 focus:outline-none"
                  aria-label="Sort albums"
                >
                  <option value="recent">Sort: Recently Added</option>
                  <option value="alpha">Sort: A–Z</option>
                  <option value="year">Sort: Release Year</option>
                  <option value="incomplete">Sort: Incomplete First</option>
                </select>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => scanLibMut.mutate()}
                disabled={scanning || scanLibMut.isPending}
                className="crate-press inline-flex items-center gap-2 rounded-xl border border-[#f3efe6]/[0.08] bg-[#151412] px-3.5 py-1.5 font-mono-spec text-[12px] uppercase text-[#f3efe6] hover:bg-[#1b1917] disabled:opacity-50"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${scanning ? 'animate-spin text-[#e8482c]' : ''}`} />
                {scanning ? `Scanning (${scanProgress?.scanned ?? 0})` : 'Rescan Disk'}
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {(
              [
                ['all', 'All'],
                ['incomplete', 'Incomplete'],
                ['following', 'Following'],
                ['upgradeable', 'Upgradeable MP3'],
                ['ignored', 'Ignored in Missing'],
              ] as const
            ).map(([k, lbl]) => (
              <button
                key={k}
                type="button"
                onClick={() => setCollectionScope(k)}
                className={`crate-press rounded-lg border px-3 py-1 font-mono-spec text-[12px] uppercase ${
                  collectionScope === k
                    ? 'border-[#e8482c]/40 bg-[#e8482c]/12 text-[#f3efe6]'
                    : 'border-[#f3efe6]/[0.08] bg-[#151412] text-[#a8a095] hover:text-[#f3efe6]'
                }`}
              >
                {lbl}
              </button>
            ))}
          </div>

          <div className="relative">
            <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#6e675e]" />
            <input
              value={searchText}
              onChange={(e) => setSearchText(e.target.value)}
              placeholder={
                collectionView === 'albums'
                  ? `Filter ${albums.length} albums or artists in ${stats?.library_path ?? 'C:\\Users\\roblo\\Music'}…`
                  : `Filter ${artists.length} artists in ${stats?.library_path ?? 'C:\\Users\\roblo\\Music'}…`
              }
              className="w-full rounded-xl border border-[#f3efe6]/[0.08] bg-[#151412] py-2.5 pl-10 pr-4 text-[14px] text-[#f3efe6] placeholder:text-[#6e675e] transition-colors duration-150 focus:border-[#e8482c]/50 focus:outline-none"
            />
          </div>

          {collectionView === 'albums' ? (
            albumsLoading ? (
              <div className="py-12 text-center text-[14px] text-[#6e675e]">Indexing albums…</div>
            ) : filteredAlbums.length === 0 ? (
              <div className="rounded-xl border border-[#f3efe6]/[0.08] bg-[#151412] py-10 text-center text-[13.5px] text-[#a8a095]">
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
                      className="crate-card crate-press group rounded-xl p-2 text-left hover:bg-[#1b1917]"
                    >
                      <div className="relative aspect-square overflow-hidden rounded-lg bg-[#151412] ring-1 ring-[#f3efe6]/[0.08]">
                        <img
                          src={mediaUrl(`/api/v1/artwork/album/${alb.id}`) ?? ''}
                          alt={alb.title}
                          onError={(e) => {
                            e.currentTarget.style.display = 'none';
                          }}
                          className="h-full w-full object-cover transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] group-hover:scale-[1.03]"
                        />
                        <div className="flex h-full w-full items-center justify-center text-[#6e675e]">
                          <Disc3 className="h-9 w-9" />
                        </div>
                        <span
                          className={`absolute right-2 bottom-2 rounded px-1.5 py-0.5 font-mono-spec text-[11.5px] font-medium leading-none backdrop-blur-md ${
                            alb.hires_count > 0 && alb.mp3_count === 0
                              ? 'bg-[#0e0d0c]/85 text-[#d4a853]'
                              : alb.mp3_count > 0 && alb.flac_count === 0
                                ? 'bg-[#0e0d0c]/85 text-[#d98a36]'
                                : 'bg-[#0e0d0c]/85 text-[#5ea87a]'
                          }`}
                        >
                          {alb.quality_summary}
                        </span>
                      </div>
                      <p className="mt-2 truncate text-[14px] font-medium text-[#f3efe6]">
                        {alb.title}
                      </p>
                      <p className="truncate text-[12.5px] text-[#a8a095]">
                        {alb.artist_name}
                        {alb.release_year ? ` · ${alb.release_year}` : ''}
                      </p>
                      <div className="mt-1.5 flex items-center gap-2">
                        <div className="h-1 flex-1 overflow-hidden rounded-full bg-[#f3efe6]/[0.06]">
                          <div
                            className={`h-full rounded-full ${hasMissing ? 'bg-[#e8482c]' : 'bg-[#5ea87a]'}`}
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                        <span className="font-mono-spec text-[12px] text-[#a8a095]">
                          {alb.effective_owned_tracks}
                          {total > 0 ? `/${total}` : ' TRK'}
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
            )
          ) : artistsLoading ? (
            <div className="py-12 text-center text-[14px] text-[#6e675e]">Indexing artists…</div>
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
                    className="crate-card crate-press group rounded-xl p-2 text-left hover:bg-[#1b1917]"
                  >
                    <div className="relative aspect-square overflow-hidden rounded-lg bg-[#151412] ring-1 ring-[#f3efe6]/[0.08]">
                      <img
                        src={mediaUrl(`/api/v1/artwork/artist/${artist.id}`) ?? ''}
                        alt={artist.display_name}
                        onError={(e) => {
                          e.currentTarget.style.display = 'none';
                        }}
                        className="h-full w-full object-cover transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] group-hover:scale-[1.03]"
                      />
                      <div className="flex h-full w-full items-center justify-center text-[#6e675e]">
                        <Disc3 className="h-9 w-9" />
                      </div>
                      {artist.is_local_only && (
                        <span className="absolute left-2 top-2 inline-flex items-center gap-1 rounded bg-[#0e0d0c]/85 px-2 py-0.5 font-mono-spec text-[11.5px] uppercase text-[#a8a095]">
                          <EyeOff className="h-3 w-3" /> Ignored
                        </span>
                      )}
                      {artist.track_discography && (
                        <span className="absolute right-2 top-2 inline-flex items-center gap-1 rounded bg-[#0e0d0c]/85 px-2 py-0.5 font-mono-spec text-[11.5px] uppercase text-[#e8482c]">
                          <Bell className="h-3 w-3" />
                          Following
                        </span>
                      )}
                    </div>
                    <p className="mt-2 truncate text-[14px] font-medium text-[#f3efe6]">
                      {artist.display_name}
                    </p>
                    <p className="truncate font-mono-spec text-[12px] text-[#a8a095]">
                      {artist.album_count} REL · {artist.track_count} TRK
                      {artist.mp3_count > 0 ? ` · ${artist.mp3_count} MP3` : ''}
                    </p>
                    <div className="mt-1.5 h-1 w-full overflow-hidden rounded-full bg-[#f3efe6]/[0.06]">
                      <div
                        className="h-full rounded-full bg-[#5ea87a]"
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
            <p className="text-[13px] text-[#a8a095]">
              Incomplete albums &amp; followed-artist releases cross-referenced with Noctis album pairing.
            </p>
            <div className="flex flex-wrap items-center gap-2">
              {suspectJobCount > 0 && (
                <button
                  type="button"
                  onClick={() => approveAllSuspectMut.mutate()}
                  disabled={approveAllSuspectMut.isPending}
                  className="crate-press inline-flex items-center gap-2 rounded-xl border border-[#5ea87a]/35 bg-[#5ea87a]/15 px-3.5 py-2 font-mono-spec text-[12px] uppercase text-[#5ea87a] hover:bg-[#5ea87a]/25 disabled:opacity-50"
                >
                  {approveAllSuspectMut.isPending ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <CheckCircle2 className="h-3.5 w-3.5" />
                  )}
                  Approve All Suspect ({suspectJobCount})
                </button>
              )}
              <button
                type="button"
                onClick={() => scanMissingMut.mutate()}
                disabled={scanMissingMut.isPending}
                className="crate-press inline-flex items-center gap-2 rounded-xl border border-[#f3efe6]/[0.08] bg-[#151412] px-3.5 py-2 font-mono-spec text-[12px] uppercase text-[#f3efe6] hover:bg-[#1b1917] disabled:opacity-50"
              >
                {scanMissingMut.isPending ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-[#e8482c]" />
                ) : (
                  <Radar className="h-3.5 w-3.5" />
                )}
                Scan Missing Now
              </button>
              <button
                type="button"
                onClick={() => diagMut.mutate()}
                disabled={diagMut.isPending}
                className="crate-press inline-flex items-center gap-2 rounded-xl border border-[#f3efe6]/[0.08] bg-[#151412] px-3.5 py-2 font-mono-spec text-[12px] uppercase text-[#f3efe6] hover:bg-[#1b1917] disabled:opacity-50"
                title="Export missing-match breakdown as Markdown"
              >
                {diagMut.isPending ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-[#e8482c]" />
                ) : diagCopied ? (
                  <Check className="h-3.5 w-3.5 text-[#5ea87a]" />
                ) : (
                  <ClipboardCopy className="h-3.5 w-3.5 text-[#a8a095]" />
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
                  className="crate-press inline-flex items-center gap-2 rounded-xl bg-[#e8482c] px-4 py-2 font-mono-spec text-[12px] font-medium uppercase text-[#f3efe6] hover:bg-[#d63b20] disabled:opacity-50"
                >
                  <Download className="h-3.5 w-3.5" />
                  Grab Selected ({checkedMissingTracks.length})
                </button>
              )}
            </div>
          </div>

          {missingLoading ? (
            <div className="py-12 text-center text-[14px] text-[#6e675e]">Loading wanted queue…</div>
          ) : missingGroups.length === 0 ? (
            <div className="rounded-xl border border-[#f3efe6]/[0.08] bg-[#151412] p-10 text-center text-[14px] text-[#a8a095]">
              Zero missing tracks detected. Click{' '}
              <span className="font-medium text-[#f3efe6]">Scan Missing Now</span> to force a fresh Deezer check.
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
                    className="overflow-hidden rounded-2xl border border-[#f3efe6]/[0.08] bg-[#151412]"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#f3efe6]/[0.08] px-4 py-3">
                      <div className="flex items-center gap-3">
                        <button
                          type="button"
                          onClick={() => toggleGroup(group.tracks, !allChecked)}
                          className="crate-press text-[#e8482c]"
                        >
                          {allChecked ? (
                            <CheckSquare className="h-4.5 w-4.5" />
                          ) : (
                            <Square className="h-4.5 w-4.5 text-[#6e675e]" />
                          )}
                        </button>
                        {group.cover_url && (
                          <img
                            src={group.cover_url}
                            alt={group.album_title}
                            className="h-11 w-11 rounded-lg object-cover ring-1 ring-[#f3efe6]/[0.08]"
                          />
                        )}
                        <div>
                          <p className="text-[14.5px] font-medium text-[#f3efe6]">
                            {group.album_title}
                          </p>
                          <p className="font-mono-spec text-[12px] text-[#a8a095]">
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

                    <div className="divide-y divide-[#f3efe6]/[0.06]">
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
                            className="flex h-12 items-center gap-3 px-4 transition-colors duration-150 hover:bg-[#1b1917]"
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
                              className="h-4 w-4 accent-[#e8482c]"
                            />
                            <span className="w-7 text-right font-mono-spec text-[12px] text-[#6e675e]">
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
                                className="crate-press flex h-7 w-7 items-center justify-center rounded-full bg-[#1b1917] text-[#a8a095] hover:bg-[#e8482c] hover:text-[#f3efe6]"
                                title="Play 30s preview"
                              >
                                <Play className="h-3.5 w-3.5 translate-x-0.5" />
                              </button>
                            )}
                            <span className="min-w-0 flex-1 truncate text-[14px] font-medium text-[#f3efe6]">
                              {tr.title}
                            </span>
                            <span className="w-14 text-right font-mono-spec text-[12px] text-[#6e675e]">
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
            <p className="text-[13px] text-[#a8a095]">
              Read-only FFT spectral &amp; 24-bit LSB integrity inspection. Replaced MP3/fake files move safely to <code className="text-[#f3efe6]">.trash</code>.
            </p>
            <button
              type="button"
              onClick={() => batchAuditMut.mutate()}
              disabled={batchAuditMut.isPending}
              className="crate-press inline-flex items-center gap-2 rounded-xl bg-[#e8482c] px-4 py-2 font-mono-spec text-[12px] font-medium uppercase text-[#f3efe6] hover:bg-[#d63b20] disabled:opacity-50"
            >
              {batchAuditMut.isPending ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Activity className="h-3.5 w-3.5" />
              )}
              Audit 30 Unverified FLACs
            </button>
          </div>

          {auditLoading || !auditData ? (
            <div className="py-12 text-center text-[14px] text-[#6e675e]">
              Loading Mastering Lab telemetry…
            </div>
          ) : (
            <>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <div className="rounded-xl border border-[#f3efe6]/[0.08] bg-[#151412] p-4">
                  <p className="font-mono-spec text-[12px] uppercase text-[#6e675e]">
                    24-Bit Hi-Res Masters
                  </p>
                  <p className="mt-1 font-mono-spec text-[20px] font-medium text-[#d4a853]">
                    {auditData.verified_hires_count}
                  </p>
                </div>
                <div className="rounded-xl border border-[#f3efe6]/[0.08] bg-[#151412] p-4">
                  <p className="font-mono-spec text-[12px] uppercase text-[#6e675e]">
                    Verified 16-Bit CD
                  </p>
                  <p className="mt-1 font-mono-spec text-[20px] font-medium text-[#5ea87a]">
                    {auditData.verified_cd_count}
                  </p>
                </div>
                <div className="rounded-xl border border-[#f3efe6]/[0.08] bg-[#151412] p-4">
                  <p className="font-mono-spec text-[12px] uppercase text-[#6e675e]">
                    Upgradeable Lossy
                  </p>
                  <p className="mt-1 font-mono-spec text-[20px] font-medium text-[#d98a36]">
                    {lossyTracks.length}
                  </p>
                </div>
                <div className="rounded-xl border border-[#f3efe6]/[0.08] bg-[#151412] p-4">
                  <p className="font-mono-spec text-[12px] uppercase text-[#6e675e]">
                    Suspect / Upsampled
                  </p>
                  <p className="mt-1 font-mono-spec text-[20px] font-medium text-[#e8482c]">
                    {auditData.suspect_tracks.length}
                  </p>
                </div>
              </div>

              {auditData.suspect_tracks.length > 0 && (
                <section className="space-y-2.5">
                  <h2 className="font-mono-spec text-[12px] uppercase tracking-wider text-[#e8482c]">
                    Suspect / Transcoded Files ({auditData.suspect_tracks.length})
                  </h2>
                  <div className="divide-y divide-[#f3efe6]/[0.08] rounded-2xl border border-[#e8482c]/25 bg-[#151412]">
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
                          className="flex min-h-[48px] flex-wrap items-center gap-3 px-4 py-2 transition-colors duration-150 hover:bg-[#1b1917]"
                        >
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-[14px] font-medium text-[#f3efe6]">
                              {tr.title}
                            </p>
                            <p className="truncate text-[12.5px] text-[#a8a095]">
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
                            className="crate-press inline-flex items-center gap-1.5 rounded-lg border border-[#f3efe6]/[0.08] bg-[#1b1917] px-2.5 py-1 font-mono-spec text-[12px] uppercase text-[#f3efe6] hover:bg-[#24211e]"
                          >
                            <MasteringOscIcon className="h-3.5 w-3.5 text-[#d4a853]" />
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
                  <h2 className="font-mono-spec text-[12px] uppercase tracking-wider text-[#a8a095]">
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
                      className="crate-press inline-flex items-center gap-1.5 rounded-xl border border-[#f3efe6]/[0.08] bg-[#151412] px-3 py-1.5 font-mono-spec text-[12px] uppercase text-[#f3efe6] hover:bg-[#1b1917] disabled:opacity-50"
                    >
                      <ArrowUpCircle className="h-3.5 w-3.5 text-[#e8482c]" />
                      Hunt Lossless Upgrades ({lossyTracks.length})
                    </button>
                  )}
                </div>
                <div className="max-h-96 divide-y divide-[#f3efe6]/[0.06] overflow-y-auto rounded-2xl border border-[#f3efe6]/[0.08] bg-[#151412]">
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
                        className="flex min-h-[48px] items-center gap-3 px-4 py-2 transition-colors duration-150 hover:bg-[#1b1917]"
                      >
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-[14px] font-medium text-[#f3efe6]">
                            {tr.title}
                          </p>
                          <p className="truncate text-[12.5px] text-[#a8a095]">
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
