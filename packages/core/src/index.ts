import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import JSZip from 'jszip';
import {
  ApiKeyRecord,
  ApiKeyScope,
  AuditLogEntry,
  BACKUP_FORMAT_VERSION,
  BackupManifest,
  BackupVerificationReport,
  Collection,
  FileEntry,
  OperationalSettings,
  OperationEntry,
  OperationStatus,
  Project,
  RecordItem,
  RecordVersion,
  RestoreReport,
  SyncState,
  TELESTORE_PROTOCOL,
  TeleStoreConfig,
  TeleStoreError,
  TelegramChannelOption,
  TelegramConfigSummary,
  TelegramStatus,
  createLogger,
  loadConfig,
} from '@telestore/shared';
import {
  EncryptedBlob,
  InMemoryRateLimiter,
  computePayloadSha256,
  decryptJsonPayload,
  decryptSessionString,
  encryptJsonPayload,
  generateApiKey,
  generateId,
  hashApiKey,
  hashPasscode,
  setGlobalAdminSigningSecret,
  sha256Hex,
  verifyPasscode,
} from '@telestore/security';
import {
  buildEventEnvelope,
  buildRecordEnvelope,
  buildSnapshotEnvelope,
  buildTombstoneEnvelope,
  parseAndValidateProtocolMessage,
} from '@telestore/storage-protocol';
import { DatabaseIndex } from '@telestore/database-index';
import {
  GramJSTelegramTransport,
  TelegramTransport,
  TelegramWebAuthManager,
  collectAllChannelMessages,
} from '@telestore/telegram-adapter';
import { FileStorageEngine } from '@telestore/file-manager';

export interface AuthenticatedProjectContext {
  project: Project;
  apiKey: ApiKeyRecord;
}

interface TelegramRuntimeOverrides {
  apiId?: number;
  apiHash?: string;
  channelId?: string;
  encryptionKey?: string;
}

export class TeleStoreEngine {
  private readonly envConfig: TeleStoreConfig;
  public config: TeleStoreConfig;
  public readonly index: DatabaseIndex;
  public readonly transport: TelegramTransport;
  public readonly files: FileStorageEngine;
  public readonly logger: ReturnType<typeof createLogger>;
  private readonly rateLimiter = new InMemoryRateLimiter();
  private loadedRuntimeConfigMarker: string | null | undefined = undefined;

  constructor(options?: {
    config?: TeleStoreConfig;
    index?: DatabaseIndex;
    transport?: TelegramTransport;
  }) {
    this.envConfig = options?.config ?? loadConfig();
    this.config = { ...this.envConfig };
    this.logger = createLogger(this.config.LOG_LEVEL);
    this.index = options?.index ?? new DatabaseIndex(this.config.DATABASE_PATH);
    this.transport = options?.transport ?? new GramJSTelegramTransport(this.config);
    this.files = new FileStorageEngine(this.index, this.transport, () => this.getSettings());
    this.getOrCreateAdminSigningSecret();
    this.reloadTelegramConfigFromDb(true);
  }

  public getDefaultSettings(): OperationalSettings {
    return {
      maxRecordBytes: this.config.MAX_RECORD_BYTES,
      maxUploadBytes: this.config.MAX_UPLOAD_BYTES,
      fileChunkBytes: this.config.FILE_CHUNK_BYTES,
      maxConcurrentUploads: this.config.MAX_CONCURRENT_UPLOADS,
      rateLimitMax: this.config.RATE_LIMIT_MAX,
      rateLimitWindowMs: this.config.RATE_LIMIT_WINDOW_MS,
      syncIntervalSeconds: 60,
      backupIncludeFiles: true,
      logLevel: this.config.LOG_LEVEL,
      allowedMimeTypes: ['*/*'],
    };
  }

  public getSettings(): OperationalSettings {
    return this.index.getStoredSettings(this.getDefaultSettings());
  }

  public updateSettings(patch: Partial<OperationalSettings>, actor = 'admin'): OperationalSettings {
    const current = this.getSettings();
    const next: OperationalSettings = {
      ...current,
      ...patch,
    };
    if (next.maxRecordBytes < 1024 || next.maxRecordBytes > 16777216) {
      throw new TeleStoreError('VALIDATION_ERROR', 'maxRecordBytes must be between 1024 and 16777216', 400);
    }
    if (next.maxUploadBytes < 1024 || next.maxUploadBytes > 2147483648) {
      throw new TeleStoreError('VALIDATION_ERROR', 'maxUploadBytes must be between 1024 and 2GB', 400);
    }
    if (next.fileChunkBytes < 1024 || next.fileChunkBytes > 52428800) {
      throw new TeleStoreError('VALIDATION_ERROR', 'fileChunkBytes must be between 1024 and 50MB', 400);
    }
    if (next.maxConcurrentUploads < 1 || next.maxConcurrentUploads > 10) {
      throw new TeleStoreError('VALIDATION_ERROR', 'maxConcurrentUploads must be between 1 and 10', 400);
    }
    if (next.rateLimitMax < 1 || next.rateLimitWindowMs < 1000) {
      throw new TeleStoreError('VALIDATION_ERROR', 'Invalid rate limit settings', 400);
    }
    this.index.saveStoredSettings(next);
    this.recordAudit(actor, null, 'settings.updated', 'settings', 'operational', 'Updated operational settings');
    return next;
  }

  // Persistent Admin Signing Secret & Passcode Auth
  public getOrCreateAdminSigningSecret(): string {
    const envSecret =
      this.envConfig.TELEGRAM_SESSION_ENCRYPTION_KEY || this.envConfig.TELESTORE_ADMIN_PASSCODE;
    if (envSecret) {
      return envSecret;
    }
    const existing = this.index.getAdminConfig('admin_signing_secret');
    if (existing) {
      setGlobalAdminSigningSecret(existing);
      return existing;
    }
    const secret = globalThis.__teleStoreAdminSigningSecret || crypto.randomBytes(32).toString('hex');
    this.index.setAdminConfig('admin_signing_secret', secret);
    setGlobalAdminSigningSecret(secret);
    return secret;
  }

  public getAdminAuthState(): { configuredViaEnv: boolean; claimedInDb: boolean; requiresSetup: boolean } {
    const configuredViaEnv = Boolean(this.config.TELESTORE_ADMIN_PASSCODE);
    const claimedInDb = Boolean(this.index.getAdminConfig('admin_passcode_hash'));
    return {
      configuredViaEnv,
      claimedInDb,
      requiresSetup: !configuredViaEnv && !claimedInDb,
    };
  }

  public claimAdminPasscode(passcode: string): void {
    const state = this.getAdminAuthState();
    if (!state.requiresSetup) {
      throw new TeleStoreError('CONFLICT', 'Administrator passcode is already configured', 409, false);
    }
    if (!passcode || passcode.length < 8) {
      throw new TeleStoreError('VALIDATION_ERROR', 'Admin passcode must be at least 8 characters', 400, false);
    }
    const hashed = hashPasscode(passcode);
    this.index.setAdminConfig('admin_passcode_hash', hashed);
    this.recordAudit('system', null, 'admin.claimed', 'admin', 'root', 'Initial admin passcode claimed');
  }

  public verifyAdminPasscode(passcode: string): boolean {
    if (this.config.TELESTORE_ADMIN_PASSCODE) {
      return passcode === this.config.TELESTORE_ADMIN_PASSCODE;
    }
    const storedHash = this.index.getAdminConfig('admin_passcode_hash');
    if (!storedHash) return false;
    return verifyPasscode(passcode, storedHash);
  }

  public recordAudit(
    actor: string,
    projectId: string | null,
    action: string,
    targetType: string,
    targetId: string | null,
    details?: string
  ): void {
    this.index.insertAuditLog({
      id: generateId('aud'),
      actor,
      projectId,
      action,
      targetType,
      targetId,
      details: details ?? null,
      createdAt: new Date().toISOString(),
    });
  }

  // Project API Key Authentication + Rate Limiting + Project Isolation
  public authenticateProjectKey(
    rawKey: string,
    requiredScope: 'read' | 'write' = 'read'
  ): AuthenticatedProjectContext {
    if (!rawKey || !rawKey.startsWith('ts_live_')) {
      throw new TeleStoreError('UNAUTHORIZED', 'Invalid or missing project API key', 401, false);
    }
    const keyHash = hashApiKey(rawKey);
    const keyRecord = this.index.findApiKeyByHash(keyHash);
    if (!keyRecord) {
      throw new TeleStoreError('UNAUTHORIZED', 'API key not recognized', 401, false);
    }
    if (keyRecord.status !== 'active') {
      throw new TeleStoreError('UNAUTHORIZED', 'API key has been revoked', 401, false);
    }
    const project = this.index.getProject(keyRecord.projectId);
    if (!project || project.status !== 'active') {
      throw new TeleStoreError('FORBIDDEN', 'Project is disabled or deleted', 403, false);
    }
    if (requiredScope === 'write' && keyRecord.permissions === 'read') {
      throw new TeleStoreError('FORBIDDEN', 'API key has read-only permissions', 403, false);
    }
    if (requiredScope === 'read' && keyRecord.permissions === 'write') {
      throw new TeleStoreError('FORBIDDEN', 'API key does not have read permissions', 403, false);
    }

    const settings = this.getSettings();
    const limit = Math.min(keyRecord.rateLimitMax || settings.rateLimitMax, settings.rateLimitMax);
    const rate = this.rateLimiter.check(`key:${keyRecord.id}`, limit, settings.rateLimitWindowMs);
    if (!rate.allowed) {
      throw new TeleStoreError(
        'RATE_LIMITED',
        'Project API key rate limit exceeded. Retry after window resets.',
        429,
        true,
        { resetAt: new Date(rate.resetAt).toISOString() }
      );
    }

    this.index.touchApiKeyLastUsed(keyRecord.id);
    return {
      project,
      apiKey: {
        id: keyRecord.id,
        projectId: keyRecord.projectId,
        name: keyRecord.name,
        keyPrefix: keyRecord.keyPrefix,
        permissions: keyRecord.permissions,
        rateLimitMax: keyRecord.rateLimitMax,
        status: keyRecord.status,
        createdAt: keyRecord.createdAt,
        lastUsedAt: new Date().toISOString(),
        revokedAt: keyRecord.revokedAt,
      },
    };
  }

  // Projects
  public async createProject(input: {
    id?: string;
    name: string;
    description?: string;
    actor?: string;
  }): Promise<Project> {
    const projectId = input.id?.trim() || generateId('proj');
    if (this.index.getProject(projectId)) {
      throw new TeleStoreError('CONFLICT', `Project ${projectId} already exists`, 409, false);
    }
    const opId = generateId('op');
    const now = new Date().toISOString();
    this.index.createOperation({
      id: opId,
      idempotencyKey: null,
      projectId,
      operationType: 'project.create',
      status: 'pending',
      retryCount: 0,
      retryable: true,
      payloadJson: JSON.stringify(input),
      resultJson: null,
      telegramMessageId: null,
      errorCode: null,
      errorMessage: null,
      createdAt: now,
      updatedAt: now,
    });

    try {
      const event = buildEventEnvelope({
        operationId: opId,
        eventId: generateId('evt'),
        eventType: 'project.created',
        projectId,
        targetId: projectId,
        metadata: { name: input.name, description: input.description ?? '', status: 'active' },
      });
      const sent = await this.transport.sendProtocolMessage(event);
      this.index.updateOperation(opId, {
        status: 'telegram_confirmed',
        telegramMessageId: sent.telegramMessageId,
      });

      const project: Project = {
        id: projectId,
        name: input.name,
        description: input.description ?? '',
        status: 'active',
        createdAt: now,
        updatedAt: now,
        deletedAt: null,
        telegramMessageId: sent.telegramMessageId,
      };
      this.index.insertProject(project);
      this.index.markEnvelopeProcessed(sent.telegramMessageId, event);
      this.index.updateOperation(opId, { status: 'completed', resultJson: JSON.stringify({ projectId }) });
      this.recordAudit(input.actor ?? 'admin', projectId, 'project.created', 'project', projectId, input.name);
      return this.index.getProject(projectId)!;
    } catch (err) {
      this.failOperation(opId, err);
      throw err;
    }
  }

  public async updateProject(
    projectId: string,
    patch: { name?: string; description?: string; status?: 'active' | 'disabled' },
    actor = 'admin'
  ): Promise<Project> {
    const existing = this.index.getProject(projectId);
    if (!existing || existing.status === 'deleted') {
      throw new TeleStoreError('NOT_FOUND', `Project ${projectId} not found`, 404, false);
    }
    const opId = generateId('op');
    const event = buildEventEnvelope({
      operationId: opId,
      eventId: generateId('evt'),
      eventType: 'project.updated',
      projectId,
      targetId: projectId,
      metadata: {
        name: patch.name ?? existing.name,
        description: patch.description ?? existing.description,
        status: patch.status ?? existing.status,
      },
    });
    const sent = await this.transport.sendProtocolMessage(event);
    const updated = this.index.updateProject(projectId, patch)!;
    this.index.markEnvelopeProcessed(sent.telegramMessageId, event);
    this.recordAudit(actor, projectId, 'project.updated', 'project', projectId);
    return updated;
  }

  public async deleteProject(projectId: string, actor = 'admin'): Promise<void> {
    const existing = this.index.getProject(projectId);
    if (!existing || existing.status === 'deleted') {
      throw new TeleStoreError('NOT_FOUND', `Project ${projectId} not found`, 404, false);
    }
    const opId = generateId('op');
    const tombstone = buildTombstoneEnvelope({
      operationId: opId,
      projectId,
      targetType: 'project',
      targetId: projectId,
      reason: 'logical_delete',
    });
    const sent = await this.transport.sendProtocolMessage(tombstone);
    this.index.updateProject(projectId, { status: 'deleted', deletedAt: new Date().toISOString() });
    this.index.markEnvelopeProcessed(sent.telegramMessageId, tombstone);
    this.recordAudit(actor, projectId, 'project.deleted', 'project', projectId);
  }

  // API Keys
  public createProjectApiKey(input: {
    projectId: string;
    name: string;
    permissions?: ApiKeyScope;
    rateLimitMax?: number;
    actor?: string;
  }): { key: ApiKeyRecord; rawKey: string } {
    const project = this.index.getProject(input.projectId);
    if (!project || project.status === 'deleted') {
      throw new TeleStoreError('NOT_FOUND', `Project ${input.projectId} not found`, 404, false);
    }
    const generated = generateApiKey();
    const now = new Date().toISOString();
    const record: ApiKeyRecord & { keyHash: string } = {
      id: generateId('key'),
      projectId: input.projectId,
      name: input.name,
      keyPrefix: generated.keyPrefix,
      keyHash: generated.keyHash,
      permissions: input.permissions ?? 'read_write',
      rateLimitMax: input.rateLimitMax ?? this.getSettings().rateLimitMax,
      status: 'active',
      createdAt: now,
      lastUsedAt: null,
      revokedAt: null,
    };
    this.index.insertApiKey(record);
    this.recordAudit(input.actor ?? 'admin', input.projectId, 'api_key.created', 'api_key', record.id, input.name);

    const { keyHash: _omit, ...publicKey } = record;
    void _omit;
    return { key: publicKey, rawKey: generated.rawKey };
  }

  public rotateProjectApiKey(projectId: string, keyId: string, actor = 'admin'): { key: ApiKeyRecord; rawKey: string } {
    const existing = this.index.listApiKeys(projectId).find((k) => k.id === keyId);
    if (!existing) {
      throw new TeleStoreError('NOT_FOUND', `API key ${keyId} not found`, 404, false);
    }
    this.index.revokeApiKey(projectId, keyId);
    const created = this.createProjectApiKey({
      projectId,
      name: `${existing.name} (rotated)`,
      permissions: existing.permissions,
      rateLimitMax: existing.rateLimitMax,
      actor,
    });
    this.recordAudit(actor, projectId, 'api_key.rotated', 'api_key', keyId, `Replaced by ${created.key.id}`);
    return created;
  }

  public revokeProjectApiKey(projectId: string, keyId: string, actor = 'admin'): void {
    const ok = this.index.revokeApiKey(projectId, keyId);
    if (!ok) {
      throw new TeleStoreError('NOT_FOUND', `Active API key ${keyId} not found`, 404, false);
    }
    this.recordAudit(actor, projectId, 'api_key.revoked', 'api_key', keyId);
  }

  // Collections
  public async createCollection(input: {
    projectId: string;
    name: string;
    description?: string;
    actor?: string;
  }): Promise<Collection> {
    const project = this.index.getProject(input.projectId);
    if (!project || project.status !== 'active') {
      throw new TeleStoreError('NOT_FOUND', `Active project ${input.projectId} not found`, 404, false);
    }
    const existing = this.index.getCollection(input.projectId, input.name);
    if (existing && existing.status === 'active') {
      throw new TeleStoreError('CONFLICT', `Collection '${input.name}' already exists`, 409, false);
    }
    const colId = existing?.id ?? generateId('col');
    const opId = generateId('op');
    const now = new Date().toISOString();
    const event = buildEventEnvelope({
      operationId: opId,
      eventId: generateId('evt'),
      eventType: 'collection.created',
      projectId: input.projectId,
      collection: input.name,
      targetId: input.name,
      metadata: { collectionId: colId, description: input.description ?? '' },
    });
    const sent = await this.transport.sendProtocolMessage(event);
    const col: Collection = {
      id: colId,
      projectId: input.projectId,
      name: input.name,
      description: input.description ?? '',
      status: 'active',
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
      deletedAt: null,
      telegramMessageId: sent.telegramMessageId,
    };
    this.index.upsertCollection(col);
    this.index.markEnvelopeProcessed(sent.telegramMessageId, event);
    this.recordAudit(input.actor ?? 'admin', input.projectId, 'collection.created', 'collection', input.name);
    return this.index.getCollection(input.projectId, input.name)!;
  }

  public async renameCollection(
    projectId: string,
    oldName: string,
    newName: string,
    actor = 'admin'
  ): Promise<Collection> {
    const existing = this.index.getCollection(projectId, oldName);
    if (!existing || existing.status !== 'active') {
      throw new TeleStoreError('NOT_FOUND', `Collection '${oldName}' not found`, 404, false);
    }
    if (this.index.getCollection(projectId, newName)) {
      throw new TeleStoreError('CONFLICT', `Target collection '${newName}' already exists`, 409, false);
    }
    const opId = generateId('op');
    const event = buildEventEnvelope({
      operationId: opId,
      eventId: generateId('evt'),
      eventType: 'collection.renamed',
      projectId,
      collection: newName,
      targetId: newName,
      metadata: { oldName, newName },
    });
    const sent = await this.transport.sendProtocolMessage(event);
    this.index.renameCollection(projectId, oldName, newName);
    this.index.markEnvelopeProcessed(sent.telegramMessageId, event);
    this.recordAudit(actor, projectId, 'collection.renamed', 'collection', newName, `${oldName} -> ${newName}`);
    return this.index.getCollection(projectId, newName)!;
  }

  public async deleteCollection(projectId: string, name: string, actor = 'admin'): Promise<void> {
    const existing = this.index.getCollection(projectId, name);
    if (!existing || existing.status !== 'active') {
      throw new TeleStoreError('NOT_FOUND', `Collection '${name}' not found`, 404, false);
    }
    const opId = generateId('op');
    const tombstone = buildTombstoneEnvelope({
      operationId: opId,
      projectId,
      targetType: 'collection',
      targetId: name,
      collection: name,
      reason: 'logical_delete',
    });
    const sent = await this.transport.sendProtocolMessage(tombstone);
    this.index.markCollectionDeleted(projectId, name);
    this.index.markEnvelopeProcessed(sent.telegramMessageId, tombstone);
    this.recordAudit(actor, projectId, 'collection.deleted', 'collection', name);
  }

  // Records
  public async createRecord(input: {
    projectId: string;
    collection: string;
    recordId?: string;
    data: Record<string, unknown>;
    idempotencyKey?: string;
    encrypt?: boolean;
    encryptionKey?: string;
    actor?: string;
  }): Promise<{ record: RecordItem; operationId: string }> {
    const settings = this.getSettings();
    const project = this.index.getProject(input.projectId);
    if (!project || project.status !== 'active') {
      throw new TeleStoreError('NOT_FOUND', `Active project ${input.projectId} not found`, 404, false);
    }

    if (input.idempotencyKey) {
      const prevOp = this.index.findOperationByIdempotency(input.projectId, input.idempotencyKey);
      if (prevOp) {
        if (prevOp.status === 'completed' && prevOp.resultJson) {
          const parsed = JSON.parse(prevOp.resultJson) as { recordId: string };
          const rec = this.index.getRecord(input.projectId, parsed.recordId, true);
          if (rec) return { record: rec, operationId: prevOp.id };
        }
        if (prevOp.status === 'telegram_confirmed' && prevOp.telegramMessageId) {
          throw new TeleStoreError(
            'IDEMPOTENCY_CONFLICT',
            'Previous operation was confirmed in Telegram and requires reconciliation',
            409,
            true,
            { operationId: prevOp.id }
          );
        }
      }
    }

    const recordId = input.recordId?.trim() || generateId('rec');
    if (this.index.getRecord(input.projectId, recordId, true)) {
      throw new TeleStoreError(
        'CONFLICT',
        `Record '${recordId}' already exists in project '${input.projectId}'. Use PATCH to update.`,
        409,
        false
      );
    }

    let payloadToStore: Record<string, unknown> = input.data;
    let payloadEncoding: 'json' | 'aes-256-gcm' = 'json';
    if (input.encrypt) {
      if (!input.encryptionKey) {
        throw new TeleStoreError('VALIDATION_ERROR', 'encryptionKey is required when encrypt=true', 400, false);
      }
      payloadToStore = encryptJsonPayload(input.data, input.encryptionKey) as unknown as Record<string, unknown>;
      payloadEncoding = 'aes-256-gcm';
    }

    const envelopeBytes = Buffer.byteLength(JSON.stringify(payloadToStore), 'utf8');
    if (envelopeBytes > settings.maxRecordBytes) {
      throw new TeleStoreError(
        'PAYLOAD_TOO_LARGE',
        `Record payload (${envelopeBytes} bytes) exceeds MAX_RECORD_BYTES (${settings.maxRecordBytes})`,
        413,
        false
      );
    }

    const opId = generateId('op');
    const now = new Date().toISOString();
    this.index.createOperation({
      id: opId,
      idempotencyKey: input.idempotencyKey ?? null,
      projectId: input.projectId,
      operationType: 'record.create',
      status: 'uploading',
      retryCount: 0,
      retryable: true,
      payloadJson: JSON.stringify({
        collection: input.collection,
        recordId,
        version: 1,
        payload: payloadToStore,
        payloadEncoding,
      }),
      resultJson: null,
      telegramMessageId: null,
      errorCode: null,
      errorMessage: null,
      createdAt: now,
      updatedAt: now,
    });

    try {
      // Ensure collection exists locally & remotely if needed
      if (!this.index.getCollection(input.projectId, input.collection)) {
        await this.createCollection({ projectId: input.projectId, name: input.collection, actor: input.actor });
      }

      const envelope = buildRecordEnvelope({
        operationId: opId,
        projectId: input.projectId,
        collection: input.collection,
        recordId,
        version: 1,
        payload: payloadToStore,
        payloadEncoding,
        createdAt: now,
      });

      const sent = await this.transport.sendProtocolMessage(envelope);
      this.index.updateOperation(opId, {
        status: 'telegram_confirmed',
        telegramMessageId: sent.telegramMessageId,
      });

      const event = buildEventEnvelope({
        operationId: opId,
        eventId: generateId('evt'),
        eventType: 'record.created',
        projectId: input.projectId,
        collection: input.collection,
        targetId: recordId,
        version: 1,
      });
      const eventSent = await this.transport.sendProtocolMessage(event);

      const record: RecordItem = {
        id: recordId,
        projectId: input.projectId,
        collection: input.collection,
        currentVersion: 1,
        data: payloadToStore,
        encrypted: payloadEncoding === 'aes-256-gcm',
        payloadSha256: envelope.payload_sha256,
        telegramMessageId: sent.telegramMessageId,
        status: 'active',
        createdAt: now,
        updatedAt: now,
        deletedAt: null,
      };
      const versionEntry: RecordVersion = {
        id: `rv_${recordId}_v1`,
        recordId,
        projectId: input.projectId,
        collection: input.collection,
        version: 1,
        data: payloadToStore,
        encrypted: payloadEncoding === 'aes-256-gcm',
        payloadSha256: envelope.payload_sha256,
        telegramMessageId: sent.telegramMessageId,
        operationId: opId,
        createdAt: now,
      };

      this.index.upsertRecordAndVersion({ record, versionEntry });
      this.index.markEnvelopeProcessed(sent.telegramMessageId, envelope);
      this.index.markEnvelopeProcessed(eventSent.telegramMessageId, event);
      this.index.updateOperation(opId, {
        status: 'completed',
        resultJson: JSON.stringify({ recordId, version: 1 }),
      });
      this.recordAudit(input.actor ?? 'api', input.projectId, 'record.created', 'record', recordId);
      return { record, operationId: opId };
    } catch (err) {
      this.failOperation(opId, err);
      throw err;
    }
  }

  public getRecord(projectId: string, recordId: string, encryptionKey?: string): RecordItem {
    const rec = this.index.getRecord(projectId, recordId);
    if (!rec) {
      throw new TeleStoreError('NOT_FOUND', `Record ${recordId} not found`, 404, false);
    }
    if (rec.encrypted && encryptionKey) {
      return {
        ...rec,
        data: decryptJsonPayload(rec.data as unknown as EncryptedBlob, encryptionKey),
      };
    }
    return rec;
  }

  public async updateRecord(input: {
    projectId: string;
    recordId: string;
    data: Record<string, unknown>;
    expectedVersion?: number;
    idempotencyKey?: string;
    encrypt?: boolean;
    encryptionKey?: string;
    actor?: string;
  }): Promise<{ record: RecordItem; operationId: string }> {
    const existing = this.index.getRecord(input.projectId, input.recordId);
    if (!existing) {
      throw new TeleStoreError('NOT_FOUND', `Record ${input.recordId} not found`, 404, false);
    }
    if (input.expectedVersion !== undefined && existing.currentVersion !== input.expectedVersion) {
      throw new TeleStoreError(
        'VERSION_CONFLICT',
        `Version conflict for record ${input.recordId}: expected v${input.expectedVersion}, current is v${existing.currentVersion}`,
        409,
        false
      );
    }

    if (input.idempotencyKey) {
      const prevOp = this.index.findOperationByIdempotency(input.projectId, input.idempotencyKey);
      if (prevOp && prevOp.status === 'completed' && prevOp.resultJson) {
        const rec = this.index.getRecord(input.projectId, input.recordId)!;
        return { record: rec, operationId: prevOp.id };
      }
    }

    const nextVersion = existing.currentVersion + 1;
    let payloadToStore: Record<string, unknown> = input.data;
    let payloadEncoding: 'json' | 'aes-256-gcm' = 'json';
    if (input.encrypt) {
      if (!input.encryptionKey) {
        throw new TeleStoreError('VALIDATION_ERROR', 'encryptionKey is required when encrypt=true', 400, false);
      }
      payloadToStore = encryptJsonPayload(input.data, input.encryptionKey) as unknown as Record<string, unknown>;
      payloadEncoding = 'aes-256-gcm';
    }

    const settings = this.getSettings();
    const bytes = Buffer.byteLength(JSON.stringify(payloadToStore), 'utf8');
    if (bytes > settings.maxRecordBytes) {
      throw new TeleStoreError('PAYLOAD_TOO_LARGE', `Payload exceeds MAX_RECORD_BYTES (${settings.maxRecordBytes})`, 413);
    }

    const opId = generateId('op');
    const now = new Date().toISOString();
    this.index.createOperation({
      id: opId,
      idempotencyKey: input.idempotencyKey ?? null,
      projectId: input.projectId,
      operationType: 'record.update',
      status: 'uploading',
      retryCount: 0,
      retryable: true,
      payloadJson: JSON.stringify({
        collection: existing.collection,
        recordId: existing.id,
        version: nextVersion,
        payload: payloadToStore,
        payloadEncoding,
      }),
      resultJson: null,
      telegramMessageId: null,
      errorCode: null,
      errorMessage: null,
      createdAt: now,
      updatedAt: now,
    });

    try {
      const envelope = buildRecordEnvelope({
        operationId: opId,
        projectId: input.projectId,
        collection: existing.collection,
        recordId: existing.id,
        version: nextVersion,
        payload: payloadToStore,
        payloadEncoding,
        createdAt: now,
      });
      const sent = await this.transport.sendProtocolMessage(envelope);
      this.index.updateOperation(opId, {
        status: 'telegram_confirmed',
        telegramMessageId: sent.telegramMessageId,
      });

      const event = buildEventEnvelope({
        operationId: opId,
        eventId: generateId('evt'),
        eventType: 'record.updated',
        projectId: input.projectId,
        collection: existing.collection,
        targetId: existing.id,
        version: nextVersion,
      });
      const eventSent = await this.transport.sendProtocolMessage(event);

      const updated: RecordItem = {
        ...existing,
        currentVersion: nextVersion,
        data: payloadToStore,
        encrypted: payloadEncoding === 'aes-256-gcm',
        payloadSha256: envelope.payload_sha256,
        telegramMessageId: sent.telegramMessageId,
        updatedAt: now,
      };
      const versionEntry: RecordVersion = {
        id: `rv_${existing.id}_v${nextVersion}`,
        recordId: existing.id,
        projectId: input.projectId,
        collection: existing.collection,
        version: nextVersion,
        data: payloadToStore,
        encrypted: payloadEncoding === 'aes-256-gcm',
        payloadSha256: envelope.payload_sha256,
        telegramMessageId: sent.telegramMessageId,
        operationId: opId,
        createdAt: now,
      };

      this.index.upsertRecordAndVersion({ record: updated, versionEntry });
      this.index.markEnvelopeProcessed(sent.telegramMessageId, envelope);
      this.index.markEnvelopeProcessed(eventSent.telegramMessageId, event);
      this.index.updateOperation(opId, {
        status: 'completed',
        resultJson: JSON.stringify({ recordId: existing.id, version: nextVersion }),
      });
      this.recordAudit(
        input.actor ?? 'api',
        input.projectId,
        'record.updated',
        'record',
        existing.id,
        `v${nextVersion}`
      );
      return { record: updated, operationId: opId };
    } catch (err) {
      this.failOperation(opId, err);
      throw err;
    }
  }

  public async restoreRecordVersion(
    projectId: string,
    recordId: string,
    targetVersion: number,
    actor = 'admin'
  ): Promise<{ record: RecordItem; operationId: string }> {
    const versionRow = this.index.getRecordVersion(projectId, recordId, targetVersion);
    if (!versionRow) {
      throw new TeleStoreError('NOT_FOUND', `Version ${targetVersion} of record ${recordId} not found`, 404, false);
    }
    if (versionRow.encrypted) {
      throw new TeleStoreError(
        'VALIDATION_ERROR',
        'Encrypted record versions must be decrypted or re-submitted with an encryption key',
        400,
        false
      );
    }
    return this.updateRecord({
      projectId,
      recordId,
      data: versionRow.data,
      actor,
    });
  }

  public async deleteRecord(projectId: string, recordId: string, actor = 'api'): Promise<void> {
    const existing = this.index.getRecord(projectId, recordId);
    if (!existing) {
      throw new TeleStoreError('NOT_FOUND', `Record ${recordId} not found`, 404, false);
    }
    const opId = generateId('op');
    const tombstone = buildTombstoneEnvelope({
      operationId: opId,
      projectId,
      targetType: 'record',
      targetId: recordId,
      collection: existing.collection,
      reason: 'logical_delete',
    });
    const sentTombstone = await this.transport.sendProtocolMessage(tombstone);
    this.index.markRecordDeleted(projectId, recordId);
    this.index.markEnvelopeProcessed(sentTombstone.telegramMessageId, tombstone);
    this.recordAudit(actor, projectId, 'record.deleted', 'record', recordId);
  }

  public async purgeRecord(
    projectId: string,
    recordId: string,
    confirm: boolean,
    actor = 'admin'
  ): Promise<void> {
    if (!confirm) {
      throw new TeleStoreError(
        'VALIDATION_ERROR',
        'Physical purge requires explicit confirm=true confirmation',
        400,
        false
      );
    }
    const existing = this.index.getRecord(projectId, recordId, true);
    if (!existing) {
      throw new TeleStoreError('NOT_FOUND', `Record ${recordId} not found`, 404, false);
    }
    const opId = generateId('op');
    const event = buildEventEnvelope({
      operationId: opId,
      eventId: generateId('evt'),
      eventType: 'record.purged',
      projectId,
      collection: existing.collection,
      targetId: recordId,
    });
    const sentPurge = await this.transport.sendProtocolMessage(event);
    this.index.purgeRecordPhysically(projectId, recordId);
    this.index.markEnvelopeProcessed(sentPurge.telegramMessageId, event);
    this.recordAudit(actor, projectId, 'record.purged', 'record', recordId, 'Physical index purge');
  }

  // Operation Journal Recovery & Retry
  private failOperation(operationId: string, err: unknown): void {
    const code = err instanceof TeleStoreError ? err.code : 'INTERNAL_ERROR';
    const message = err instanceof Error ? err.message : 'Operation failed';
    const retryable = err instanceof TeleStoreError ? err.retryable : true;
    const current = this.index.getOperation(operationId);
    const nextStatus: OperationStatus =
      current?.status === 'telegram_confirmed' ? 'reconciliation_required' : 'failed';
    this.index.updateOperation(operationId, {
      status: nextStatus,
      retryable,
      errorCode: code,
      errorMessage: message,
    });
  }

  public async reconcileIncompleteOperations(): Promise<{
    reconciled: number;
    failed: number;
    details: string[];
  }> {
    const ops = this.index.listOperations({ limit: 200 }).items.filter(
      (o) => o.status === 'telegram_confirmed' || o.status === 'reconciliation_required'
    );
    let reconciled = 0;
    let failed = 0;
    const details: string[] = [];

    for (const op of ops) {
      try {
        if ((op.operationType === 'record.create' || op.operationType === 'record.update') && op.payloadJson) {
          const parsed = JSON.parse(op.payloadJson) as {
            collection: string;
            recordId: string;
            version: number;
            payload: Record<string, unknown>;
            payloadEncoding?: 'json' | 'aes-256-gcm';
          };
          const envelope = buildRecordEnvelope({
            operationId: op.id,
            projectId: op.projectId!,
            collection: parsed.collection,
            recordId: parsed.recordId,
            version: parsed.version,
            payload: parsed.payload,
            payloadEncoding: parsed.payloadEncoding ?? 'json',
            createdAt: op.createdAt,
          });
          this.index.applyEnvelope(op.telegramMessageId ?? 1, envelope);
          this.index.updateOperation(op.id, {
            status: 'completed',
            resultJson: JSON.stringify({ recordId: parsed.recordId, version: parsed.version }),
            errorCode: null,
            errorMessage: null,
          });
          reconciled += 1;
          details.push(`Reconciled ${op.id} (${parsed.recordId} v${parsed.version})`);
        }
      } catch (err) {
        failed += 1;
        details.push(`Failed to reconcile ${op.id}: ${err instanceof Error ? err.message : 'error'}`);
      }
    }

    return { reconciled, failed, details };
  }

  public async retryOperation(operationId: string): Promise<OperationEntry> {
    const op = this.index.getOperation(operationId);
    if (!op) {
      throw new TeleStoreError('NOT_FOUND', `Operation ${operationId} not found`, 404, false);
    }
    if (!op.retryable && op.status !== 'reconciliation_required') {
      throw new TeleStoreError('BAD_REQUEST', `Operation ${operationId} is not retryable`, 400, false);
    }

    this.index.updateOperation(operationId, { retryCount: op.retryCount + 1 });

    if (op.status === 'telegram_confirmed' || op.status === 'reconciliation_required') {
      await this.reconcileIncompleteOperations();
      return this.index.getOperation(operationId)!;
    }

    if ((op.operationType === 'record.create' || op.operationType === 'record.update') && op.payloadJson && op.projectId) {
      const parsed = JSON.parse(op.payloadJson) as {
        collection: string;
        recordId: string;
        version: number;
        payload: Record<string, unknown>;
        payloadEncoding?: 'json' | 'aes-256-gcm';
      };
      const envelope = buildRecordEnvelope({
        operationId: op.id,
        projectId: op.projectId,
        collection: parsed.collection,
        recordId: parsed.recordId,
        version: parsed.version,
        payload: parsed.payload,
        payloadEncoding: parsed.payloadEncoding ?? 'json',
        createdAt: op.createdAt,
      });
      const sent = await this.transport.sendProtocolMessage(envelope);
      this.index.updateOperation(op.id, {
        status: 'telegram_confirmed',
        telegramMessageId: sent.telegramMessageId,
      });
      this.index.applyEnvelope(sent.telegramMessageId, envelope);
      this.index.updateOperation(op.id, {
        status: 'completed',
        resultJson: JSON.stringify({ recordId: parsed.recordId, version: parsed.version }),
        errorCode: null,
        errorMessage: null,
      });
    }

    return this.index.getOperation(operationId)!;
  }

  // Synchronization Engine
  public async runSync(
    mode: 'incremental' | 'full_reconciliation' | 'complete_rebuild' = 'incremental',
    actor = 'admin'
  ): Promise<{
    mode: string;
    syncState: SyncState;
    processed: number;
    applied: number;
    malformedErrors: string[];
    reconciledOperations: number;
  }> {
    this.index.updateSyncState({ status: 'syncing', lastSyncMode: mode, lastError: null });

    try {
      const currentState = this.index.getSyncState();

      if (mode === 'complete_rebuild') {
        const fetched = await collectAllChannelMessages(this.transport, 0, 50);
        const stats = this.index.rebuildInTempAndSwap(fetched.envelopes, fetched.malformedErrors);
        const recResult = await this.reconcileIncompleteOperations();
        this.recordAudit(actor, null, 'index.rebuilt', 'index', 'sqlite', `Applied ${stats.appliedEnvelopes} envelopes`);
        return {
          mode,
          syncState: this.index.getSyncState(),
          processed: stats.processedMessages,
          applied: stats.appliedEnvelopes,
          malformedErrors: stats.errors,
          reconciledOperations: recResult.reconciled,
        };
      }

      const minId = mode === 'incremental' ? currentState.lastSyncedMessageId : 0;
      const fetched = await collectAllChannelMessages(this.transport, minId, 50);

      let appliedCount = 0;
      for (const msg of fetched.envelopes) {
        const applied = this.index.applyEnvelope(msg.telegramMessageId, msg.envelope);
        if (applied) appliedCount += 1;
      }

      const recResult = await this.reconcileIncompleteOperations();

      this.index.updateSyncState({
        lastSyncedMessageId: Math.max(currentState.lastSyncedMessageId, fetched.highestMessageId),
        lastSyncAt: new Date().toISOString(),
        lastSyncMode: mode,
        status: 'idle',
        processedMessages:
          mode === 'incremental'
            ? currentState.processedMessages + fetched.rawCount
            : fetched.rawCount,
        malformedMessages:
          mode === 'incremental'
            ? currentState.malformedMessages + fetched.malformedErrors.length
            : fetched.malformedErrors.length,
        lastError: fetched.malformedErrors.length > 0 ? fetched.malformedErrors[0] : null,
      });

      this.recordAudit(
        actor,
        null,
        'sync.completed',
        'sync',
        mode,
        `Processed ${fetched.rawCount}, applied ${appliedCount}, malformed ${fetched.malformedErrors.length}`
      );

      return {
        mode,
        syncState: this.index.getSyncState(),
        processed: fetched.rawCount,
        applied: appliedCount,
        malformedErrors: fetched.malformedErrors,
        reconciledOperations: recResult.reconciled,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Sync failed';
      this.index.updateSyncState({ status: 'error', lastError: msg });
      throw err;
    }
  }

  // Backup & Restore System
  public async createBackup(options?: {
    projectId?: string;
    includeFiles?: boolean;
    actor?: string;
  }): Promise<{ manifest: BackupManifest; verification: BackupVerificationReport; archivePath: string }> {
    const backupDir = path.resolve(this.config.BACKUP_DIR);
    fs.mkdirSync(backupDir, { recursive: true });

    const backupId = generateId('bak');
    const createdAt = new Date().toISOString();
    const includeFiles = options?.includeFiles ?? this.getSettings().backupIncludeFiles;

    const allProjects = options?.projectId
      ? [this.index.getProject(options.projectId)].filter((p): p is Project => Boolean(p))
      : this.index.listProjects(false);

    if (options?.projectId && allProjects.length === 0) {
      throw new TeleStoreError('NOT_FOUND', `Project ${options.projectId} not found`, 404, false);
    }

    const zip = new JSZip();
    const root = zip.folder('teleStore-backup')!;
    const manifestFiles: BackupManifest['files'] = [];
    let totalRecords = 0;
    let totalVersions = 0;
    let totalFiles = 0;
    let totalBytes = 0;

    const addArchiveFile = (relPath: string, content: string | Buffer) => {
      const buf = Buffer.isBuffer(content) ? content : Buffer.from(content, 'utf8');
      root.file(relPath, buf);
      const digest = sha256Hex(buf);
      manifestFiles.push({ path: relPath, sha256: digest, bytes: buf.length });
      totalBytes += buf.length;
    };

    for (const proj of allProjects) {
      addArchiveFile(`projects/${proj.id}/project.json`, JSON.stringify(proj, null, 2));
      const collections = this.index.listCollections(proj.id, false);
      for (const col of collections) {
        const recs = this.index.listRecords({ projectId: proj.id, collection: col.name, limit: 200 }).items;
        const lines: string[] = [];
        for (const rec of recs) {
          totalRecords += 1;
          const versions = this.index.listRecordVersions(proj.id, rec.id);
          totalVersions += versions.length;
          lines.push(JSON.stringify({ record: rec, versions }));
          addArchiveFile(`records/${proj.id}/${rec.id}.json`, JSON.stringify({ record: rec, versions }, null, 2));
        }
        addArchiveFile(`projects/${proj.id}/collections/${col.name}.jsonl`, lines.join('\n'));
      }

      const projFiles = this.index.listFiles({ projectId: proj.id, limit: 200 }).items;
      for (const file of projFiles) {
        totalFiles += 1;
        const parts = this.index.listFileParts(file.id);
        addArchiveFile(
          `projects/${proj.id}/files/${file.id}.manifest.json`,
          JSON.stringify({ file, parts }, null, 2)
        );
        if (includeFiles && file.status === 'ready' && !file.encrypted) {
          try {
            const downloaded = await this.files.downloadFile(proj.id, file.id);
            addArchiveFile(`file-data/${proj.id}/${file.id}-${file.filename}`, downloaded.buffer);
          } catch (err) {
            throw new TeleStoreError(
              'INTEGRITY_ERROR',
              `Backup aborted: failed to export file ${file.id}: ${err instanceof Error ? err.message : 'error'}`,
              500,
              true
            );
          }
        }
      }
    }

    const checksumMap = Object.fromEntries(manifestFiles.map((f) => [f.path, f.sha256]));
    addArchiveFile('checksums/sha256sums.json', JSON.stringify(checksumMap, null, 2));

    const manifest: BackupManifest = {
      backupId,
      createdAt,
      protocolVersion: TELESTORE_PROTOCOL,
      exportFormatVersion: BACKUP_FORMAT_VERSION,
      projectIds: allProjects.map((p) => p.id),
      recordCount: totalRecords,
      versionCount: totalVersions,
      fileCount: totalFiles,
      totalBytes,
      files: manifestFiles,
    };

    root.file('manifest.json', JSON.stringify(manifest, null, 2));
    const zipBuffer = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
    const archivePath = path.join(backupDir, `${backupId}.zip`);
    fs.writeFileSync(archivePath, zipBuffer);

    const verification = await this.verifyBackup(archivePath);
    if (!verification.verified) {
      throw new TeleStoreError(
        'INTEGRITY_ERROR',
        `Backup verification failed: ${verification.errors.join('; ')}`,
        500,
        false
      );
    }

    // Best-effort snapshot notification to Telegram if connected
    try {
      const snapSha = sha256Hex(zipBuffer);
      const snapEnv = buildSnapshotEnvelope({
        snapshotId: backupId,
        projectId: options?.projectId ?? null,
        recordCount: totalRecords,
        fileCount: totalFiles,
        manifestSha256: snapSha,
        createdAt,
      });
      const sent = await this.transport.sendProtocolMessage(snapEnv);
      this.index.insertSnapshot({
        id: backupId,
        projectId: options?.projectId ?? null,
        recordCount: totalRecords,
        fileCount: totalFiles,
        manifestSha256: snapSha,
        telegramMessageId: sent.telegramMessageId,
        createdAt,
      });
    } catch {
      // Backup stays valid locally even if Telegram snapshot broadcast is offline
      this.index.insertSnapshot({
        id: backupId,
        projectId: options?.projectId ?? null,
        recordCount: totalRecords,
        fileCount: totalFiles,
        manifestSha256: sha256Hex(zipBuffer),
        telegramMessageId: null,
        createdAt,
      });
    }

    this.recordAudit(options?.actor ?? 'admin', options?.projectId ?? null, 'backup.created', 'backup', backupId);
    return { manifest, verification, archivePath };
  }

  public async verifyBackup(archivePath: string): Promise<BackupVerificationReport> {
    const resolved = path.resolve(archivePath);
    const backupDir = path.resolve(this.config.BACKUP_DIR);
    const tmpDir = path.resolve(os.tmpdir());
    if (!resolved.startsWith(backupDir + path.sep) && !resolved.startsWith(tmpDir + path.sep)) {
      throw new TeleStoreError('FORBIDDEN', 'Backup archive path must reside within BACKUP_DIR', 403, false);
    }
    const errors: string[] = [];
    if (!fs.existsSync(resolved)) {
      return {
        backupId: path.basename(resolved, '.zip'),
        archivePath: resolved,
        verified: false,
        checkedFiles: 0,
        validChecksums: 0,
        expectedRecords: 0,
        actualRecords: 0,
        errors: ['Archive file does not exist'],
        verifiedAt: new Date().toISOString(),
      };
    }

    const buf = fs.readFileSync(resolved);
    const zip = await JSZip.loadAsync(buf);
    const manifestEntry = zip.file('teleStore-backup/manifest.json');
    if (!manifestEntry) {
      return {
        backupId: path.basename(resolved, '.zip'),
        archivePath: resolved,
        verified: false,
        checkedFiles: 0,
        validChecksums: 0,
        expectedRecords: 0,
        actualRecords: 0,
        errors: ['Missing teleStore-backup/manifest.json'],
        verifiedAt: new Date().toISOString(),
      };
    }

    const manifest = JSON.parse(await manifestEntry.async('string')) as BackupManifest;
    let validChecksums = 0;
    let actualRecords = 0;

    for (const entry of manifest.files) {
      const zf = zip.file(`teleStore-backup/${entry.path}`);
      if (!zf) {
        errors.push(`Missing archive entry: ${entry.path}`);
        continue;
      }
      const data = await zf.async('nodebuffer');
      if (data.length !== entry.bytes) {
        errors.push(`Byte size mismatch for ${entry.path}: expected ${entry.bytes}, got ${data.length}`);
        continue;
      }
      const actualSha = sha256Hex(data);
      if (actualSha !== entry.sha256) {
        errors.push(`Checksum mismatch for ${entry.path}`);
        continue;
      }
      validChecksums += 1;

      if (entry.path.startsWith('records/') && entry.path.endsWith('.json')) {
        JSON.parse(data.toString('utf8'));
        actualRecords += 1;
      }
    }

    if (actualRecords !== manifest.recordCount) {
      errors.push(`Record count mismatch: expected ${manifest.recordCount}, found ${actualRecords}`);
    }

    return {
      backupId: manifest.backupId,
      archivePath: resolved,
      verified: errors.length === 0,
      checkedFiles: manifest.files.length,
      validChecksums,
      expectedRecords: manifest.recordCount,
      actualRecords,
      errors,
      verifiedAt: new Date().toISOString(),
    };
  }

  public listBackups(): Array<{
    backupId: string;
    filename: string;
    bytes: number;
    createdAt: string;
    archivePath: string;
  }> {
    const dir = path.resolve(this.config.BACKUP_DIR);
    if (!fs.existsSync(dir)) return [];
    return fs
      .readdirSync(dir)
      .filter((f) => f.endsWith('.zip'))
      .map((filename) => {
        const full = path.join(dir, filename);
        const stat = fs.statSync(full);
        return {
          backupId: path.basename(filename, '.zip'),
          filename,
          bytes: stat.size,
          createdAt: stat.mtime.toISOString(),
          archivePath: full,
        };
      })
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  public async restoreBackup(options: {
    backupId: string;
    mode: 'new_project' | 'missing_only' | 'overwrite_project';
    confirmOverwrite?: boolean;
    actor?: string;
  }): Promise<RestoreReport> {
    if (options.mode === 'overwrite_project' && !options.confirmOverwrite) {
      throw new TeleStoreError(
        'VALIDATION_ERROR',
        'Overwriting an existing project requires explicit confirmOverwrite=true',
        400,
        false
      );
    }

    const safeName = path.basename(options.backupId);
    const archivePath = path.resolve(this.config.BACKUP_DIR, `${safeName}.zip`);
    const verification = await this.verifyBackup(archivePath);
    if (!verification.verified) {
      throw new TeleStoreError(
        'INTEGRITY_ERROR',
        `Cannot restore unverified backup: ${verification.errors.join('; ')}`,
        400,
        false
      );
    }

    const zip = await JSZip.loadAsync(fs.readFileSync(archivePath));
    const manifest = JSON.parse(await zip.file('teleStore-backup/manifest.json')!.async('string')) as BackupManifest;

    let restoredProjects = 0;
    let restoredCollections = 0;
    let restoredRecords = 0;
    let restoredVersions = 0;
    let restoredFiles = 0;
    let skippedConflicts = 0;
    const warnings: string[] = [];

    for (const origProjId of manifest.projectIds) {
      const projFile = zip.file(`teleStore-backup/projects/${origProjId}/project.json`);
      if (!projFile) continue;
      const origProj = JSON.parse(await projFile.async('string')) as Project;

      const existing = this.index.getProject(origProjId);
      const targetProjId = options.mode === 'new_project' && existing ? generateId('proj') : origProjId;

      if (!existing || options.mode === 'new_project') {
        this.index.insertProject({
          ...origProj,
          id: targetProjId,
          name: targetProjId !== origProjId ? `${origProj.name} (Restored)` : origProj.name,
          status: 'active',
          deletedAt: null,
        });
        restoredProjects += 1;
      } else if (options.mode === 'overwrite_project') {
        this.index.insertProject({ ...origProj, id: targetProjId, status: 'active', deletedAt: null });
        restoredProjects += 1;
      }

      // Restore records from records/<origProjId>/*.json
      const recordEntries = Object.keys(zip.files).filter(
        (k) => k.startsWith(`teleStore-backup/records/${origProjId}/`) && k.endsWith('.json')
      );
      for (const entryPath of recordEntries) {
        const parsed = JSON.parse(await zip.file(entryPath)!.async('string')) as {
          record: RecordItem;
          versions: RecordVersion[];
        };
        const existingRec = this.index.getRecord(targetProjId, parsed.record.id, true);
        if (existingRec && options.mode === 'missing_only') {
          skippedConflicts += 1;
          continue;
        }
        const colName = parsed.record.collection;
        if (!this.index.getCollection(targetProjId, colName)) {
          this.index.upsertCollection({
            id: generateId('col'),
            projectId: targetProjId,
            name: colName,
            description: 'Restored from backup',
            status: 'active',
            createdAt: parsed.record.createdAt,
            updatedAt: new Date().toISOString(),
            deletedAt: null,
            telegramMessageId: null,
          });
          restoredCollections += 1;
        }
        for (const ver of parsed.versions.sort((a, b) => a.version - b.version)) {
          this.index.upsertRecordAndVersion({
            record: { ...parsed.record, projectId: targetProjId },
            versionEntry: { ...ver, projectId: targetProjId },
          });
          restoredVersions += 1;
        }
        restoredRecords += 1;
      }

      // Restore file metadata entries
      const fileEntries = Object.keys(zip.files).filter(
        (k) => k.startsWith(`teleStore-backup/projects/${origProjId}/files/`) && k.endsWith('.manifest.json')
      );
      for (const entryPath of fileEntries) {
        const parsed = JSON.parse(await zip.file(entryPath)!.async('string')) as {
          file: FileEntry;
        };
        if (this.index.getFile(targetProjId, parsed.file.id, true) && options.mode === 'missing_only') {
          skippedConflicts += 1;
          continue;
        }
        this.index.upsertFile({ ...parsed.file, projectId: targetProjId });
        restoredFiles += 1;
      }
    }

    const integrity = this.index.checkIntegrity();
    if (!integrity.ok) {
      warnings.push(`SQLite integrity check warning: ${integrity.result}`);
    }

    this.recordAudit(options.actor ?? 'admin', null, 'backup.restored', 'backup', manifest.backupId, options.mode);
    return {
      backupId: manifest.backupId,
      mode: options.mode,
      restoredProjects,
      restoredCollections,
      restoredRecords,
      restoredVersions,
      restoredFiles,
      skippedConflicts,
      warnings,
      completedAt: new Date().toISOString(),
    };
  }

  private readRuntimeOverrides(): TelegramRuntimeOverrides {
    const raw = this.index.getAdminConfig('telegram_runtime_config');
    if (!raw) return {};
    try {
      const parsed = JSON.parse(raw) as EncryptedBlob;
      return decryptJsonPayload(
        parsed,
        this.getOrCreateAdminSigningSecret()
      ) as TelegramRuntimeOverrides;
    } catch {
      return {};
    }
  }

  public reloadTelegramConfigFromDb(force = false): void {
    const raw = this.index.getAdminConfig('telegram_runtime_config');
    if (!force && this.loadedRuntimeConfigMarker === raw) {
      return;
    }
    this.loadedRuntimeConfigMarker = raw;
    const overrides = this.readRuntimeOverrides();
    this.config = {
      ...this.envConfig,
      TELEGRAM_API_ID: overrides.apiId ?? this.envConfig.TELEGRAM_API_ID,
      TELEGRAM_API_HASH: overrides.apiHash ?? this.envConfig.TELEGRAM_API_HASH,
      TELEGRAM_CHANNEL_ID: overrides.channelId ?? this.envConfig.TELEGRAM_CHANNEL_ID,
      TELEGRAM_SESSION_ENCRYPTION_KEY:
        overrides.encryptionKey ?? this.envConfig.TELEGRAM_SESSION_ENCRYPTION_KEY,
    };
    if (this.transport instanceof GramJSTelegramTransport) {
      this.transport.updateConfig(this.config);
    }
  }

  public getTelegramConfigSummary(): TelegramConfigSummary {
    this.reloadTelegramConfigFromDb();
    const overrides = this.readRuntimeOverrides();
    let hasEncryptedSession = false;
    try {
      hasEncryptedSession = fs.existsSync(path.resolve(this.config.TELEGRAM_SESSION_FILE));
    } catch {
      hasEncryptedSession = false;
    }

    return {
      apiId: this.config.TELEGRAM_API_ID ?? null,
      hasApiId: Boolean(this.config.TELEGRAM_API_ID),
      hasApiHash: Boolean(this.config.TELEGRAM_API_HASH),
      hasEncryptionKey: Boolean(this.config.TELEGRAM_SESSION_ENCRYPTION_KEY),
      channelId: this.config.TELEGRAM_CHANNEL_ID ?? null,
      hasEncryptedSession,
      hasDashboardOverrides: Boolean(
        overrides.apiId || overrides.apiHash || overrides.channelId || overrides.encryptionKey
      ),
      source: {
        apiId: overrides.apiId ? 'dashboard' : this.envConfig.TELEGRAM_API_ID ? 'env' : 'none',
        apiHash: overrides.apiHash ? 'dashboard' : this.envConfig.TELEGRAM_API_HASH ? 'env' : 'none',
        channelId: overrides.channelId
          ? 'dashboard'
          : this.envConfig.TELEGRAM_CHANNEL_ID
            ? 'env'
            : 'none',
        encryptionKey: overrides.encryptionKey
          ? 'dashboard'
          : this.envConfig.TELEGRAM_SESSION_ENCRYPTION_KEY
            ? 'env'
            : 'none',
      },
    };
  }

  public saveTelegramConfig(
    input: {
      apiId?: number | string | null;
      apiHash?: string | null;
      channelId?: string | null;
      encryptionKey?: string | null;
    },
    actor = 'admin'
  ): TelegramConfigSummary {
    this.reloadTelegramConfigFromDb();
    const existing = this.readRuntimeOverrides();
    const next: TelegramRuntimeOverrides = { ...existing };

    if (input.apiId !== undefined) {
      if (input.apiId === null || String(input.apiId).trim() === '') {
        delete next.apiId;
      } else {
        const parsedId = Number(String(input.apiId).trim());
        if (!Number.isInteger(parsedId) || parsedId <= 0) {
          throw new TeleStoreError(
            'VALIDATION_ERROR',
            'TELEGRAM_API_ID must be a positive integer.',
            400,
            false
          );
        }
        next.apiId = parsedId;
      }
    }

    if (input.apiHash !== undefined && input.apiHash !== null && input.apiHash.trim() !== '') {
      const trimmedHash = input.apiHash.trim();
      if (trimmedHash.length < 8) {
        throw new TeleStoreError(
          'VALIDATION_ERROR',
          'TELEGRAM_API_HASH appears too short. Paste the full API Hash from my.telegram.org.',
          400,
          false
        );
      }
      next.apiHash = trimmedHash;
    }

    if (input.channelId !== undefined) {
      const trimmedChannel = input.channelId?.trim() ?? '';
      if (trimmedChannel === '') {
        delete next.channelId;
      } else {
        next.channelId = trimmedChannel;
      }
    }

    const oldEncryptionKey = this.config.TELEGRAM_SESSION_ENCRYPTION_KEY;
    if (
      input.encryptionKey !== undefined &&
      input.encryptionKey !== null &&
      input.encryptionKey.trim() !== ''
    ) {
      const trimmedKey = input.encryptionKey.trim();
      if (trimmedKey.length < 8) {
        throw new TeleStoreError(
          'VALIDATION_ERROR',
          'TELEGRAM_SESSION_ENCRYPTION_KEY must be at least 8 characters.',
          400,
          false
        );
      }
      next.encryptionKey = trimmedKey;

      const sessionPath = path.resolve(this.config.TELEGRAM_SESSION_FILE);
      if (oldEncryptionKey && oldEncryptionKey !== trimmedKey && fs.existsSync(sessionPath)) {
        try {
          const encrypted = fs.readFileSync(sessionPath, 'utf8');
          const sessionStr = decryptSessionString(encrypted, oldEncryptionKey);
          GramJSTelegramTransport.saveEncryptedSession(
            this.config.TELEGRAM_SESSION_FILE,
            sessionStr,
            trimmedKey
          );
        } catch {
          // Keep existing file if previous session could not be decrypted
        }
      }
    }

    if (Object.keys(next).length === 0) {
      this.index.deleteAdminConfig('telegram_runtime_config');
    } else {
      const encrypted = encryptJsonPayload(
        next as Record<string, unknown>,
        this.getOrCreateAdminSigningSecret()
      );
      this.index.setAdminConfig('telegram_runtime_config', JSON.stringify(encrypted));
    }

    this.reloadTelegramConfigFromDb(true);
    this.recordAudit(actor, null, 'telegram.config_updated', 'telegram', 'config', 'Updated runtime Telegram configuration');
    return this.getTelegramConfigSummary();
  }

  public clearTelegramConfig(actor = 'admin'): TelegramConfigSummary {
    this.index.deleteAdminConfig('telegram_runtime_config');
    this.reloadTelegramConfigFromDb(true);
    this.recordAudit(actor, null, 'telegram.config_cleared', 'telegram', 'config', 'Cleared dashboard Telegram overrides');
    return this.getTelegramConfigSummary();
  }

  private assertWebLoginCredentials(): { apiId: number; apiHash: string; encryptionKey: string } {
    this.reloadTelegramConfigFromDb();
    if (!this.config.TELEGRAM_API_ID || !this.config.TELEGRAM_API_HASH) {
      throw new TeleStoreError(
        'TELEGRAM_NOT_CONFIGURED',
        'Save TELEGRAM_API_ID and TELEGRAM_API_HASH first before signing in.',
        400,
        false
      );
    }
    if (!this.config.TELEGRAM_SESSION_ENCRYPTION_KEY) {
      throw new TeleStoreError(
        'TELEGRAM_NOT_CONFIGURED',
        'Save TELEGRAM_SESSION_ENCRYPTION_KEY first so the session file can be encrypted on the server.',
        400,
        false
      );
    }
    return {
      apiId: this.config.TELEGRAM_API_ID,
      apiHash: this.config.TELEGRAM_API_HASH,
      encryptionKey: this.config.TELEGRAM_SESSION_ENCRYPTION_KEY,
    };
  }

  public async startTelegramWebLogin(phoneNumber: string): Promise<{
    authSessionId: string;
    step: 'code_required';
    isCodeViaApp: boolean;
  }> {
    const creds = this.assertWebLoginCredentials();
    return TelegramWebAuthManager.startPhoneLogin({
      apiId: creds.apiId,
      apiHash: creds.apiHash,
      phoneNumber,
    });
  }

  private async finalizeSessionSave(
    sessionString: string,
    encryptionKey: string,
    auditAction: string,
    actor: string
  ): Promise<{
    step: 'authenticated';
    status: TelegramStatus;
    connectWarning: string | null;
  }> {
    GramJSTelegramTransport.saveEncryptedSession(
      this.config.TELEGRAM_SESSION_FILE,
      sessionString,
      encryptionKey
    );
    this.recordAudit(actor, null, auditAction, 'telegram', 'session', 'Saved AES-256-GCM encrypted session');

    await this.transport.disconnect();

    let connectWarning: string | null = null;
    if (this.config.TELEGRAM_CHANNEL_ID) {
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        await Promise.race([
          this.transport.connect(),
          new Promise<never>((_, reject) => {
            timer = setTimeout(() => {
              void this.transport.disconnect();
              reject(
                new Error(
                  'Telegram connection check timed out. Verify your StringSession and channel ID, then click Connect.'
                )
              );
            }, 8000);
          }),
        ]);
      } catch (err) {
        connectWarning = err instanceof Error ? err.message : 'Session saved, but channel check failed.';
      } finally {
        if (timer) clearTimeout(timer);
      }
    }
    const status = await this.getTelegramStatus();
    return { step: 'authenticated', status, connectWarning };
  }

  public async verifyTelegramWebCode(
    authSessionId: string,
    phoneCode: string,
    actor = 'admin'
  ): Promise<
    | { step: 'authenticated'; status: TelegramStatus; connectWarning: string | null }
    | { step: 'password_required'; authSessionId: string; passwordHint: string | null }
  > {
    const creds = this.assertWebLoginCredentials();
    const res = await TelegramWebAuthManager.submitPhoneCode({ authSessionId, phoneCode });
    if (res.step === 'password_required') {
      return res;
    }
    return this.finalizeSessionSave(res.sessionString, creds.encryptionKey, 'telegram.authenticated', actor);
  }

  public async verifyTelegramWebPassword(
    authSessionId: string,
    password: string,
    actor = 'admin'
  ): Promise<{ step: 'authenticated'; status: TelegramStatus; connectWarning: string | null }> {
    const creds = this.assertWebLoginCredentials();
    const res = await TelegramWebAuthManager.submitTwoFactorPassword({ authSessionId, password });
    return this.finalizeSessionSave(res.sessionString, creds.encryptionKey, 'telegram.authenticated', actor);
  }

  public async importTelegramSessionString(
    sessionString: string,
    actor = 'admin'
  ): Promise<{ step: 'authenticated'; status: TelegramStatus; connectWarning: string | null }> {
    const creds = this.assertWebLoginCredentials();
    const trimmed = sessionString.trim();
    if (trimmed.length < 20) {
      throw new TeleStoreError('VALIDATION_ERROR', 'Valid GramJS StringSession is required.', 400, false);
    }
    return this.finalizeSessionSave(trimmed, creds.encryptionKey, 'telegram.session_imported', actor);
  }

  public async listTelegramChannels(): Promise<TelegramChannelOption[]> {
    this.reloadTelegramConfigFromDb();
    if (!(this.transport instanceof GramJSTelegramTransport)) {
      return [];
    }
    return this.transport.listChannels();
  }

  public async getTelegramStatus(): Promise<TelegramStatus> {
    this.reloadTelegramConfigFromDb();
    const status = await this.transport.getStatus();
    const sync = this.index.getSyncState();
    return {
      ...status,
      lastSuccessfulSyncAt: status.lastSuccessfulSyncAt ?? sync.lastSyncAt,
    };
  }

  public getStorageHealth() {
    const stats = this.index.getStatsSummary();
    const settings = this.getSettings();
    const integrity = this.index.checkIntegrity();
    const sync = this.index.getSyncState();
    let dbSizeBytes = 0;
    if (this.index.dbPath !== ':memory:' && fs.existsSync(this.index.dbPath)) {
      dbSizeBytes = fs.statSync(this.index.dbPath).size;
    }
    return {
      databasePath: this.index.dbPath,
      databaseSizeBytes: dbSizeBytes,
      schemaVersion: this.index.getSchemaVersion(),
      integrityOk: integrity.ok,
      integrityResult: integrity.result,
      limits: {
        maxRecordBytes: settings.maxRecordBytes,
        maxUploadBytes: settings.maxUploadBytes,
        fileChunkBytes: settings.fileChunkBytes,
        maxConcurrentUploads: settings.maxConcurrentUploads,
      },
      usage: stats,
      syncState: sync,
    };
  }
}

declare global {
  var __teleStoreEngineSingleton: TeleStoreEngine | undefined;
}

export function getTeleStoreEngine(): TeleStoreEngine {
  if (!globalThis.__teleStoreEngineSingleton) {
    globalThis.__teleStoreEngineSingleton = new TeleStoreEngine();
  }
  return globalThis.__teleStoreEngineSingleton;
}
