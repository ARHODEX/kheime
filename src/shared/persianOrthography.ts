/**
 * Pure, browser- and server-safe Persian orthography & ZWNJ normalization helper.
 * ONLY call on lines verified as Persian (`fa`) — NEVER apply to Arabic, Turkish, or Azerbaijani!
 */

const PERSIAN_BROKEN_MI_VERB_RE =
  /(^|[\s،؛:!؟«»("'])(ن?می)\s+(آی(?:م|ی|د|یم|ید|ند)|آور(?:م|ی|د|یم|ید|ند)|شو(?:م|ی|د|یم|ید|ند)|رو(?:م|ی|د|یم|ید|ند)|کن(?:م|ی|د|یم|ید|ند)|گو(?:یم|یی|ید|ییم|یید|یند)|سوز(?:م|ی|د|یم|ید|ند)|بار(?:م|ی|د|یم|ید|ند)|خوان(?:م|ی|د|یم|ید|ند)|دان(?:م|ی|د|یم|ید|ند)|بین(?:م|ی|د|یم|ید|ند)|مان(?:م|ی|د|یم|ید|ند)|زن(?:م|ی|د|یم|ید|ند)|ریز(?:م|ی|د|یم|ید|ند)|کش(?:م|ی|د|یم|ید|ند)|گرد(?:م|ی|د|یم|ید|ند)|ده(?:م|ی|د|یم|ید|ند)|گیر(?:م|ی|د|یم|ید|ند)|بر(?:م|ی|د|یم|ید|ند)|دار(?:م|ی|د|یم|ید|ند)|خواه(?:م|ی|د|یم|ید|ند)|افت(?:م|ی|د|یم|ید|ند)|ایست(?:م|ی|د|یم|ید|ند)|نویس(?:م|ی|د|یم|ید|ند)|گری(?:م|ی|د|یم|ید|ند)|خند(?:م|ی|د|یم|ید|ند)|تاب(?:م|ی|د|یم|ید|ند)|تابد|رسد|رسم|رسی|رسیم|رسید|رسند|میر(?:م|ی|د|یم|ید|ند)|گذر(?:م|ی|د|یم|ید|ند))/g;

export function polishPersianOrthography(rawText: string): string {
  const nfc = String(rawText || '').normalize('NFC').trim();
  if (!nfc) return '';
  let out = nfc.replace(/ي/g, 'ی').replace(/ك/g, 'ک');
  out = out.replace(PERSIAN_BROKEN_MI_VERB_RE, '$1$2\u200c$3');
  out = out.replace(/\u200c{2,}/g, '\u200c');
  out = out.replace(/خیمه\s+گاه/g, 'خیمه‌گاه');
  return out;
}

export function isLikelyNonPersianForPolish(text: string): boolean {
  return /[A-Za-zƏəĞğİıÖöŞşÜüÇç]/.test(String(text || ''));
}
