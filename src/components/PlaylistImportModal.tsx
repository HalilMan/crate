import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { api } from '../api/client';
import type { PlaylistImportResponse } from '../api/types';
import { useEnqueueDownloads } from '../state/downloadsUi';
import { useUiPrefsStore } from '../state/uiPrefs';
import { Badge, Button, Card, CoverImage, Input, Modal } from '../ui';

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
  const studioTelemetry = useUiPrefsStore((s) => s.studioTelemetry);

  const importMut = useMutation({
    mutationFn: (playlistUrl: string) => api.importPlaylist(playlistUrl),
    onSuccess: (data) => setResult(data),
  });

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
    <Modal
      open={open}
      onClose={onClose}
      title="Import Playlist"
      subtitle="Spotify · Apple Music · Deezer"
      maxWidth="lg"
    >
      <div className="space-y-4">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (url.trim()) importMut.mutate(url.trim());
          }}
          className="flex flex-col gap-2 sm:flex-row"
        >
          <div className="min-w-0 flex-1">
            <Input
              size="md"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="https://open.spotify.com/playlist/... or music.apple.com/.../playlist/..."
              autoFocus
            />
          </div>
          <Button
            type="submit"
            size="md"
            variant="primary"
            loading={importMut.isPending}
            disabled={!url.trim()}
          >
            Analyze Playlist
          </Button>
        </form>

        {importMut.isError && (
          <Card radius="lg" padding="sm" surface="surface-1">
            <p className="selectable pd-body-sm text-[var(--pd-err)]">
              {(importMut.error as Error).message}
            </p>
          </Card>
        )}

        {result && (
          <div className="space-y-4">
            <Card radius="lg" padding="md" surface="surface-1">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex min-w-0 items-center gap-3">
                  <CoverImage
                    src={result.cover_url}
                    alt={result.playlist_name}
                    radius="md"
                    className="h-[52px] w-[52px] shrink-0"
                  />
                  <div className="min-w-0">
                    <p className="pd-heading-sm truncate text-[var(--pd-ink-1)]">
                      {result.playlist_name}
                    </p>
                    <p className="pd-caption pd-tabular text-[var(--pd-ink-2)]">
                      {result.source.replace('_', ' ')} · {result.owned_count}/{result.total_tracks}{' '}
                      owned · {result.missing_count} missing
                    </p>
                  </div>
                </div>

                {missingTracks.length > 0 ? (
                  <Button
                    size="md"
                    variant="primary"
                    icon="download"
                    onClick={handleGrabMissing}
                  >
                    Grab Missing ({missingTracks.length})
                  </Button>
                ) : (
                  <Badge tone="ok" icon="check_circle">
                    Complete in Library
                  </Badge>
                )}
              </div>
            </Card>

            <Card radius="lg" padding="none" surface="surface-2" className="overflow-hidden">
              <div className="divide-y divide-[var(--pd-hairline)]">
                {result.tracks.map((tr) => (
                  <div key={tr.index} className="flex min-w-0 items-center gap-3 px-3 py-2.5 sm:px-4">
                    <span className="pd-caption pd-tabular w-6 shrink-0 text-right text-[var(--pd-ink-3)]">
                      {tr.index}
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="pd-body-sm truncate font-medium text-[var(--pd-ink-1)]">
                        {tr.title}
                      </p>
                      <p className="pd-caption truncate text-[var(--pd-ink-2)]">
                        {tr.artist_name}
                        {tr.album_title ? ` · ${tr.album_title}` : ''}
                      </p>
                    </div>
                    {tr.local_track_id ? (
                      <Badge tone="ok" icon="check_circle">
                        {studioTelemetry ? tr.local_codec?.toUpperCase() || 'Owned' : 'Owned'}
                      </Badge>
                    ) : (
                      <Badge tone="accent">Missing</Badge>
                    )}
                  </div>
                ))}
              </div>
            </Card>
          </div>
        )}
      </div>
    </Modal>
  );
}
