import type React from 'react';
import type { Track } from '../features/khime/types';

export type KhimeDragArtist = {
  name: string;
  username?: string | null;
  image?: string | null;
  verified?: boolean;
};

export type KhimeDragPayload =
  | { type: 'track'; track: Track }
  | { type: 'playlist'; playlistId: string }
  | { type: 'artist'; artist: KhimeDragArtist };

const MIME = 'application/x-khime-drag';
let activeDragPayload: KhimeDragPayload | null = null;
const dragListeners = new Set<(payload: KhimeDragPayload | null) => void>();

function emitDragChange() {
  for (const listener of dragListeners) {
    try {
      listener(activeDragPayload);
    } catch {
      /* ignore listener errors */
    }
  }
}

export function subscribeKhimeDrag(listener: (payload: KhimeDragPayload | null) => void): () => void {
  dragListeners.add(listener);
  return () => {
    dragListeners.delete(listener);
  };
}

export function getActiveKhimeDrag(): KhimeDragPayload | null {
  return activeDragPayload;
}

export function startKhimeDrag(e: React.DragEvent, payload: KhimeDragPayload) {
  activeDragPayload = payload;
  emitDragChange();
  try {
    e.dataTransfer.effectAllowed = 'copyMove';
    e.dataTransfer.setData(MIME, JSON.stringify(payload));
    const plainText =
      payload.type === 'track'
        ? payload.track.path
        : payload.type === 'playlist'
          ? payload.playlistId
          : payload.artist.username || payload.artist.name;
    e.dataTransfer.setData('text/plain', plainText);
  } catch {
    /* ignore */
  }
}

export function endKhimeDrag() {
  activeDragPayload = null;
  emitDragChange();
}

export function peekKhimeDragType(): 'track' | 'playlist' | 'artist' | null {
  return activeDragPayload?.type ?? null;
}

export function readKhimeDragPayload(e: React.DragEvent): KhimeDragPayload | null {
  try {
    const raw = e.dataTransfer.getData(MIME);
    if (raw) {
      const parsed = JSON.parse(raw) as KhimeDragPayload;
      if (parsed && (parsed.type === 'track' || parsed.type === 'playlist' || parsed.type === 'artist')) {
        return parsed;
      }
    }
  } catch {
    /* ignore */
  }
  return activeDragPayload;
}
