/** Persian / Arabic-Indic digits → ASCII, then Iranian mobile normalization. */

const PERSIAN_DIGITS = '۰۱۲۳۴۵۶۷۸۹';
const ARABIC_DIGITS = '٠١٢٣٤٥٦٧٨٩';

/** Convert Persian/Arabic numerals to 0-9 before any phone validation or lookup. */
export function toAsciiDigits(input: string): string {
  let s = String(input || '');
  for (let i = 0; i < 10; i++) {
    s = s.replace(new RegExp(PERSIAN_DIGITS[i], 'g'), String(i));
    s = s.replace(new RegExp(ARABIC_DIGITS[i], 'g'), String(i));
  }
  return s;
}

/** Normalize Iranian mobile numbers for lookup (digits only, leading 0). */
export function normalizePhone(input: string): string {
  let d = toAsciiDigits(input).replace(/\D/g, '');
  if (d.startsWith('98') && d.length >= 12) d = `0${d.slice(2)}`;
  if (d.length === 10 && !d.startsWith('0')) d = `0${d}`;
  return d;
}

/** True if string is a valid Iranian mobile after normalization. */
export function isValidIranMobile(input: string): boolean {
  const p = normalizePhone(input);
  return /^09\d{9}$/.test(p);
}

/** Collect normalized phone candidates from a user profile row. */
export function profilePhoneCandidates(
  username: string,
  profile: Record<string, unknown>,
): string[] {
  const raw = [
    profile.phone,
    profile.username,
    username,
    (profile.artistVerification as { contactPhone?: string } | undefined)?.contactPhone,
  ];
  const out = new Set<string>();
  for (const v of raw) {
    const n = normalizePhone(String(v || ''));
    if (n.length >= 10) out.add(n);
  }
  return [...out];
}
