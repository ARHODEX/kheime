import React, { createContext, useContext } from 'react';
import type { ParsedEitaaStartParam } from './eitaaSdk';

export interface EitaaPublicConfig {
  configured: boolean;
  appUsername: string | null;
  supportId: string | null;
  supportUrl: string | null;
  appUrl: string | null;
}

export interface EitaaUserSummary {
  id: string | null;
  username: string;
  displayName: string;
  profilePic: string | null;
  writeAccess: boolean;
  onboardingCompleted: boolean;
}

export type EitaaAuthStatus =
  | 'idle'
  | 'authenticating'
  | 'authenticated'
  | 'guest'
  | 'unconfigured'
  | 'suspended'
  | 'error';

export interface EitaaContextValue {
  isEitaaMode: boolean;
  isLiveWebApp: boolean;
  authStatus: EitaaAuthStatus;
  authError: string | null;
  authErrorCode: string | null;
  eitaaUser: EitaaUserSummary | null;
  isNewUser: boolean;
  needsOnboarding: boolean;
  startParam: ParsedEitaaStartParam;
  config: EitaaPublicConfig;
  replayIntro: () => void;
  retryAuth: () => void;
  refreshSession: () => Promise<boolean>;
  completeOnboarding: (payload: {
    displayName?: string;
    username?: string;
    skip?: boolean;
  }) => Promise<{ ok: boolean; error?: string }>;
  dismissOnboarding: () => void;
  logoutEitaa: () => Promise<void>;
}

const DEFAULT_EITAA_CONTEXT: EitaaContextValue = {
  isEitaaMode: false,
  isLiveWebApp: false,
  authStatus: 'idle',
  authError: null,
  authErrorCode: null,
  eitaaUser: null,
  isNewUser: false,
  needsOnboarding: false,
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
  refreshSession: async () => false,
  completeOnboarding: async () => ({ ok: false, error: 'unavailable' }),
  dismissOnboarding: () => undefined,
  logoutEitaa: async () => undefined,
};

export const EitaaContext = createContext<EitaaContextValue>(DEFAULT_EITAA_CONTEXT);

export function useEitaaMode(): EitaaContextValue {
  return useContext(EitaaContext);
}
