import { useQuery } from '@tanstack/react-query';
import { ArrowRight, ArrowUpCircle, Disc3, Play } from 'lucide-react';
import { api } from '../api/client';
import { mediaUrl } from '../state/connection';
import type { ForensicsReport, MissingAlbumGroup } from '../api/types';
import { HardwareLed, MasterStampIcon, MasteringOscIcon } from '../components/icons/CrateIcons';
import { InlineAlbumAction, InlineTrackAction } from '../components/InlineDownloadControl';
import { useCertificateModalStore } from '../components/MasteringCertificateModal';
import { QualityBadge } from '../components/QualityBadge';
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
  const optimisticKeys = useDownloadsUiStore((s) => s.optimisticKeys);
  const setDrawerOpen = useDownloadsUiStore((s) => s.setDrawerOpen);
  const openFromReport = useCertificateModalStore((s) => s.openFromReport);
  const { data: jobs = [] } = useLiveDownloadJobs();
  const enqueueMut = useEnqueueDownloads();

  const { data: stats } = useQuery({
    queryKey: ['library', 'stats'],
    queryFn: api.getLibraryStats,
  });
  const { data: recentAlbums = [] } = useQuery({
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

  const losslessPct =
    stats && stats.total_tracks > 0
      ? Math.round(((stats.flac_count + stats.wav_count) / stats.total_tracks) * 100)
      : 0;
  const verifiedMasters = (audit?.verified_hires_count ?? 0) + (audit?.verified_cd_count ?? 0);
  const incompleteGroups = (missing?.groups ?? []).slice(0, 6);
  const upgradePreview = (audit?.mp3_tracks ?? []).slice(0, 5);

  const activeJobs = jobs.filter(
    (j) =>
      j.status === 'queued' ||
      j.status === 'searching' ||
      j.status === 'downloading' ||
      j.status === 'verifying' ||
      j.status === 'importing' ||
      j.status === 'awaiting_selection',
  );
  const recentImports = jobs.filter((j) => j.status === 'completed').slice(0, 6);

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

  return (
    <div className="space-y-8">
      {/* Compact Single-Row Hardware Telemetry Strip */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-[#f3efe6]/[0.08] bg-[#151412] px-5 py-3.5">
        <div className="flex flex-wrap items-center gap-x-7 gap-y-2">
          <div>
            <p className="font-mono-spec text-[12px] uppercase tracking-wider text-[#6e675e]">
              Archive
            </p>
            <p className="font-mono-spec text-[15px] font-medium text-[#f3efe6]">
              {stats ? `${stats.total_tracks} TRK · ${stats.total_albums} REL` : 'SCANNING'}
            </p>
          </div>

          <span className="hidden h-7 w-px bg-[#f3efe6]/[0.08] sm:block" />

          <div>
            <p className="font-mono-spec text-[12px] uppercase tracking-wider text-[#6e675e]">
              Lossless
            </p>
            <p className="font-mono-spec text-[15px] font-medium text-[#5ea87a]">
              {losslessPct}% · {stats ? formatGb(stats.total_size_bytes) : '—'}
            </p>
          </div>

          <span className="hidden h-7 w-px bg-[#f3efe6]/[0.08] md:block" />

          <button
            type="button"
            onClick={() => onOpenShelfTab('lab')}
            className="crate-press text-left hover:opacity-85"
          >
            <p className="font-mono-spec text-[12px] uppercase tracking-wider text-[#6e675e]">
              Verified Masters
            </p>
            <p className="font-mono-spec text-[15px] font-medium text-[#d4a853]">
              {verifiedMasters}
            </p>
          </button>

          <span className="hidden h-7 w-px bg-[#f3efe6]/[0.08] lg:block" />

          <button
            type="button"
            onClick={() => onOpenShelfTab('lab')}
            className="crate-press text-left hover:opacity-85"
          >
            <p className="font-mono-spec text-[12px] uppercase tracking-wider text-[#6e675e]">
              Upgradeable MP3
            </p>
            <p className="font-mono-spec text-[15px] font-medium text-[#d98a36]">
              {audit?.mp3_tracks.length ?? 0}
            </p>
          </button>

          <span className="hidden h-7 w-px bg-[#f3efe6]/[0.08] lg:block" />

          <button
            type="button"
            onClick={() => onOpenShelfTab('wanted')}
            className="crate-press text-left hover:opacity-85"
          >
            <p className="font-mono-spec text-[12px] uppercase tracking-wider text-[#6e675e]">
              Wanted
            </p>
            <p className="font-mono-spec text-[15px] font-medium text-[#e8482c]">
              {missing?.total_missing_tracks ?? 0} TRK ({missing?.groups.length ?? 0} REL)
            </p>
          </button>
        </div>

        <button
          type="button"
          onClick={onOpenDig}
          className="crate-press inline-flex items-center gap-2 rounded-xl border border-[#f3efe6]/[0.10] bg-[#1b1917] px-3.5 py-2 text-[13px] font-medium text-[#f3efe6] hover:border-[#e8482c]/40 hover:bg-[#24211e]"
        >
          Dig New Releases
          <ArrowRight className="h-3.5 w-3.5 text-[#e8482c]" />
        </button>
      </div>

      {/* Recently Added to Shelf */}
      <section className="space-y-3.5">
        <div className="flex items-center justify-between gap-3">
          <div>
            <h2 className="text-[17px] font-semibold tracking-tight text-[#f3efe6]">
              Recently Added to Shelf
            </h2>
            <p className="text-[13px] text-[#a8a095]">
              Newest releases in your music folder ordered by file modification time.
            </p>
          </div>
          <button
            type="button"
            onClick={() => onOpenShelfTab('collection')}
            className="crate-press inline-flex items-center gap-1.5 font-mono-spec text-[12px] uppercase text-[#a8a095] hover:text-[#f3efe6]"
          >
            Open Shelf <ArrowRight className="h-3.5 w-3.5" />
          </button>
        </div>

        {recentAlbums.length === 0 ? (
          <div className="rounded-xl border border-[#f3efe6]/[0.08] bg-[#151412] px-5 py-8 text-center text-[13.5px] text-[#a8a095]">
            Indexing your local music library…
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-3.5 sm:grid-cols-4 lg:grid-cols-8">
            {recentAlbums.map((alb) => (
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
                    <Disc3 className="h-7 w-7" />
                  </div>
                  <span
                    className={`absolute right-1.5 bottom-1.5 rounded px-1.5 py-0.5 font-mono-spec text-[11px] font-medium leading-none backdrop-blur-md ${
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
                <p className="mt-2 truncate text-[13.5px] font-medium text-[#f3efe6]">
                  {alb.title}
                </p>
                <p className="truncate text-[12px] text-[#a8a095]">{alb.artist_name}</p>
              </button>
            ))}
          </div>
        )}
      </section>

      {/* Finish These Records */}
      <section className="space-y-3.5">
        <div className="flex items-center justify-between gap-3">
          <div>
            <h2 className="text-[17px] font-semibold tracking-tight text-[#f3efe6]">
              Finish These Records
            </h2>
            <p className="text-[13px] text-[#a8a095]">
              Incomplete albums ready for single-peer Complete Pack hunting.
            </p>
          </div>
          <button
            type="button"
            onClick={() => onOpenShelfTab('wanted')}
            className="crate-press inline-flex items-center gap-1.5 font-mono-spec text-[12px] uppercase text-[#a8a095] hover:text-[#f3efe6]"
          >
            View All ({missing?.groups.length ?? 0})
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
        </div>

        {incompleteGroups.length === 0 ? (
          <div className="rounded-xl border border-[#f3efe6]/[0.08] bg-[#151412] px-5 py-8 text-center text-[13.5px] text-[#a8a095]">
            All tracked records are complete.{' '}
            <button type="button" onClick={onOpenDig} className="underline hover:text-[#f3efe6]">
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
                  className="crate-card group flex flex-col justify-between rounded-xl border border-[#f3efe6]/[0.08] bg-[#151412] p-4 hover:border-[#f3efe6]/[0.16] hover:bg-[#1b1917]"
                >
                  <button
                    type="button"
                    onClick={() =>
                      onOpenCatalogAlbum('deezer', group.catalog_album_id, group.local_album_id)
                    }
                    className="crate-press flex items-center gap-3.5 text-left"
                  >
                    <div className="h-15 w-15 shrink-0 overflow-hidden rounded-lg bg-[#1b1917] ring-1 ring-[#f3efe6]/[0.08]">
                      {group.cover_url ? (
                        <img
                          src={group.cover_url}
                          alt={group.album_title}
                          className="h-full w-full object-cover transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] group-hover:scale-[1.03]"
                        />
                      ) : (
                        <div className="flex h-full w-full items-center justify-center text-[#6e675e]">
                          <Disc3 className="h-6 w-6" />
                        </div>
                      )}
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[14.5px] font-medium text-[#f3efe6]">
                        {group.album_title}
                      </p>
                      <p className="truncate text-[13px] text-[#a8a095]">{group.artist_name}</p>
                      <div className="mt-2 flex items-center gap-2.5">
                        <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-[#f3efe6]/[0.08]">
                          <div
                            className="h-full rounded-full bg-[#5ea87a]"
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                        <span className="font-mono-spec text-[12px] text-[#a8a095]">
                          {group.owned_count}/{group.total_count}
                        </span>
                      </div>
                    </div>
                  </button>

                  <div className="mt-3 border-t border-[#f3efe6]/[0.06] pt-2.5">
                    <InlineAlbumAction
                      complete={false}
                      ownedTracks={group.owned_count}
                      totalTracks={group.total_count}
                      missingCount={group.tracks.length}
                      albumJobs={albumJobs}
                      optimisticQueued={!!optimisticKeys[albKey]}
                      variant="card"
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
        <section className="rounded-2xl border border-[#f3efe6]/[0.08] bg-[#151412] p-5">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#f3efe6]/[0.08] pb-3">
            <div className="flex items-center gap-2">
              <ArrowUpCircle className="h-4.5 w-4.5 text-[#d98a36]" />
              <div>
                <h2 className="text-[15.5px] font-semibold text-[#f3efe6]">
                  Lossless Upgrade Spotlight
                </h2>
                <p className="text-[12.5px] text-[#a8a095]">
                  MP3 tracks eligible for verified FLAC/WAV replacement ({audit?.mp3_tracks.length ?? 0} total).
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => onOpenShelfTab('lab')}
              className="crate-press inline-flex items-center gap-1.5 font-mono-spec text-[12px] uppercase text-[#a8a095] hover:text-[#f3efe6]"
            >
              Open Mastering Lab <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>
          <div className="divide-y divide-[#f3efe6]/[0.08]">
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
                  className="flex min-h-[48px] flex-wrap items-center gap-3 py-2 transition-colors duration-150 hover:bg-[#1b1917]"
                >
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[14px] font-medium text-[#f3efe6]">{tr.title}</p>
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
        <section className="rounded-2xl border border-[#f3efe6]/[0.08] bg-[#151412] p-5">
          <div className="flex items-center justify-between border-b border-[#f3efe6]/[0.08] pb-3">
            <div className="flex items-center gap-2">
              <HardwareLed tone={activeJobs.length > 0 ? 'active' : 'offline'} />
              <h2 className="text-[15.5px] font-semibold text-[#f3efe6]">Active Hunts</h2>
            </div>
            <button
              type="button"
              onClick={() => setDrawerOpen(true)}
              className="crate-press font-mono-spec text-[12px] uppercase text-[#a8a095] hover:text-[#f3efe6]"
            >
              Tape Deck ({activeJobs.length})
            </button>
          </div>
          {activeJobs.length === 0 ? (
            <div className="flex items-center justify-between py-6 text-[13px] text-[#6e675e]">
              <span>Bench idle — no transfers in flight.</span>
              <button
                type="button"
                onClick={onOpenDig}
                className="crate-press inline-flex items-center gap-1.5 font-mono-spec text-[12px] uppercase text-[#e8482c] hover:underline"
              >
                <Play className="h-3.5 w-3.5" /> Start Digging
              </button>
            </div>
          ) : (
            <div className="divide-y divide-[#f3efe6]/[0.08]">
              {activeJobs.slice(0, 5).map((j) => (
                <div
                  key={j.id}
                  onClick={() => setDrawerOpen(true)}
                  className="flex min-h-[48px] cursor-pointer items-center justify-between gap-3 py-2 transition-colors duration-150 hover:bg-[#1b1917]"
                >
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[14px] font-medium text-[#f3efe6]">
                      {j.target_track}
                    </p>
                    <p className="truncate text-[12.5px] text-[#a8a095]">
                      {j.target_artist} · {j.chosen_peer ?? 'Progressive Search'}
                    </p>
                  </div>
                  <div className="text-right font-mono-spec text-[12px]">
                    <p className="uppercase text-[#e8482c]">{j.status}</p>
                    {j.status === 'downloading' && (
                      <p className="text-[#a8a095]">
                        {Math.round(j.progress || 0)}% · {formatSpeed(j.speed_bps)}
                      </p>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        <section className="rounded-2xl border border-[#f3efe6]/[0.08] bg-[#151412] p-5">
          <div className="flex items-center justify-between border-b border-[#f3efe6]/[0.08] pb-3">
            <div className="flex items-center gap-2">
              <MasteringOscIcon className="h-4.5 w-4.5 text-[#d4a853]" />
              <h2 className="text-[15.5px] font-semibold text-[#f3efe6]">Recent Verified Imports</h2>
            </div>
            <span className="font-mono-spec text-[12px] uppercase text-[#6e675e]">
              Click stamp for cert
            </span>
          </div>
          {recentImports.length === 0 ? (
            <div className="py-6 text-[13px] text-[#6e675e]">
              Completed downloads verified by DSP forensics appear here with clickable Mastering Certificates.
            </div>
          ) : (
            <div className="divide-y divide-[#f3efe6]/[0.08]">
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
                      <p className="truncate text-[14px] font-medium text-[#f3efe6]">
                        {j.target_track}
                      </p>
                      <p className="truncate text-[12.5px] text-[#a8a095]">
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
                      <span className="inline-flex items-center gap-1 font-mono-spec text-[12px] text-[#5ea87a]">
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
