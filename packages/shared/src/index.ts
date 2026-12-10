import { z } from 'zod';
import pino from 'pino';

export const TELESTORE_PROTOCOL = 'TELESTORE_V1' as const;
export const TELESTORE_SCHEMA_VERSION = 1 as const;
export const BACKUP_FORMAT_VERSION = 1 as const;

export type ErrorCode =
  | 'VALIDATION_ERROR'
  | 'BAD_REQUEST'
  | 'UNAUTHORIZED'
  | 'FORBIDDEN'
  | 'NOT_FOUND'
  | 'CONFLICT'
  | 'VERSION_CONFLICT'
  | 'IDEMPOTENCY_CONFLICT'
  | 'PAYLOAD_TOO_LARGE'
  | 'RATE_LIMITED'
  | 'TELEGRAM_UNAVAILABLE'
  | 'TELEGRAM_NOT_CONFIGURED'
  | 'TELEGRAM_AUTH_EXPIRED'
  | 'INTEGRITY_ERROR'
  | 'CORRUPT_DATA'
  | 'INTERNAL_ERROR';

export class TeleStoreError extends Error {
  public readonly code: ErrorCode;
  public readonly statusCode: number;
  public readonly retryable: boolean;
  public readonly details?: Record<string, unknown>;

  constructor(
    code: ErrorCode,
    message: string,
    statusCode = 500,
    retryable = false,
    details?: Record<string, unknown>
  ) {
    super(message);
    this.name = 'TeleStoreError';
    this.code = code;
    this.statusCode = statusCode;
    this.retryable = retryable;
    this.details = details;
  }
}

export const EnvConfigSchema = z.object({
  DATABASE_PATH: z.string().min(1).default('./data/teleStore.sqlite'),
  BACKUP_DIR: z.string().min(1).default('./data/backups'),
  TELEGRAM_API_ID: z
    .string()
    .optional()
    .transform((v) => (v && v.trim() !== '' ? Number(v.trim()) : undefined))
    .refine((v) => v === undefined || (Number.isInteger(v) && v > 0), {
      message: 'TELEGRAM_API_ID must be a positive integer when set',
    }),
  TELEGRAM_API_HASH: z
    .string()
    .optional()
    .transform((v) => (v && v.trim() !== '' ? v.trim() : undefined)),
  TELEGRAM_SESSION_ENCRYPTION_KEY: z
    .string()
    .optional()
    .transform((v) => (v && v.trim() !== '' ? v.trim() : undefined)),
  TELEGRAM_CHANNEL_ID: z
    .string()
    .optional()
    .transform((v) => (v && v.trim() !== '' ? v.trim() : undefined)),
  TELEGRAM_SESSION_FILE: z.string().min(1).default('./data/telegram.session.enc'),
  API_HOST: z.string().min(1).default('127.0.0.1'),
  API_PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  MAX_RECORD_BYTES: z.coerce.number().int().min(1024).max(16777216).default(262144),
  MAX_UPLOAD_BYTES: z.coerce.number().int().min(1024).max(2147483648).default(52428800),
  FILE_CHUNK_BYTES: z.coerce.number().int().min(1024).max(52428800).default(5242880),
  MAX_CONCURRENT_UPLOADS: z.coerce.number().int().min(1).max(10).default(2),
  RATE_LIMIT_MAX: z.coerce.number().int().min(1).max(100000).default(120),
  RATE_LIMIT_WINDOW_MS: z.coerce.number().int().min(1000).max(3600000).default(60000),
  LOG_LEVEL: z.enum(['trace', 'debug', 'info', 'warn', 'error', 'fatal']).default('info'),
  TELESTORE_ADMIN_PASSCODE: z
    .string()
    .optional()
    .transform((v) => (v && v.trim() !== '' ? v.trim() : undefined)),
});

export type TeleStoreConfig = z.infer<typeof EnvConfigSchema>;

export function loadConfig(env: Record<string, string | undefined> = process.env): TeleStoreConfig {
  const parsed = EnvConfigSchema.safeParse(env);
  if (!parsed.success) {
    const formatted = parsed.error.issues
      .map((issue) => `${issue.path.join('.') || 'env'}: ${issue.message}`)
      .join('; ');
    throw new TeleStoreError(
      'VALIDATION_ERROR',
      `Invalid TeleStore configuration: ${formatted}`,
      500,
      false
    );
  }
  return parsed.data;
}

export function createLogger(level: TeleStoreConfig['LOG_LEVEL'] = 'info') {
  return pino({
    level,
    redact: {
      paths: [
        'apiHash',
        'api_hash',
        'session',
        'sessionString',
        'apiKey',
        'rawKey',
        'token',
        'passcode',
        'password',
        'encryptionKey',
        'authorization',
        'headers.authorization',
        '*.apiHash',
        '*.sessionString',
        '*.apiKey',
        '*.token',
        '*.passcode',
        '*.encryptionKey',
      ],
      censor: '[REDACTED]',
    },
  });
}

export type ProjectStatus = 'active' | 'disabled' | 'deleted';
export type ApiKeyScope = 'read' | 'write' | 'read_write';

export interface Project {
  id: string;
  name: string;
  description: string;
  status: ProjectStatus;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
  telegramMessageId: number | null;
  collectionCount?: number;
  recordCount?: number;
  fileCount?: number;
}

export interface Collection {
  id: string;
  projectId: string;
  name: string;
  description: string;
  status: 'active' | 'deleted';
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
  telegramMessageId: number | null;
  recordCount?: number;
}

export interface RecordItem {
  id: string;
  projectId: string;
  collection: string;
  currentVersion: number;
  data: Record<string, unknown>;
  encrypted: boolean;
  payloadSha256: string;
  telegramMessageId: number | null;
  status: 'active' | 'deleted';
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
}

export interface RecordVersion {
  id: string;
  recordId: string;
  projectId: string;
  collection: string;
  version: number;
  data: Record<string, unknown>;
  encrypted: boolean;
  payloadSha256: string;
  telegramMessageId: number | null;
  operationId: string;
  createdAt: string;
}

export interface FileEntry {
  id: string;
  projectId: string;
  filename: string;
  mimeType: string;
  totalBytes: number;
  sha256: string;
  encrypted: boolean;
  partCount: number;
  status: 'uploading' | 'ready' | 'deleted' | 'corrupted';
  manifestMessageId: number | null;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
}

export interface FilePart {
  id: string;
  fileId: string;
  projectId: string;
  partNumber: number;
  bytes: number;
  sha256: string;
  telegramMessageId: number | null;
  status: 'pending' | 'uploaded' | 'verified' | 'failed';
  createdAt: string;
}

export type OperationStatus =
  | 'pending'
  | 'uploading'
  | 'telegram_confirmed'
  | 'indexed'
  | 'completed'
  | 'failed'
  | 'reconciliation_required';

export type OperationType =
  | 'project.create'
  | 'project.update'
  | 'project.delete'
  | 'collection.create'
  | 'collection.rename'
  | 'collection.delete'
  | 'record.create'
  | 'record.update'
  | 'record.delete'
  | 'record.restore'
  | 'record.purge'
  | 'file.upload'
  | 'file.rename'
  | 'file.delete'
  | 'index.rebuild'
  | 'sync.run'
  | 'backup.create';

export interface OperationEntry {
  id: string;
  idempotencyKey: string | null;
  projectId: string | null;
  operationType: OperationType;
  status: OperationStatus;
  retryCount: number;
  retryable: boolean;
  payloadJson: string | null;
  resultJson: string | null;
  telegramMessageId: number | null;
  errorCode: string | null;
  errorMessage: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ApiKeyRecord {
  id: string;
  projectId: string;
  name: string;
  keyPrefix: string;
  permissions: ApiKeyScope;
  rateLimitMax: number;
  status: 'active' | 'revoked';
  createdAt: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
}

export interface SyncState {
  id: number;
  lastSyncedMessageId: number;
  lastSyncAt: string | null;
  lastSyncMode: 'incremental' | 'full_reconciliation' | 'complete_rebuild' | null;
  status: 'idle' | 'syncing' | 'error';
  processedMessages: number;
  failedMessages: number;
  malformedMessages: number;
  pendingReconciliation: number;
  lastError: string | null;
}

export interface AuditLogEntry {
  id: string;
  actor: string;
  projectId: string | null;
  action: string;
  targetType: string;
  targetId: string | null;
  details: string | null;
  createdAt: string;
}

export interface SnapshotEntry {
  id: string;
  projectId: string | null;
  recordCount: number;
  fileCount: number;
  manifestSha256: string;
  telegramMessageId: number | null;
  createdAt: string;
}

export interface TelegramStatus {
  configured: boolean;
  connected: boolean;
  mode: 'gramjs' | 'memory' | 'unconfigured';
  accountLabel: string | null;
  channelId: string | null;
  channelTitle: string | null;
  canRead: boolean;
  canWrite: boolean;
  hasEncryptedSession: boolean;
  lastSuccessfulSyncAt: string | null;
  lastSuccessfulOpAt: string | null;
  lastError: string | null;
  missingRequirements: string[];
}

export interface TelegramConfigSummary {
  apiId: number | null;
  hasApiId: boolean;
  hasApiHash: boolean;
  hasEncryptionKey: boolean;
  channelId: string | null;
  hasEncryptedSession: boolean;
  hasDashboardOverrides: boolean;
  source: {
    apiId: 'dashboard' | 'env' | 'none';
    apiHash: 'dashboard' | 'env' | 'none';
    channelId: 'dashboard' | 'env' | 'none';
    encryptionKey: 'dashboard' | 'env' | 'none';
  };
}

export interface TelegramChannelOption {
  id: string;
  title: string;
  username: string | null;
}

export interface OperationalSettings {
  maxRecordBytes: number;
  maxUploadBytes: number;
  fileChunkBytes: number;
  maxConcurrentUploads: number;
  rateLimitMax: number;
  rateLimitWindowMs: number;
  syncIntervalSeconds: number;
  backupIncludeFiles: boolean;
  logLevel: 'trace' | 'debug' | 'info' | 'warn' | 'error' | 'fatal';
  allowedMimeTypes: string[];
}

export interface BackupManifest {
  backupId: string;
  createdAt: string;
  protocolVersion: string;
  exportFormatVersion: number;
  projectIds: string[];
  recordCount: number;
  versionCount: number;
  fileCount: number;
  totalBytes: number;
  files: Array<{
    path: string;
    sha256: string;
    bytes: number;
  }>;
}

export interface BackupVerificationReport {
  backupId: string;
  archivePath: string;
  verified: boolean;
  checkedFiles: number;
  validChecksums: number;
  expectedRecords: number;
  actualRecords: number;
  errors: string[];
  verifiedAt: string;
}

export interface RestoreReport {
  backupId: string;
  mode: 'new_project' | 'missing_only' | 'overwrite_project';
  restoredProjects: number;
  restoredCollections: number;
  restoredRecords: number;
  restoredVersions: number;
  restoredFiles: number;
  skippedConflicts: number;
  warnings: string[];
  completedAt: string;
}

export interface ApiEnvelope<T = unknown> {
  success: boolean;
  request_id: string;
  data?: T;
  error?: {
    code: ErrorCode;
    message: string;
    retryable: boolean;
    details?: Record<string, unknown>;
  };
}
