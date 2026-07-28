# Khime — OTP login & pre-registration (direct database spec)

This document is for **operators and external developers** who pre-register users **before app launch**.

Two paths:

| Path | OTP before DB? | How |
|------|------------------|-----|
| **Campaign (standalone)** | **Yes** | `tools/pre-register/` — sms.ir + local verify + direct Mongo write. **No Khime app.** See `tools/pre-register/README.md` |
| **Admin bulk (trusted)** | No | `pre-register-user.mjs --direct` or mongosh |

The Khime app only needs the user document to **already exist** when OTP verify runs at launch; it then logs in without asking for a name.

---

## 1. How the app decides login vs name form

After OTP is verified in the app:

```
exists = user document with username == normalized mobile (09XXXXXXXXX)
```

| `exists` | App behaviour |
|----------|----------------|
| **true** | Login immediately (`displayName` from DB). **No name step.** |
| **false** | Show name form → create new user with `signupSource: "app"` |

Pre-registration = insert row with `signupSource: "pre-registration"` **before launch**.

---

## 2. Phone normalization (required)

All lookups use **11-digit Iranian mobile**, ASCII digits, leading `0`:

| Input | Stored username |
|-------|-----------------|
| `09123456789` | `09123456789` |
| `9123456789` | `09123456789` |
| `989123456789` | `09123456789` |
| Persian digits `۰۹۱۲…` | convert to `0912…` first |

Regex: `^09\d{9}$`

**Username = phone = `profile.username` = `profile.phone`**

---

## 3. MongoDB (production)

**Database:** `montibox` (or value of `MONGO_DB_NAME`)  
**Collection:** `users`  
**Document key:** `username` field (string, mobile)

### 3.1 Insert / upsert one pre-registered user

Replace `09123456789` and `"Ali Rezaei"`:

```javascript
// mongosh
use montibox

const mobile = "09123456789";
const displayName = "Ali Rezaei";
const now = Date.now();
const profileColor = "#1DB954";

db.users.updateOne(
  { username: mobile },
  {
    $set: {
      username: mobile,
      profile: {
        username: mobile,
        password: "",
        displayName: displayName,
        phone: mobile,
        profilePic: null,
        profileColor: profileColor,
        createdAt: now,
        referralCode: null,
        role: "user",
        signupSource: "pre-registration",
        hasCompletedAppLogin: false,
        preRegisteredAt: now,
      },
      playlists: [],
      favorites: [],
      favoritePlaylists: [],
      listeningHistory: [],
      listeningStats: { daily: {} },
      profileFiles: {},
    },
  },
  { upsert: true }
);
```

### 3.2 Check user exists

```javascript
db.users.findOne(
  { $or: [{ username: "09123456789" }, { "profile.username": "09123456789" }] },
  { username: 1, "profile.displayName": 1, "profile.signupSource": 1 }
);
```

### 3.3 Bulk import (CSV → mongosh)

CSV format: `mobile,displayName` per line. Your developer can loop in a script or use the CLI (section 6).

---

## 4. Filesystem mode (dev / no Mongo)

Path: `{STORAGE_ROOT}/users/{mobile}/`

Create directory `users/09123456789/` with these files:

**profile.json**

```json
{
  "username": "09123456789",
  "password": "",
  "displayName": "Ali Rezaei",
  "phone": "09123456789",
  "profilePic": null,
  "profileColor": "#1DB954",
  "createdAt": 1710000000000,
  "referralCode": null,
  "role": "user",
  "signupSource": "pre-registration",
  "hasCompletedAppLogin": false,
  "preRegisteredAt": 1710000000000
}
```

**playlists.json**

```json
[]
```

**favorites.json** → `[]`  
**favorite_playlists.json** → `[]`  
**listening_history.json** → `[]`  
**listening_stats.json** → `{ "daily": {} }`

Existence check: file `users/09123456789/profile.json` must exist.

---

## 5. Profile fields reference

### Pre-registration (insert before launch)

| Field | Value |
|-------|--------|
| `signupSource` | `"pre-registration"` |
| `hasCompletedAppLogin` | `false` |
| `preRegisteredAt` | Unix ms timestamp |
| `displayName` | Full name from campaign form |
| `role` | `"user"` |
| `password` | `""` (OTP users have no password) |
| `playlists` | `[]` — regular users have no system playlists; **uploaded-musics is artist-only** (added when account becomes artist) |

### App self-registration (created inside app after launch)

| Field | Value |
|-------|--------|
| `signupSource` | `"app"` |
| `hasCompletedAppLogin` | `true` |
| `registeredViaAppAt` | Unix ms timestamp |

### Admin labels

| `profile.signupSource` | Label |
|------------------------|--------|
| `pre-registration` | پیش ثبت‌نام |
| `app` or missing | کاربر |

### First app login after pre-register (automatic — app code)

On OTP login, if `signupSource === "pre-registration"` and `hasCompletedAppLogin === false`:

```javascript
profile.hasCompletedAppLogin = true;
profile.firstAppLoginAt = Date.now();
// save user row
```

No manual DB step needed for this.

---

## 6. Standalone pre-register (campaign — no app)

**Location:** `tools/pre-register/`  
**Khime app NOT required.**

```
sms.ir → verify code locally → MongoDB upsert
```

- CLI: `node pre-register-user.mjs`
- Landing: `node pre-register-server.mjs` → `POST /send-otp` then `POST /pre-register`

See `tools/pre-register/README.md` and `LANDING-API.md`.

---

## 7. Admin CLI bulk (no OTP)

```bash
cd tools/pre-register
npm install

# .env with MONGO_URI=...

node pre-register-user.mjs --mobile 09123456789 --name "Ali Rezaei"
node pre-register-user.mjs --csv users.csv
node pre-register-user.mjs --mobile 09123456789 --name "Ali" --dry-run
```

See `tools/pre-register/README.md`.

---

## 8. What OTP steps touch the database (app runtime)

For reference — **only these app steps write to DB** (pre-reg is **not** one of them):

| Step | DB write? |
|------|-----------|
| Send OTP (SMS) | **No** — code in memory/session only |
| Verify OTP + user exists | **Yes** — may set `hasCompletedAppLogin`, session/token |
| Verify OTP + user missing | **No** — client shows name form |
| Register OTP (new app user) | **Yes** — full `users` upsert, `signupSource: "app"` |
| Pre-register (standalone server) | **Yes** — sms.ir + direct Mongo upsert |

---

## 9. End-to-end flow

```
[Campaign — standalone pre-register server / CLI]
  Phone → sms.ir OTP → verify → name → MongoDB upsert

[Admin bulk — optional, no OTP]
  CLI --direct / mongosh → db.users upsert

[App launch — same user]
  Phone → OTP SMS (app)
  → verify finds user in DB
  → login, welcome message, NO name form
```

---

## 10. Do not insert

Skip or filter these from private user library (system/internal):

- `signupSource` other than `pre-registration` / `app` for manual inserts
- System playlist IDs: `latest-new-uploads`, `uploaded-musics` — do **not** add these to pre-registered or regular user rows

---

## 11. Related app files (for maintainers only)

| File | Role |
|------|------|
| `tools/pre-register/pre-register-server.mjs` | Standalone HTTP for landing |
| `tools/pre-register/standaloneOtp.mjs` | sms.ir + local OTP verify |
| `tools/pre-register/pre-register-user.mjs` | CLI + `--direct` admin |
| `lib/auth/otpUserRegistration.ts` | Same document shape in app code |
| `src/components/AuthScreen.tsx` | Skips name when `verify-otp` returns `exists: true` |
| `server.ts` | `send-otp`, `verify-otp`, `register-otp` |
