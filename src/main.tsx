import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import './index.css';
import { installChunkRecoveryHandlers, markAppBootStable } from './lib/chunkRecovery';
import { installClientErrorTelemetry } from './lib/clientErrorReporter';

installChunkRecoveryHandlers();
installClientErrorTelemetry();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

markAppBootStable();
