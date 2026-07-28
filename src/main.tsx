import {StrictMode} from 'react';
import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import './index.css';
import { registerSW } from 'virtual:pwa-register';
import { toast } from 'sonner';

registerSW({
  // @ts-expect-error vite-plugin-pwa RegisterSWOptions types omit the updateSW callback arg
  onNeedRefresh(updateSW: (reloadPage?: boolean) => Promise<void>) {
    const toastId = toast.message('نسخه جدید آماده است', {
      duration: 10_000,
      action: {
        label: 'بروزرسانی',
        onClick: () => {
          toast.dismiss(toastId);
          updateSW(true);
        },
      },
    });
  },
  onOfflineReady() {
    // App is cached and works offline — no toast needed
  },
});

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
