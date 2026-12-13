import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { CheckCircle2, Disc3, Download, Link2, Loader2, X } from 'lucide-react';
import { api } from '../api/client';
import type { PlaylistImportResponse } from '../api/types';
import { useEnqueueDownloads } from '../state/downloadsUi';
import { QualityBadge } from './QualityBadge';

export function PlaylistImportModal({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const [url, setUrl] = useState('');
  const [result, setResult] = useState<PlaylistImportResponse | null>(null);
  const enqueueMut = useEnqueueDownloads();

  const importMut = useMutation({
    mutationFn: (playlistUrl: string) => api.importPlaylist(playlistUrl),
    onSuccess: (data) => setResult(data),
  });

  if (!open) return null;

  const missingTracks = result?.tracks.filter((t) => !t.local_track_id) ?? [];

  const handleGrabMissing = () => {
    if (!missingTracks.length) return;
    enqueueMut.mutate({
      items: missingTracks.map((t) => ({
        target_artist: t.artist_name,
        target_album: t.album_title || result?.playlist_name || 'Playlist Import',
        target_track: t.title,
        target_track_number: t.track_number,
        target_duration_ms: t.duration_ms > 0 ? t.duration_ms : null,
        target_isrc: t.isrc,
        catalog_album_id: t.catalog_album_id,
        catalog_track_id: t.catalog_track_id,
        cover_url: t.cover_url,
      })),
      toastTitle: `Grabbing ${missingTracks.length} tracks`,
      toastSubtitle: result?.playlist_name ?? 'Playlist Import',
    });
    onClose();
  };

  return (
    <div
      onClick={onClose}
      className="crate-backdrop-in fixed inset-0 z-[75] flex items-center justify-center overflow-hidden bg-black/80 p-4 sm:p-6 backdrop-blur-sm"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="crate-modal-in flex max-h-full min-h-0 w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-[#f3efe6]/[0.12] bg-[#151412] shadow-2xl"
      >
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-[#f3efe6]/[0.08] px-5 py-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl border border-[#f3efe6]/[0.08] bg-[#1b1917] text-[#e8482c]">
              <Link2 className="h-4.5 w-4.5" />
            </div>
            <div>
              <h3 className="text-[17px] font-semibold tracking-[-0.02em] text-[#f3efe6]">
                Import Playlist
              </h3>
              <p className="font-mono-spec text-[11.5px] uppercase text-[#6e675e]">
                SPOTIFY · APPLE MUSIC · DEEZER
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-[#a8a095] hover:bg-[#24211e] hover:text-[#f3efe6]"
            aria-label="Close playlist importer"
          >
            <X className="h-4.5 w-4.5" />
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto p-5 space-y-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (url.trim()) importMut.mutate(url.trim());
            }}
            className="flex flex-col gap-2 sm:flex-row"
          >
            <input
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="https://open.spotify.com/playlist/... or music.apple.com/.../playlist/..."
              autoFocus
              className="min-w-0 flex-1 rounded-xl border border-[#f3efe6]/[0.10] bg-[#0e0d0c] px-3.5 py-2.5 text-[13.5px] text-[#f3efe6] placeholder:text-[#6e675e] focus:border-[#e8482c]/50 focus:outline-none"
            />
            <button
              type="submit"
              disabled={importMut.isPending || !url.trim()}
              className="crate-press inline-flex shrink-0 items-center justify-center gap-1.5 rounded-xl bg-[#e8482c] px-4 py-2.5 font-mono-spec text-[12px] font-medium uppercase text-[#f3efe6] hover:bg-[#d63b20] disabled:opacity-50"
            >
              {importMut.isPending ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" /> Parsing…
                </>
              ) : (
                'Analyze Playlist'
              )}
            </button>
          </form>

          {importMut.isError && (
            <div className="rounded-xl border border-[#e8482c]/35 bg-[#e8482c]/10 px-3.5 py-2.5 text-[13px] text-[#e8482c]">
              {(importMut.error as Error).message}
            </div>
          )}

          {result && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#f3efe6]/[0.08] bg-[#1b1917] p-3.5">
                <div className="flex min-w-0 items-center gap-3">
                  <div className="h-14 w-14 shrink-0 overflow-hidden rounded-xl bg-[#0e0d0c] ring-1 ring-[#f3efe6]/[0.08]">
                    {result.cover_url ? (
                      <img
                        src={result.cover_url}
                        alt={result.playlist_name}
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      <div className="flex h-full w-full items-center justify-center text-[#6e675e]">
                        <Disc3 className="h-6 w-6" />
                      </div>
                    )}
                  </div>
                  <div className="min-w-0">
                    <p className="truncate text-[16px] font-semibold text-[#f3efe6]">
                      {result.playlist_name}
                    </p>
                    <p className="font-mono-spec text-[11.5px] uppercase text-[#a8a095]">
                      {result.source.replace('_', ' ')} · {result.owned_count}/{result.total_tracks} OWNED ·{' '}
                      <span className="text-[#e8482c]">{result.missing_count} MISSING</span>
                    </p>
                  </div>
                </div>

                {missingTracks.length > 0 ? (
                  <button
                    type="button"
                    onClick={handleGrabMissing}
                    className="crate-press inline-flex items-center gap-1.5 rounded-xl bg-[#e8482c] px-4 py-2 font-mono-spec text-[12px] font-medium uppercase text-[#f3efe6] hover:bg-[#d63b20]"
                  >
                    <Download className="h-3.5 w-3.5" />
                    Grab Missing ({missingTracks.length})
                  </button>
                ) : (
                  <span className="inline-flex items-center gap-1.5 font-mono-spec text-[12px] uppercase text-[#5ea87a]">
                    <CheckCircle2 className="h-4 w-4" /> Complete in Archive
                  </span>
                )}
              </div>

              <div className="divide-y divide-[#f3efe6]/[0.06] rounded-xl border border-[#f3efe6]/[0.08] bg-[#0e0d0c]">
                {result.tracks.map((tr) => (
                  <div key={tr.index} className="flex items-center gap-3 px-3.5 py-2.5">
                    <span className="w-6 shrink-0 text-right font-mono-spec text-[11.5px] text-[#6e675e]">
                      {tr.index}
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[13.5px] font-medium text-[#f3efe6]">
                        {tr.title}
                      </p>
                      <p className="truncate text-[12px] text-[#a8a095]">
                        {tr.artist_name}
                        {tr.album_title ? ` · ${tr.album_title}` : ''}
                      </p>
                    </div>
                    {tr.local_track_id ? (
                      <QualityBadge
                        tier={tr.local_quality_tier}
                        codec={tr.local_codec}
                      />
                    ) : (
                      <span className="shrink-0 rounded-md border border-[#e8482c]/30 bg-[#e8482c]/10 px-2 py-0.5 font-mono-spec text-[10.5px] uppercase text-[#e8482c]">
                        Missing
                      </span>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
