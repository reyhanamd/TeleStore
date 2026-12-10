# Deployment Guide

## Why TeleStore Needs a Persistent Host

TeleStore runs Next.js on port 3000 alongside three stateful local files inside `./data/`:
- `./data/teleStore.sqlite` (the local SQLite index)
- `./data/telegram.session.enc` (the AES-256-GCM encrypted GramJS MTProto session)
- `./data/backups/*.zip` (independent backup archives)

Because of this local disk state and long-lived MTProto socket, **do not deploy TeleStore to stateless serverless platforms** (such as Vercel Serverless Functions or Netlify Functions), where ephemeral filesystems reset between deployments or cold starts.

## Where to Deploy

1. **Linux VPS (Recommended — ~$4–$6/month)**
   - Providers: **Hetzner**, **DigitalOcean**, **AWS Lightsail / EC2**, or **Linode**.
   - Run directly with **Node.js + PM2** or **Docker**, fronted by **Caddy** or **Nginx** for automatic HTTPS.
2. **PaaS with Persistent Volumes**
   - Providers: **Railway**, **Render**, or **Fly.io**.
   - Attach a persistent disk/volume mounted at `/app/data` (or matching `TELESTORE_DB_PATH`, `TELESTORE_BACKUP_DIR`, and `TELEGRAM_SESSION_FILE`).
3. **Google Cloud Run (with persistent storage)**
   - Possible via **AI Studio Deploy to Cloud Run** or Cloud Run + mounted Cloud Storage FUSE / Filestore volume if you persist `./data/`.

## Step-by-Step VPS / Docker Deployment

1. **Provision Node.js 20+** on Ubuntu/Debian and clone the repository.
2. **Install dependencies**:
   ```bash
   npm install
   ```
3. **Configure environment variables** (`.env` or host secret manager):
   - `TELEGRAM_API_ID` and `TELEGRAM_API_HASH` (from `my.telegram.org`)
   - `TELEGRAM_CHANNEL_ID` (your private storage channel ID)
   - `TELEGRAM_SESSION_ENCRYPTION_KEY` (32+ random characters; keep backed up offline)
   - `TELESTORE_ADMIN_PASSCODE` (strong admin passcode)
4. **Authenticate Telegram MTProto once on the server**:
   ```bash
   npm run telegram:login
   ```
   This saves `./data/telegram.session.enc` encrypted with `TELEGRAM_SESSION_ENCRYPTION_KEY`.
5. **Build and start TeleStore on port 3000**:
   ```bash
   npm run build
   npm run start
   ```
   Use PM2 (`pm2 start npm --name telestore -- start`) or `systemd` so it restarts automatically after reboots.
6. **Enable HTTPS with a Reverse Proxy (Caddy example)**:
   ```caddyfile
   db.yourdomain.com {
     reverse_proxy localhost:3000
   }
   ```
7. **Schedule off-site backups**:
   Run `npm run backup:create` via cron and copy `./data/backups/*.zip` off-server.

