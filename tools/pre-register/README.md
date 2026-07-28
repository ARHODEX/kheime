# Pre-registration — standalone (no Khime app)

Completely **separate from the Khime app**. Use before launch when the app is not running.

```
SMS (sms.ir) → verify code → insert mobile + name in MongoDB
```

## What to copy to ops server

Copy the whole `tools/pre-register/` folder:

```
tools/pre-register/
├── pre-register-user.mjs    ← CLI (manual / terminal)
├── pre-register-server.mjs  ← HTTP for landing page
├── standaloneOtp.mjs        ← sms.ir + local verify
├── dbWrite.mjs              ← MongoDB / filesystem write
├── package.json
├── README.md
└── .env                     ← create on server (see below)
```

**Khime app is NOT required.**

## Setup

```bash
cd tools/pre-register
npm install
```

Create `.env`:

```env
MONGO_URI=mongodb://USER:PASS@127.0.0.1:27017/montibox?authSource=admin
MONGO_DB_NAME=montibox

SMS_IR_API_KEY=your-sms-ir-api-key
SMS_IR_OTP_TEMPLATE_ID=819945
```

Without `SMS_IR_API_KEY`, OTP is printed to the terminal (for testing only).

---

## Option A — CLI (manual)

```bash
node pre-register-user.mjs
```

1. Enter mobile → SMS sent  
2. Enter OTP code  
3. Enter full name → saved to DB  

## Option B — HTTP server (landing page)

```bash
node pre-register-server.mjs
# listens on PRE_REGISTER_PORT (default 3099)
```

### POST /send-otp

```json
{ "mobile": "09123456789" }
```

### POST /pre-register

After user receives SMS:

```json
{
  "mobile": "09123456789",
  "code": "12345",
  "displayName": "Ali Rezaei"
}
```

Success:

```json
{
  "success": true,
  "preRegistered": true,
  "signupSource": "pre-registration"
}
```

Landing page calls these two endpoints on **this server** — not on Khime app.

---

## Option C — Admin bulk (no OTP)

Trusted ops only:

```bash
node pre-register-user.mjs --direct --csv users.csv
```

---

## After launch

User opens Khime app → enters same phone → OTP → login **without name form** (row already in DB).

See `docs/auth-otp-database-flow.md` for document shape.
