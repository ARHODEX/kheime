import fs from 'fs';
import path from 'path';

const PROFILE_COLORS = [
  '#1DB954', '#1ed760', '#509bf5', '#f573a0', '#b49bc8',
  '#f037a5', '#e91429', '#ff6437', '#907efc', '#535353',
];

export function buildUserRow(mobile, displayName) {
  const now = Date.now();
  const profileColor = PROFILE_COLORS[Math.floor(Math.random() * PROFILE_COLORS.length)];
  return {
    username: mobile,
    profile: {
      username: mobile,
      password: '',
      displayName: displayName.trim(),
      phone: mobile,
      profilePic: null,
      profileColor,
      createdAt: now,
      referralCode: null,
      role: 'user',
      signupSource: 'pre-registration',
      hasCompletedAppLogin: false,
      preRegisteredAt: now,
    },
    playlists: [],
    favorites: [],
    favoritePlaylists: [],
    listeningHistory: [],
    listeningStats: { daily: {} },
    profileFiles: {},
  };
}

export async function userExists(mobile, opts) {
  const mongoUri = opts.mongoUri || process.env.MONGO_URI || '';
  const usersDir = path.resolve(opts.usersDir || process.env.USERS_DIR || path.join(process.cwd(), 'users'));
  const dbName = process.env.MONGO_DB_NAME || 'montibox';
  const useMongo = opts.mode === 'mongo' || (opts.mode === 'auto' && Boolean(mongoUri.trim()));

  if (useMongo) {
    const { MongoClient } = await import('mongodb');
    const client = new MongoClient(mongoUri);
    await client.connect();
    try {
      const doc = await client.db(dbName).collection('users').findOne({
        $or: [{ username: mobile }, { 'profile.username': mobile }],
      });
      return Boolean(doc);
    } finally {
      await client.close();
    }
  }
  return fs.existsSync(path.join(usersDir, mobile, 'profile.json'));
}

export async function savePreRegistration(mobile, displayName, opts) {
  const row = buildUserRow(mobile, displayName);
  const mongoUri = opts.mongoUri || process.env.MONGO_URI || '';
  const usersDir = path.resolve(opts.usersDir || process.env.USERS_DIR || path.join(process.cwd(), 'users'));
  const dbName = process.env.MONGO_DB_NAME || 'montibox';
  const useMongo = opts.mode === 'mongo' || (opts.mode === 'auto' && Boolean(mongoUri.trim()));

  if (opts.dryRun) {
    return { action: 'dry-run', row, backend: useMongo ? 'mongodb' : 'filesystem' };
  }

  if (useMongo) {
    const { MongoClient } = await import('mongodb');
    const client = new MongoClient(mongoUri);
    await client.connect();
    try {
      const result = await client.db(dbName).collection('users').updateOne(
        { username: row.username },
        {
          $set: {
            username: row.username,
            profile: row.profile,
            playlists: row.playlists,
            favorites: row.favorites,
            favoritePlaylists: row.favoritePlaylists,
            listeningHistory: row.listeningHistory,
            listeningStats: row.listeningStats,
            profileFiles: row.profileFiles,
          },
        },
        { upsert: true },
      );
      return { action: result.upsertedCount > 0 ? 'inserted' : 'updated', backend: 'mongodb' };
    } finally {
      await client.close();
    }
  }

  const userPath = path.join(usersDir, row.username);
  const existed = fs.existsSync(path.join(userPath, 'profile.json'));
  fs.mkdirSync(userPath, { recursive: true });
  const write = (file, data) => fs.writeFileSync(path.join(userPath, file), JSON.stringify(data, null, 2));
  write('profile.json', row.profile);
  write('playlists.json', row.playlists);
  write('favorites.json', row.favorites);
  write('favorite_playlists.json', row.favoritePlaylists);
  write('listening_history.json', row.listeningHistory);
  write('listening_stats.json', row.listeningStats);
  return { action: existed ? 'updated' : 'inserted', backend: 'filesystem', usersDir };
}
