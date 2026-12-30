import React, { createContext, useContext } from 'react';
import type { ParsedEitaaStartParam } from './eitaaSdk';

export interface EitaaPublicConfig {
  configured: boolean;
  appUsername: string | null;
  supportId: string | null;
  supportUrl: string | null;
  appUrl: string | null;
}

export interface EitaaContextValue {
  isEitaaMode: boolean;
  isLiveWebApp: boolean;
  authStatus: 'idle' | 'authenticating' | 'authenticated' | 'guest' | 'unconfigured' | 'error';
  authError: string | null;
  startParam: ParsedEitaaStartParam;
  config: EitaaPublicConfig;
  replayIntro: () => void;
  retryAuth: () => void;
}

const DEFAULT_EITAA_CONTEXT: EitaaContextValue = {
  isEitaaMode: false,
  isLiveWebApp: false,
  authStatus: 'idle',
  authError: null,
  startParam: null,
  config: {
    configured: false,
    appUsername: null,
    supportId: null,
    supportUrl: null,
    appUrl: null,
  },
  replayIntro: () => undefined,
  retryAuth: () => undefined,
};

export const EitaaContext = createContext<EitaaContextValue>(DEFAULT_EITAA_CONTEXT);

export function useEitaaMode(): EitaaContextValue {
  return useContext(EitaaContext);
}
