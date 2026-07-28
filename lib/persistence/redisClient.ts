import Redis from 'ioredis';

const redisUrl = process.env.REDIS_URL || 'redis://127.0.0.1:6379';

export const redisClient = new Redis(redisUrl, {
  lazyConnect: true,
  maxRetriesPerRequest: 3,
});

export const pubClient = new Redis(redisUrl, {
  lazyConnect: true,
});

export const subClient = pubClient.duplicate();

const TTL_24H = 86400; // 24 hours in seconds

export async function initRedis(): Promise<void> {
  try {
    console.log(`[Redis] Connecting to Redis at ${redisUrl}...`);
    await redisClient.connect();
    await pubClient.connect();
    await subClient.connect();
    await redisClient.ping();
    console.log('[Redis] Connection health check passed successfully.');
  } catch (err: any) {
    console.error('[Redis] CRITICAL ERROR: Redis connection failed on startup!', err.message);
    process.exit(1);
  }
}

// --- Active Jam/Telpat Sessions ---

export async function saveJamSession(session: any): Promise<void> {
  const key = `khime:jam:${session.id}`;
  await redisClient.setex(key, TTL_24H, JSON.stringify(session));
  await redisClient.sadd('khime:active_jams', session.id);
  await redisClient.expire('khime:active_jams', TTL_24H);
}

export async function getJamSession(jamId: string): Promise<any | null> {
  const raw = await redisClient.get(`khime:jam:${jamId}`);
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

export async function deleteJamSession(jamId: string): Promise<void> {
  await redisClient.del(`khime:jam:${jamId}`);
  await redisClient.srem('khime:active_jams', jamId);
  await redisClient.srem('khime:public_jams', jamId);
}

export async function getAllJamSessions(): Promise<any[]> {
  const ids = await redisClient.smembers('khime:active_jams');
  if (ids.length === 0) return [];
  const keys = ids.map(id => `khime:jam:${id}`);
  const raws = await redisClient.mget(...keys);
  const sessions: any[] = [];
  for (let i = 0; i < ids.length; i++) {
    const raw = raws[i];
    if (raw) {
      try {
        sessions.push(JSON.parse(raw));
      } catch {}
    } else {
      // Cleanup stale ID from set
      await redisClient.srem('khime:active_jams', ids[i]!);
    }
  }
  return sessions;
}

// --- Public Jams Set ---

export async function getPublicJamIds(): Promise<string[]> {
  return redisClient.smembers('khime:public_jams');
}

export async function addPublicJam(jamId: string): Promise<void> {
  await redisClient.sadd('khime:public_jams', jamId);
  await redisClient.expire('khime:public_jams', TTL_24H);
}

export async function removePublicJam(jamId: string): Promise<void> {
  await redisClient.srem('khime:public_jams', jamId);
}

// --- Socket ID to Jam ID Mapping ---

export async function setSocketJamRoom(socketId: string, jamId: string): Promise<void> {
  await redisClient.setex(`khime:socket_to_jam:${socketId}`, TTL_24H, jamId);
}

export async function getSocketJamRoom(socketId: string): Promise<string | null> {
  return redisClient.get(`khime:socket_to_jam:${socketId}`);
}

export async function deleteSocketJamRoom(socketId: string): Promise<void> {
  await redisClient.del(`khime:socket_to_jam:${socketId}`);
}

// --- Jam Room Chat ---

export async function saveJamChatMessage(jamId: string, message: any, limit: number): Promise<number> {
  const key = `khime:jam_chat:${jamId}`;
  const raw = JSON.stringify(message);
  const len = await redisClient.rpush(key, raw);
  await redisClient.ltrim(key, -limit, -1);
  await redisClient.expire(key, TTL_24H);
  return Math.min(len, limit);
}

export async function getJamChatHistory(jamId: string, limit: number): Promise<any[]> {
  const raws = await redisClient.lrange(`khime:jam_chat:${jamId}`, 0, -1);
  const messages: any[] = [];
  for (const raw of raws) {
    try {
      messages.push(JSON.parse(raw));
    } catch {}
  }
  return messages.slice(-limit);
}

export async function deleteJamChatHistory(jamId: string): Promise<void> {
  await redisClient.del(`khime:jam_chat:${jamId}`);
}

// --- Playback Reports ---

export async function saveJamPlaybackReport(jamId: string, username: string, progress: number, at: number): Promise<void> {
  const key = `khime:jam_reports:${jamId}`;
  await redisClient.hset(key, username, JSON.stringify({ progress, at }));
  await redisClient.expire(key, TTL_24H);
}

export async function getJamPlaybackReports(jamId: string): Promise<Record<string, { progress: number; at: number }>> {
  const raw = await redisClient.hgetall(`khime:jam_reports:${jamId}`);
  const reports: Record<string, { progress: number; at: number }> = {};
  for (const [username, val] of Object.entries(raw)) {
    try {
      reports[username] = JSON.parse(val);
    } catch {}
  }
  return reports;
}

export async function deleteJamPlaybackReports(jamId: string): Promise<void> {
  await redisClient.del(`khime:jam_reports:${jamId}`);
}

// --- Online Users ---

export async function setOnlineUser(socketId: string, user: any): Promise<void> {
  const key = 'khime:online_users';
  await redisClient.hset(key, socketId, JSON.stringify(user));
  await redisClient.expire(key, TTL_24H);
}

export async function getOnlineUser(socketId: string): Promise<any | null> {
  const raw = await redisClient.hget(`khime:online_users`, socketId);
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

export async function removeOnlineUser(socketId: string): Promise<void> {
  await redisClient.hdel('khime:online_users', socketId);
}

export async function getOnlineUsers(): Promise<any[]> {
  const raws = await redisClient.hvals('khime:online_users');
  const users: any[] = [];
  for (const raw of raws) {
    try {
      users.push(JSON.parse(raw));
    } catch {}
  }
  return users;
}

export async function getOnlineUsersCount(): Promise<number> {
  return redisClient.hlen('khime:online_users');
}

// --- Playback Session Locks (Leases) ---

export async function setPlaybackLock(username: string, session: any): Promise<void> {
  const key = `khime:playback_lock:${username}`;
  await redisClient.setex(key, TTL_24H, JSON.stringify(session));
}

export async function getPlaybackLock(username: string): Promise<any | null> {
  const raw = await redisClient.get(`khime:playback_lock:${username}`);
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

export async function deletePlaybackLock(username: string): Promise<void> {
  await redisClient.del(`khime:playback_lock:${username}`);
}
