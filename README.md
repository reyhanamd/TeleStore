# TeleStore

Personal reusable database and file-storage infrastructure platform backed by Telegram MTProto (GramJS) and a rebuildable local SQLite index.

## Architecture Overview

```
Websites & Apps -> @telestore/client SDK / REST API (/v1) -> Auth & Isolation -> TeleStoreEngine -> GramJS MTProto -> Private Telegram Channel
                                                                                     |
                                                                               SQLite Index (rebuildable)
```

## Quick Start (Local Setup)

1. **Install Node.js LTS (v20+)** and **npm** (`node -v` and `npm -v` should succeed).
2. **Install dependencies**:
   ```bash
   npm install
   ```
3. **Create `.env` from `.env.example`**:
   - macOS / Linux: `cp .env.example .env`
   - Windows (PowerShell): `Copy-Item .env.example .env`
4. **Obtain Telegram API credentials**:
   - Visit https://my.telegram.org and log in.
   - Open **API development tools** and create an application to obtain `TELEGRAM_API_ID` and `TELEGRAM_API_HASH`.
5. **Create a dedicated private Telegram channel**:
   - Create a private channel in Telegram (e.g. `TeleStore Storage`).
   - Set `TELEGRAM_CHANNEL_ID` in `.env` (for example `-1001234567890`).
6. **Set an encryption key** in `.env`:
   - Set `TELEGRAM_SESSION_ENCRYPTION_KEY` to a strong secret (32+ characters) and store a copy in your password manager.
7. **Authenticate your Telegram account via CLI**:
   ```bash
   npm run telegram:login
   ```
   Enter your phone number, Telegram login code, and 2FA password if enabled. The session string is encrypted with AES-256-GCM and saved to `./data/telegram.session.enc` (mode `0600`).
8. **Start TeleStore**:
   ```bash
   npm run dev
   ```
   Open `http://localhost:3000` in your browser, claim your initial administrator passcode, and create your first project and API key.
9. **Verify live Telegram persistence & SQLite rebuild**:
   - Insert a record via the **Records** page or `POST /v1/records` and confirm a Telegram message ID is returned.
   - Stop the server, delete `./data/teleStore.sqlite`, and run `npm run index:rebuild`.
   - Start the server (`npm run dev`) and confirm the original record is retrievable again by its ID.
10. **Verify storage and run automated tests**:
   ```bash
   npm run storage:verify
   npm test
   ```

## CLI Scripts

- `npm run telegram:login` — Interactive GramJS MTProto login and encrypted session creation.
- `npm run index:rebuild` — Rebuild the SQLite index from Telegram channel history using a temporary database.
- `npm run storage:verify` — Run SQLite integrity checks and verify Telegram channel read/write permissions.
- `npm run backup:create` — Export and SHA-256 verify a full ZIP backup archive.
- `npm test` — Execute Vitest unit, integration, recovery, and security test suites.

## Documentation

- [Architecture](docs/ARCHITECTURE.md)
- [REST API & SDK Reference](docs/API.md)
- [Security Guide](docs/SECURITY.md)
- [Backup & Restore](docs/BACKUP-RESTORE.md)
- [Deployment Guide](docs/DEPLOYMENT.md)
- [Troubleshooting](docs/TROUBLESHOOTING.md)
