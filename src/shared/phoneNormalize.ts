/** Persian / Arabic-Indic digits → ASCII, then Iranian mobile normalization. */

const PERSIAN_DIGITS = '۰۱۲۳۴۵۶۷۸۹';
const ARABIC_DIGITS = '٠١٢٣٤٥٦٧٨٩';

/** Strip invisible Unicode formatting/zero-width chars before digit parsing. */
function stripInvisibleChars(input: string): string {
  return String(input || '').replace(/[\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/g, '');
}

/** Convert Persian/Arabic numerals to 0-9 before any phone validation or lookup. */
export function toAsciiDigits(input: string): string {
  let s = stripInvisibleChars(input);
  for (let i = 0; i < 10; i++) {
    s = s.replace(new RegExp(PERSIAN_DIGITS[i], 'g'), String(i));
    s = s.replace(new RegExp(ARABIC_DIGITS[i], 'g'), String(i));
  }
  return s;
}

/** Normalize Iranian mobile numbers strictly to canonical 09XXXXXXXXX format. */
export function normalizePhone(input: string): string {
  let d = toAsciiDigits(input).replace(/\D/g, '');
  // Strip repeated international prefixes like 009809..., 00989..., 9809..., 989...
  if (d.startsWith('0098') && d.length >= 14) {
    d = d.slice(4);
    if (d.startsWith('0') && d.length === 11) return d;
    if (d.length === 10) return `0${d}`;
    return d.startsWith('0') ? d : `0${d}`;
  }
  if (d.startsWith('98') && d.length >= 12) {
    d = d.slice(2);
    if (d.startsWith('0') && d.length === 11) return d;
    if (d.length === 10) return `0${d}`;
    return d.startsWith('0') ? d : `0${d}`;
  }
  if (d.length === 10 && d.startsWith('9')) {
    return `0${d}`;
  }
  if (d.length === 10 && !d.startsWith('0')) {
    return `0${d}`;
  }
  return d;
}

/** True if string is a valid Iranian mobile after strict normalization. */
export function isValidIranMobile(input: string): boolean {
  const p = normalizePhone(input);
  return /^09\d{9}$/.test(p);
}

/** Format an Iranian mobile into standard international display: +98 9XX XXX XXXX */
export function formatIranMobileInternational(input: string): string {
  const p = normalizePhone(input);
  if (!p || !/^09\d{9}$/.test(p)) {
    const rawDigits = toAsciiDigits(input).replace(/\D/g, '');
    let norm = rawDigits;
    if (norm.startsWith('0098')) norm = norm.slice(4);
    else if (norm.startsWith('98')) norm = norm.slice(2);
    else if (norm.startsWith('0')) norm = norm.slice(1);
    if (!norm) return '+98';
    return `+98 ${norm.slice(0, 3)}${norm.length > 3 ? ' ' + norm.slice(3, 6) : ''}${norm.length > 6 ? ' ' + norm.slice(6, 10) : ''}`;
  }
  const op = p.slice(1, 4); // 9XX
  const mid = p.slice(4, 7); // XXX
  const end = p.slice(7, 11); // XXXX
  return `+98 ${op} ${mid} ${end}`;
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
