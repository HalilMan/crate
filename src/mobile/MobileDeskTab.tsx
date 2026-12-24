import { useEffect } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../api/client';
import type { ForensicsReport, MissingAlbumGroup, RadarRelease } from '../api/types';
import { QualityBadge } from '../components/QualityBadge';
import { mediaUrl, useConnectionStore } from '../state/connection';
import {
  formatSpeed,
  useEnqueueDownloads,
  useLiveDownloadJobs,
} from '../state/downloadsUi';
import { useOfflineQueueStore } from '../state/offlineQueue';
import { useUpdaterStore } from '../state/updater';
import { Badge, Button, Card, CoverImage, Icon, IconButton } from '../ui';
import { hapticMedium, notifyMobile } from './mobileNative';
import type { MobileCertPayload } from './MobileSheets';

const RADAR_NOTIFIED_KEY = 'crate.radar.notified.v1';

export function MobileDeskTab({
  onSwitchTab,
  onOpenLocalAlbum,
  onOpenCatalogAlbum,
  onOpenCert,
  onOpenSettings,
}: {
  onSwitchTab: (
    tab: 'desk' | 'dig' | 'shelf' | 'deck',
    shelfSub?: 'albums' | 'artists' | 'wanted' | 'lab',
  ) => void;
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
          fresh.length === 1
            ? `New Drop: ${lead.artist_name}`
            : `${fresh.length} New Followed Drops`,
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
    ? 'PC Offline'
    : slskd?.logged_in
      ? 'PC Online · Soulseek Ready'
      : slskd?.paused_by_user
        ? 'PC Online · Soulseek Paused'
        : 'PC Online · Soulseek Starting';

  const dotColor = !isOnline
    ? 'var(--pd-ink-3)'
    : activeJobs.length > 0
      ? 'var(--pd-accent)'
      : slskd?.logged_in
        ? 'var(--pd-ok)'
        : slskd?.paused_by_user
          ? 'var(--pd-warn)'
          : 'var(--pd-ink-3)';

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
      <Card padding="sm" className="flex items-center justify-between gap-2 px-4 py-3">
        <button
          type="button"
          onClick={onOpenSettings}
          className="flex min-w-0 items-center gap-2.5 text-left"
        >
          <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: dotColor }} />
          <div className="min-w-0">
            <p className="pd-body-sm truncate font-medium text-[var(--pd-ink-1)]">{slskdLabel}</p>
            <p className="pd-caption pd-tabular truncate text-[var(--pd-ink-2)]">
              {isOnline
                ? `${stats?.total_tracks ?? '—'} tracks · ${stats?.total_albums ?? '—'} releases`
                : 'Search Deezer/iTunes in Search to queue tracks for later'}
            </p>
          </div>
        </button>
        <IconButton
          icon="refresh"
          size="sm"
          variant="secondary"
          onClick={() => void checkHealth()}
          label="Refresh PC status"
        />
      </Card>

      {/* Android APK Update Available Banner */}
      {androidUpdate && (
        <Card
          padding="sm"
          style={{
            backgroundColor: 'color-mix(in srgb, var(--pd-warn) 10%, var(--pd-surface-2))',
            borderColor: 'color-mix(in srgb, var(--pd-warn) 35%, transparent)',
          }}
          className="flex items-center justify-between gap-3 px-4 py-3"
        >
          <div className="min-w-0">
            <p className="pd-caption pd-tabular font-semibold text-[var(--pd-warn)]">
              Update Available · v{androidUpdate.version}
            </p>
            <p className="pd-body-sm truncate text-[var(--pd-ink-1)]">
              New Crate Android APK ready on GitHub Releases
            </p>
          </div>
          <a
            href={androidUpdate.apkUrl}
            target="_blank"
            rel="noopener noreferrer"
            style={{
              height: 'var(--pd-h-sm)',
              borderRadius: 'var(--r-pill)',
              backgroundColor: 'var(--pd-accent)',
              color: 'var(--pd-accent-ink)',
            }}
            className="pd-press pd-caption inline-flex shrink-0 items-center gap-1.5 px-3.5 font-medium"
          >
            <Icon name="download" size={16} /> Install
          </a>
        </Card>
      )}

      {/* Pending Offline Queue Banner */}
      {offlineItems.length > 0 && (
        <Card
          padding="sm"
          style={{
            backgroundColor: 'color-mix(in srgb, var(--pd-warn) 10%, var(--pd-surface-2))',
            borderColor: 'color-mix(in srgb, var(--pd-warn) 35%, transparent)',
          }}
          className="flex items-center justify-between gap-3 px-4 py-3"
        >
          <div className="min-w-0">
            <p className="pd-caption pd-tabular font-semibold text-[var(--pd-warn)]">
              {offlineItems.length} Queued Offline
            </p>
            <p className="pd-body-sm truncate text-[var(--pd-ink-1)]">
              {isOnline
                ? 'PC is awake — ready to send to Soulseek.'
                : 'Will auto-enqueue when PC wakes.'}
            </p>
          </div>
          {isOnline ? (
            <Button
              variant="primary"
              size="sm"
              loading={syncing}
              onClick={() => {
                hapticMedium();
                void flushToPc();
              }}
            >
              Sync Now
            </Button>
          ) : (
            <Icon name="cloud_off" size={20} className="shrink-0 text-[var(--pd-warn)]" />
          )}
        </Card>
      )}

      {/* Active Transfer Card */}
      {activeJobs.length > 0 && (
        <Card
          padding="md"
          interactive
          onClick={() => onSwitchTab('deck')}
          style={{
            borderColor: 'color-mix(in srgb, var(--pd-accent) 35%, transparent)',
          }}
          className="space-y-2"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="pd-caption pd-tabular font-semibold text-[var(--pd-accent)]">
              {activeJobs.length} Active Transfer{activeJobs.length === 1 ? '' : 's'}
            </span>
            <span className="pd-caption pd-tabular text-[var(--pd-ok)]">
              {totalSpeed > 0 ? formatSpeed(totalSpeed) : 'Open Downloads →'}
            </span>
          </div>
          <p className="pd-body-md truncate font-medium text-[var(--pd-ink-1)]">
            {activeJobs[0].target_track} — {activeJobs[0].target_artist}
          </p>
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--pd-surface-3)]">
            <div
              className="h-full rounded-full bg-[var(--pd-accent)] transition-all duration-150"
              style={{ width: `${Math.max(8, Math.round(activeJobs[0].progress * 100))}%` }}
            />
          </div>
        </Card>
      )}

      {!isOnline ? (
        <Card padding="lg" className="space-y-3 text-center">
          <div className="flex justify-center">
            <Icon name="cloud_off" size={32} className="text-[var(--pd-ink-2)]" />
          </div>
          <div>
            <p className="pd-heading-sm text-[var(--pd-ink-1)]">PC Desk is Asleep</p>
            <p className="pd-body-sm mt-1 text-[var(--pd-ink-2)]">
              You can still search public Deezer &amp; iTunes catalogs on your phone and queue
              tracks for automatic download as soon as your PC wakes up.
            </p>
          </div>
          <div className="flex justify-center gap-2 pt-1">
            <Button variant="primary" size="md" icon="search" onClick={() => onSwitchTab('dig')}>
              Search &amp; Queue Offline
            </Button>
            {offlineItems.length > 0 && (
              <Button variant="secondary" size="md" onClick={() => onSwitchTab('deck')}>
                Queue ({offlineItems.length})
              </Button>
            )}
          </div>
        </Card>
      ) : (
        <>
          {/* Highlights Summary Grid */}
          <div className="grid grid-cols-2 gap-3">
            <Card
              padding="md"
              interactive
              onClick={() => onSwitchTab('shelf', 'wanted')}
              className="text-left"
            >
              <p className="pd-caption text-[var(--pd-ink-2)]">Missing Tracks</p>
              <p className="pd-display-md pd-tabular mt-1 text-[var(--pd-accent)]">
                {missing?.total_missing_tracks ?? 0}
              </p>
              <p className="pd-caption pd-tabular mt-0.5 text-[var(--pd-ink-2)]">
                {missing?.groups.length ?? 0} incomplete
              </p>
            </Card>

            <Card
              padding="md"
              interactive
              onClick={() => onSwitchTab('shelf', 'lab')}
              className="text-left"
            >
              <p className="pd-caption text-[var(--pd-ink-2)]">Upgradeable MP3</p>
              <p className="pd-display-md pd-tabular mt-1 text-[var(--pd-warn)]">
                {stats?.mp3_count ?? 0}
              </p>
              <p className="pd-caption pd-tabular mt-0.5 text-[var(--pd-ink-2)]">
                {stats?.hires_count ?? 0} hi-res verified
              </p>
            </Card>
          </div>

          {/* New Releases Radar Horizontal Rail */}
          {radar && radar.releases.length > 0 && (
            <section className="space-y-2.5">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-1.5">
                  <Icon name="podcasts" size={18} className="text-[var(--pd-accent)]" />
                  <h2 className="pd-heading-sm text-[var(--pd-ink-1)]">
                    New Drops ({radar.releases.length})
                  </h2>
                </div>
                <Button
                  variant="ghost"
                  size="sm"
                  icon="refresh"
                  loading={refreshRadarMut.isPending}
                  onClick={() => refreshRadarMut.mutate()}
                >
                  Refresh
                </Button>
              </div>
              <div className="-mx-4 flex gap-3 overflow-x-auto px-4 pb-1">
                {radar.releases.map((rel) => (
                  <Card
                    key={`${rel.provider}-${rel.id}`}
                    padding="none"
                    className="relative w-36 shrink-0 p-2"
                  >
                    <button
                      type="button"
                      onClick={() => dismissRadarMut.mutate(rel.id)}
                      aria-label="Dismiss drop"
                      className="absolute right-3 top-3 z-10 flex h-6 w-6 items-center justify-center rounded-full bg-black/75 text-white"
                    >
                      <Icon name="close" size={14} />
                    </button>
                    <button
                      type="button"
                      onClick={() => onOpenCatalogAlbum(rel.provider, rel.id)}
                      className="w-full text-left"
                    >
                      <div className="relative aspect-square">
                        <CoverImage
                          src={rel.cover_url}
                          alt={rel.title}
                          radius="md"
                          className="h-full w-full"
                        />
                        <span
                          style={{ borderRadius: 'var(--r-sm)' }}
                          className="pd-micro pd-tabular absolute left-1.5 bottom-1.5 bg-black/80 px-1.5 py-0.5 text-[var(--pd-accent)]"
                        >
                          {rel.days_ago === 0 ? 'Today' : `${rel.days_ago}d`}
                        </span>
                      </div>
                      <p className="pd-body-sm mt-1.5 truncate font-medium text-[var(--pd-ink-1)]">
                        {rel.title}
                      </p>
                      <p className="pd-caption truncate text-[var(--pd-ink-2)]">
                        {rel.artist_name}
                      </p>
                    </button>
                    <Button
                      variant="secondary"
                      size="sm"
                      icon="download"
                      fullWidth
                      className="mt-2"
                      onClick={() => void grabRadarDrop(rel)}
                    >
                      Grab
                    </Button>
                  </Card>
                ))}
              </div>
            </section>
          )}

          {/* Finish These Records */}
          {missing && missing.groups.length > 0 && (
            <section className="space-y-2.5">
              <div className="flex items-center justify-between">
                <h2 className="pd-heading-sm text-[var(--pd-ink-1)]">Finish These Records</h2>
                <Button
                  variant="ghost"
                  size="sm"
                  iconRight="arrow_forward"
                  onClick={() => onSwitchTab('shelf', 'wanted')}
                >
                  All
                </Button>
              </div>
              <div className="space-y-2">
                {missing.groups.slice(0, 4).map((g) => (
                  <Card
                    key={g.catalog_album_id}
                    padding="none"
                    className="flex items-center gap-3 p-2.5"
                  >
                    <button
                      type="button"
                      onClick={() =>
                        onOpenCatalogAlbum('deezer', g.catalog_album_id, g.local_album_id)
                      }
                      className="flex min-w-0 flex-1 items-center gap-3 text-left"
                    >
                      <CoverImage
                        src={g.cover_url}
                        alt={g.album_title}
                        radius="sm"
                        className="h-12 w-12 shrink-0"
                      />
                      <div className="min-w-0">
                        <p className="pd-body-md truncate font-medium text-[var(--pd-ink-1)]">
                          {g.album_title}
                        </p>
                        <p className="pd-caption truncate text-[var(--pd-ink-2)]">
                          {g.artist_name}
                        </p>
                        <p className="pd-micro pd-tabular text-[var(--pd-accent)]">
                          {g.owned_count}/{g.total_count} · {g.tracks.length} missing
                        </p>
                      </div>
                    </button>
                    <Button
                      variant="secondary"
                      size="sm"
                      icon="download"
                      onClick={() => grabMissingGroup(g)}
                    >
                      Grab
                    </Button>
                  </Card>
                ))}
              </div>
            </section>
          )}

          {/* Recently Added Horizontal Rail */}
          {recentAlbums.length > 0 && (
            <section className="space-y-2.5">
              <div className="flex items-center justify-between">
                <h2 className="pd-heading-sm text-[var(--pd-ink-1)]">Recently Added</h2>
                <Button
                  variant="ghost"
                  size="sm"
                  iconRight="arrow_forward"
                  onClick={() => onSwitchTab('shelf', 'albums')}
                >
                  Library
                </Button>
              </div>
              <div className="-mx-4 flex gap-3 overflow-x-auto px-4 pb-1">
                {recentAlbums.map((alb) => (
                  <button
                    key={alb.id}
                    type="button"
                    onClick={() => onOpenLocalAlbum(alb.id)}
                    className="pd-press w-32 shrink-0 text-left"
                  >
                    <CoverImage
                      src={mediaUrl(`/api/v1/artwork/album/${alb.id}?size=320`)}
                      alt={alb.title}
                      radius="md"
                      className="aspect-square w-full"
                    />
                    <p className="pd-body-sm mt-1.5 truncate font-medium text-[var(--pd-ink-1)]">
                      {alb.title}
                    </p>
                    <p className="pd-caption truncate text-[var(--pd-ink-2)]">{alb.artist_name}</p>
                  </button>
                ))}
              </div>
            </section>
          )}

          {/* Recent Verified Imports */}
          {completedImports.length > 0 && (
            <section className="space-y-2.5">
              <h2 className="pd-heading-sm text-[var(--pd-ink-1)]">Verified Imports</h2>
              <div className="space-y-2">
                {completedImports.map((j) => {
                  let report: ForensicsReport | null = null;
                  try {
                    report = j.forensics_json
                      ? (JSON.parse(j.forensics_json) as ForensicsReport)
                      : null;
                  } catch {
                    report = null;
                  }
                  if (!report) return null;
                  return (
                    <Card
                      key={j.id}
                      padding="none"
                      interactive
                      onClick={() =>
                        onOpenCert({
                          title: j.target_track,
                          artist: j.target_artist,
                          album: j.target_album,
                          peerSource: j.chosen_peer,
                          report: report!,
                        })
                      }
                      className="flex w-full items-center justify-between gap-3 px-3.5 py-2.5 text-left"
                    >
                      <div className="min-w-0">
                        <p className="pd-body-sm truncate font-medium text-[var(--pd-ink-1)]">
                          {j.target_track}
                        </p>
                        <p className="pd-caption truncate text-[var(--pd-ink-2)]">
                          {j.target_artist} · {j.chosen_peer ?? 'local'}
                        </p>
                      </div>
                      <div className="flex shrink-0 items-center gap-1.5">
                        <Badge tone="ok" icon="verified">
                          Verified
                        </Badge>
                        <QualityBadge
                          tier={
                            (report.bit_depth ?? 16) >= 24 && (report.sample_rate ?? 44100) > 44100
                              ? 'hires_verified'
                              : 'cd_verified'
                          }
                          codec={report.codec}
                        />
                      </div>
                    </Card>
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
