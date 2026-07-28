import type { MontiboxDataStore } from '../persistence/montiboxDataStore';

export async function appendServerIncident(
  store: MontiboxDataStore,
  payload: { kind: string; message: string; stack?: string }
): Promise<void> {
  try {
    const prev = (await store.loadAppDocument<{ version: 1; items: any[] }>('server_incidents')) || {
      version: 1,
      items: [],
    };
    const items = Array.isArray(prev.items) ? [...prev.items] : [];
    items.unshift({
      at: Date.now(),
      ...payload,
    });
    await store.saveAppDocument('server_incidents', { version: 1, items: items.slice(0, 200) });
  } catch (e) {
    console.error('[Incidents] persist failed', e);
  }
}
