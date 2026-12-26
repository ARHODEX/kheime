import type React from 'react';
import type { Track } from '../features/khime/types';

export type KhimeDragPayload =
  | { type: 'track'; track: Track }
  | { type: 'playlist'; playlistId: string };

const MIME = 'application/x-khime-drag';
let activeDragPayload: KhimeDragPayload | null = null;

export function startKhimeDrag(e: React.DragEvent, payload: KhimeDragPayload) {
  activeDragPayload = payload;
  try {
    e.dataTransfer.effectAllowed = 'copyMove';
    e.dataTransfer.setData(MIME, JSON.stringify(payload));
    e.dataTransfer.setData('text/plain', payload.type === 'track' ? payload.track.path : payload.playlistId);
  } catch {
    /* ignore */
  }
}

export function endKhimeDrag() {
  activeDragPayload = null;
}

export function peekKhimeDragType(): 'track' | 'playlist' | null {
  return activeDragPayload?.type ?? null;
}

export function readKhimeDragPayload(e: React.DragEvent): KhimeDragPayload | null {
  try {
    const raw = e.dataTransfer.getData(MIME);
    if (raw) {
      const parsed = JSON.parse(raw) as KhimeDragPayload;
      if (parsed && (parsed.type === 'track' || parsed.type === 'playlist')) {
        return parsed;
      }
    }
  } catch {
    /* ignore */
  }
  return activeDragPayload;
}
