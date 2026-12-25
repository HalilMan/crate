import { useEffect, useMemo, useState, type RefObject } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../api/client';
import type {
  ForensicsReport,
  HomeRecommendationItem,
  MissingAlbumGroup,
  RadarRelease,
} from '../api/types';
import { mediaUrl, useConnectionStore } from '../state/connection';
import {
  formatSpeed,
  useDownloadsUiStore,
  useEnqueueDownloads,
  useLiveDownloadJobs,
} from '../state/downloadsUi';
import { useOfflineQueueStore } from '../state/offlineQueue';
import { useUiPrefsStore } from '../state/uiPrefs';
import { useUpdaterStore } from '../state/updater';
import { Badge, Button, Card, CoverImage, HighlightCard, Icon } from '../ui';
import { hapticMedium, notifyMobile } from './mobileNative';
import type { MobileCertPayload } from './MobileSheets';
import { usePullToRefresh } from './usePullToRefresh';

const RADAR_NOTIFIED_KEY = 'crate.radar.notified.v1';

export function MobileDeskTab({
  scrollRef,
  onSwitchTab,
  onOpenLocalAlbum,
  onOpenCatalogAlbum,
  onOpenCert,
  onOpenSettings,
}: {
  scrollRef?: RefObject<HTMLElement | null>;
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
  const studioTelemetry = useUiPrefsStore((s) => s.studioTelemetry);
  const pushToast = useDownloadsUiStore((s) => s.pushToast);

  const offlineItems = useOfflineQueueStore((s) => s.items);
  const syncing = useOfflineQueueStore((s) => s.syncing);
  const flushToPc = useOfflineQueueStore((s) => s.flushToPc);
  const androidUpdate = useUpdaterStore((s) => s.androidUpdate);
  const checkAndroidUpdate = useUpdaterStore((s) => s.checkAndroid);

  const [grabbingRadarId, setGrabbingRadarId] = useState<string | null>(null);
  const [grabbingRecId, setGrabbingRecId] = useState<string | null>(null);

  useEffect(() => {
    void checkAndroidUpdate(false);
  }, [checkAndroidUpdate]);

  const qc = useQueryClient();
  const enqueueMut = useEnqueueDownloads();

  const { data: stats, refetch: refetchStats } = useQuery({
    queryKey: ['library', 'stats'],
    queryFn: api.getLibraryStats,
    enabled: isOnline,
  });

  const { data: slskd, refetch: refetchSlskd } = useQuery({
    queryKey: ['slskd'],
    queryFn: api.getSlskdStatus,
    enabled: isOnline,
    refetchInterval: isOnline ? 8000 : false,
  });

  const { data: recentAlbums = [], refetch: refetchRecent } = useQuery({
    queryKey: ['library', 'albums', 'recent', 8],
    queryFn: () => api.getAlbums({ sort: 'recent', limit: 8 }),
    enabled: isOnline,
  });

  const { data: missing, refetch: refetchMissing } = useQuery({
    queryKey: ['missing', 'summary'],
    queryFn: api.getMissingSummary,
    enabled: isOnline,
  });

  const { data: radar, refetch: refetchRadar } = useQuery({
    queryKey: ['radar', 'new-drops'],
    queryFn: api.getRadarDrops,
    enabled: isOnline,
  });

  const { data: recommendations, refetch: refetchRecs } = useQuery({
    queryKey: ['catalog', 'recommendations'],
    queryFn: async () => {
      const timeout = new Promise<null>((resolve) => {
        window.setTimeout(() => resolve(null), 10000);
      });
      const res = await Promise.race([api.getHomeRecommendations(false), timeout]);
      return res ?? { generated_at: Date.now(), recommended: [], discography_gaps: [] };
    },
    enabled: isOnline,
    staleTime: 1000 * 60 * 15,
    retry: false,
  });

  const refreshRadarMut = useMutation({
    mutationFn: api.refreshRadarDrops,
    onSuccess: (res) => qc.setQueryData(['radar', 'new-drops'], res),
  });
  const dismissRadarMut = useMutation({
    mutationFn: api.dismissRadarDrop,
    onSuccess: () => qc.invalidateQueries({ queryKey: ['radar', 'new-drops'] }),
  });

  const ptr = usePullToRefresh(scrollRef, async () => {
    await checkHealth();
    if (isOnline) {
      await Promise.allSettled([
        refetchStats(),
        refetchSlskd(),
        refetchRecent(),
        refetchMissing(),
        refetchRadar(),
        refetchRecs(),
      ]);
    }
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
    ? jobs.filter((j) => j.status === 'completed' && j.forensics_json).slice(0, 6)
    : [];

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
    if (grabbingRadarId === rel.id) return;
    setGrabbingRadarId(rel.id);
    try {
      const detail = await api.getCatalogAlbum(rel.provider, rel.id);
      const missingTracks = detail.tracks.filter((t) => !t.local_track_id);
      const targets = missingTracks.length > 0 ? missingTracks : detail.tracks;
      if (!targets.length) {
        pushToast({ title: 'No tracks found for this release', tone: 'error' });
        return;
      }
      hapticMedium();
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
    } catch (err) {
      pushToast({
        title: 'Could not grab release',
        subtitle: (err as Error).message || 'Network or catalog error',
        tone: 'error',
      });
    } finally {
      setGrabbingRadarId(null);
    }
  };

  const grabRecommendation = async (item: HomeRecommendationItem) => {
    if (grabbingRecId === item.id) return;
    setGrabbingRecId(item.id);
    try {
      const detail = await api.getCatalogAlbum(item.provider, item.id);
      const missingTracks = detail.tracks.filter((t) => !t.local_track_id);
      const targets = missingTracks.length > 0 ? missingTracks : detail.tracks;
      if (!targets.length) return;
      hapticMedium();
      enqueueMut.mutate({
        items: targets.map((t) => ({
          target_artist: t.artist_name || item.artist_name,
          target_album: detail.album.title,
          target_track: t.title,
          target_track_number: t.track_number,
          target_disc_number: t.disc_number,
          target_duration_ms: t.duration_ms,
          target_isrc: t.isrc,
          catalog_album_id: detail.album.id,
          catalog_track_id: t.id,
          cover_url: detail.album.cover_url ?? item.cover_url,
        })),
        toastTitle: `Grabbing ${targets.length} tracks`,
        toastSubtitle: `${item.artist_name} · ${item.title}`,
      });
    } catch (err) {
      pushToast({
        title: 'Could not load release',
        subtitle: (err as Error).message,
        tone: 'error',
      });
    } finally {
      setGrabbingRecId(null);
    }
  };

  const highlights = useMemo(() => {
    const cards: Array<{
      key: string;
      eyebrow: string;
      title: string;
      subtitle: string;
      gradient: string;
      accentDot: string;
      coverUrl: string | null;
      ctaLabel: string;
      ctaIcon: string;
      onAction: () => void;
      onOpen: () => void;
    }> = [];

    const leadDrop = radar?.releases?.[0];
    if (leadDrop) {
      cards.push({
        key: `drop-${leadDrop.id}`,
        eyebrow: leadDrop.days_ago === 0 ? 'New Drop · Today' : `New Drop · ${leadDrop.days_ago}d ago`,
        title: leadDrop.title,
        subtitle: `${leadDrop.artist_name} · ${leadDrop.release_type}`,
        gradient:
          'linear-gradient(145deg, color-mix(in srgb, var(--pd-accent) 44%, #18181f) 0%, #14141a 100%)',
        accentDot: 'var(--pd-accent)',
        coverUrl: leadDrop.cover_url,
        ctaLabel: 'Grab Release',
        ctaIcon: 'download',
        onAction: () => void grabRadarDrop(leadDrop),
        onOpen: () => onOpenCatalogAlbum(leadDrop.provider, leadDrop.id),
      });
    }

    const leadMissing = missing?.groups?.[0];
    if (leadMissing) {
      cards.push({
        key: `missing-${leadMissing.catalog_album_id}`,
        eyebrow: 'Almost Complete',
        title: leadMissing.album_title,
        subtitle: `${leadMissing.tracks.length} track${leadMissing.tracks.length === 1 ? '' : 's'} missing · ${leadMissing.artist_name}`,
        gradient:
          'linear-gradient(145deg, color-mix(in srgb, var(--pd-hires) 36%, #18181f) 0%, #14141a 100%)',
        accentDot: 'var(--pd-hires)',
        coverUrl: leadMissing.cover_url,
        ctaLabel: 'Complete Record',
        ctaIcon: 'download',
        onAction: () => grabMissingGroup(leadMissing),
        onOpen: () =>
          onOpenCatalogAlbum('deezer', leadMissing.catalog_album_id, leadMissing.local_album_id),
      });
    }

    if ((stats?.mp3_count ?? 0) > 0) {
      const sample = recentAlbums[0];
      cards.push({
        key: 'mastering-upgrades',
        eyebrow: 'Lossless Upgrades',
        title: `${stats?.mp3_count ?? 0} Lossy Tracks`,
        subtitle: 'Upgrade MP3 rips to verified FLAC masters',
        gradient:
          'linear-gradient(145deg, color-mix(in srgb, var(--pd-warn) 34%, #18181f) 0%, #14141a 100%)',
        accentDot: 'var(--pd-warn)',
        coverUrl: sample ? mediaUrl(`/api/v1/artwork/album/${sample.id}?size=320`) : null,
        ctaLabel: 'Open Mastering',
        ctaIcon: 'equalizer',
        onAction: () => onSwitchTab('shelf', 'lab'),
        onOpen: () => onSwitchTab('shelf', 'lab'),
      });
    }

    const vaultAlbum = recentAlbums[cards.length % Math.max(1, recentAlbums.length)];
    if (vaultAlbum) {
      cards.push({
        key: `vault-${vaultAlbum.id}`,
        eyebrow: 'From Your Vault',
        title: vaultAlbum.title,
        subtitle: `${vaultAlbum.artist_name} · ${stats?.hires_count ?? 0} Hi-Res verified`,
        gradient:
          'linear-gradient(145deg, color-mix(in srgb, var(--pd-ok) 30%, #18181f) 0%, #14141a 100%)',
        accentDot: 'var(--pd-ok)',
        coverUrl: mediaUrl(`/api/v1/artwork/album/${vaultAlbum.id}?size=320`),
        ctaLabel: 'Open Record',
        ctaIcon: 'album',
        onAction: () => onOpenLocalAlbum(vaultAlbum.id),
        onOpen: () => onOpenLocalAlbum(vaultAlbum.id),
      });
    }

    return cards;
  }, [radar, missing, stats, recentAlbums]);

  const recommendedAlbums = recommendations?.recommended ?? [];
  const showSoulseekWarning = isOnline && Boolean(slskd?.paused_by_user);

  return (
    <div {...ptr.handlers} className="space-y-6">
      {ptr.pullDist > 16 && (
        <div className="pd-caption flex items-center justify-center gap-1.5 py-1 text-[var(--pd-ink-2)]">
          <Icon
            name="refresh"
            size={18}
            className={ptr.ready ? 'text-[var(--pd-accent)]' : ''}
          />
          <span>{ptr.ready ? 'Release to refresh' : 'Pull to refresh'}</span>
        </div>
      )}

      {/* Warning-only Soulseek paused banner (never shown when healthy) */}
      {showSoulseekWarning && (
        <Card
          padding="sm"
          style={{
            backgroundColor: 'color-mix(in srgb, var(--pd-warn) 10%, var(--pd-surface-2))',
            border: '1px solid color-mix(in srgb, var(--pd-warn) 32%, transparent)',
          }}
          className="flex min-h-[52px] items-center justify-between gap-3 px-4 py-3"
        >
          <div className="flex min-w-0 items-center gap-2.5">
            <Icon name="pause_circle" size={20} filled className="shrink-0 text-[var(--pd-warn)]" />
            <div className="min-w-0">
              <p className="pd-body-sm truncate font-medium text-[var(--pd-ink-1)]">
                Soulseek is paused on PC
              </p>
              <p className="pd-caption truncate text-[var(--pd-ink-2)]">
                Downloads will wait until resumed
              </p>
            </div>
          </div>
          <Button variant="secondary" size="lg" onClick={onOpenSettings}>
            Controls
          </Button>
        </Card>
      )}

      {/* Android APK Update Available Banner */}
      {androidUpdate && (
        <Card
          padding="sm"
          style={{
            backgroundColor: 'color-mix(in srgb, var(--pd-warn) 10%, var(--pd-surface-2))',
            border: '1px solid color-mix(in srgb, var(--pd-warn) 32%, transparent)',
          }}
          className="flex items-center justify-between gap-3 px-4 py-3"
        >
          <div className="min-w-0">
            <p className="pd-caption pd-tabular font-semibold text-[var(--pd-warn)]">
              Update Available · v{androidUpdate.version}
            </p>
            <p className="pd-body-sm truncate text-[var(--pd-ink-1)]">
              New Crate Android APK ready
            </p>
          </div>
          <a
            href={androidUpdate.apkUrl}
            target="_blank"
            rel="noopener noreferrer"
            style={{
              height: 'var(--pd-h-lg)',
              borderRadius: 'var(--r-pill)',
              backgroundColor: 'var(--pd-accent)',
              color: 'var(--pd-accent-ink)',
            }}
            className="pd-press pd-body-sm inline-flex shrink-0 items-center gap-1.5 px-4 font-medium"
          >
            <Icon name="download" size={18} /> Install
          </a>
        </Card>
      )}

      {/* Pending Offline Queue Banner */}
      {offlineItems.length > 0 && (
        <Card
          padding="sm"
          style={{
            backgroundColor: 'color-mix(in srgb, var(--pd-warn) 10%, var(--pd-surface-2))',
            border: '1px solid color-mix(in srgb, var(--pd-warn) 32%, transparent)',
          }}
          className="flex items-center justify-between gap-3 px-4 py-3"
        >
          <div className="min-w-0">
            <p className="pd-caption pd-tabular font-semibold text-[var(--pd-warn)]">
              {offlineItems.length} Queued Offline
            </p>
            <p className="pd-body-sm truncate text-[var(--pd-ink-1)]">
              {isOnline ? 'PC awake — ready to sync.' : 'Will auto-enqueue when PC wakes.'}
            </p>
          </div>
          {isOnline ? (
            <Button
              variant="primary"
              size="lg"
              loading={syncing}
              onClick={() => void flushToPc()}
            >
              Sync Now
            </Button>
          ) : (
            <Icon name="cloud_off" size={22} className="shrink-0 text-[var(--pd-warn)]" />
          )}
        </Card>
      )}

      {/* Active Transfer Banner */}
      {activeJobs.length > 0 && (
        <Card
          padding="md"
          interactive
          onClick={() => onSwitchTab('deck')}
          style={{
            border: '1px solid color-mix(in srgb, var(--pd-accent) 32%, transparent)',
          }}
          className="space-y-2.5"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="pd-caption pd-tabular font-semibold text-[var(--pd-accent)]">
              {activeJobs.length} Active Transfer{activeJobs.length === 1 ? '' : 's'}
            </span>
            <span className="pd-caption pd-tabular text-[var(--pd-ok)]">
              {studioTelemetry && totalSpeed > 0 ? formatSpeed(totalSpeed) : 'Open Downloads'}
            </span>
          </div>
          <p className="pd-body-md truncate font-medium text-[var(--pd-ink-1)]">
            {activeJobs[0].target_track} — {activeJobs[0].target_artist}
          </p>
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--pd-surface-3)]">
            <div
              className="h-full rounded-full bg-[var(--pd-accent)] transition-[width] duration-200"
              style={{
                width: `${Math.max(8, Math.min(100, Math.round(activeJobs[0].progress || 0)))}%`,
              }}
            />
          </div>
        </Card>
      )}

      {!isOnline ? (
        <Card radius="xl" padding="lg" className="space-y-4 text-center">
          <div className="flex justify-center">
            <Icon name="cloud_off" size={32} className="text-[var(--pd-ink-2)]" />
          </div>
          <div>
            <p className="pd-heading-sm text-[var(--pd-ink-1)]">PC is Offline</p>
            <p className="pd-body-sm mt-1 text-[var(--pd-ink-2)]">
              Search public Deezer &amp; iTunes catalogs on your phone and queue tracks for
              automatic download as soon as your PC wakes up.
            </p>
          </div>
          <div className="flex flex-wrap justify-center gap-2 pt-1">
            <Button variant="primary" size="lg" icon="search" onClick={() => onSwitchTab('dig')}>
              Search &amp; Queue Offline
            </Button>
            {offlineItems.length > 0 && (
              <Button variant="secondary" size="lg" onClick={() => onSwitchTab('deck')}>
                Queue ({offlineItems.length})
              </Button>
            )}
          </div>
        </Card>
      ) : (
        <>
          {/* Section 1: Crate Highlights Horizontal Snap Rail */}
          {highlights.length > 0 && (
            <section className="space-y-3">
              <div className="-mx-4 flex snap-x snap-mandatory gap-3 overflow-x-auto px-4 pb-1 pd-scrollbar-none">
                {highlights.map((card) => (
                  <HighlightCard
                    key={card.key}
                    eyebrow={card.eyebrow}
                    title={card.title}
                    subtitle={card.subtitle}
                    gradient={card.gradient}
                    accentDot={card.accentDot}
                    onClick={card.onOpen}
                    className="w-[84%] max-w-[320px] shrink-0 snap-start cursor-pointer"
                    artwork={
                      card.coverUrl ? (
                        <div className="h-24 w-24 rotate-3 overflow-hidden rounded-[12px] shadow-xl ring-1 ring-white/15">
                          <CoverImage
                            src={card.coverUrl}
                            alt={card.title}
                            radius="md"
                            className="h-full w-full"
                          />
                        </div>
                      ) : undefined
                    }
                    action={
                      <Button
                        variant="secondary"
                        size="lg"
                        icon={card.ctaIcon}
                        onClick={(e) => {
                          e.stopPropagation();
                          card.onAction();
                        }}
                        style={{
                          backgroundColor: 'rgba(255,255,255,0.16)',
                          color: '#ffffff',
                        }}
                      >
                        {card.ctaLabel}
                      </Button>
                    }
                  />
                ))}
              </div>
            </section>
          )}

          {/* Section 2: Recommended For You Horizontal Rail */}
          {recommendedAlbums.length > 0 && (
            <section className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h2 className="pd-heading-sm text-[var(--pd-ink-1)]">Recommended For You</h2>
              </div>
              <div className="-mx-4 flex gap-3 overflow-x-auto px-4 pb-1 pd-scrollbar-none">
                {recommendedAlbums.slice(0, 10).map((item) => (
                  <Card
                    key={`${item.provider}-${item.id}`}
                    radius="lg"
                    padding="none"
                    className="w-40 shrink-0 p-2"
                  >
                    <button
                      type="button"
                      onClick={() => onOpenCatalogAlbum(item.provider, item.id)}
                      className="w-full text-left"
                    >
                      <CoverImage
                        src={item.cover_url}
                        alt={item.title}
                        radius="sm"
                        className="aspect-square w-full"
                      />
                      <p className="pd-body-sm mt-2 truncate font-medium text-[var(--pd-ink-1)]">
                        {item.title}
                      </p>
                      <p className="pd-caption truncate text-[var(--pd-ink-2)]">
                        {item.artist_name}
                      </p>
                    </button>
                    <Button
                      variant="secondary"
                      size="lg"
                      icon="download"
                      fullWidth
                      loading={grabbingRecId === item.id}
                      className="mt-2"
                      onClick={() => void grabRecommendation(item)}
                    >
                      Grab
                    </Button>
                  </Card>
                ))}
              </div>
            </section>
          )}

          {/* Section 3: New Drops Horizontal Rail */}
          {radar && radar.releases.length > 0 && (
            <section className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  <Icon name="podcasts" size={20} className="text-[var(--pd-accent)]" />
                  <h2 className="pd-heading-sm text-[var(--pd-ink-1)]">
                    New Drops ({radar.releases.length})
                  </h2>
                </div>
                <Button
                  variant="ghost"
                  size="lg"
                  icon="refresh"
                  loading={refreshRadarMut.isPending}
                  onClick={() => refreshRadarMut.mutate()}
                >
                  Refresh
                </Button>
              </div>
              <div className="-mx-4 flex gap-3 overflow-x-auto px-4 pb-1 pd-scrollbar-none">
                {radar.releases.map((rel) => (
                  <Card
                    key={`${rel.provider}-${rel.id}`}
                    radius="lg"
                    padding="none"
                    className="relative w-40 shrink-0 p-2"
                  >
                    <button
                      type="button"
                      onClick={() => dismissRadarMut.mutate(rel.id)}
                      aria-label={`Dismiss ${rel.title}`}
                      className="absolute right-1 top-1 z-10 flex h-11 w-11 items-center justify-center"
                    >
                      <span className="flex h-7 w-7 items-center justify-center rounded-full bg-black/75 text-white">
                        <Icon name="close" size={16} />
                      </span>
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
                          radius="sm"
                          className="h-full w-full"
                        />
                        <span
                          style={{ borderRadius: 'var(--r-sm)' }}
                          className="pd-micro pd-tabular absolute bottom-1.5 left-1.5 bg-black/80 px-1.5 py-0.5 text-[var(--pd-accent)]"
                        >
                          {rel.days_ago === 0 ? 'Today' : `${rel.days_ago}d`}
                        </span>
                      </div>
                      <p className="pd-body-sm mt-2 truncate font-medium text-[var(--pd-ink-1)]">
                        {rel.title}
                      </p>
                      <p className="pd-caption truncate text-[var(--pd-ink-2)]">
                        {rel.artist_name}
                      </p>
                    </button>
                    <Button
                      variant="secondary"
                      size="lg"
                      icon="download"
                      fullWidth
                      loading={grabbingRadarId === rel.id}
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

          {/* Section 4: Finish These Records */}
          {missing && missing.groups.length > 0 && (
            <section className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h2 className="pd-heading-sm text-[var(--pd-ink-1)]">Finish These Records</h2>
                <Button
                  variant="ghost"
                  size="lg"
                  iconRight="arrow_forward"
                  onClick={() => onSwitchTab('shelf', 'wanted')}
                >
                  All
                </Button>
              </div>
              <div className="space-y-2.5">
                {missing.groups.slice(0, 4).map((g) => (
                  <Card
                    key={g.catalog_album_id}
                    radius="lg"
                    padding="none"
                    className="flex min-h-[64px] items-center gap-3 p-2.5"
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
                      size="lg"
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

          {/* Section 5: Recently Added (2-Column Concentric Album Grid) */}
          {recentAlbums.length > 0 && (
            <section className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h2 className="pd-heading-sm text-[var(--pd-ink-1)]">Recently Added</h2>
                <Button
                  variant="ghost"
                  size="lg"
                  iconRight="arrow_forward"
                  onClick={() => onSwitchTab('shelf', 'albums')}
                >
                  Library
                </Button>
              </div>
              <div className="grid grid-cols-2 gap-3">
                {recentAlbums.slice(0, 6).map((alb) => (
                  <Card
                    key={alb.id}
                    radius="lg"
                    padding="none"
                    interactive
                    onClick={() => onOpenLocalAlbum(alb.id)}
                    className="p-2 text-left"
                  >
                    <CoverImage
                      src={mediaUrl(`/api/v1/artwork/album/${alb.id}?size=320`)}
                      alt={alb.title}
                      radius="sm"
                      className="aspect-square w-full"
                    />
                    <p className="pd-body-sm mt-2 truncate font-medium text-[var(--pd-ink-1)]">
                      {alb.title}
                    </p>
                    <p className="pd-caption truncate text-[var(--pd-ink-2)]">{alb.artist_name}</p>
                  </Card>
                ))}
              </div>
            </section>
          )}

          {/* Section 6: Recent Verified Imports (single clean badge, no duplicate green badges) */}
          {completedImports.length > 0 && (
            <section className="space-y-3">
              <h2 className="pd-heading-sm text-[var(--pd-ink-1)]">Recent Imports</h2>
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
                  const isHiRes =
                    (report.bit_depth ?? 16) >= 24 && (report.sample_rate ?? 44100) > 44100;
                  const specText = studioTelemetry
                    ? `${report.codec.toUpperCase()}${report.bit_depth ? ` ${report.bit_depth}` : ''}${
                        report.sample_rate ? `/${(report.sample_rate / 1000).toFixed(1)}` : ''
                      }`
                    : isHiRes
                      ? 'Hi-Res'
                      : 'Lossless';

                  return (
                    <Card
                      key={j.id}
                      radius="lg"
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
                      className="flex min-h-[56px] w-full items-center justify-between gap-3 px-3.5 py-2.5 text-left"
                    >
                      <div className="min-w-0">
                        <p className="pd-body-sm truncate font-medium text-[var(--pd-ink-1)]">
                          {j.target_track}
                        </p>
                        <p className="pd-caption truncate text-[var(--pd-ink-2)]">
                          {j.target_artist}
                          {studioTelemetry && j.chosen_peer ? ` · ${j.chosen_peer}` : ''}
                        </p>
                      </div>
                      <Badge tone={isHiRes ? 'hires' : 'ok'} icon="verified">
                        {specText}
                      </Badge>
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
