import { useEffect } from 'react';
import { create } from 'zustand';
import { useQueryClient } from '@tanstack/react-query';
import { isNativeMobile, useConnectionStore, wsUrl } from '../state/connection';
import { useUpdaterStore, type UpdaterProgressEvent } from '../state/updater';
import type { AppSettings, DownloadJob } from './types';

export interface WsScanProgress {
  scanned: number;
  total_estimate: number;
  current_folder: string;
}

export interface WsEventPayload {
  type: string;
  data: any;
}

interface RealtimeState {
  connected: boolean;
  scanning: boolean;
  scanProgress: WsScanProgress | null;
  lastEvent: WsEventPayload | null;
  windowMaximized: boolean;
  setConnected: (v: boolean) => void;
  setScanning: (v: boolean, progress?: WsScanProgress | null) => void;
  setLastEvent: (e: WsEventPayload) => void;
  setWindowMaximized: (v: boolean) => void;
}

export const useRealtimeStore = create<RealtimeState>((set) => ({
  connected: false,
  scanning: false,
  scanProgress: null,
  lastEvent: null,
  windowMaximized: false,
  setConnected: (connected) => set({ connected }),
  setScanning: (scanning, scanProgress = null) => set({ scanning, scanProgress }),
  setLastEvent: (lastEvent) => set({ lastEvent }),
  setWindowMaximized: (windowMaximized) => set({ windowMaximized }),
}));

export function useBackendWebSocket(opts?: { enabled?: boolean }) {
  const enabled = opts?.enabled ?? true;
  const queryClient = useQueryClient();
  const { setConnected, setScanning, setLastEvent } = useRealtimeStore();
  const serverBaseUrl = useConnectionStore((s) => s.serverBaseUrl);
  const authToken = useConnectionStore((s) => s.authToken);

  useEffect(() => {
    const url = wsUrl();
    if (!enabled || !url) {
      setConnected(false);
      return;
    }

    let ws: WebSocket | null = null;
    let reconnectTimer: number | null = null;
    let alive = true;

    const connect = () => {
      if (!alive) return;
      ws = new WebSocket(url);

      ws.onopen = () => setConnected(true);
      ws.onclose = () => {
        setConnected(false);
        if (alive) {
          reconnectTimer = window.setTimeout(connect, 2500);
        }
      };
      ws.onerror = () => {
        ws?.close();
      };
      ws.onmessage = (ev) => {
        try {
          const msg = JSON.parse(ev.data) as WsEventPayload;
          setLastEvent(msg);
          if (msg.type === 'scan_started') {
            setScanning(true, { scanned: 0, total_estimate: 0, current_folder: 'Starting...' });
          } else if (msg.type === 'scan_progress') {
            setScanning(true, msg.data as WsScanProgress);
          } else if (msg.type === 'scan_complete') {
            setScanning(false, null);
            queryClient.invalidateQueries({ queryKey: ['library'] });
            queryClient.invalidateQueries({ queryKey: ['audit'] });
            queryClient.invalidateQueries({ queryKey: ['catalog'] });
          } else if (msg.type === 'transfer_update') {
            const d = msg.data as {
              id?: string;
              status?: DownloadJob['status'];
              progress?: number;
              speed_bps?: number;
              chosen_peer?: string | null;
              error_msg?: string | null;
            };
            let found = false;
            let statusChanged = false;
            if (d?.id) {
              queryClient.setQueryData<DownloadJob[]>(['downloads'], (prev) => {
                if (!prev) return prev;
                return prev.map((j) => {
                  if (j.id !== d.id) return j;
                  found = true;
                  if (d.status && d.status !== j.status) statusChanged = true;
                  return {
                    ...j,
                    ...(d.status ? { status: d.status } : {}),
                    ...(typeof d.progress === 'number' ? { progress: d.progress } : {}),
                    ...(typeof d.speed_bps === 'number' ? { speed_bps: d.speed_bps } : {}),
                    ...(d.chosen_peer !== undefined && d.chosen_peer !== null
                      ? { chosen_peer: d.chosen_peer }
                      : {}),
                    ...(d.error_msg !== undefined ? { error_msg: d.error_msg } : {}),
                  };
                });
              });
            }
            if (!found || statusChanged) {
              queryClient.invalidateQueries({ queryKey: ['downloads'] });
            }
            if (d?.status === 'completed') {
              queryClient.invalidateQueries({ queryKey: ['library'] });
              queryClient.invalidateQueries({ queryKey: ['catalog'] });
              queryClient.invalidateQueries({ queryKey: ['missing'] });
              queryClient.invalidateQueries({ queryKey: ['audit'] });
            }
          } else if (msg.type === 'job_updated') {
            queryClient.invalidateQueries({ queryKey: ['downloads'] });
          } else if (msg.type === 'import_complete') {
            const jobId = (msg.data as { id?: string } | undefined)?.id;
            const settings = queryClient.getQueryData<AppSettings>(['settings']);
            if (
              !isNativeMobile() &&
              settings?.desktop_notifications_on_import &&
              typeof Notification !== 'undefined' &&
              Notification.permission === 'granted'
            ) {
              const jobs = queryClient.getQueryData<DownloadJob[]>(['downloads']);
              const job = jobId ? jobs?.find((j) => j.id === jobId) : undefined;
              if (job) {
                try {
                  new Notification(`Crate · Imported ${job.target_track}`, {
                    body: `${job.target_artist}${job.target_album ? ` — ${job.target_album}` : ''}`,
                  });
                } catch {
                  // ignore notification errors
                }
              }
            }
            queryClient.invalidateQueries({ queryKey: ['downloads'] });
            queryClient.invalidateQueries({ queryKey: ['library'] });
            queryClient.invalidateQueries({ queryKey: ['catalog'] });
            queryClient.invalidateQueries({ queryKey: ['missing'] });
            queryClient.invalidateQueries({ queryKey: ['audit'] });
          } else if (msg.type === 'slskd_status') {
            queryClient.invalidateQueries({ queryKey: ['slskd'] });
          } else if (msg.type === 'updater_progress') {
            useUpdaterStore.getState().applyProgress((msg.data ?? {}) as UpdaterProgressEvent);
          } else if (msg.type === 'window_state') {
            const max = (msg.data as { maximized?: boolean } | undefined)?.maximized;
            if (typeof max === 'boolean') {
              useRealtimeStore.getState().setWindowMaximized(max);
            }
          }
        } catch {
          // ignore malformed messages
        }
      };
    };

    connect();
    return () => {
      alive = false;
      if (reconnectTimer !== null) window.clearTimeout(reconnectTimer);
      ws?.close();
    };
  }, [enabled, serverBaseUrl, authToken, queryClient, setConnected, setLastEvent, setScanning]);
}
