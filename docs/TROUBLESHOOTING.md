# Troubleshooting

## Telegram Not Configured / Disconnected
- Verify `TELEGRAM_API_ID`, `TELEGRAM_API_HASH`, `TELEGRAM_CHANNEL_ID`, and `TELEGRAM_SESSION_ENCRYPTION_KEY` are set.
- Run `npm run telegram:login` to generate `./data/telegram.session.enc`.
- Run `npm run storage:verify` to confirm channel read/write permissions.

## Telegram Authorization Expired (`TELEGRAM_AUTH_EXPIRED`)
- Re-run `npm run telegram:login` in the server terminal and click **Connect** on the Telegram Connection page.

## Local SQLite Index Missing or Corrupted
- Run `npm run index:rebuild` (or click **Rebuild SQLite Index** under **Synchronization**). TeleStore builds a new SQLite index in a temporary file from Telegram channel history, runs `PRAGMA integrity_check`, and swaps it into place.

## Interrupted Upload or Pending Operation
- Check the **Operations** page for `failed` or `reconciliation_required` entries and click **Retry**, or run **Full Reconciliation** under **Synchronization**.
