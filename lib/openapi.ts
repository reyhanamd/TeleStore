export function buildOpenApiSpec(baseUrl = 'http://localhost:3000') {
  return {
    openapi: '3.1.0',
    info: {
      title: 'TeleStore REST API',
      version: '1.0.0',
      description:
        'Telegram-backed reusable database and file-storage infrastructure API. Uses Telegram MTProto as remote storage and SQLite as a rebuildable local index.',
    },
    servers: [{ url: baseUrl, description: 'TeleStore Server' }],
    components: {
      securitySchemes: {
        ProjectBearerAuth: {
          type: 'http',
          scheme: 'bearer',
          description: 'Project-scoped API key (ts_live_...) for collections, records, and files.',
        },
        AdminBearerAuth: {
          type: 'http',
          scheme: 'bearer',
          description: 'Administrator session token (ts_adm_...) for admin and project management routes.',
        },
      },
      schemas: {
        ErrorEnvelope: {
          type: 'object',
          properties: {
            success: { type: 'boolean', example: false },
            request_id: { type: 'string' },
            error: {
              type: 'object',
              properties: {
                code: { type: 'string' },
                message: { type: 'string' },
                retryable: { type: 'boolean' },
              },
            },
          },
        },
      },
    },
    paths: {
      '/v1/health': {
        get: {
          summary: 'System health check',
          tags: ['System'],
          responses: { '200': { description: 'Health status including SQLite integrity and Telegram readiness' } },
        },
      },
      '/v1/openapi.json': {
        get: {
          summary: 'OpenAPI 3.1 machine-readable specification',
          tags: ['System'],
          responses: { '200': { description: 'OpenAPI JSON document' } },
        },
      },
      '/v1/projects': {
        get: {
          summary: 'List projects',
          tags: ['Projects'],
          security: [{ AdminBearerAuth: [] }, { ProjectBearerAuth: [] }],
          responses: { '200': { description: 'List of projects' } },
        },
        post: {
          summary: 'Create a project (Admin only)',
          tags: ['Projects'],
          security: [{ AdminBearerAuth: [] }],
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['name'],
                  properties: {
                    id: { type: 'string' },
                    name: { type: 'string' },
                    description: { type: 'string' },
                  },
                },
              },
            },
          },
          responses: { '201': { description: 'Project created' } },
        },
      },
      '/v1/projects/{projectId}': {
        get: {
          summary: 'Get project details',
          tags: ['Projects'],
          parameters: [{ name: 'projectId', in: 'path', required: true, schema: { type: 'string' } }],
          responses: { '200': { description: 'Project object' } },
        },
        patch: {
          summary: 'Update project metadata or status',
          tags: ['Projects'],
          parameters: [{ name: 'projectId', in: 'path', required: true, schema: { type: 'string' } }],
          responses: { '200': { description: 'Updated project' } },
        },
        delete: {
          summary: 'Logically delete a project',
          tags: ['Projects'],
          parameters: [{ name: 'projectId', in: 'path', required: true, schema: { type: 'string' } }],
          responses: { '200': { description: 'Project marked deleted' } },
        },
      },
      '/v1/projects/{projectId}/keys': {
        get: {
          summary: 'List API keys for project (Admin)',
          tags: ['Projects'],
          security: [{ AdminBearerAuth: [] }],
          parameters: [{ name: 'projectId', in: 'path', required: true, schema: { type: 'string' } }],
          responses: { '200': { description: 'API key metadata list (secrets never returned)' } },
        },
        post: {
          summary: 'Issue a new project-scoped API key (Admin)',
          tags: ['Projects'],
          security: [{ AdminBearerAuth: [] }],
          parameters: [{ name: 'projectId', in: 'path', required: true, schema: { type: 'string' } }],
          responses: { '201': { description: 'API key issued (raw secret shown once)' } },
        },
      },
      '/v1/projects/{projectId}/keys/{keyId}': {
        post: {
          summary: 'Rotate project API key (Admin)',
          tags: ['Projects'],
          security: [{ AdminBearerAuth: [] }],
          parameters: [
            { name: 'projectId', in: 'path', required: true, schema: { type: 'string' } },
            { name: 'keyId', in: 'path', required: true, schema: { type: 'string' } },
          ],
          responses: { '201': { description: 'Rotated key (raw secret shown once)' } },
        },
        delete: {
          summary: 'Revoke project API key (Admin)',
          tags: ['Projects'],
          security: [{ AdminBearerAuth: [] }],
          parameters: [
            { name: 'projectId', in: 'path', required: true, schema: { type: 'string' } },
            { name: 'keyId', in: 'path', required: true, schema: { type: 'string' } },
          ],
          responses: { '200': { description: 'API key revoked' } },
        },
      },
      '/v1/collections': {
        get: {
          summary: 'List collections',
          tags: ['Collections'],
          security: [{ ProjectBearerAuth: [] }, { AdminBearerAuth: [] }],
          responses: { '200': { description: 'Collection list' } },
        },
        post: {
          summary: 'Create a collection',
          tags: ['Collections'],
          security: [{ ProjectBearerAuth: [] }, { AdminBearerAuth: [] }],
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['name'],
                  properties: {
                    name: { type: 'string' },
                    description: { type: 'string' },
                  },
                },
              },
            },
          },
          responses: { '201': { description: 'Collection created' } },
        },
      },
      '/v1/collections/{collectionName}': {
        get: {
          summary: 'Get collection metadata',
          tags: ['Collections'],
          parameters: [{ name: 'collectionName', in: 'path', required: true, schema: { type: 'string' } }],
          responses: { '200': { description: 'Collection metadata' } },
        },
        patch: {
          summary: 'Rename collection via metadata event',
          tags: ['Collections'],
          parameters: [{ name: 'collectionName', in: 'path', required: true, schema: { type: 'string' } }],
          responses: { '200': { description: 'Collection renamed' } },
        },
        delete: {
          summary: 'Logically delete collection',
          tags: ['Collections'],
          parameters: [{ name: 'collectionName', in: 'path', required: true, schema: { type: 'string' } }],
          responses: { '200': { description: 'Collection deleted' } },
        },
      },
      '/v1/collections/{collectionName}/records': {
        get: {
          summary: 'List records in collection with pagination, sorting, and search',
          tags: ['Records'],
          parameters: [
            { name: 'collectionName', in: 'path', required: true, schema: { type: 'string' } },
            { name: 'limit', in: 'query', schema: { type: 'integer', default: 20 } },
            { name: 'offset', in: 'query', schema: { type: 'integer', default: 0 } },
            { name: 'search', in: 'query', schema: { type: 'string' } },
            { name: 'sortBy', in: 'query', schema: { type: 'string', enum: ['created_at', 'updated_at', 'id'] } },
            { name: 'sortOrder', in: 'query', schema: { type: 'string', enum: ['asc', 'desc'] } },
          ],
          responses: { '200': { description: 'Paginated records' } },
        },
      },
      '/v1/records': {
        get: {
          summary: 'List records across collections within a project',
          tags: ['Records'],
          security: [{ ProjectBearerAuth: [] }, { AdminBearerAuth: [] }],
          responses: { '200': { description: 'Paginated records' } },
        },
        post: {
          summary: 'Create a new versioned record (v1)',
          tags: ['Records'],
          security: [{ ProjectBearerAuth: [] }, { AdminBearerAuth: [] }],
          parameters: [{ name: 'Idempotency-Key', in: 'header', schema: { type: 'string' } }],
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['collection', 'data'],
                  properties: {
                    collection: { type: 'string' },
                    recordId: { type: 'string' },
                    data: { type: 'object' },
                    encrypt: { type: 'boolean' },
                    encryptionKey: { type: 'string' },
                  },
                },
              },
            },
          },
          responses: { '201': { description: 'Record stored in Telegram and indexed in SQLite' } },
        },
      },
      '/v1/records/{recordId}': {
        get: {
          summary: 'Fetch record by ID',
          tags: ['Records'],
          parameters: [{ name: 'recordId', in: 'path', required: true, schema: { type: 'string' } }],
          responses: { '200': { description: 'Active record' } },
        },
        patch: {
          summary: 'Update record by creating the next immutable version',
          tags: ['Records'],
          parameters: [{ name: 'recordId', in: 'path', required: true, schema: { type: 'string' } }],
          responses: { '200': { description: 'New version created' }, '409': { description: 'Version conflict' } },
        },
        delete: {
          summary: 'Logically delete record via tombstone (or purge if ?purge=true&confirm=true)',
          tags: ['Records'],
          parameters: [{ name: 'recordId', in: 'path', required: true, schema: { type: 'string' } }],
          responses: { '200': { description: 'Record tombstoned' } },
        },
      },
      '/v1/records/{recordId}/versions': {
        get: {
          summary: 'Get full version history of a record',
          tags: ['Records'],
          parameters: [{ name: 'recordId', in: 'path', required: true, schema: { type: 'string' } }],
          responses: { '200': { description: 'Version history array' } },
        },
      },
      '/v1/records/{recordId}/versions/{version}': {
        get: {
          summary: 'Fetch a specific immutable version of a record',
          tags: ['Records'],
          parameters: [
            { name: 'recordId', in: 'path', required: true, schema: { type: 'string' } },
            { name: 'version', in: 'path', required: true, schema: { type: 'integer' } },
          ],
          responses: { '200': { description: 'Specific record version' } },
        },
        post: {
          summary: 'Restore an earlier version by creating a new version',
          tags: ['Records'],
          parameters: [
            { name: 'recordId', in: 'path', required: true, schema: { type: 'string' } },
            { name: 'version', in: 'path', required: true, schema: { type: 'integer' } },
          ],
          responses: { '200': { description: 'Restored as new version' } },
        },
      },
      '/v1/files': {
        get: {
          summary: 'List files in project',
          tags: ['Files'],
          responses: { '200': { description: 'File metadata list' } },
        },
        post: {
          summary: 'Upload file (chunked, checksummed, optionally encrypted)',
          tags: ['Files'],
          responses: { '201': { description: 'File uploaded and manifest verified' } },
        },
      },
      '/v1/files/{fileId}': {
        get: {
          summary: 'Get file metadata and part references',
          tags: ['Files'],
          parameters: [{ name: 'fileId', in: 'path', required: true, schema: { type: 'string' } }],
          responses: { '200': { description: 'File metadata and parts' } },
        },
        patch: {
          summary: 'Update file metadata or resume interrupted upload',
          tags: ['Files'],
          parameters: [{ name: 'fileId', in: 'path', required: true, schema: { type: 'string' } }],
          responses: { '200': { description: 'File updated or upload resumed' } },
        },
        delete: {
          summary: 'Logically delete file',
          tags: ['Files'],
          parameters: [{ name: 'fileId', in: 'path', required: true, schema: { type: 'string' } }],
          responses: { '200': { description: 'File tombstoned' } },
        },
      },
      '/v1/files/{fileId}/content': {
        get: {
          summary: 'Download and reconstruct verified file bytes',
          tags: ['Files'],
          parameters: [{ name: 'fileId', in: 'path', required: true, schema: { type: 'string' } }],
          responses: { '200': { description: 'Reconstructed file binary stream' } },
        },
      },
      '/v1/admin/auth': {
        get: { summary: 'Check admin setup status', tags: ['Admin'], responses: { '200': { description: 'Setup state' } } },
        post: { summary: 'Claim initial admin passcode or sign in', tags: ['Admin'], responses: { '200': { description: 'Admin session token' } } },
      },
      '/v1/admin/overview': {
        get: { summary: 'Get aggregated dashboard overview metrics (Admin)', tags: ['Admin'], security: [{ AdminBearerAuth: [] }], responses: { '200': { description: 'Overview payload' } } },
      },
      '/v1/admin/telegram/status': {
        get: { summary: 'Get Telegram MTProto connection status (Admin)', tags: ['Admin'], security: [{ AdminBearerAuth: [] }], responses: { '200': { description: 'Status' } } },
        post: { summary: 'Run Telegram channel connection verification test (Admin)', tags: ['Admin'], security: [{ AdminBearerAuth: [] }], responses: { '200': { description: 'Connection test result' } } },
      },
      '/v1/admin/telegram/config': {
        get: { summary: 'Read masked Telegram credential configuration status (Admin)', tags: ['Admin'], security: [{ AdminBearerAuth: [] }], responses: { '200': { description: 'Masked Telegram config summary' } } },
        post: { summary: 'Save encrypted Telegram API credentials and channel ID (Admin)', tags: ['Admin'], security: [{ AdminBearerAuth: [] }], responses: { '200': { description: 'Updated config summary and status' } } },
        delete: { summary: 'Clear dashboard-saved Telegram overrides (Admin)', tags: ['Admin'], security: [{ AdminBearerAuth: [] }], responses: { '200': { description: 'Cleared overrides' } } },
      },
      '/v1/admin/telegram/auth': {
        post: { summary: 'Run interactive Telegram MTProto login or import StringSession (Admin)', tags: ['Admin'], security: [{ AdminBearerAuth: [] }], responses: { '200': { description: 'Auth step progress or authenticated status' } } },
      },
      '/v1/admin/telegram/channels': {
        get: { summary: 'List accessible Telegram channels for TELEGRAM_CHANNEL_ID selection (Admin)', tags: ['Admin'], security: [{ AdminBearerAuth: [] }], responses: { '200': { description: 'Channel list' } } },
      },
      '/v1/admin/storage/status': {
        get: { summary: 'Get SQLite & storage health (Admin)', tags: ['Admin'], security: [{ AdminBearerAuth: [] }], responses: { '200': { description: 'Storage health' } } },
      },
      '/v1/admin/sync/status': {
        get: { summary: 'Get sync state (Admin)', tags: ['Admin'], security: [{ AdminBearerAuth: [] }], responses: { '200': { description: 'Sync state' } } },
        post: { summary: 'Run incremental or full reconciliation sync (Admin)', tags: ['Admin'], security: [{ AdminBearerAuth: [] }], responses: { '200': { description: 'Sync result' } } },
      },
      '/v1/admin/index/rebuild': {
        post: { summary: 'Rebuild SQLite index from Telegram channel history (Admin)', tags: ['Admin'], security: [{ AdminBearerAuth: [] }], responses: { '200': { description: 'Rebuild report' } } },
      },
      '/v1/admin/operations': {
        get: { summary: 'List operations journal (Admin)', tags: ['Admin'], security: [{ AdminBearerAuth: [] }], responses: { '200': { description: 'Operations list' } } },
      },
      '/v1/admin/operations/{operationId}': {
        get: {
          summary: 'Get operation details (Admin)',
          tags: ['Admin'],
          security: [{ AdminBearerAuth: [] }],
          parameters: [{ name: 'operationId', in: 'path', required: true, schema: { type: 'string' } }],
          responses: { '200': { description: 'Operation entry' } },
        },
        post: {
          summary: 'Retry or reconcile incomplete operation (Admin)',
          tags: ['Admin'],
          security: [{ AdminBearerAuth: [] }],
          parameters: [{ name: 'operationId', in: 'path', required: true, schema: { type: 'string' } }],
          responses: { '200': { description: 'Operation retried/reconciled' } },
        },
      },
      '/v1/admin/backup': {
        get: { summary: 'List backup archives and snapshots (Admin)', tags: ['Admin'], security: [{ AdminBearerAuth: [] }], responses: { '200': { description: 'Backup list' } } },
        post: { summary: 'Create, verify, or restore independent ZIP backup (Admin)', tags: ['Admin'], security: [{ AdminBearerAuth: [] }], responses: { '201': { description: 'Backup operation result' } } },
      },
      '/v1/admin/backup/{backupId}/download': {
        get: {
          summary: 'Download verified backup ZIP archive (Admin)',
          tags: ['Admin'],
          security: [{ AdminBearerAuth: [] }],
          parameters: [{ name: 'backupId', in: 'path', required: true, schema: { type: 'string' } }],
          responses: { '200': { description: 'ZIP binary stream' } },
        },
      },
      '/v1/admin/settings': {
        get: { summary: 'Get operational settings (Admin)', tags: ['Admin'], security: [{ AdminBearerAuth: [] }], responses: { '200': { description: 'Operational settings' } } },
        patch: { summary: 'Update operational settings (Admin)', tags: ['Admin'], security: [{ AdminBearerAuth: [] }], responses: { '200': { description: 'Updated operational settings' } } },
      },
    },
  };
}
