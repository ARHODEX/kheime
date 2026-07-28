#!/usr/bin/env node
/**
 * Khime standalone pre-registration — completely separate from the app.
 *
 * Flow: SMS OTP (sms.ir) → verify locally → write to MongoDB/filesystem.
 * Khime app does NOT need to be running.
 *
 *   node pre-register-user.mjs
 *   node pre-register-user.mjs --direct --csv users.csv   (admin bulk, no OTP)
 *
 * Env: MONGO_URI, SMS_IR_API_KEY, SMS_IR_OTP_TEMPLATE_ID, MONGO_DB_NAME
 */

import fs from 'fs';
import path from 'path';
import readline from 'readline';
import { fileURLToPath } from 'url';
import { issueOtp, sendSmsOtp, verifyOtp } from './standaloneOtp.mjs';
import { savePreRegistration, userExists } from './dbWrite.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function loadEnvFile() {
  for (const envPath of [
    path.join(process.cwd(), '.env'),
    path.join(__dirname, '.env'),
  ]) {
    if (!fs.existsSync(envPath)) continue;
    for (const line of fs.readFileSync(envPath, 'utf-8').split('\n')) {
      const t = line.trim();
      if (!t || t.startsWith('#')) continue;
      const eq = t.indexOf('=');
      if (eq === -1) continue;
      const key = t.slice(0, eq).trim();
      let val = t.slice(eq + 1).trim();
      if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
        val = val.slice(1, -1);
      }
      if (!process.env[key]) process.env[key] = val;
    }
    break;
  }
}

function toAsciiDigits(input) {
  const persian = '۰۱۲۳۴۵۶۷۸۹';
  const arabic = '٠١٢٣٤٥٦٧٨٩';
  let s = String(input || '');
  for (let i = 0; i < 10; i++) {
    s = s.replace(new RegExp(persian[i], 'g'), String(i));
    s = s.replace(new RegExp(arabic[i], 'g'), String(i));
  }
  return s;
}

function normalizePhone(input) {
  let d = toAsciiDigits(input).replace(/\D/g, '');
  if (d.startsWith('98') && d.length >= 12) d = `0${d.slice(2)}`;
  if (d.length === 10 && !d.startsWith('0')) d = `0${d}`;
  return d;
}

function isValidIranMobile(mobile) {
  return /^09\d{9}$/.test(mobile);
}

function parseArgs(argv) {
  const out = {
    mobile: '',
    name: '',
    code: '',
    csv: '',
    dryRun: false,
    mongoUri: '',
    usersDir: '',
    mode: 'auto',
    direct: false,
    interactive: false,
  };
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--mobile' && argv[i + 1]) out.mobile = argv[++i];
    else if (a === '--name' && argv[i + 1]) out.name = argv[++i];
    else if (a === '--code' && argv[i + 1]) out.code = argv[++i];
    else if (a === '--csv' && argv[i + 1]) out.csv = argv[++i];
    else if (a === '--mongo-uri' && argv[i + 1]) out.mongoUri = argv[++i];
    else if (a === '--users-dir' && argv[i + 1]) out.usersDir = argv[++i];
    else if (a === '--mode' && argv[i + 1]) out.mode = argv[++i];
    else if (a === '--dry-run') out.dryRun = true;
    else if (a === '--direct') out.direct = true;
    else if (a === '--interactive' || a === '-i') out.interactive = true;
    else if (a === '--help' || a === '-h') out.help = true;
  }
  return out;
}

function parseCsv(filePath) {
  const raw = fs.readFileSync(filePath, 'utf-8');
  const rows = [];
  for (const line of raw.split(/\r?\n/)) {
    const t = line.trim();
    if (!t || t.startsWith('#')) continue;
    const lower = t.toLowerCase();
    if (lower.startsWith('mobile') && lower.includes('name')) continue;
    const parts = t.includes(',') ? t.split(',') : t.split(';');
    if (parts.length < 2) continue;
    rows.push({ mobile: parts[0].trim(), name: parts.slice(1).join(',').trim() });
  }
  return rows;
}

function ask(question) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  return new Promise((resolve) => {
    rl.question(question, (answer) => {
      rl.close();
      resolve(answer.trim());
    });
  });
}

function dbOpts(args) {
  return {
    mongoUri: args.mongoUri,
    usersDir: args.usersDir,
    mode: args.mode,
    dryRun: args.dryRun,
  };
}

function printHelp() {
  console.log(`
Khime pre-register (standalone — no app server)

Default — OTP then DB (interactive):
  node pre-register-user.mjs
  node pre-register-user.mjs --interactive

Admin bulk (no OTP):
  node pre-register-user.mjs --direct --mobile 09123456789 --name "Ali Rezaei"
  node pre-register-user.mjs --direct --csv users.csv

HTTP server for landing page:
  node pre-register-server.mjs

Env:
  MONGO_URI                  MongoDB (production)
  SMS_IR_API_KEY             sms.ir API key
  SMS_IR_OTP_TEMPLATE_ID     sms.ir template (default 819945)
  MONGO_DB_NAME              default montibox
  USERS_DIR                  filesystem mode (no Mongo)
  PRE_REGISTER_PORT          server port (default 3099)

See README.md and docs/auth-otp-database-flow.md
`);
}

async function processOneDirect(mobile, displayName, args) {
  const m = normalizePhone(mobile);
  const name = String(displayName || '').trim();
  const opts = dbOpts(args);

  if (!isValidIranMobile(m)) {
    return { mobile: m, ok: false, error: 'invalid mobile (need 09XXXXXXXXX)' };
  }
  if (!name || name.length < 2) {
    return { mobile: m, ok: false, error: 'display name too short' };
  }
  if (await userExists(m, opts)) {
    return { mobile: m, ok: false, error: 'already exists' };
  }

  const saved = await savePreRegistration(m, name, opts);
  if (args.dryRun) {
    console.log(JSON.stringify(saved.row, null, 2));
  }
  return { mobile: m, ok: true, action: saved.action, backend: saved.backend };
}

async function runInteractive(args) {
  console.log('Khime pre-register (standalone)\n');

  const mobile = normalizePhone(await ask('Mobile (09…): '));
  if (!isValidIranMobile(mobile)) {
    console.error('Invalid mobile.');
    process.exit(1);
  }

  if (await userExists(mobile, dbOpts(args))) {
    console.error('This number is already registered.');
    process.exit(1);
  }

  console.log('Sending OTP…');
  const { code } = issueOtp(mobile);
  await sendSmsOtp(mobile, code);

  const entered = toAsciiDigits(await ask('OTP code: ')).replace(/\D/g, '');
  if (!verifyOtp(mobile, entered)) {
    console.error('Wrong or expired code.');
    process.exit(1);
  }

  const name = (await ask('Full name: ')).trim();
  if (name.length < 2) {
    console.error('Name too short.');
    process.exit(1);
  }

  const saved = await savePreRegistration(mobile, name, dbOpts(args));
  console.log(`\nOK  ${mobile}  ${saved.action}  ${saved.backend}`);
}

async function mainDirect(args) {
  const entries = [];
  if (args.csv) {
    if (!fs.existsSync(args.csv)) {
      console.error('CSV not found:', args.csv);
      process.exit(1);
    }
    entries.push(...parseCsv(args.csv));
  } else if (args.mobile && args.name) {
    entries.push({ mobile: args.mobile, name: args.name });
  } else {
    printHelp();
    process.exit(1);
  }

  let ok = 0;
  let fail = 0;
  for (const e of entries) {
    try {
      const r = await processOneDirect(e.mobile, e.name, args);
      if (r.ok) {
        ok++;
        console.log(`OK  ${r.mobile}  ${r.action}  ${r.backend}`);
      } else {
        fail++;
        console.error(`FAIL ${r.mobile}  ${r.error}`);
      }
    } catch (err) {
      fail++;
      console.error(`FAIL ${e.mobile}  ${err.message || err}`);
    }
  }
  console.log(`\nDone: ${ok} ok, ${fail} failed`);
  process.exit(fail > 0 ? 1 : 0);
}

async function mainOtp(args) {
  await runInteractive(args);
}

async function main() {
  loadEnvFile();
  const args = parseArgs(process.argv);
  if (args.help) {
    printHelp();
    process.exit(0);
  }

  if (args.direct || args.csv) {
    await mainDirect(args);
    return;
  }
  await mainOtp(args);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
