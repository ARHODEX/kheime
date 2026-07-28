import express from 'express';
import type { MontiboxDataStore } from '../persistence/montiboxDataStore';
import { requireUserSession } from '../utils/auth';
import { getPlaybackLock, setPlaybackLock, deletePlaybackLock } from '../persistence/redisClient';
import { playbackLeaseActive, sanitizePlaybackSession } from '../services/userPlaybackSession';

export function registerJamRoutes(app: express.Express, store: MontiboxDataStore, io: any) {
  // Playback session sync has been removed per user request
}
