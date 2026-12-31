import fs from 'fs';
import os from 'os';
import path from 'path';
import crypto from 'crypto';
import { fileURLToPath } from 'url';

/**
 * Registers the bundled static Vazirmatn TTF fonts with fontconfig BEFORE sharp/libvips/librsvg
 * initializes. librsvg silently ignores `@font-face` rules with base64 `data:font/ttf` URLs,
 * causing server-rendered OpenGraph / Story / QR PNGs to fall back to DejaVu/Noto system fonts.
 *
 * This module intentionally has zero native dependencies so it can be imported as the very
 * first line of `server.ts`, `sharpConfig.ts`, `shareStoryCard.ts`, and `khimeQrCode.ts`.
 */

const EXPECTED_FONT_FILE = 'Vazirmatn-Regular.ttf';

let initialized = false;
let fontconfigReady = false;
let configuredDirs: string[] = [];

function escapeXmlText(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function collectCandidateFontDirs(): string[] {
  const candidates: string[] = [];
  const cwd = process.cwd();
  candidates.push(
    path.resolve(cwd, 'public', 'fonts'),
    path.resolve(cwd, 'dist', 'fonts'),
    path.resolve(cwd, 'assets', 'fonts'),
    path.resolve(cwd, 'assets'),
  );

  try {
    const moduleDir = path.dirname(fileURLToPath(import.meta.url));
    candidates.push(
      path.resolve(moduleDir, '..', '..', 'public', 'fonts'),
      path.resolve(moduleDir, '..', '..', 'dist', 'fonts'),
      path.resolve(moduleDir, '..', '..', 'assets'),
    );
  } catch {
    /* ignore if import.meta.url is unavailable */
  }

  const seen = new Set<string>();
  const valid: string[] = [];
  for (const dir of candidates) {
    const normalized = path.resolve(dir);
    if (seen.has(normalized)) continue;
    seen.add(normalized);
    try {
      if (
        fs.existsSync(normalized) &&
        fs.statSync(normalized).isDirectory() &&
        fs.existsSync(path.join(normalized, EXPECTED_FONT_FILE))
      ) {
        valid.push(normalized);
      }
    } catch {
      /* skip unreadable dir */
    }
  }
  return valid;
}

export function ensureServerFontConfig(): boolean {
  if (initialized) return fontconfigReady;
  initialized = true;

  if (process.env.KHIME_DISABLE_FONTCONFIG === '1') {
    fontconfigReady = false;
    return false;
  }

  try {
    const dirs = collectCandidateFontDirs();
    if (dirs.length === 0) {
      fontconfigReady = false;
      return false;
    }

    const dirHash = crypto.createHash('sha1').update(dirs.join('|')).digest('hex').slice(0, 12);
    const confDir = path.join(os.tmpdir(), `khime-fontconfig-${dirHash}`);
    const cacheDir = path.join(confDir, 'cache');
    const confPath = path.join(confDir, 'fonts.conf');

    fs.mkdirSync(cacheDir, { recursive: true });

    const dirEntries = dirs.map((d) => `  <dir>${escapeXmlText(d)}</dir>`).join('\n');
    const xml = `<?xml version="1.0"?>
<!DOCTYPE fontconfig SYSTEM "fonts.dtd">
<fontconfig>
  <include ignore_missing="yes">/etc/fonts/fonts.conf</include>
${dirEntries}
  <cachedir>${escapeXmlText(cacheDir)}</cachedir>
</fontconfig>
`;

    let needsWrite = true;
    try {
      if (fs.existsSync(confPath) && fs.readFileSync(confPath, 'utf8') === xml) {
        needsWrite = false;
      }
    } catch {
      needsWrite = true;
    }

    if (needsWrite) {
      const tmpPath = `${confPath}.${process.pid}.tmp`;
      fs.writeFileSync(tmpPath, xml, 'utf8');
      fs.renameSync(tmpPath, confPath);
    }

    process.env.FONTCONFIG_FILE = confPath;
    process.env.FONTCONFIG_PATH = confDir;

    configuredDirs = dirs;
    fontconfigReady = true;
    return true;
  } catch (err) {
    console.warn('[initFontConfig] Failed to configure Vazirmatn fontconfig:', err);
    fontconfigReady = false;
    return false;
  }
}

export function isVazirmatnFontconfigReady(): boolean {
  return ensureServerFontConfig();
}

export function getConfiguredFontDirs(): string[] {
  ensureServerFontConfig();
  return [...configuredDirs];
}

// Execute immediately on module load so fontconfig env vars are set before libvips initializes.
ensureServerFontConfig();
