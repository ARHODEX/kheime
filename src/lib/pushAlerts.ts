import { toast } from 'sonner';
import { authFetchInit } from './accessToken';

const ASKED_KEY = 'khime.push.asked';
let swMessageBound = false;

function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(base64);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i += 1) out[i] = raw.charCodeAt(i);
  return out;
}

function pushSupported(): boolean {
  return typeof window !== 'undefined'
    && 'serviceWorker' in navigator
    && 'PushManager' in window
    && 'Notification' in window;
}

function detectPlatform(): 'pwa' | 'web' {
  if (typeof window === 'undefined') return 'web';
  const standalone =
    window.matchMedia?.('(display-mode: standalone)').matches
    || Boolean((window.navigator as Navigator & { standalone?: boolean }).standalone);
  return standalone ? 'pwa' : 'web';
}

async function readyRegistration(): Promise<ServiceWorkerRegistration | null> {
  const winner = await Promise.race([
    navigator.serviceWorker.ready,
    new Promise<null>((resolve) => window.setTimeout(() => resolve(null), 8000)),
  ]);
  return winner;
}

async function subscribeCurrentDevice(): Promise<boolean> {
  const reg = await readyRegistration();
  if (!reg) return false;
  const keyRes = await fetch('/api/user/push/public-key', { cache: 'no-store' });
  if (!keyRes.ok) return false;
  const data = (await keyRes.json()) as { publicKey?: string };
  if (!data.publicKey) return false;
  let sub = await reg.pushManager.getSubscription();
  if (!sub) {
    sub = await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(data.publicKey) as BufferSource,
    });
  }
  const json = sub.toJSON();
  const res = await fetch('/api/user/push/subscribe', authFetchInit({
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      endpoint: json.endpoint,
      keys: json.keys,
      platform: detectPlatform(),
    }),
  }));
  return res.ok;
}

/** Remove push subscription from both backend registry and browser on logout. */
export async function unsubscribePushAlerts(): Promise<void> {
  if (!pushSupported()) return;
  try {
    const reg = await readyRegistration();
    const sub = reg ? await reg.pushManager.getSubscription() : null;
    if (!sub) return;
    const endpoint = sub.endpoint;
    await fetch('/api/user/push/subscribe', authFetchInit({
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ endpoint }),
    })).catch(() => null);
    await sub.unsubscribe().catch(() => false);
  } catch {
    /* best-effort during logout */
  }
}

/** Ask in a click handler so the browser shows the permission prompt. */
export async function enablePushAlerts(): Promise<void> {
  if (!pushSupported()) {
    toast.message('این مرورگر اعلان سیستمی ندارد');
    return;
  }
  const permission = await Notification.requestPermission();
  if (permission !== 'granted') {
    toast.message('اجازه اعلان داده نشد؛ گوشی زنگ نمی‌زند');
    return;
  }
  const ok = await subscribeCurrentDevice();
  if (ok) toast.success('از این به بعد اعلان خیمه روی گوشی زنگ می‌خورد');
  else toast.error('ثبت اعلان روی این دستگاه انجام نشد');
}

/** If the user already allowed alerts, refresh the subscription. Otherwise offer a non-intrusive opt-in toast. */
export function preparePushAlerts(): void {
  if (!pushSupported()) return;

  if (!swMessageBound) {
    swMessageBound = true;
    navigator.serviceWorker.addEventListener('message', (event) => {
      if (event.data && event.data.type === 'KHIME_PUSH_SUBSCRIPTION_CHANGED') {
        if (Notification.permission === 'granted') {
          void subscribeCurrentDevice().catch(() => undefined);
        }
      }
    });
  }

  if (Notification.permission === 'granted') {
    void subscribeCurrentDevice().catch(() => undefined);
    return;
  }
  if (Notification.permission !== 'default') return;
  try {
    if (sessionStorage.getItem(ASKED_KEY)) return;
    sessionStorage.setItem(ASKED_KEY, '1');
  } catch {
    return;
  }
  toast.message('اعلان خیمه روی گوشی زنگ بخورد؟', {
    duration: 14000,
    action: {
      label: 'روشن کردن',
      onClick: () => {
        void enablePushAlerts();
      },
    },
  });
}
