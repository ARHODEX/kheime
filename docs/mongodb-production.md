# MongoDB — production runbook (Montibox)

Data model, admin tips, and `mongosh` commands for inspecting/managing data live in **`docs/mongodb-data-management.md`**.

## 1. Docker Mongo (example)

```bash
docker run -d --name mongodb -p 127.0.0.1:27017:27017 \
  -e MONGO_INITDB_ROOT_USERNAME=admin \
  -e MONGO_INITDB_ROOT_PASSWORD='StrongPassword123' \
  -v mongodb_data:/data/db \
  mongo:7
```

## 2. App user (readWrite on the data database)

```bash
docker exec -it mongodb mongosh -u admin -p 'StrongPassword123' --authenticationDatabase admin
```

```javascript
use admin
db.createUser({
  user: "amirmahdimon",
  pwd: "Amirmahdi2007",
  roles: [{ role: "readWrite", db: "montibox" }]
})
```

```javascript
use montibox
db.createCollection('_init')
```

```javascript
exit
```

## 3. The `.env` file (preferred over shell `export`)

Create a `.env` next to `server.ts` (copy from `.env.example`) and fill in the values. `dotenv.config()` at the top of `server.ts` loads these for any process that runs from the project root.

```env
MONGO_URI=mongodb://amirmahdimon:Amirmahdi2007@127.0.0.1:27017/montibox?authSource=admin
MONGO_DB_NAME=montibox
SESSION_SECRET=generate-a-long-random-unique-string
MONTIBIN_ENABLED=0
```

If you run with PM2, after editing `.env` always run `pm2 restart … --update-env` (and update the `ecosystem` file too if you duplicated the same vars there).

Without `MONGO_URI`, the app falls back to reading the `users/` folder from disk just like before.

## 4. Back up before migrating

```bash
cd /path/to/montify
tar czvf "users-backup-$(date +%Y%m%d-%H%M).tar.gz" users/
```

```bash
BK="mongo-backup-$(date +%Y%m%d-%H%M)"
docker exec mongodb mkdir -p "/dump/$BK"
docker exec mongodb mongodump -u admin -p 'StrongPassword123' --authenticationDatabase admin --db montibox --out="/dump/$BK"
docker cp "mongodb:/dump/$BK" "/root/$BK"
```

## 5. File → Mongo migration

```bash
cd /path/to/montify
npm install
# You can put the same values in `.env` instead of exporting them.
export MONGO_URI='mongodb://amirmahdimon:Amirmahdi2007@127.0.0.1:27017/montibox?authSource=admin'
export MONGO_DB_NAME='montibox'
export DRY_RUN=1
npm run migrate:mongo-users
unset DRY_RUN
npm run migrate:mongo-users
```

To re-import `activity_events` when an older copy is already in place:

```bash
export DROP_ACTIVITY=1
npm run migrate:mongo-users
unset DROP_ACTIVITY
```

## 6. Collections

| Collection | Contents |
|------------|----------|
| `users` | One document per user: `profile`, `playlists`, `favorites`, `favoritePlaylists`, `listeningHistory`, `listeningStats`, `preferences`, `profileFiles` |
| `app_documents` | `_id` is one of `config`, `notifications`, `montibin_state`, `music_index_cache`, `upload_log` — value lives in the `payload` field |
| `activity_events` | Per-event activity log rows |
| `sessions` | Express sessions (only when `MONGO_URI` is set; backed by connect-mongo) |

## 7. Deploy / restart

```bash
cd /path/to/montify
npm install
# Backend-only change: skip the build unless the frontend changed too.
npm run build
pm2 restart all --update-env
```

- **Frontend only (`src/` etc.):** `npm run build` then `pm2 restart montibox-web --update-env` (only the web process in split mode).
- **`server.ts` or shared backend logic:** restart every process that runs `server.ts` (e.g. `pm2 restart all --update-env`).
- **`.env` only:** `pm2 restart <same apps> --update-env`; if a variable is only present in the ecosystem file, update that file too.

Or use the split scopes from `docs/montibox-backends.md`; just keep `MONGO_URI` consistent across every Montify process (in `.env` or each process' env).

## 7b. Post-migration smoke test (also fine without git)

1. **App startup log:** you should see `[Data] MongoDB` and the database name (not `[Data] filesystem`). If you still see filesystem, either `.env` is not in the same directory `server.ts` runs from, or `MONGO_URI` is empty.

2. **Session API (no login):**

```bash
curl -sS http://127.0.0.1:3000/api/auth/session
```

You should get JSON with `authenticated: false` (i.e. the server is up).

3. **Log in as a real user** (from the browser or):

```bash
curl -sS -X POST http://127.0.0.1:3000/api/auth/login \
  -H 'Content-Type: application/json' \
  -d '{"username":"amirmahdimon","password":"YOUR_PASSWORD"}' -c /tmp/cookies.txt
curl -sS http://127.0.0.1:3000/api/auth/session -b /tmp/cookies.txt
```

The second request should return `authenticated: true` with the `user` object filled in.

4. **Direct Mongo (optional):**

```bash
docker exec -it mongodb mongosh -u admin -p 'StrongPassword123' --authenticationDatabase admin
```

```javascript
use montibox
db.users.countDocuments()
db.activity_events.estimatedDocumentCount()
db.app_documents.find({}, {_id:1}).toArray()
```

5. **Re-running the migration:** running `npm run migrate:mongo-users` again should finish without errors (upserts are idempotent). For `activity_events`, if the data is already imported, the script skips it unless you set `DROP_ACTIVITY=1` — the script logs this clearly.

## 8. Restoring from a dump

```bash
docker exec -i mongodb mongorestore -u admin -p 'StrongPassword123' --authenticationDatabase admin --db montibox --drop /dump/your-backup-folder/montibox
```

## 9. Troubleshooting

- `Authentication failed`: bad user/password or wrong `authSource`. Verify with `MONGO_INITDB_ROOT_*`. The app user must live on the `admin` database if the URI ends with `?authSource=admin`.
- App still reads from disk: `MONGO_URI` is missing from the process environment, or `pm2` was restarted without `--update-env`.
- Sessions disappeared: once Mongo is active, sessions live in a new collection — users have to log in once more.
- `npm` / `node` is "not found" right after SSH: the login shell does not source `.bashrc`. See **Section 10**.
- Migration error about `_id` and `unique`: the current script no longer creates that index. If you cannot pull the latest source via git, either copy `scripts/migrate-users-to-mongo.mjs` from a dev machine, or `sed`-delete the `appCol.createIndex({ _id` line.

## 10. Node and npm after SSH (nvm)

A lot of servers open a **login shell** over SSH which reads **`~/.profile`**, not `~/.bashrc`. If you only edited `.bashrc` (with a heredoc, for example), `nvm` will not be loaded every time.

**Fix:** add the same nvm block to **the end of** `~/.profile` (and if you have `.bash_profile`, source `~/.bashrc` from it):

```bash
export NVM_DIR="$HOME/.nvm"
[ -s "$NVM_DIR/nvm.sh" ] && . "$NVM_DIR/nvm.sh"
command -v nvm >/dev/null 2>&1 && nvm use 22 >/dev/null 2>&1 || true
```

Then disconnect and reconnect via SSH, or run `source ~/.profile`.

**Quick test:**

```bash
bash -lc 'command -v node && node -v && command -v npm && npm -v'
```

If that works but interactive SSH doesn't, run one-off commands as: `ssh user@host 'bash -lc "cd ~/file-manager && npm run migrate:mongo-users"'`.

**PM2:** if you still see `npx`/`node` errors, hard-code the `PATH` in the `ecosystem` file, e.g.:

`PATH: "/root/.nvm/versions/node/v22.22.0/bin:/usr/bin:/bin"`
