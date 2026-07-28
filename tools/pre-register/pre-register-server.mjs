#!/usr/bin/env node
/**
 * Standalone pre-register HTTP server — no Khime app.
 *
 * POST /send-otp        { "mobile": "09123456789" }
 * POST /pre-register    { "mobile": "09123456789", "code": "12345", "displayName": "Ali Rezaei" }
 *
 * Env: MONGO_URI, SMS_IR_API_KEY, SMS_IR_OTP_TEMPLATE_ID, PRE_REGISTER_PORT (default 3099)
 */

import http from 'http';
import fs from 'fs';
import path from 'path';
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

function readJson(req) {
  return new Promise((resolve, reject) => {
    let body = '';
    req.on('data', (chunk) => { body += chunk; });
    req.on('end', () => {
      try {
        resolve(body ? JSON.parse(body) : {});
      } catch {
        reject(new Error('invalid JSON'));
      }
    });
    req.on('error', reject);
  });
}

function sendJson(res, status, data) {
  const payload = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
  });
  res.end(payload);
}

loadEnvFile();

const dbOpts = { mode: 'auto' };
const port = Number(process.env.PRE_REGISTER_PORT || 3099);

const server = http.createServer(async (req, res) => {
  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
    });
    return res.end();
  }

  try {
    if (req.method === 'POST' && req.url === '/send-otp') {
      const body = await readJson(req);
      const mobile = normalizePhone(body.mobile);
      if (!isValidIranMobile(mobile)) {
        return sendJson(res, 400, { success: false, error: 'invalid mobile' });
      }
      const { code } = issueOtp(mobile);
      await sendSmsOtp(mobile, code);
      return sendJson(res, 200, { success: true, message: 'کد تایید ارسال شد.' });
    }

    if (req.method === 'POST' && req.url === '/pre-register') {
      const body = await readJson(req);
      const mobile = normalizePhone(body.mobile);
      const code = String(body.code || '').trim();
      const displayName = String(body.displayName || '').trim();

      if (!isValidIranMobile(mobile)) {
        return sendJson(res, 400, { success: false, error: 'invalid mobile' });
      }
      if (!code) {
        return sendJson(res, 400, { success: false, error: 'code required' });
      }
      if (displayName.length < 2) {
        return sendJson(res, 400, { success: false, error: 'displayName too short' });
      }
      if (!verifyOtp(mobile, code)) {
        return sendJson(res, 400, { success: false, error: 'wrong or expired code' });
      }
      if (await userExists(mobile, dbOpts)) {
        return sendJson(res, 409, { success: false, error: 'already registered' });
      }
      const saved = await savePreRegistration(mobile, displayName, dbOpts);
      return sendJson(res, 200, {
        success: true,
        preRegistered: true,
        signupSource: 'pre-registration',
        action: saved.action,
      });
    }

    sendJson(res, 404, { success: false, error: 'not found' });
  } catch (err) {
    const status = err.code === 'rate_limited' ? 429 : 500;
    sendJson(res, status, { success: false, error: err.message || 'internal error' });
  }
});

server.listen(port, () => {
  console.log(`Khime pre-register server (standalone) → http://127.0.0.1:${port}`);
  console.log('  POST /send-otp');
  console.log('  POST /pre-register');
});
