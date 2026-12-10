# TeleStore REST API & Client SDK

Base URL: `http://localhost:3000/v1` (also accessible at `/api/v1`).
Live OpenAPI 3.1 schema: `GET /v1/openapi.json`.

## Response Envelope

Every endpoint returns:

```json
{
  "success": true,
  "request_id": "req_...",
  "data": {}
}
```

Errors return:

```json
{
  "success": false,
  "request_id": "req_...",
  "error": {
    "code": "ERROR_CODE",
    "message": "Human-readable explanation",
    "retryable": false
  }
}
```

## Authentication

- **Project API Keys (`ts_live_...`)**: Scoped strictly to one project (`read`, `write`, or `read_write`). Cannot access `/v1/admin/*` or another project's data.
- **Administrator Tokens (`ts_adm_...`)**: Issued via `POST /v1/admin/auth` for dashboard administration.

## TypeScript SDK (`@telestore/client`)

```ts
import { createTeleStore } from '@telestore/client';

const db = createTeleStore({
  baseUrl: process.env.TELESTORE_URL!,
  apiKey: process.env.TELESTORE_API_KEY!,
});

const inserted = await db.collection('articles').insert({
  title: 'Example',
  body: 'Stored in Telegram MTProto and indexed in SQLite',
});

const fetched = await db.collection('articles').get(inserted.id);
const updated = await db.collection('articles').update(
  inserted.id,
  { title: 'Updated', body: 'Version 2' },
  { expectedVersion: 1 }
);
```

## Browser Security Guidance

Never expose `ts_live_...` write or read_write keys in client-side browser bundles. Call TeleStore from your website's server components, API routes, or backend proxy.
