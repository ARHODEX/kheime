/**
 * Keeps Meilisearch highlight tags and escapes every other HTML character.
 * Safe to run once on raw highlight HTML. Ampersands are left as-is so an
 * already-escaped `&amp;` is not doubled.
 */
export function sanitizeHighlightHtml(input: string): string {
  const text = String(input ?? '');
  let out = '';
  let i = 0;
  while (i < text.length) {
    if (text[i] === '<') {
      const match = /^<\/?(mark|em)\b[^>]*>/i.exec(text.slice(i));
      if (match) {
        const close = match[0].startsWith('</');
        const name = /^<\/?mark\b/i.test(match[0]) ? 'mark' : 'em';
        out += close ? `</${name}>` : `<${name}>`;
        i += match[0].length;
        continue;
      }
      out += '&lt;';
      i += 1;
      continue;
    }
    const ch = text[i];
    if (ch === '>') out += '&gt;';
    else if (ch === '"') out += '&quot;';
    else out += ch;
    i += 1;
  }
  return out;
}
