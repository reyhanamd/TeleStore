# Security Architecture

1. **Credential Isolation**: `TELEGRAM_API_ID`, `TELEGRAM_API_HASH`, `TELEGRAM_SESSION_ENCRYPTION_KEY`, and `TELESTORE_ADMIN_PASSCODE` reside exclusively in server-side environment variables and are never sent to the browser or logged.
2. **Encrypted Session Storage**: `npm run telegram:login` encrypts the GramJS `StringSession` using AES-256-GCM with a random 12-byte IV and writes it with `0600` file permissions.
3. **API Key Hashing**: Project API keys (`ts_live_...`) are displayed once upon generation/rotation. Only their SHA-256 hashes are persisted in SQLite.
4. **Project Isolation**: Every project-scoped endpoint derives `projectId` from the authenticated API key and rejects cross-project access with `403 FORBIDDEN`.
5. **Admin Protection**: Administrative endpoints (`/v1/admin/*`) reject project API keys with `403 FORBIDDEN`.
6. **Optional Payload Encryption**: Records and files support client-supplied AES-256-GCM encryption before upload to Telegram. Encryption keys are never stored alongside encrypted envelopes in Telegram.
7. **Secret Redaction**: Pino log redaction and error sanitizers strip tokens, hashes, and passcodes before output.
