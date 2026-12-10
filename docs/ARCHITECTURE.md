# TeleStore Architecture

## Packages

- `@telestore/shared` (`packages/shared`): Domain types, Zod environment configuration validation, typed error codes (`TeleStoreError`), and Pino logger with automatic secret redaction.
- `@telestore/security` (`packages/security`): SHA-256 canonical payload hashing, `ts_live_` API key generation & hashing, `scrypt` admin passcode hashing, AES-256-GCM encryption for sessions/records/files, HMAC admin tokens, and rate limiting.
- `@telestore/storage-protocol` (`packages/storage-protocol`): `TELESTORE_V1` protocol schemas (`record`, `event`, `file_part`, `file_manifest`, `tombstone`, `snapshot`) and strict checksum validation.
- `@telestore/database-index` (`packages/database-index`): `better-sqlite3` schema, migrations, parameterized queries, `PRAGMA integrity_check`, and atomic temp-DB rebuild (`rebuildInTempAndSwap`).
- `@telestore/telegram-adapter` (`packages/telegram-adapter`): GramJS MTProto client transport (`GramJSTelegramTransport`) plus deterministic `InMemoryTelegramTransport` for automated test suites.
- `@telestore/file-manager` (`packages/file-manager`): Configurable file chunking, concurrency-limited part uploads, resumable part tracking, part & whole-file SHA-256 verification, and AES-256-GCM encryption.
- `@telestore/core` (`packages/core`): `TeleStoreEngine` coordinating projects, collections, immutable record versions, operations journal, synchronization modes, and verified ZIP backup/restore.
- `@telestore/client` (`packages/client-sdk`): Reusable TypeScript REST client (`createTeleStore`).

## Storage Protocol (`TELESTORE_V1`)

All remote objects in the private Telegram channel are structured JSON envelopes (or document attachments when exceeding Telegram's text message size limit). SQLite is strictly an index: deleting SQLite does not destroy remote records, and `npm run index:rebuild` reconstructs the index cleanly.

## Honest Limitations

- Telegram is used as a remote storage layer and is **not** a native SQL database; it does not provide SQL queries or cross-message ACID transactions natively.
- Telegram API rate limits (`FloodWait`), file size limits, and account policies apply and must be respected via configurable limits and retry backoff.
- Remote reads/downloads from Telegram are slower than a local database when fetching unindexed binary parts.
- Telegram account access is a required dependency; MTProto sessions can expire or be revoked and require re-authentication via `npm run telegram:login`.
- Channel messages can be deleted externally in Telegram; maintain independent verified ZIP backups (`npm run backup:create`).
- Telegram does not execute backend code; TeleStore requires a running Node.js backend process.
- Free storage in a private channel is not advertised as unlimited or permanently guaranteed; monitor usage and keep off-site backups.

