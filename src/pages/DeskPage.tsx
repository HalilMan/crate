import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowCircleUp,
  ArrowCounterClockwise,
  ArrowRight,
  ArrowsClockwise,
  Broadcast,
  CheckCircle,
  CircleNotch,
  Copy,
  DownloadSimple,
  FolderOpen,
  Play,
  VinylRecord,
  Warning,
  X,
} from '@phosphor-icons/react';
import { api } from '../api/client';
import { isNativeMobile, mediaUrl } from '../state/connection';
import type { ForensicsReport, MissingAlbumGroup, RadarRelease } from '../api/types';
import { copyTextWithToast, openCrateContextMenu } from '../components/ContextMenu';
import { CoverImage } from '../components/CoverImage';
import { HardwareLed, MasterStampIcon, MasteringOscIcon } from '../components/icons/CrateIcons';
import { InlineAlbumAction, InlineTrackAction } from '../components/InlineDownloadControl';
import { useCertificateModalStore } from '../components/MasteringCertificateModal';
import { QualityBadge } from '../components/QualityBadge';
import { AlbumGridSkeleton, DeskSkeleton } from '../components/Skeletons';
import {
  albumOptimisticKey,
  findJobForTrack,
  findJobsForAlbum,
  formatSpeed,
  trackOptimisticKey,
  useDownloadsUiStore,
  useEnqueueDownloads,
  useLiveDownloadJobs,
} from '../state/downloadsUi';

function formatGb(bytes: number): string {
  if (!bytes || bytes <= 0) return '0.0 GB';
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} GB`;
}

export function DeskPage({
  onOpenDig,
  onOpenShelfTab,
  onOpenLocalAlbum,
  onOpenCatalogAlbum,
}: {
  onOpenDig: () => void;
  onOpenShelfTab: (sub: 'collection' | 'wanted' | 'lab') => void;
  onOpenLocalAlbum: (id: number) => void;
  onOpenCatalogAlbum: (provider: string, id: string, localAlbumId?: number | null) => void;
}) {
  const qc = useQueryClient();
  const optimisticKeys = useDownloadsUiStore((s) => s.optimisticKeys);
  const pushToast = useDownloadsUiStore((s) => s.pushToast);
  const setDrawerOpen = useDownloadsUiStore((s) => s.setDrawerOpen);
  const openFromReport = useCertificateModalStore((s) => s.openFromReport);
  const { data: jobs = [] } = useLiveDownloadJobs();
  const enqueueMut = useEnqueueDownloads();

  const { data: stats, isLoading: statsLoading } = useQuery({
    queryKey: ['library', 'stats'],
    queryFn: api.getLibraryStats,
  });
  const { data: recentAlbums = [], isLoading: albumsLoading } = useQuery({
    queryKey: ['library', 'albums', 'recent', 8],
    queryFn: () => api.getAlbums({ sort: 'recent', limit: 8 }),
  });
  const { data: audit } = useQuery({
    queryKey: ['audit', 'summary'],
    queryFn: api.getAuditSummary,
  });
  const { data: missing } = useQuery({
    queryKey: ['missing', 'summary'],
    queryFn: api.getMissingSummary,
  });
  const { data: settings } = useQuery({
    queryKey: ['settings'],
    queryFn: api.getSettings,
  });
  const { data: radar, isLoading: radarLoading } = useQuery({
    queryKey: ['radar', 'new-drops'],
    queryFn: api.getRadarDrops,
  });

  const approveAllSuspectMut = useMutation({
    mutationFn: api.approveAllSuspectJobs,
    onSuccess: (res) => {
      qc.invalidateQueries({ queryKey: ['downloads'] });
      qc.invalidateQueries({ queryKey: ['library'] });
      qc.invalidateQueries({ queryKey: ['missing'] });
      qc.invalidateQueries({ queryKey: ['audit'] });
      pushToast({ title: `Approved ${res.approved} suspect file${res.approved === 1 ? '' : 's'}` });
    },
  });

  const retryFailedMut = useMutation({
    mutationFn: api.retryFailedJobs,
    onSuccess: (res) => {
      qc.invalidateQueries({ queryKey: ['downloads'] });
      pushToast({ title: `Retrying ${res.retried} failed job${res.retried === 1 ? '' : 's'}` });
    },
  });

  const refreshRadarMut = useMutation({
    mutationFn: api.refreshRadarDrops,
    onSuccess: (res) => {
      qc.setQueryData(['radar', 'new-drops'], res);
    },
  });

  const dismissRadarMut = useMutation({
    mutationFn: api.dismissRadarDrop,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['radar', 'new-drops'] });
    },
  });

  const losslessPct =
    stats && stats.total_tracks > 0
      ? Math.round(((stats.flac_count + stats.wav_count) / stats.total_tracks) * 100)
      : 0;
  const verifiedMasters = (audit?.verified_hires_count ?? 0) + (audit?.verified_cd_count ?? 0);
  const incompleteGroups = (missing?.groups ?? []).slice(0, 6);
  const upgradePreview = (audit?.lossy_tracks ?? audit?.mp3_tracks ?? []).slice(0, 5);

  const activeJobs = jobs.filter(
    (j) =>
      j.status === 'queued' ||
      j.status === 'searching' ||
      j.status === 'downloading' ||
      j.status === 'verifying' ||
      j.status === 'importing' ||
      j.status === 'awaiting_selection',
  );
  const suspectCount = jobs.filter((j) => j.status === 'needs_review').length;
  const failedCount = jobs.filter((j) => j.status === 'failed').length;
  const awaitingCount = jobs.filter((j) => j.status === 'awaiting_selection').length;
  const totalLiveSpeed = jobs.reduce(
    (acc, j) => (j.status === 'downloading' ? acc + (j.speed_bps || 0) : acc),
    0,
  );

  const [speedHistory, setSpeedHistory] = useState<number[]>(() => new Array(24).fill(0));
  useEffect(() => {
    if (activeJobs.length === 0) return;
    setSpeedHistory((prev) => [...prev.slice(1), totalLiveSpeed]);
    const id = window.setInterval(() => {
      setSpeedHistory((prev) => [...prev.slice(1), totalLiveSpeed]);
    }, 1200);
    return () => window.clearInterval(id);
  }, [activeJobs.length, totalLiveSpeed]);

  const recentImports = jobs.filter((j) => j.status === 'completed').slice(0, 6);

  const grabRadarRelease = async (rel: RadarRelease) => {
    const albKey = albumOptimisticKey({
      catalogAlbumId: rel.id,
      artist: rel.artist_name,
      album: rel.title,
    });
    const detail = await api.getCatalogAlbum(rel.provider, rel.id);
    const missingTracks = detail.tracks.filter((t) => !t.local_track_id);
    const targets = missingTracks.length > 0 ? missingTracks : detail.tracks;
    if (!targets.length) return;
    enqueueMut.mutate({
      items: targets.map((t) => ({
        target_artist: t.artist_name || rel.artist_name,
        target_album: detail.album.title,
        target_track: t.title,
        target_track_number: t.track_number,
        target_disc_number: t.disc_number,
        target_duration_ms: t.duration_ms,
        target_isrc: t.isrc,
        catalog_album_id: detail.album.id,
        catalog_track_id: t.id,
        cover_url: detail.album.cover_url ?? rel.cover_url,
      })),
      albumKey: albKey,
      toastTitle: `Grabbing ${targets.length} tracks`,
      toastSubtitle: `${rel.artist_name} · ${rel.title}`,
    });
  };

  const grabPack = (group: MissingAlbumGroup) => {
    const albKey = albumOptimisticKey({
      catalogAlbumId: group.catalog_album_id,
      artist: group.artist_name,
      album: group.album_title,
    });
    enqueueMut.mutate({
      items: group.tracks.map((t) => ({
        target_artist: t.artist_name,
        target_album: group.album_title,
        target_track: t.title,
        target_track_number: t.track_number,
        target_disc_number: t.disc_number,
        target_duration_ms: t.duration_ms,
        target_isrc: t.isrc,
        catalog_album_id: group.catalog_album_id,
        catalog_track_id: t.catalog_track_id,
        cover_url: group.cover_url,
        replace_local_track_id: t.replace_local_track_id,
      })),
      albumKey: albKey,
      toastTitle: `Hunting ${group.tracks.length}-track pack`,
      toastSubtitle: `${group.artist_name} · ${group.album_title}`,
    });
  };

  if (statsLoading && albumsLoading) {
    return <DeskSkeleton />;
  }

  const maxSpeed = Math.max(1024, ...speedHistory);
  const sparkPoints = speedHistory
    .map((v, i) => {
      const x = (i / Math.max(1, speedHistory.length - 1)) * 120;
      const y = 26 - (v / maxSpeed) * 22;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');
  const radarReleases = radar?.releases ?? [];

  return (
    <div className="space-y-8">
      {/* Quick Attention Strip */}
      {(suspectCount > 0 || failedCount > 0 || awaitingCount > 0) && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-[8px] border border-amber/35 bg-amber/10 px-5 py-3">
          <div className="flex items-center gap-2.5 text-[13px] text-ink">
            <Warning size={16} weight="regular" className="shrink-0 text-amber" />
            <span>
              <span className="text-[12px] uppercase text-amber font-medium">
                Attention ·{' '}
              </span>
              {[
                suspectCount > 0 ? `${suspectCount} suspect review` : null,
                failedCount > 0 ? `${failedCount} failed` : null,
                awaitingCount > 0 ? `${awaitingCount} awaiting source` : null,
              ]
                .filter(Boolean)
                .join(' · ')}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {suspectCount > 0 && (
              <button
                type="button"
                onClick={() => approveAllSuspectMut.mutate()}
                disabled={approveAllSuspectMut.isPending}
                className="crate-press inline-flex h-[28px] items-center gap-1.5 rounded-[6px] bg-sage px-2.5 text-[12px] font-medium text-canvas hover:bg-sage/90 disabled:opacity-50"
              >
                <CheckCircle size={14} weight="regular" />
                Approve All Suspect ({suspectCount})
              </button>
            )}
            {failedCount > 0 && (
              <button
                type="button"
                onClick={() => retryFailedMut.mutate()}
                disabled={retryFailedMut.isPending}
                className="crate-press inline-flex h-[28px] items-center gap-1.5 rounded-[6px] border border-hairline-strong bg-rail px-2.5 text-[12px] font-medium text-ink hover:bg-desk disabled:opacity-50"
              >
                <ArrowCounterClockwise size={14} weight="regular" className="text-accent" />
                Retry Failed ({failedCount})
              </button>
            )}
            <button
              type="button"
              onClick={() => setDrawerOpen(true)}
              className="crate-press inline-flex h-[28px] items-center rounded-[6px] border border-hairline-strong bg-rail px-2.5 text-[12px] font-medium text-ink-2 hover:text-ink"
            >
              Open Deck
            </button>
          </div>
        </div>
      )}

      {/* Compact Single-Row Hardware Telemetry Strip */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-[8px] border border-hairline bg-rail px-5 py-3.5">
        <div className="flex flex-wrap items-center gap-x-7 gap-y-2">
          <div>
            <p className="text-[12px] uppercase tracking-wider text-muted font-medium">
              Archive
            </p>
            <p className="font-mono-spec text-[15px] font-medium text-ink">
              {stats ? `${stats.total_tracks} TRK · ${stats.total_albums} REL` : 'SCANNING'}
            </p>
          </div>

          <span className="hidden h-7 w-px bg-ink/[0.08] sm:block" />

          <div>
            <p className="text-[12px] uppercase tracking-wider text-muted font-medium">
              Lossless
            </p>
            <p className="font-mono-spec text-[15px] font-medium text-sage">
              {losslessPct}% · {stats ? formatGb(stats.total_size_bytes) : '—'}
            </p>
          </div>

          <span className="hidden h-7 w-px bg-ink/[0.08] md:block" />

          <button
            type="button"
            onClick={() => onOpenShelfTab('lab')}
            className="crate-press text-left hover:opacity-85"
          >
            <p className="text-[12px] uppercase tracking-wider text-muted font-medium">
              Verified Masters
            </p>
            <p className="font-mono-spec text-[15px] font-medium text-brass">
              {verifiedMasters}
            </p>
          </button>

          <span className="hidden h-7 w-px bg-ink/[0.08] lg:block" />

          <button
            type="button"
            onClick={() => onOpenShelfTab('lab')}
            className="crate-press text-left hover:opacity-85"
          >
            <p className="text-[12px] uppercase tracking-wider text-muted font-medium">
              Upgradeable MP3
            </p>
            <p className="font-mono-spec text-[15px] font-medium text-amber">
              {audit?.mp3_tracks.length ?? 0}
            </p>
          </button>

          <span className="hidden h-7 w-px bg-ink/[0.08] lg:block" />

          <button
            type="button"
            onClick={() => onOpenShelfTab('wanted')}
            className="crate-press text-left hover:opacity-85"
          >
            <p className="text-[12px] uppercase tracking-wider text-muted font-medium">
              Wanted
            </p>
            <p className="font-mono-spec text-[15px] font-medium text-accent">
              {missing?.total_missing_tracks ?? 0} TRK ({missing?.groups.length ?? 0} REL)
            </p>
          </button>
        </div>

        <button
          type="button"
          onClick={onOpenDig}
          className="crate-press inline-flex h-[34px] items-center gap-2 rounded-[6px] border border-hairline bg-desk px-3.5 text-[13px] font-medium text-ink hover:border-accent/40 hover:bg-hover"
        >
          Dig New Releases
          <ArrowRight size={15} weight="regular" className="text-accent" />
        </button>
      </div>

      {/* New Releases Radar */}
      {(radarReleases.length > 0 || (radar?.followed_artists ?? 0) > 0) &&
        (!radarLoading && radarReleases.length === 0 ? (
          <section className="flex flex-wrap items-center justify-between gap-3 rounded-[8px] border border-hairline bg-rail px-4 py-2.5">
            <div className="flex min-w-0 items-center gap-2 text-[13px]">
              <Broadcast size={16} weight="regular" className="shrink-0 text-muted" />
              <span className="font-semibold text-ink">New Drops</span>
              <span className="truncate text-ink-2">
                · No new releases in the last 60 days ({radar?.followed_artists ?? 0} followed)
              </span>
            </div>
            <button
              type="button"
              onClick={() => refreshRadarMut.mutate()}
              disabled={refreshRadarMut.isPending}
              className="crate-press inline-flex h-[28px] shrink-0 items-center gap-1.5 rounded-[6px] border border-hairline bg-desk px-2.5 text-[12px] font-medium text-ink-2 hover:border-hairline-strong hover:text-ink disabled:opacity-50"
            >
              {refreshRadarMut.isPending ? (
                <CircleNotch size={14} weight="regular" className="animate-spin text-accent" />
              ) : (
                <ArrowsClockwise size={14} weight="regular" />
              )}
              Refresh
            </button>
          </section>
        ) : (
          <section className="space-y-3.5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <Broadcast size={18} weight="regular" className="text-accent" />
                <div>
                  <h2 className="text-[17px] font-semibold tracking-tight text-ink">
                    New Drops
                  </h2>
                  <p className="text-[13px] text-ink-2">
                    Official releases from followed artists in the past 60 days ({radar?.followed_artists ?? 0} followed).
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => refreshRadarMut.mutate()}
                disabled={refreshRadarMut.isPending}
                className="crate-press inline-flex h-[28px] items-center gap-1.5 rounded-[6px] border border-hairline bg-rail px-2.5 text-[12px] font-medium text-ink-2 hover:border-hairline-strong hover:text-ink disabled:opacity-50"
              >
                {refreshRadarMut.isPending ? (
                  <CircleNotch size={14} weight="regular" className="animate-spin text-accent" />
                ) : (
                  <ArrowsClockwise size={14} weight="regular" />
                )}
                Refresh Radar
              </button>
            </div>

            {radarLoading ? (
              <AlbumGridSkeleton
                count={4}
                gridClass="grid-cols-2 gap-3.5 sm:grid-cols-4 lg:grid-cols-6"
              />
            ) : (
              <div className="flex gap-3.5 overflow-x-auto pb-2">
                {radarReleases.map((rel) => (
                  <div
                    key={`${rel.provider}-${rel.id}`}
                    className="crate-card group relative flex w-44 shrink-0 flex-col rounded-[8px] border border-hairline bg-rail p-2.5 hover:border-hairline-strong hover:bg-desk"
                  >
                    <button
                      type="button"
                      onClick={() => dismissRadarMut.mutate(rel.id)}
                      title="Dismiss from New Drops"
                      className="crate-press absolute right-3.5 top-3.5 z-10 flex h-6 w-6 items-center justify-center rounded-full bg-black/80 text-zinc-300 opacity-0 transition-opacity group-hover:opacity-100 hover:text-white"
                    >
                      <X size={13} weight="regular" />
                    </button>
                    <button
                      type="button"
                      onClick={() => onOpenCatalogAlbum(rel.provider, rel.id)}
                      className="crate-press text-left"
                    >
                      <div className="relative aspect-square overflow-hidden rounded-lg bg-desk ring-1 ring-hairline-strong">
                        <CoverImage
                          src={rel.cover_url}
                          alt={rel.title}
                          iconClassName="h-7 w-7"
                          className="h-full w-full object-cover transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] group-hover:scale-[1.03]"
                        />
                        <span className="absolute left-1.5 bottom-1.5 rounded bg-black/80 px-1.5 py-0.5 font-mono-spec text-[10.5px] uppercase text-[#ff6448] backdrop-blur-md">
                          {rel.days_ago === 0 ? 'TODAY' : `${rel.days_ago}D AGO`}
                        </span>
                        <span className="absolute right-1.5 bottom-1.5 rounded bg-black/80 px-1.5 py-0.5 font-mono-spec text-[10.5px] uppercase text-zinc-300 backdrop-blur-md">
                          {rel.release_type}
                        </span>
                      </div>
                      <p className="mt-2 truncate text-[13.5px] font-medium text-ink">
                        {rel.title}
                      </p>
                      <p className="truncate text-[12px] text-ink-2">{rel.artist_name}</p>
                    </button>
                    <button
                      type="button"
                      onClick={() => void grabRadarRelease(rel)}
                      className="crate-press mt-2.5 inline-flex h-[28px] w-full items-center justify-center gap-1.5 rounded-[6px] border border-hairline bg-desk text-[12px] font-medium text-ink-2 hover:border-hairline-strong hover:bg-hover hover:text-ink"
                    >
                      <DownloadSimple size={14} weight="regular" /> Grab
                    </button>
                  </div>
                ))}
              </div>
            )}
          </section>
        ))}

      {/* Recently Added to Shelf */}
      <section className="space-y-3.5">
        <div className="flex items-center justify-between gap-3">
          <div>
            <h2 className="text-[17px] font-semibold tracking-tight text-ink">
              Recently Added to Shelf
            </h2>
            <p className="text-[13px] text-ink-2">
              Newest releases in your music folder ordered by file modification time.
            </p>
          </div>
          <button
            type="button"
            onClick={() => onOpenShelfTab('collection')}
            className="crate-press inline-flex items-center gap-1.5 text-[12px] text-ink-2 hover:text-ink"
          >
            Open Shelf <ArrowRight size={14} weight="regular" />
          </button>
        </div>

        {albumsLoading ? (
          <AlbumGridSkeleton
            count={8}
            gridClass="grid-cols-2 gap-3.5 sm:grid-cols-4 lg:grid-cols-8"
          />
        ) : recentAlbums.length === 0 ? (
          <div className="rounded-[8px] border border-hairline bg-rail px-5 py-8 text-center text-[13.5px] text-ink-2">
            No indexed albums found yet. Open Shelf to rescan your music folder.
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-3.5 sm:grid-cols-4 lg:grid-cols-8">
            {recentAlbums.map((alb) => (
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
                    iconClassName="h-7 w-7"
                    className="h-full w-full object-cover transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] group-hover:scale-[1.03]"
                  />
                  <span
                    className={`absolute right-1.5 bottom-1.5 rounded px-1.5 py-0.5 font-mono-spec text-[11px] font-medium leading-none backdrop-blur-md ${
                      alb.hires_count > 0 && alb.mp3_count === 0
                        ? 'bg-black/80 text-[#e5bc69]'
                        : alb.mp3_count > 0 && alb.flac_count === 0
                          ? 'bg-black/80 text-[#eba04d]'
                          : 'bg-black/80 text-[#74c390]'
                    }`}
                  >
                    {alb.quality_summary}
                  </span>
                </div>
                <p className="mt-2 truncate text-[13.5px] font-medium text-ink">
                  {alb.title}
                </p>
                <p className="truncate text-[12px] text-ink-2">{alb.artist_name}</p>
              </button>
            ))}
          </div>
        )}
      </section>

      {/* Finish These Records */}
      <section className="space-y-3.5">
        <div className="flex items-center justify-between gap-3">
          <div>
            <h2 className="text-[17px] font-semibold tracking-tight text-ink">
              Finish These Records
            </h2>
            <p className="text-[13px] text-ink-2">
              Incomplete albums ready for single-peer Complete Pack hunting.
            </p>
          </div>
          <button
            type="button"
            onClick={() => onOpenShelfTab('wanted')}
            className="crate-press inline-flex items-center gap-1.5 text-[12px] text-ink-2 hover:text-ink"
          >
            View All ({missing?.groups.length ?? 0})
            <ArrowRight size={14} weight="regular" />
          </button>
        </div>

        {incompleteGroups.length === 0 ? (
          <div className="rounded-[8px] border border-hairline bg-rail px-5 py-8 text-center text-[13.5px] text-ink-2">
            All tracked records are complete.{' '}
            <button type="button" onClick={onOpenDig} className="underline hover:text-ink">
              Search Catalog
            </button>{' '}
            to discover and hunt new releases.
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-3">
            {incompleteGroups.map((group) => {
              const pct =
                group.total_count > 0
                  ? Math.round((group.owned_count / group.total_count) * 100)
                  : 0;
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
                  className="crate-card group flex flex-col justify-between rounded-[8px] border border-hairline bg-rail p-4 hover:border-hairline-strong hover:bg-desk"
                >
                  <button
                    type="button"
                    onClick={() =>
                      onOpenCatalogAlbum('deezer', group.catalog_album_id, group.local_album_id)
                    }
                    className="crate-press flex items-center gap-3.5 text-left"
                  >
                    <div className="h-15 w-15 shrink-0 overflow-hidden rounded-lg bg-desk ring-1 ring-hairline-strong">
                      <CoverImage
                        src={group.cover_url}
                        alt={group.album_title}
                        iconClassName="h-6 w-6"
                        className="h-full w-full object-cover transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] group-hover:scale-[1.03]"
                      />
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[14.5px] font-medium text-ink">
                        {group.album_title}
                      </p>
                      <p className="truncate text-[13px] text-ink-2">{group.artist_name}</p>
                      <div className="mt-2 flex items-center gap-2.5">
                        <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-ink/[0.08]">
                          <div
                            className="h-full rounded-full bg-sage"
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                        <span className="font-mono-spec text-[12px] text-ink-2">
                          {group.owned_count}/{group.total_count}
                        </span>
                      </div>
                    </div>
                  </button>

                  <div className="mt-3 border-t border-hairline pt-2.5">
                    <InlineAlbumAction
                      complete={false}
                      ownedTracks={group.owned_count}
                      totalTracks={group.total_count}
                      missingCount={group.tracks.length}
                      albumJobs={albumJobs}
                      optimisticQueued={!!optimisticKeys[albKey]}
                      variant="card"
                      hideCount
                      onGrabMissing={() => grabPack(group)}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Lossless Upgrade Spotlight */}
      {upgradePreview.length > 0 && (
        <section className="rounded-[8px] border border-hairline bg-rail p-5">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-hairline pb-3">
            <div className="flex items-center gap-2">
              <ArrowCircleUp size={18} weight="regular" className="text-amber" />
              <div>
                <h2 className="text-[15.5px] font-semibold text-ink">
                  Lossless Upgrade Spotlight
                </h2>
                <p className="text-[12.5px] text-ink-2">
                  MP3 tracks eligible for verified FLAC/WAV replacement ({audit?.mp3_tracks.length ?? 0} total).
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => onOpenShelfTab('lab')}
              className="crate-press inline-flex items-center gap-1.5 text-[12px] text-ink-2 hover:text-ink"
            >
              Open Mastering Lab <ArrowRight size={14} weight="regular" />
            </button>
          </div>
          <div className="divide-y divide-hairline">
            {upgradePreview.map((tr) => {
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
                  onContextMenu={(e) =>
                    openCrateContextMenu(e, [
                      {
                        label: 'Copy Track Title',
                        icon: <Copy size={14} weight="regular" />,
                        onSelect: () =>
                          void copyTextWithToast(`${tr.artist_name} — ${tr.title}`, 'Copied track'),
                      },
                      ...(tr.file_path
                        ? [
                            {
                              label: 'Copy File Path',
                              icon: <Copy size={14} weight="regular" />,
                              onSelect: () =>
                                void copyTextWithToast(tr.file_path, 'Copied file path'),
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
                                void api.revealInExplorer({ track_id: tr.id }).catch((err) =>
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
                  className="flex min-h-[48px] flex-wrap items-center gap-3 py-2 transition-colors duration-150 hover:bg-desk"
                >
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[14px] font-medium text-ink">{tr.title}</p>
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
                    idleLabel="Upgrade"
                    onDownload={() =>
                      enqueueMut.mutate({
                        items: [
                          {
                            target_artist: tr.artist_name,
                            target_album: tr.album_title,
                            target_track: tr.title,
                            target_track_number: tr.track_number,
                            target_disc_number: tr.disc_number,
                            target_duration_ms: tr.duration_ms,
                            target_isrc: tr.isrc,
                            replace_local_track_id: tr.id,
                            require_selection: settings?.manual_source_selection ?? false,
                          },
                        ],
                        openPickerIfManual: true,
                      })
                    }
                    onChooseSource={() =>
                      enqueueMut.mutate({
                        items: [
                          {
                            target_artist: tr.artist_name,
                            target_album: tr.album_title,
                            target_track: tr.title,
                            target_track_number: tr.track_number,
                            target_disc_number: tr.disc_number,
                            target_duration_ms: tr.duration_ms,
                            target_isrc: tr.isrc,
                            replace_local_track_id: tr.id,
                            require_selection: true,
                          },
                        ],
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

      {/* Bottom Dual Panels: Active Hunts + Recent Verified Imports */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <section className="rounded-[8px] border border-hairline bg-rail p-5">
          <div className="flex items-center justify-between border-b border-hairline pb-3">
            <div className="flex items-center gap-2">
              <HardwareLed tone={activeJobs.length > 0 ? 'active' : 'offline'} />
              <h2 className="text-[15.5px] font-semibold text-ink">Active Hunts</h2>
            </div>
            <div className="flex items-center gap-3">
              {activeJobs.length > 0 && (
                <div className="flex items-center gap-2">
                  <svg viewBox="0 0 120 28" className="h-5 w-20 overflow-visible" aria-hidden="true">
                    <polyline
                      fill="none"
                      stroke="var(--crate-sage)"
                      strokeWidth="1.75"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      points={sparkPoints}
                    />
                  </svg>
                  <span className="font-mono-spec text-[11.5px] text-sage">
                    {formatSpeed(totalLiveSpeed)}
                  </span>
                </div>
              )}
              <button
                type="button"
                onClick={() => setDrawerOpen(true)}
                className="crate-press text-[12px] text-ink-2 hover:text-ink"
              >
                Tape Deck ({activeJobs.length})
              </button>
            </div>
          </div>
          {activeJobs.length === 0 ? (
            <div className="flex items-center justify-between py-6 text-[13px] text-muted">
              <span>Bench idle — no transfers in flight.</span>
              <button
                type="button"
                onClick={onOpenDig}
                className="crate-press inline-flex items-center gap-1.5 text-[12px] text-accent hover:underline"
              >
                <Play size={14} weight="fill" /> Start Digging
              </button>
            </div>
          ) : (
            <div className="divide-y divide-hairline">
              {activeJobs.slice(0, 5).map((j) => (
                <div
                  key={j.id}
                  onClick={() => setDrawerOpen(true)}
                  className="flex min-h-[48px] cursor-pointer items-center justify-between gap-3 py-2 transition-colors duration-150 hover:bg-desk"
                >
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[14px] font-medium text-ink">
                      {j.target_track}
                    </p>
                    <p className="truncate text-[12.5px] text-ink-2">
                      {j.target_artist} · {j.chosen_peer ?? 'Progressive Search'}
                    </p>
                  </div>
                  <div className="text-right font-mono-spec text-[12px]">
                    <p className="uppercase text-accent">{j.status}</p>
                    {j.status === 'downloading' && (
                      <p className="text-ink-2">
                        {Math.round(j.progress || 0)}% · {formatSpeed(j.speed_bps)}
                      </p>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        <section className="rounded-[8px] border border-hairline bg-rail p-5">
          <div className="flex items-center justify-between border-b border-hairline pb-3">
            <div className="flex items-center gap-2">
              <MasteringOscIcon className="h-4.5 w-4.5 text-brass" />
              <h2 className="text-[15.5px] font-semibold text-ink">Recent Verified Imports</h2>
            </div>
            <span className="text-[12px] uppercase text-muted font-medium">
              Click stamp for cert
            </span>
          </div>
          {recentImports.length === 0 ? (
            <div className="py-6 text-[13px] text-muted">
              Completed downloads verified by DSP forensics appear here with clickable Mastering Certificates.
            </div>
          ) : (
            <div className="divide-y divide-hairline">
              {recentImports.map((j) => {
                let report: ForensicsReport | null = null;
                if (j.forensics_json) {
                  try {
                    report = JSON.parse(j.forensics_json) as ForensicsReport;
                  } catch {
                    // ignore
                  }
                }
                const isHiRes =
                  report?.verdict === 'Pass' &&
                  ((report.bit_depth ?? 16) >= 24 || (report.sample_rate ?? 44100) > 48000);
                return (
                  <div key={j.id} className="flex min-h-[48px] items-center justify-between gap-3 py-2">
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[14px] font-medium text-ink">
                        {j.target_track}
                      </p>
                      <p className="truncate text-[12.5px] text-ink-2">
                        {j.target_artist} · {j.target_album}
                      </p>
                    </div>
                    {report ? (
                      <QualityBadge
                        tier={isHiRes ? 'hires_verified' : 'cd_verified'}
                        codec={report.codec}
                        bitDepth={report.bit_depth}
                        sampleRate={report.sample_rate}
                        onClick={() =>
                          openFromReport({
                            title: j.target_track,
                            artist: j.target_artist,
                            album: j.target_album,
                            peerSource: j.chosen_peer,
                            report: report!,
                          })
                        }
                      />
                    ) : (
                      <span className="inline-flex items-center gap-1 font-mono-spec text-[12px] text-sage">
                        <MasterStampIcon className="h-3.5 w-3.5" /> VERIFIED
                      </span>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
