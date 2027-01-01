import type { Express, Request, RequestHandler } from 'express';
import type { MontiboxDataStore } from '../persistence/montiboxDataStore';
import {
  addVpnProfile,
  connectVpnProfile,
  disconnectVpn,
  getVpnRuntimeStatus,
  loadVpnDoc,
  maskProfileForClient,
  parseAndValidateVpnConfig,
  pingAndSaveVpnProfile,
  removeVpnProfile,
  updateVpnRoutingSettings,
} from '../services/vpnProxyManager';

function actorName(req: Request): string {
  const r = req as Request & { authUser?: { username?: string }; session?: { user?: { username?: string } } };
  return r.authUser?.username || r.session?.user?.username || 'owner';
}

export function registerAdminVpnRoutes(
  app: Express,
  deps: {
    store: MontiboxDataStore;
    adminAuthenticate: RequestHandler;
    ownerAuthenticate: RequestHandler;
    dataDir: string;
    logActivity: (req: Request, action: string, details?: string) => void;
  },
): void {
  const { store, adminAuthenticate, ownerAuthenticate, dataDir, logActivity } = deps;

  app.get('/api/admin/vpn/status', adminAuthenticate, async (_req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    try {
      const doc = await loadVpnDoc(store);
      const status = await getVpnRuntimeStatus(store);
      res.json({
        status,
        routing: doc.routing,
        profiles: doc.profiles.map(maskProfileForClient),
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'vpn_status_failed' });
    }
  });

  app.post('/api/admin/vpn/parse', ownerAuthenticate, async (req, res) => {
    try {
      const body = (req.body || {}) as { config?: string; name?: string };
      const parsed = parseAndValidateVpnConfig(String(body.config || ''), body.name, actorName(req));
      res.json({ ok: true, preview: maskProfileForClient(parsed) });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'کانفیگ نامعتبر است.' });
    }
  });

  app.post('/api/admin/vpn/profiles', ownerAuthenticate, async (req, res) => {
    try {
      const body = (req.body || {}) as { config?: string; name?: string };
      const profile = await addVpnProfile(store, String(body.config || ''), body.name, actorName(req));
      logActivity(req, 'vpn_profile_add', `${profile.protocol}:${profile.host}:${profile.port}`);
      res.json({ ok: true, profile });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'ذخیره کانفیگ ناموفق بود.' });
    }
  });

  app.delete('/api/admin/vpn/profiles/:id', ownerAuthenticate, async (req, res) => {
    try {
      const id = String(req.params.id || '').trim();
      if (!/^vpn_[a-f0-9]{12}$/.test(id)) {
        res.status(400).json({ error: 'شناسه پروفایل نامعتبر است.' });
        return;
      }
      const deleted = await removeVpnProfile(store, id);
      if (!deleted) {
        res.status(404).json({ error: 'پروفایل یافت نشد.' });
        return;
      }
      logActivity(req, 'vpn_profile_delete', id);
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'حذف پروفایل ناموفق بود.' });
    }
  });

  app.post('/api/admin/vpn/profiles/:id/ping', adminAuthenticate, async (req, res) => {
    try {
      const id = String(req.params.id || '').trim();
      if (!/^vpn_[a-f0-9]{12}$/.test(id)) {
        res.status(400).json({ error: 'شناسه پروفایل نامعتبر است.' });
        return;
      }
      const ping = await pingAndSaveVpnProfile(store, id);
      res.json({ ok: true, ping });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'تست پینگ ناموفق بود.' });
    }
  });

  app.post('/api/admin/vpn/connect', ownerAuthenticate, async (req, res) => {
    try {
      const profileId = String((req.body as { profileId?: string })?.profileId || '').trim();
      if (!/^vpn_[a-f0-9]{12}$/.test(profileId)) {
        res.status(400).json({ error: 'شناسه پروفایل نامعتبر است.' });
        return;
      }
      const status = await connectVpnProfile(store, profileId, dataDir);
      logActivity(req, 'vpn_connect', profileId);
      res.json({ ok: true, status });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'اتصال ناموفق بود.' });
    }
  });

  app.post('/api/admin/vpn/disconnect', ownerAuthenticate, async (req, res) => {
    try {
      const status = await disconnectVpn(store);
      logActivity(req, 'vpn_disconnect', 'disconnected');
      res.json({ ok: true, status });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'قطع اتصال ناموفق بود.' });
    }
  });

  app.put('/api/admin/vpn/settings', ownerAuthenticate, async (req, res) => {
    try {
      const body = (req.body || {}) as {
        routeAiApis?: boolean;
        routeMessagingBots?: boolean;
        routeExternalFetches?: boolean;
        customProxyUrl?: string;
      };
      const routing = await updateVpnRoutingSettings(store, body);
      logActivity(req, 'vpn_settings_update', `ai=${routing.routeAiApis} bots=${routing.routeMessagingBots}`);
      res.json({ ok: true, routing });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'ذخیره تنظیمات پراکسی ناموفق بود.' });
    }
  });
}
