/**
 * Shared OTP user creation + signup-source labels.
 * Used by app registration, pre-registration, and admin bulk import.
 */

import type { MontiboxDataStore, UserRow } from '../persistence/montiboxDataStore';
import {
  generateUniqueUsernameFromName,
  isPhoneLikeHandle,
  registerPhoneIndex,
  slugifyDisplayNameWithFallback,
} from './usernameService';

export type SignupSource = 'app' | 'pre-registration' | 'eitaa';

export const SIGNUP_SOURCE_APP: SignupSource = 'app';
export const SIGNUP_SOURCE_PRE_REGISTRATION: SignupSource = 'pre-registration';
export const SIGNUP_SOURCE_EITAA: SignupSource = 'eitaa';

export function signupSourceLabel(source?: string | null, opts?: { transitionalFromEitaa?: boolean }): string {
  if (opts?.transitionalFromEitaa) return 'انتقالی از ایتا';
  if (source === SIGNUP_SOURCE_PRE_REGISTRATION) return 'پیش ثبت‌نام';
  if (source === SIGNUP_SOURCE_EITAA) return 'کاربر ایتا';
  return 'کاربر';
}

export function isPreRegistrationProfile(profile: Record<string, unknown>): boolean {
  return profile.signupSource === SIGNUP_SOURCE_PRE_REGISTRATION;
}

export function isEitaaOnlyProfile(profile: Record<string, unknown>): boolean {
  return profile.signupSource === SIGNUP_SOURCE_EITAA && profile.hasCompletedAppLogin !== true;
}

export function isTransitionalEitaaProfile(profile: Record<string, unknown>): boolean {
  return profile.transitionalFromEitaa === true;
}

export function buildOtpUserRow(
  mobile: string,
  displayName: string,
  profileColor: string,
  signupSource: SignupSource,
  usernameOverride?: string,
): UserRow {
  const now = Date.now();
  const safeUsername =
    usernameOverride && !isPhoneLikeHandle(usernameOverride)
      ? usernameOverride
      : slugifyDisplayNameWithFallback(displayName, 'user');
  return {
    username: safeUsername,
    profile: {
      username: safeUsername,
      publicUsername: safeUsername,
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

/** Async OTP UserRow builder guaranteeing unique transliterated username and phone index registration. */
export async function createOtpUserRow(
  store: MontiboxDataStore,
  mobile: string,
  displayName: string,
  profileColor: string,
  signupSource: SignupSource,
  customUsername?: string,
): Promise<UserRow> {
  const chosen =
    customUsername && !isPhoneLikeHandle(customUsername)
      ? customUsername
      : await generateUniqueUsernameFromName(store, displayName, { fallbackPrefix: 'user' });
  const row = buildOtpUserRow(mobile, displayName, profileColor, signupSource, chosen);
  await registerPhoneIndex(store, mobile, chosen).catch(() => undefined);
  return row;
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
