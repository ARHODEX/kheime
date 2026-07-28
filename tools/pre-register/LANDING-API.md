# Standalone pre-register HTTP API

For **landing page developers**. This server is **not** the Khime app.

Start:

```bash
cd tools/pre-register
npm install
# .env with MONGO_URI, SMS_IR_API_KEY
node pre-register-server.mjs
```

Default: `http://127.0.0.1:3099`

## Flow

```
1. POST /send-otp        → SMS to user
2. POST /pre-register    → verify code + save name to MongoDB
```

## POST /send-otp

```json
{ "mobile": "09123456789" }
```

Response `200`:

```json
{ "success": true, "message": "کد تایید ارسال شد." }
```

## POST /pre-register

```json
{
  "mobile": "09123456789",
  "code": "12345",
  "displayName": "Ali Rezaei"
}
```

Response `200`:

```json
{
  "success": true,
  "preRegistered": true,
  "signupSource": "pre-registration",
  "action": "inserted"
}
```

Errors: `400` invalid input / wrong code, `409` already registered, `429` resend too soon.

CORS: `*` (adjust in production if needed).

## curl example

```bash
BASE="http://127.0.0.1:3099"

curl -s -X POST "$BASE/send-otp" \
  -H "Content-Type: application/json" \
  -d '{"mobile":"09123456789"}'

curl -s -X POST "$BASE/pre-register" \
  -H "Content-Type: application/json" \
  -d '{"mobile":"09123456789","code":"12345","displayName":"Ali Rezaei"}'
```

## CLI alternative

For manual terminal use (same logic, no HTTP):

```bash
node pre-register-user.mjs
```
