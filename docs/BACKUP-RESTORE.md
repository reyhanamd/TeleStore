# Backup & Restore Guide

TeleStore treats Telegram as the remote storage layer, not as a sole backup guarantee.

## Creating Verified Backups

- Dashboard: **Backups -> Create Verified Backup**
- CLI: `npm run backup:create`

Each backup archive (`teleStore-backup/`) includes:
- `manifest.json`
- `projects/<projectId>/project.json`
- `projects/<projectId>/collections/<name>.jsonl`
- `projects/<projectId>/files/<fileId>.manifest.json`
- `records/<projectId>/<recordId>.json`
- `file-data/<projectId>/<fileId>-<filename>`
- `checksums/sha256sums.json`

Every created archive is immediately verified for readable ZIP structure, valid JSON, exact byte sizes, record counts, and SHA-256 checksums before being reported successful.

## Restore Modes

- `missing_only`: Restores records/files that do not already exist in the target project.
- `new_project`: Imports into a newly generated project ID if the original project ID exists.
- `overwrite_project`: Replaces existing entries only when `confirmOverwrite: true` is explicitly supplied.

## Encryption Key Backup

Back up `TELEGRAM_SESSION_ENCRYPTION_KEY` and any per-record/per-file AES-256-GCM encryption keys separately from Telegram and from backup archives. Losing an encryption key renders the associated encrypted data permanently unrecoverable.
