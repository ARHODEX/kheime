/**
 * Shared OTP user creation + signup-source labels.
 * Used by app registration, pre-registration, and admin bulk import.
 */

import type { MontiboxDataStore, UserRow } from '../persistence/montiboxDataStore';

export type SignupSource = 'app' | 'pre-registration';

export const SIGNUP_SOURCE_APP: SignupSource = 'app';
export const SIGNUP_SOURCE_PRE_REGISTRATION: SignupSource = 'pre-registration';

export function signupSourceLabel(source?: string | null): string {
  if (source === SIGNUP_SOURCE_PRE_REGISTRATION) return 'پیش ثبت‌نام';
  return 'کاربر';
}

export function isPreRegistrationProfile(profile: Record<string, unknown>): boolean {
  return profile.signupSource === SIGNUP_SOURCE_PRE_REGISTRATION;
}

export function buildOtpUserRow(
  mobile: string,
  displayName: string,
  profileColor: string,
  signupSource: SignupSource,
): UserRow {
  const now = Date.now();
  return {
    username: mobile,
    profile: {
      username: mobile,
      password: '',
      displayName,
      phone: mobile,
      profilePic: null,
      profileColor,
      createdAt: now,
      referralCode: null,
      role: 'user',
      signupSource,
      hasCompletedAppLogin: signupSource === SIGNUP_SOURCE_APP,
      ...(signupSource === SIGNUP_SOURCE_PRE_REGISTRATION
        ? { preRegisteredAt: now }
        : { registeredViaAppAt: now }),
    },
    playlists: [],
    favorites: [],
    favoritePlaylists: [],
    listeningHistory: [],
    listeningStats: { daily: {} },
    profileFiles: {},
  };
}

/** First app login for a pre-registered user — mark profile complete. */
export async function finalizePreRegistrationAppLogin(
  store: MontiboxDataStore,
  row: UserRow,
): Promise<boolean> {
  const profile = { ...(row.profile as Record<string, unknown>) };
  if (profile.signupSource !== SIGNUP_SOURCE_PRE_REGISTRATION) return false;
  if (profile.hasCompletedAppLogin === true) return false;

  profile.hasCompletedAppLogin = true;
  profile.firstAppLoginAt = Date.now();
  row.profile = profile;
  await store.saveUserRow(row);
  return true;
}

export function summarizeListeningHistory(history: unknown[]): {
  totalDurationSec: number;
  totalPlays: number;
} {
  let totalDurationSec = 0;
  let totalPlays = 0;
  for (const raw of history) {
    const h = raw as { totalDuration?: number; playCount?: number };
    totalDurationSec += Number(h.totalDuration) || 0;
    totalPlays += Number(h.playCount) || 0;
  }
  return { totalDurationSec, totalPlays };
}
