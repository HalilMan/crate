import { useEffect } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowDownToLine,
  ArrowRight,
  CloudOff,
  Disc3,
  Download,
  Radio,
  RefreshCw,
  X,
} from 'lucide-react';
import { api } from '../api/client';
import type { ForensicsReport, MissingAlbumGroup, RadarRelease } from '../api/types';
import { HardwareLed, MasterStampIcon } from '../components/icons/CrateIcons';
import { QualityBadge } from '../components/QualityBadge';
import { mediaUrl, useConnectionStore } from '../state/connection';
import {
  formatSpeed,
  useEnqueueDownloads,
  useLiveDownloadJobs,
} from '../state/downloadsUi';
import { useOfflineQueueStore } from '../state/offlineQueue';
import { useUpdaterStore } from '../state/updater';
import { hapticMedium, hapticTap, notifyMobile } from './mobileNative';
import type { MobileCertPayload } from './MobileSheets';

const RADAR_NOTIFIED_KEY = 'crate.radar.notified.v1';

export function MobileDeskTab({
  onSwitchTab,
  onOpenLocalAlbum,
  onOpenCatalogAlbum,
  onOpenCert,
  onOpenSettings,
}: {
  onSwitchTab: (tab: 'desk' | 'dig' | 'shelf' | 'deck', shelfSub?: 'albums' | 'artists' | 'wanted' | 'lab') => void;
  onOpenLocalAlbum: (id: number) => void;
  onOpenCatalogAlbum: (provider: string, id: string, localAlbumId?: number | null) => void;
  onOpenCert: (cert: MobileCertPayload) => void;
  onOpenSettings: () => void;
}) {
  const pcStatus = useConnectionStore((s) => s.pcStatus);
  const checkHealth = useConnectionStore((s) => s.checkHealth);
  const isOnline = pcStatus === 'online';

  const offlineItems = useOfflineQueueStore((s) => s.items);
  const syncing = useOfflineQueueStore((s) => s.syncing);
  const flushToPc = useOfflineQueueStore((s) => s.flushToPc);
  const androidUpdate = useUpdaterStore((s) => s.androidUpdate);
  const checkAndroidUpdate = useUpdaterStore((s) => s.checkAndroid);

  useEffect(() => {
    void checkAndroidUpdate(false);
  }, [checkAndroidUpdate]);

  const qc = useQueryClient();
  const enqueueMut = useEnqueueDownloads();

  const { data: stats } = useQuery({
    queryKey: ['library', 'stats'],
    queryFn: api.getLibraryStats,
    enabled: isOnline,
  });

  const { data: slskd } = useQuery({
    queryKey: ['slskd'],
    queryFn: api.getSlskdStatus,
    enabled: isOnline,
    refetchInterval: isOnline ? 8000 : false,
  });

  const { data: recentAlbums = [] } = useQuery({
    queryKey: ['library', 'albums', 'recent', 8],
    queryFn: () => api.getAlbums({ sort: 'recent', limit: 8 }),
    enabled: isOnline,
  });

  const { data: missing } = useQuery({
    queryKey: ['missing', 'summary'],
    queryFn: api.getMissingSummary,
    enabled: isOnline,
  });

  const { data: radar } = useQuery({
    queryKey: ['radar', 'new-drops'],
    queryFn: api.getRadarDrops,
    enabled: isOnline,
  });

  const refreshRadarMut = useMutation({
    mutationFn: api.refreshRadarDrops,
    onSuccess: (res) => qc.setQueryData(['radar', 'new-drops'], res),
  });
  const dismissRadarMut = useMutation({
    mutationFn: api.dismissRadarDrop,
    onSuccess: () => qc.invalidateQueries({ queryKey: ['radar', 'new-drops'] }),
  });

  useEffect(() => {
    const releases = radar?.releases ?? [];
    if (!isOnline || releases.length === 0) return;
    try {
      const seen = new Set<string>(
        JSON.parse(localStorage.getItem(RADAR_NOTIFIED_KEY) ?? '[]') as string[],
      );
      const fresh = releases.filter((r) => r.days_ago <= 14 && !seen.has(r.id));
      if (fresh.length > 0) {
        const lead = fresh[0];
        void notifyMobile(
          fresh.length === 1 ? `New Drop: ${lead.artist_name}` : `${fresh.length} New Followed Drops`,
          fresh.length === 1
            ? `${lead.title} (${lead.release_type.toUpperCase()})`
            : `${lead.artist_name} — ${lead.title} & more`,
        );
        for (const r of fresh) seen.add(r.id);
        localStorage.setItem(RADAR_NOTIFIED_KEY, JSON.stringify([...seen].slice(-200)));
      }
    } catch {
      // ignore localStorage errors
    }
  }, [isOnline, radar]);

  const { data: jobs = [] } = useLiveDownloadJobs();
  const activeJobs = isOnline
    ? jobs.filter(
        (j) =>
          j.status === 'queued' ||
          j.status === 'awaiting_selection' ||
          j.status === 'searching' ||
          j.status === 'downloading' ||
          j.status === 'verifying' ||
          j.status === 'importing',
      )
    : [];
  const totalSpeed = activeJobs.reduce((acc, j) => acc + (j.speed_bps || 0), 0);
  const completedImports = isOnline
    ? jobs.filter((j) => j.status === 'completed' && j.forensics_json).slice(0, 8)
    : [];

  const slskdLabel = !isOnline
    ? 'PC OFFLINE'
    : slskd?.logged_in
      ? 'PC ONLINE · SLSKD READY'
      : slskd?.paused_by_user
        ? 'PC ONLINE · SLSKD PAUSED'
        : 'PC ONLINE · SLSKD STARTING';

  const ledTone = !isOnline
    ? 'offline'
    : activeJobs.length > 0
      ? 'active'
      : slskd?.logged_in
        ? 'online'
        : slskd?.paused_by_user
          ? 'paused'
          : 'offline';

  const grabMissingGroup = (g: MissingAlbumGroup) => {
    hapticMedium();
    enqueueMut.mutate({
      items: g.tracks.map((t) => ({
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
      })),
      toastTitle: `Grabbing ${g.tracks.length} tracks`,
      toastSubtitle: g.album_title,
    });
  };

  const grabRadarDrop = async (rel: RadarRelease) => {
    hapticMedium();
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
      toastTitle: `Grabbing ${targets.length} tracks`,
      toastSubtitle: `${rel.artist_name} · ${rel.title}`,
    });
  };

  return (
    <div className="space-y-4">
      {/* Live PC Status Banner */}
      <div className="flex items-center justify-between gap-2 rounded-2xl border border-[#f3efe6]/[0.08] bg-[#151412] px-4 py-3">
        <button
          type="button"
          onClick={() => {
            hapticTap();
            onOpenSettings();
          }}
          className="flex min-w-0 items-center gap-2.5 text-left"
        >
          <HardwareLed tone={ledTone} />
          <div className="min-w-0">
            <p className="truncate font-mono-spec text-[12px] font-medium uppercase text-[#f3efe6]">
              {slskdLabel}
            </p>
            <p className="truncate text-[12px] text-[#a8a095]">
              {isOnline
                ? `${stats?.total_tracks ?? '—'} tracks · ${stats?.total_albums ?? '—'} releases`
                : 'Search Deezer/iTunes in Dig to queue tracks for later'}
            </p>
          </div>
        </button>
        <button
          type="button"
          onClick={() => {
            hapticTap();
            void checkHealth();
          }}
          className="crate-press flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-[#f3efe6]/[0.08] bg-[#1b1917] text-[#a8a095]"
          aria-label="Refresh PC status"
        >
          <RefreshCw className="h-4 w-4" />
        </button>
      </div>

      {/* Android APK Update Available Banner */}
      {androidUpdate && (
        <div className="flex items-center justify-between gap-3 rounded-2xl border border-[#d4a853]/40 bg-[#d4a853]/10 px-4 py-3">
          <div className="min-w-0">
            <p className="font-mono-spec text-[12px] font-medium uppercase text-[#d4a853]">
              Update Available · v{androidUpdate.version}
            </p>
            <p className="truncate text-[12.5px] text-[#f3efe6]">
              New Crate Android APK ready on GitHub Releases
            </p>
          </div>
          <a
            href={androidUpdate.apkUrl}
            target="_blank"
            rel="noopener noreferrer"
            onClick={() => hapticMedium()}
            className="crate-press inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-[#e8482c] px-3.5 py-2 font-mono-spec text-[11.5px] font-medium uppercase text-[#f3efe6]"
          >
            <ArrowDownToLine className="h-3.5 w-3.5" /> Install
          </a>
        </div>
      )}

      {/* Pending Offline Queue Banner */}
      {offlineItems.length > 0 && (
        <div className="flex items-center justify-between gap-3 rounded-2xl border border-[#d4a853]/35 bg-[#d4a853]/10 px-4 py-3">
          <div className="min-w-0">
            <p className="font-mono-spec text-[12px] font-medium uppercase text-[#d4a853]">
              {offlineItems.length} Queued Offline
            </p>
            <p className="truncate text-[12.5px] text-[#f3efe6]">
              {isOnline ? 'PC is awake — ready to send to Soulseek.' : 'Will auto-enqueue when PC wakes.'}
            </p>
          </div>
          {isOnline ? (
            <button
              type="button"
              disabled={syncing}
              onClick={() => {
                hapticMedium();
                void flushToPc();
              }}
              className="crate-press shrink-0 rounded-xl bg-[#e8482c] px-3.5 py-2 font-mono-spec text-[11.5px] font-medium uppercase text-[#f3efe6]"
            >
              {syncing ? 'Syncing…' : 'Sync Now'}
            </button>
          ) : (
            <CloudOff className="h-5 w-5 shrink-0 text-[#d4a853]" />
          )}
        </div>
      )}

      {/* Active Transfer Card */}
      {activeJobs.length > 0 && (
        <button
          type="button"
          onClick={() => {
            hapticTap();
            onSwitchTab('deck');
          }}
          className="crate-press block w-full rounded-2xl border border-[#e8482c]/30 bg-[#151412] p-4 text-left"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="font-mono-spec text-[12px] font-medium uppercase text-[#e8482c]">
              {activeJobs.length} Active Transfer{activeJobs.length === 1 ? '' : 's'}
            </span>
            <span className="font-mono-spec text-[12px] text-[#5ea87a]">
              {totalSpeed > 0 ? formatSpeed(totalSpeed) : 'Open Deck →'}
            </span>
          </div>
          <p className="mt-1 truncate text-[14px] font-medium text-[#f3efe6]">
            {activeJobs[0].target_track} — {activeJobs[0].target_artist}
          </p>
          <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-[#f3efe6]/[0.08]">
            <div
              className="h-full rounded-full bg-[#e8482c] transition-all duration-150"
              style={{ width: `${Math.max(8, Math.round(activeJobs[0].progress * 100))}%` }}
            />
          </div>
        </button>
      )}

      {!isOnline ? (
        <div className="rounded-2xl border border-[#f3efe6]/[0.08] bg-[#151412] p-5 text-center space-y-3">
          <CloudOff className="mx-auto h-8 w-8 text-[#a8a095]" />
          <div>
            <p className="text-[16px] font-semibold text-[#f3efe6]">PC Desk is Asleep</p>
            <p className="mt-1 text-[13px] text-[#a8a095]">
              You can still dig public Deezer &amp; iTunes catalogs on your phone and queue tracks for automatic download as soon as your PC wakes up.
            </p>
          </div>
          <div className="flex justify-center gap-2.5 pt-1">
            <button
              type="button"
              onClick={() => {
                hapticTap();
                onSwitchTab('dig');
              }}
              className="crate-press rounded-xl bg-[#e8482c] px-4 py-2.5 font-mono-spec text-[12px] font-medium uppercase text-[#f3efe6]"
            >
              Dig &amp; Queue Offline
            </button>
            {offlineItems.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  hapticTap();
                  onSwitchTab('deck');
                }}
                className="crate-press rounded-xl border border-[#f3efe6]/[0.10] bg-[#1b1917] px-4 py-2.5 font-mono-spec text-[12px] uppercase text-[#f3efe6]"
              >
                View Queue ({offlineItems.length})
              </button>
            )}
          </div>
        </div>
      ) : (
        <>
          {/* Telemetry & Missing Card */}
          <div className="grid grid-cols-2 gap-3">
            <button
              type="button"
              onClick={() => {
                hapticTap();
                onSwitchTab('shelf', 'wanted');
              }}
              className="crate-press rounded-2xl border border-[#f3efe6]/[0.08] bg-[#151412] p-3.5 text-left"
            >
              <p className="font-mono-spec text-[11px] uppercase text-[#6e675e]">Missing</p>
              <p className="mt-1 font-mono-spec text-[22px] font-semibold text-[#e8482c]">
                {missing?.total_missing_tracks ?? 0}
              </p>
              <p className="mt-0.5 text-[12px] text-[#a8a095]">
                {missing?.groups.length ?? 0} incomplete
              </p>
            </button>

            <button
              type="button"
              onClick={() => {
                hapticTap();
                onSwitchTab('shelf', 'lab');
              }}
              className="crate-press rounded-2xl border border-[#f3efe6]/[0.08] bg-[#151412] p-3.5 text-left"
            >
              <p className="font-mono-spec text-[11px] uppercase text-[#6e675e]">Upgradeable MP3</p>
              <p className="mt-1 font-mono-spec text-[22px] font-semibold text-[#d98a36]">
                {stats?.mp3_count ?? 0}
              </p>
              <p className="mt-0.5 text-[12px] text-[#a8a095]">
                {stats?.hires_count ?? 0} hi-res verified
              </p>
            </button>
          </div>

          {/* New Releases Radar Horizontal Rail */}
          {radar && radar.releases.length > 0 && (
            <section className="space-y-2.5">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-1.5">
                  <Radio className="h-3.5 w-3.5 text-[#e8482c]" />
                  <h2 className="font-mono-spec text-[12px] uppercase tracking-wider text-[#a8a095]">
                    New Drops ({radar.releases.length})
                  </h2>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    hapticTap();
                    refreshRadarMut.mutate();
                  }}
                  className="inline-flex items-center gap-1 font-mono-spec text-[11px] uppercase text-[#a8a095]"
                >
                  <RefreshCw className={`h-3 w-3 ${refreshRadarMut.isPending ? 'animate-spin' : ''}`} />
                  Refresh
                </button>
              </div>
              <div className="-mx-4 flex gap-3 overflow-x-auto px-4 pb-1">
                {radar.releases.map((rel) => (
                  <div
                    key={`${rel.provider}-${rel.id}`}
                    className="relative w-36 shrink-0 rounded-2xl border border-[#f3efe6]/[0.08] bg-[#151412] p-2"
                  >
                    <button
                      type="button"
                      onClick={() => {
                        hapticTap();
                        dismissRadarMut.mutate(rel.id);
                      }}
                      aria-label="Dismiss drop"
                      className="absolute right-3 top-3 z-10 flex h-6 w-6 items-center justify-center rounded-full bg-[#0e0d0c]/85 text-[#a8a095]"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        hapticTap();
                        onOpenCatalogAlbum(rel.provider, rel.id);
                      }}
                      className="w-full text-left"
                    >
                      <div className="relative aspect-square overflow-hidden rounded-xl bg-[#1b1917]">
                        {rel.cover_url ? (
                          <img
                            src={rel.cover_url}
                            alt={rel.title}
                            loading="lazy"
                            decoding="async"
                            className="h-full w-full object-cover"
                          />
                        ) : (
                          <div className="flex h-full w-full items-center justify-center text-[#6e675e]">
                            <Disc3 className="h-6 w-6" />
                          </div>
                        )}
                        <span className="absolute left-1.5 bottom-1.5 rounded bg-[#0e0d0c]/85 px-1.5 py-0.5 font-mono-spec text-[10px] uppercase text-[#e8482c]">
                          {rel.days_ago === 0 ? 'TODAY' : `${rel.days_ago}D`}
                        </span>
                      </div>
                      <p className="mt-1.5 truncate text-[13px] font-medium text-[#f3efe6]">
                        {rel.title}
                      </p>
                      <p className="truncate text-[11.5px] text-[#a8a095]">{rel.artist_name}</p>
                    </button>
                    <button
                      type="button"
                      onClick={() => void grabRadarDrop(rel)}
                      className="crate-press mt-2 inline-flex w-full items-center justify-center gap-1 rounded-xl bg-[#e8482c] py-1.5 font-mono-spec text-[11px] font-medium uppercase text-[#f3efe6]"
                    >
                      <Download className="h-3 w-3" /> Grab
                    </button>
                  </div>
                ))}
              </div>
            </section>
          )}

          {/* Finish These Records */}
          {missing && missing.groups.length > 0 && (
            <section className="space-y-2.5">
              <div className="flex items-center justify-between">
                <h2 className="font-mono-spec text-[12px] uppercase tracking-wider text-[#a8a095]">
                  Finish These Records
                </h2>
                <button
                  type="button"
                  onClick={() => {
                    hapticTap();
                    onSwitchTab('shelf', 'wanted');
                  }}
                  className="inline-flex items-center gap-1 font-mono-spec text-[11.5px] uppercase text-[#e8482c]"
                >
                  All <ArrowRight className="h-3.5 w-3.5" />
                </button>
              </div>
              <div className="space-y-2">
                {missing.groups.slice(0, 4).map((g) => (
                  <div
                    key={g.catalog_album_id}
                    className="flex items-center gap-3 rounded-2xl border border-[#f3efe6]/[0.08] bg-[#151412] p-2.5"
                  >
                    <button
                      type="button"
                      onClick={() => {
                        hapticTap();
                        onOpenCatalogAlbum('deezer', g.catalog_album_id, g.local_album_id);
                      }}
                      className="flex min-w-0 flex-1 items-center gap-3 text-left"
                    >
                      <div className="h-12 w-12 shrink-0 overflow-hidden rounded-xl bg-[#1b1917]">
                        {g.cover_url ? (
                          <img src={g.cover_url} alt={g.album_title} className="h-full w-full object-cover" />
                        ) : (
                          <div className="flex h-full w-full items-center justify-center text-[#6e675e]">
                            <Disc3 className="h-5 w-5" />
                          </div>
                        )}
                      </div>
                      <div className="min-w-0">
                        <p className="truncate text-[14px] font-medium text-[#f3efe6]">
                          {g.album_title}
                        </p>
                        <p className="truncate text-[12.5px] text-[#a8a095]">{g.artist_name}</p>
                        <p className="font-mono-spec text-[11px] text-[#e8482c]">
                          {g.owned_count}/{g.total_count} · {g.tracks.length} missing
                        </p>
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={() => grabMissingGroup(g)}
                      className="crate-press inline-flex shrink-0 items-center gap-1 rounded-xl bg-[#e8482c] px-3 py-2 font-mono-spec text-[11.5px] font-medium uppercase text-[#f3efe6]"
                    >
                      <Download className="h-3.5 w-3.5" /> Grab
                    </button>
                  </div>
                ))}
              </div>
            </section>
          )}

          {/* Recently Added Horizontal Rail */}
          {recentAlbums.length > 0 && (
            <section className="space-y-2.5">
              <div className="flex items-center justify-between">
                <h2 className="font-mono-spec text-[12px] uppercase tracking-wider text-[#a8a095]">
                  Recently Added
                </h2>
                <button
                  type="button"
                  onClick={() => {
                    hapticTap();
                    onSwitchTab('shelf', 'albums');
                  }}
                  className="inline-flex items-center gap-1 font-mono-spec text-[11.5px] uppercase text-[#a8a095]"
                >
                  Shelf <ArrowRight className="h-3.5 w-3.5" />
                </button>
              </div>
              <div className="-mx-4 flex gap-3 overflow-x-auto px-4 pb-1">
                {recentAlbums.map((alb) => (
                  <button
                    key={alb.id}
                    type="button"
                    onClick={() => {
                      hapticTap();
                      onOpenLocalAlbum(alb.id);
                    }}
                    className="crate-press w-32 shrink-0 text-left"
                  >
                    <div className="aspect-square overflow-hidden rounded-xl border border-[#f3efe6]/[0.08] bg-[#151412]">
                      <img
                        src={mediaUrl(`/api/v1/artwork/album/${alb.id}?size=320`) ?? ''}
                        alt={alb.title}
                        loading="lazy"
                        decoding="async"
                        className="h-full w-full object-cover"
                        onError={(e) => {
                          e.currentTarget.style.display = 'none';
                        }}
                      />
                    </div>
                    <p className="mt-1.5 truncate text-[13px] font-medium text-[#f3efe6]">
                      {alb.title}
                    </p>
                    <p className="truncate text-[11.5px] text-[#a8a095]">{alb.artist_name}</p>
                  </button>
                ))}
              </div>
            </section>
          )}

          {/* Recent Verified Imports */}
          {completedImports.length > 0 && (
            <section className="space-y-2.5">
              <h2 className="font-mono-spec text-[12px] uppercase tracking-wider text-[#a8a095]">
                Verified Imports
              </h2>
              <div className="space-y-2">
                {completedImports.map((j) => {
                  let report: ForensicsReport | null = null;
                  try {
                    report = j.forensics_json ? (JSON.parse(j.forensics_json) as ForensicsReport) : null;
                  } catch {
                    report = null;
                  }
                  if (!report) return null;
                  return (
                    <button
                      key={j.id}
                      type="button"
                      onClick={() => {
                        hapticTap();
                        onOpenCert({
                          title: j.target_track,
                          artist: j.target_artist,
                          album: j.target_album,
                          peerSource: j.chosen_peer,
                          report: report!,
                        });
                      }}
                      className="crate-press flex w-full items-center justify-between gap-3 rounded-2xl border border-[#f3efe6]/[0.08] bg-[#151412] px-3.5 py-2.5 text-left"
                    >
                      <div className="min-w-0">
                        <p className="truncate text-[13.5px] font-medium text-[#f3efe6]">
                          {j.target_track}
                        </p>
                        <p className="truncate text-[12px] text-[#a8a095]">
                          {j.target_artist} · {j.chosen_peer ?? 'local'}
                        </p>
                      </div>
                      <div className="flex shrink-0 items-center gap-1.5">
                        <MasterStampIcon className="h-4 w-4 text-[#d4a853]" />
                        <QualityBadge
                          tier={
                            (report.bit_depth ?? 16) >= 24 && (report.sample_rate ?? 44100) > 44100
                              ? 'hires_verified'
                              : 'cd_verified'
                          }
                          codec={report.codec}
                        />
                      </div>
                    </button>
                  );
                })}
              </div>
            </section>
          )}
        </>
      )}
    </div>
  );
}
