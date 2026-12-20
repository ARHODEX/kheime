import http from 'node:http';
import express from 'express';
import session from 'express-session';
import { Server as SocketIOServer } from 'socket.io';
import { initTelpatStore, closeTelpatStore, getTelpatStoreHealth } from '../lib/persistence/telpatStore';
import { buildSocketServerOptions } from '../lib/realtime/socketConfig';
import { registerSocketHandlers } from '../lib/realtime/socketHandlers';
import { registerTelpatRoutes } from '../lib/routes/registerTelpatRoutes';

async function main() {
  await initTelpatStore();
  const store = {
    appConfig: { telpatMaxOpenRooms: 5, publicTelpatDiscoveryEnabled: true },
    saveAppConfig: async () => {},
    saveAppConfigAsync: async () => {},
    incrementListeningDuration: async () => {},
  } as any;

  const app = express();
  app.use(express.json());
  const sess = session({ secret: 'isolated-telpat-inst', resave: false, saveUninitialized: false });
  app.use(sess);

  app.post('/__test/login', (req, res) => {
    const u = req.body || {};
    (req.session as any).user = {
      username: u.username,
      displayName: u.displayName,
      role: u.role || 'user',
      isAdmin: Boolean(u.isAdmin),
    };
    if (u.isAdmin) {
      (req.session as any).admin = true;
      (req.session as any).adminUsername = u.username;
      (req.session as any).adminRole = 'admin';
    }
    req.session.save(() => res.json({ ok: true }));
  });
  app.get('/__test/health', (_req, res) => res.json(getTelpatStoreHealth()));

  const adminAuth: express.RequestHandler = (req, res, next) => {
    if ((req.session as any)?.admin) return next();
    res.status(403).json({ message: 'Forbidden' });
  };

  const server = http.createServer(app);
  const io = new SocketIOServer(server, buildSocketServerOptions(['localhost', '127.0.0.1']));
  io.engine.use((req: any, res: any, next: any) => sess(req, res, next));
  const telpat = registerSocketHandlers(io, { store, getMusicIndex: () => [] });
  registerTelpatRoutes(app, { store, adminAuthenticate: adminAuth, ownerAuthenticate: adminAuth, telpat });

  server.listen(0, '127.0.0.1', () => {
    const addr = server.address();
    if (addr && typeof addr === 'object') {
      console.log(`READY:${addr.port}`);
    }
  });

  const shutdown = () => {
    try { telpat.cleanupTimers(); } catch {}
    try { io.close(); } catch {}
    void closeTelpatStore().finally(() => process.exit(0));
    setTimeout(() => process.exit(0), 500).unref();
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
