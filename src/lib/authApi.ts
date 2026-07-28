/** Client helpers for /api/auth login & register. */

export type AuthErrorPayload = {
  error?: string;
  code?: string;
  message?: string;
};

const CODE_MESSAGES: Record<string, string> = {
  username_required: 'Enter your username.',
  username_length: 'Username must be 3–32 characters.',
  username_format: 'Username must use lowercase letters, numbers, and underscores only (a–z, 0–9, _).',
  password_required: 'Enter your password.',
  password_length: 'Password must be at least 6 characters.',
  referral_required: 'Enter a referral code.',
  referral_expired: 'This referral code has expired. Contact support for a new one.',
  referral_invalid: 'That referral code is not valid. Try "Monty" if you have no invite.',
  username_taken: 'That username is already taken. Try another.',
  user_not_found: 'No account with that username. Check spelling or sign up.',
  invalid_password: 'Wrong password. Try again or use Forgot password to contact support.',
};

export function messageFromAuthPayload(
  data: AuthErrorPayload | null,
  status: number,
): string {
  if (data?.error?.trim()) return data.error.trim();
  if (data?.code && CODE_MESSAGES[data.code]) return CODE_MESSAGES[data.code];
  if (data?.message?.trim()) return data.message.trim();
  if (status === 401) return 'Wrong username or password.';
  if (status === 409) return CODE_MESSAGES.username_taken;
  if (status === 429) return 'Too many attempts. Wait a moment and try again.';
  if (status >= 500) return 'Server error. Try again in a minute or contact support.';
  if (status === 404) return 'Login service not found. Check that you are on the correct site URL.';
  return `Something went wrong (error ${status}). Try again or contact support.`;
}

/** Reads body once; handles JSON or accidental HTML/plain responses. */
export async function parseAuthErrorResponse(
  res: Response,
): Promise<{ data: AuthErrorPayload | null; message: string }> {
  const text = await res.text();
  let data: AuthErrorPayload | null = null;
  if (text.trim()) {
    try {
      data = JSON.parse(text) as AuthErrorPayload;
    } catch {
      const stripped = text
        .replace(/<script[\s\S]*?<\/script>/gi, ' ')
        .replace(/<style[\s\S]*?<\/style>/gi, ' ')
        .replace(/<[^>]+>/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
      if (
        stripped &&
        stripped.length < 280 &&
        !/^<!doctype/i.test(stripped) &&
        !stripped.toLowerCase().includes('<html')
      ) {
        return { data: null, message: stripped };
      }
      return {
        data: null,
        message: messageFromAuthPayload(null, res.status),
      };
    }
  }
  return { data, message: messageFromAuthPayload(data, res.status) };
}

export function validateAuthForm(
  mode: 'login' | 'register',
  raw: { username: string; password: string; referralCode: string },
): string | null {
  const username = raw.username.trim().toLowerCase();
  const password = raw.password;
  if (!username) return 'Enter your username.';
  if (mode === 'register') {
    if (username.length < 3 || username.length > 32) {
      return 'Username must be 3–32 characters.';
    }
    if (!/^[a-z0-9_]+$/.test(username)) {
      return 'Usernames must be lowercase only (letters, numbers, and underscores). You cannot register with uppercase letters.';
    }
    if (!password) return 'Enter a password.';
    if (password.length < 6) return 'Password must be at least 6 characters.';
    if (!raw.referralCode.trim()) return 'Enter a referral code (e.g. Monty).';
  } else if (!password) {
    return 'Enter your password.';
  }
  return null;
}
