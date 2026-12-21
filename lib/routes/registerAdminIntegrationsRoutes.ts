import type { Express, RequestHandler } from 'express';
import type { MontiboxDataStore } from '../persistence/montiboxDataStore';
import {
  getPublicIntegrationsPayload,
  updateIntegrations,
} from '../services/platformIntegrations';
import { invalidateSeoSettingsCache } from '../services/seoService';

export type AdminIntegrationsRouteDeps = {
  store: MontiboxDataStore;
  adminAuthenticate: RequestHandler;
  ownerAuthenticate: RequestHandler;
  logActivity?: (req: any, action: string, details?: string) => void;
};

export function registerAdminIntegrationsRoutes(
  app: Express,
  deps: AdminIntegrationsRouteDeps,
): void {
  const { store, adminAuthenticate, ownerAuthenticate, logActivity } = deps;

  // Read-only masked status visible to admins (secrets are never returned plaintext).
  app.get('/api/admin/integrations', adminAuthenticate, async (_req, res) => {
    try {
      const payload = await getPublicIntegrationsPayload(store);
      res.json(payload);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'دریافت تنظیمات پیکربندی با خطا مواجه شد.';
      res.status(500).json({ message: msg });
    }
  });

  // Owner-only write endpoint for editing, rotating, or clearing platform API keys & settings.
  app.put('/api/admin/integrations', ownerAuthenticate, async (req, res) => {
    try {
      const body = req.body && typeof req.body === 'object' ? req.body : {};
      const actor = String(
        (req as any).session?.adminUsername || (req as any).session?.user?.username || 'owner',
      ).slice(0, 64);

      const updatedConfigKeys =
        body.config && typeof body.config === 'object' ? Object.keys(body.config) : [];
      const updatedSecretKeys =
        body.secrets && typeof body.secrets === 'object'
          ? Object.entries(body.secrets)
              .filter(([, v]) => String(v ?? '').trim().length > 0)
              .map(([k]) => k)
          : [];

      const payload = await updateIntegrations(
        store,
        {
          config: body.config,
          secrets: body.secrets,
        },
        actor,
      );
      invalidateSeoSettingsCache();

      logActivity?.(
        req,
        'Integrations Updated',
        `config=[${updatedConfigKeys.join(',')}] secrets=[${updatedSecretKeys.join(',')}]`,
      );

      res.json({ success: true, ...payload });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'ذخیره تنظیمات پیکربندی با خطا مواجه شد.';
      res.status(400).json({ message: msg });
    }
  });
}
