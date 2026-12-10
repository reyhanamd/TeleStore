import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import {
  ApiKeyRecord,
  ApiKeyScope,
  AuditLogEntry,
  Collection,
  FileEntry,
  FilePart,
  OperationalSettings,
  OperationEntry,
  OperationStatus,
  OperationType,
  Project,
  RecordItem,
  RecordVersion,
  SnapshotEntry,
  SyncState,
  TeleStoreError,
} from '@telestore/shared';
import { AnyProtocolEnvelope } from '@telestore/storage-protocol';

export interface TelegramStoredMessageRef {
  telegramMessageId: number;
  envelope: AnyProtocolEnvelope;
}

export interface RebuildStats {
  processedMessages: number;
  appliedEnvelopes: number;
  malformedCount: number;
  errors: string[];
  integrityOk: boolean;
}

const MIGRATIONS: Array<{ version: number; name: string; sql: string }> = [
  {
    version: 1,
    name: 'initial_telestore_index',
    sql: `
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version INTEGER PRIMARY KEY,
        name TEXT NOT NULL,
        applied_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS projects (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'active',
        telegram_message_id INTEGER,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        deleted_at TEXT
      );

      CREATE TABLE IF NOT EXISTS collections (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        name TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'active',
        telegram_message_id INTEGER,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        deleted_at TEXT,
        FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE,
        UNIQUE(project_id, name)
      );

      CREATE TABLE IF NOT EXISTS records (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        collection TEXT NOT NULL,
        current_version INTEGER NOT NULL,
        data_json TEXT NOT NULL,
        encrypted INTEGER NOT NULL DEFAULT 0,
        payload_sha256 TEXT NOT NULL,
        telegram_message_id INTEGER,
        status TEXT NOT NULL DEFAULT 'active',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        deleted_at TEXT,
        FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS record_versions (
        id TEXT PRIMARY KEY,
        record_id TEXT NOT NULL,
        project_id TEXT NOT NULL,
        collection TEXT NOT NULL,
        version INTEGER NOT NULL,
        data_json TEXT NOT NULL,
        encrypted INTEGER NOT NULL DEFAULT 0,
        payload_sha256 TEXT NOT NULL,
        telegram_message_id INTEGER,
        operation_id TEXT NOT NULL,
        created_at TEXT NOT NULL,
        FOREIGN KEY (record_id) REFERENCES records(id) ON DELETE CASCADE,
        UNIQUE(project_id, record_id, version)
      );

      CREATE TABLE IF NOT EXISTS files (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        filename TEXT NOT NULL,
        mime_type TEXT NOT NULL,
        total_bytes INTEGER NOT NULL,
        sha256 TEXT NOT NULL,
        encrypted INTEGER NOT NULL DEFAULT 0,
        part_count INTEGER NOT NULL DEFAULT 0,
        status TEXT NOT NULL DEFAULT 'uploading',
        manifest_message_id INTEGER,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        deleted_at TEXT,
        FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS file_parts (
        id TEXT PRIMARY KEY,
        file_id TEXT NOT NULL,
        project_id TEXT NOT NULL,
        part_number INTEGER NOT NULL,
        bytes INTEGER NOT NULL,
        sha256 TEXT NOT NULL,
        telegram_message_id INTEGER,
        status TEXT NOT NULL DEFAULT 'pending',
        created_at TEXT NOT NULL,
        FOREIGN KEY (file_id) REFERENCES files(id) ON DELETE CASCADE,
        UNIQUE(file_id, part_number)
      );

      CREATE TABLE IF NOT EXISTS operations (
        id TEXT PRIMARY KEY,
        idempotency_key TEXT,
        project_id TEXT,
        operation_type TEXT NOT NULL,
        status TEXT NOT NULL,
        retry_count INTEGER NOT NULL DEFAULT 0,
        retryable INTEGER NOT NULL DEFAULT 0,
        payload_json TEXT,
        result_json TEXT,
        telegram_message_id INTEGER,
        error_code TEXT,
        error_message TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE(project_id, idempotency_key)
      );

      CREATE TABLE IF NOT EXISTS api_keys (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        name TEXT NOT NULL,
        key_prefix TEXT NOT NULL,
        key_hash TEXT NOT NULL UNIQUE,
        permissions TEXT NOT NULL DEFAULT 'read_write',
        rate_limit_max INTEGER NOT NULL DEFAULT 120,
        status TEXT NOT NULL DEFAULT 'active',
        created_at TEXT NOT NULL,
        last_used_at TEXT,
        revoked_at TEXT,
        FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS sync_state (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        last_synced_message_id INTEGER NOT NULL DEFAULT 0,
        last_sync_at TEXT,
        last_sync_mode TEXT,
        status TEXT NOT NULL DEFAULT 'idle',
        processed_messages INTEGER NOT NULL DEFAULT 0,
        failed_messages INTEGER NOT NULL DEFAULT 0,
        malformed_messages INTEGER NOT NULL DEFAULT 0,
        pending_reconciliation INTEGER NOT NULL DEFAULT 0,
        last_error TEXT
      );

      CREATE TABLE IF NOT EXISTS processed_events (
        event_key TEXT PRIMARY KEY,
        telegram_message_id INTEGER,
        processed_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS audit_logs (
        id TEXT PRIMARY KEY,
        actor TEXT NOT NULL,
        project_id TEXT,
        action TEXT NOT NULL,
        target_type TEXT NOT NULL,
        target_id TEXT,
        details TEXT,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS snapshots (
        id TEXT PRIMARY KEY,
        project_id TEXT,
        record_count INTEGER NOT NULL,
        file_count INTEGER NOT NULL,
        manifest_sha256 TEXT NOT NULL,
        telegram_message_id INTEGER,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS admin_config (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS settings (
        key TEXT PRIMARY KEY,
        value_json TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_collections_project ON collections(project_id, status);
      CREATE INDEX IF NOT EXISTS idx_records_project_collection ON records(project_id, collection, status);
      CREATE INDEX IF NOT EXISTS idx_records_updated ON records(updated_at DESC);
      CREATE INDEX IF NOT EXISTS idx_record_versions_lookup ON record_versions(record_id, version);
      CREATE INDEX IF NOT EXISTS idx_files_project ON files(project_id, status);
      CREATE INDEX IF NOT EXISTS idx_operations_status ON operations(status, updated_at DESC);
      CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_logs(created_at DESC);

      INSERT OR IGNORE INTO sync_state (id, last_synced_message_id, status) VALUES (1, 0, 'idle');
    `,
  },
];

export class DatabaseIndex {
  public db: Database.Database;
  public readonly dbPath: string;

  constructor(dbPath: string) {
    this.dbPath = dbPath;
    if (dbPath !== ':memory:') {
      const dir = path.dirname(path.resolve(dbPath));
      fs.mkdirSync(dir, { recursive: true });
    }
    this.db = new Database(dbPath);
    this.configurePragmas();
    this.runMigrations();
  }

  private configurePragmas(): void {
    this.db.pragma('foreign_keys = ON');
    if (this.dbPath !== ':memory:') {
      this.db.pragma('journal_mode = WAL');
    }
    this.db.pragma('busy_timeout = 5000');
  }

  private runMigrations(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version INTEGER PRIMARY KEY,
        name TEXT NOT NULL,
        applied_at TEXT NOT NULL
      );
    `);
    const appliedRows = this.db.prepare('SELECT version FROM schema_migrations').all() as Array<{ version: number }>;
    const applied = new Set(appliedRows.map((r) => r.version));

    for (const migration of MIGRATIONS) {
      if (!applied.has(migration.version)) {
        const tx = this.db.transaction(() => {
          this.db.exec(migration.sql);
          this.db
            .prepare('INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)')
            .run(migration.version, migration.name, new Date().toISOString());
        });
        tx();
      }
    }
  }

  public close(): void {
    this.db.close();
  }

  public checkIntegrity(): { ok: boolean; result: string } {
    const row = this.db.prepare('PRAGMA integrity_check').get() as { integrity_check: string };
    return {
      ok: row.integrity_check === 'ok',
      result: row.integrity_check,
    };
  }

  public getSchemaVersion(): number {
    const row = this.db.prepare('SELECT MAX(version) as v FROM schema_migrations').get() as { v: number | null };
    return row.v ?? 0;
  }

  public transaction<T>(fn: () => T): T {
    return this.db.transaction(fn)();
  }

  // Admin & Settings
  public getAdminConfig(key: string): string | null {
    const row = this.db.prepare('SELECT value FROM admin_config WHERE key = ?').get(key) as
      | { value: string }
      | undefined;
    return row?.value ?? null;
  }

  public setAdminConfig(key: string, value: string): void {
    this.db
      .prepare(
        `INSERT INTO admin_config (key, value, updated_at) VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
      )
      .run(key, value, new Date().toISOString());
  }

  public deleteAdminConfig(key: string): void {
    this.db.prepare('DELETE FROM admin_config WHERE key = ?').run(key);
  }

  public getStoredSettings(defaults: OperationalSettings): OperationalSettings {
    const row = this.db.prepare('SELECT value_json FROM settings WHERE key = ?').get('operational') as
      | { value_json: string }
      | undefined;
    if (!row) return defaults;
    try {
      return { ...defaults, ...(JSON.parse(row.value_json) as Partial<OperationalSettings>) };
    } catch {
      return defaults;
    }
  }

  public saveStoredSettings(settings: OperationalSettings): void {
    this.db
      .prepare(
        `INSERT INTO settings (key, value_json, updated_at) VALUES ('operational', ?, ?)
         ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at`
      )
      .run(JSON.stringify(settings), new Date().toISOString());
  }

  // Projects
  public insertProject(project: Project): void {
    this.db
      .prepare(
        `INSERT INTO projects (id, name, description, status, telegram_message_id, created_at, updated_at, deleted_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           name = excluded.name,
           description = excluded.description,
           status = excluded.status,
           telegram_message_id = COALESCE(excluded.telegram_message_id, projects.telegram_message_id),
           updated_at = excluded.updated_at,
           deleted_at = excluded.deleted_at`
      )
      .run(
        project.id,
        project.name,
        project.description,
        project.status,
        project.telegramMessageId,
        project.createdAt,
        project.updatedAt,
        project.deletedAt
      );
  }

  public getProject(projectId: string): Project | null {
    const row = this.db
      .prepare(
        `SELECT p.*,
          (SELECT COUNT(*) FROM collections c WHERE c.project_id = p.id AND c.status = 'active') as collection_count,
          (SELECT COUNT(*) FROM records r WHERE r.project_id = p.id AND r.status = 'active') as record_count,
          (SELECT COUNT(*) FROM files f WHERE f.project_id = p.id AND f.status != 'deleted') as file_count
         FROM projects p WHERE p.id = ?`
      )
      .get(projectId) as Record<string, unknown> | undefined;
    return row ? this.mapProject(row) : null;
  }

  public listProjects(includeDeleted = false): Project[] {
    const sql = includeDeleted
      ? `SELECT p.*,
          (SELECT COUNT(*) FROM collections c WHERE c.project_id = p.id AND c.status = 'active') as collection_count,
          (SELECT COUNT(*) FROM records r WHERE r.project_id = p.id AND r.status = 'active') as record_count,
          (SELECT COUNT(*) FROM files f WHERE f.project_id = p.id AND f.status != 'deleted') as file_count
         FROM projects p ORDER BY p.created_at DESC`
      : `SELECT p.*,
          (SELECT COUNT(*) FROM collections c WHERE c.project_id = p.id AND c.status = 'active') as collection_count,
          (SELECT COUNT(*) FROM records r WHERE r.project_id = p.id AND r.status = 'active') as record_count,
          (SELECT COUNT(*) FROM files f WHERE f.project_id = p.id AND f.status != 'deleted') as file_count
         FROM projects p WHERE p.status != 'deleted' ORDER BY p.created_at DESC`;
    const rows = this.db.prepare(sql).all() as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapProject(r));
  }

  public updateProject(
    projectId: string,
    patch: { name?: string; description?: string; status?: Project['status']; deletedAt?: string | null }
  ): Project | null {
    const existing = this.getProject(projectId);
    if (!existing) return null;
    const now = new Date().toISOString();
    this.db
      .prepare(
        `UPDATE projects SET name = ?, description = ?, status = ?, deleted_at = ?, updated_at = ? WHERE id = ?`
      )
      .run(
        patch.name ?? existing.name,
        patch.description ?? existing.description,
        patch.status ?? existing.status,
        patch.deletedAt !== undefined ? patch.deletedAt : existing.deletedAt,
        now,
        projectId
      );
    return this.getProject(projectId);
  }

  private mapProject(row: Record<string, unknown>): Project {
    return {
      id: String(row.id),
      name: String(row.name),
      description: String(row.description ?? ''),
      status: String(row.status) as Project['status'],
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
      deletedAt: row.deleted_at ? String(row.deleted_at) : null,
      telegramMessageId: row.telegram_message_id ? Number(row.telegram_message_id) : null,
      collectionCount: row.collection_count !== undefined ? Number(row.collection_count) : undefined,
      recordCount: row.record_count !== undefined ? Number(row.record_count) : undefined,
      fileCount: row.file_count !== undefined ? Number(row.file_count) : undefined,
    };
  }

  // Collections
  public upsertCollection(col: Collection): void {
    this.db
      .prepare(
        `INSERT INTO collections (id, project_id, name, description, status, telegram_message_id, created_at, updated_at, deleted_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(project_id, name) DO UPDATE SET
           description = excluded.description,
           status = excluded.status,
           telegram_message_id = COALESCE(excluded.telegram_message_id, collections.telegram_message_id),
           updated_at = excluded.updated_at,
           deleted_at = excluded.deleted_at`
      )
      .run(
        col.id,
        col.projectId,
        col.name,
        col.description,
        col.status,
        col.telegramMessageId,
        col.createdAt,
        col.updatedAt,
        col.deletedAt
      );
  }

  public getCollection(projectId: string, name: string): Collection | null {
    const row = this.db
      .prepare(
        `SELECT c.*,
          (SELECT COUNT(*) FROM records r WHERE r.project_id = c.project_id AND r.collection = c.name AND r.status = 'active') as record_count
         FROM collections c WHERE c.project_id = ? AND c.name = ?`
      )
      .get(projectId, name) as Record<string, unknown> | undefined;
    return row ? this.mapCollection(row) : null;
  }

  public listCollections(projectId?: string, includeDeleted = false): Collection[] {
    const conditions: string[] = [];
    const params: unknown[] = [];
    if (projectId) {
      conditions.push('c.project_id = ?');
      params.push(projectId);
    }
    if (!includeDeleted) {
      conditions.push("c.status = 'active'");
    }
    const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const rows = this.db
      .prepare(
        `SELECT c.*,
          (SELECT COUNT(*) FROM records r WHERE r.project_id = c.project_id AND r.collection = c.name AND r.status = 'active') as record_count
         FROM collections c ${where} ORDER BY c.created_at DESC`
      )
      .all(...params) as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapCollection(r));
  }

  public renameCollection(projectId: string, oldName: string, newName: string): void {
    const now = new Date().toISOString();
    this.transaction(() => {
      this.db
        .prepare(`UPDATE collections SET name = ?, updated_at = ? WHERE project_id = ? AND name = ?`)
        .run(newName, now, projectId, oldName);
      this.db
        .prepare(`UPDATE records SET collection = ?, updated_at = ? WHERE project_id = ? AND collection = ?`)
        .run(newName, now, projectId, oldName);
      this.db
        .prepare(`UPDATE record_versions SET collection = ? WHERE project_id = ? AND collection = ?`)
        .run(newName, projectId, oldName);
    });
  }

  public markCollectionDeleted(projectId: string, name: string): void {
    const now = new Date().toISOString();
    this.db
      .prepare(`UPDATE collections SET status = 'deleted', deleted_at = ?, updated_at = ? WHERE project_id = ? AND name = ?`)
      .run(now, now, projectId, name);
  }

  private mapCollection(row: Record<string, unknown>): Collection {
    return {
      id: String(row.id),
      projectId: String(row.project_id),
      name: String(row.name),
      description: String(row.description ?? ''),
      status: String(row.status) as Collection['status'],
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
      deletedAt: row.deleted_at ? String(row.deleted_at) : null,
      telegramMessageId: row.telegram_message_id ? Number(row.telegram_message_id) : null,
      recordCount: row.record_count !== undefined ? Number(row.record_count) : undefined,
    };
  }

  // Records & Record Versions
  public upsertRecordAndVersion(input: {
    record: RecordItem;
    versionEntry: RecordVersion;
  }): void {
    this.transaction(() => {
      this.db
        .prepare(
          `INSERT INTO records (id, project_id, collection, current_version, data_json, encrypted, payload_sha256, telegram_message_id, status, created_at, updated_at, deleted_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(id) DO UPDATE SET
             collection = excluded.collection,
             current_version = excluded.current_version,
             data_json = excluded.data_json,
             encrypted = excluded.encrypted,
             payload_sha256 = excluded.payload_sha256,
             telegram_message_id = COALESCE(excluded.telegram_message_id, records.telegram_message_id),
             status = excluded.status,
             updated_at = excluded.updated_at,
             deleted_at = excluded.deleted_at`
        )
        .run(
          input.record.id,
          input.record.projectId,
          input.record.collection,
          input.record.currentVersion,
          JSON.stringify(input.record.data),
          input.record.encrypted ? 1 : 0,
          input.record.payloadSha256,
          input.record.telegramMessageId,
          input.record.status,
          input.record.createdAt,
          input.record.updatedAt,
          input.record.deletedAt
        );

      this.db
        .prepare(
          `INSERT INTO record_versions (id, record_id, project_id, collection, version, data_json, encrypted, payload_sha256, telegram_message_id, operation_id, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(project_id, record_id, version) DO NOTHING`
        )
        .run(
          input.versionEntry.id,
          input.versionEntry.recordId,
          input.versionEntry.projectId,
          input.versionEntry.collection,
          input.versionEntry.version,
          JSON.stringify(input.versionEntry.data),
          input.versionEntry.encrypted ? 1 : 0,
          input.versionEntry.payloadSha256,
          input.versionEntry.telegramMessageId,
          input.versionEntry.operationId,
          input.versionEntry.createdAt
        );
    });
  }

  public getRecord(projectId: string, recordId: string, includeDeleted = false): RecordItem | null {
    const sql = includeDeleted
      ? `SELECT * FROM records WHERE project_id = ? AND id = ?`
      : `SELECT * FROM records WHERE project_id = ? AND id = ? AND status = 'active'`;
    const row = this.db.prepare(sql).get(projectId, recordId) as Record<string, unknown> | undefined;
    return row ? this.mapRecord(row) : null;
  }

  public listRecords(options: {
    projectId?: string;
    collection?: string;
    search?: string;
    limit?: number;
    offset?: number;
    sortBy?: 'created_at' | 'updated_at' | 'id';
    sortOrder?: 'asc' | 'desc';
    includeDeleted?: boolean;
  }): { items: RecordItem[]; total: number } {
    const conditions: string[] = [];
    const params: unknown[] = [];

    if (options.projectId) {
      conditions.push('project_id = ?');
      params.push(options.projectId);
    }
    if (options.collection) {
      conditions.push('collection = ?');
      params.push(options.collection);
    }
    if (!options.includeDeleted) {
      conditions.push("status = 'active'");
    }
    if (options.search && options.search.trim() !== '') {
      conditions.push('(id LIKE ? OR data_json LIKE ? OR collection LIKE ?)');
      const pattern = `%${options.search.trim()}%`;
      params.push(pattern, pattern, pattern);
    }

    const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const sortCol =
      options.sortBy === 'created_at'
        ? 'created_at'
        : options.sortBy === 'id'
          ? 'id'
          : 'updated_at';
    const sortDir = options.sortOrder === 'asc' ? 'ASC' : 'DESC';
    const limit = Math.min(Math.max(options.limit ?? 50, 1), 200);
    const offset = Math.max(options.offset ?? 0, 0);

    const totalRow = this.db
      .prepare(`SELECT COUNT(*) as total FROM records ${where}`)
      .get(...params) as { total: number };
    const rows = this.db
      .prepare(`SELECT * FROM records ${where} ORDER BY ${sortCol} ${sortDir} LIMIT ? OFFSET ?`)
      .all(...params, limit, offset) as Array<Record<string, unknown>>;

    return {
      items: rows.map((r) => this.mapRecord(r)),
      total: totalRow.total,
    };
  }

  public listRecordVersions(projectId: string, recordId: string): RecordVersion[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM record_versions WHERE project_id = ? AND record_id = ? ORDER BY version DESC`
      )
      .all(projectId, recordId) as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapRecordVersion(r));
  }

  public getRecordVersion(projectId: string, recordId: string, version: number): RecordVersion | null {
    const row = this.db
      .prepare(
        `SELECT * FROM record_versions WHERE project_id = ? AND record_id = ? AND version = ?`
      )
      .get(projectId, recordId, version) as Record<string, unknown> | undefined;
    return row ? this.mapRecordVersion(row) : null;
  }

  public markRecordDeleted(projectId: string, recordId: string): void {
    const now = new Date().toISOString();
    this.db
      .prepare(`UPDATE records SET status = 'deleted', deleted_at = ?, updated_at = ? WHERE project_id = ? AND id = ?`)
      .run(now, now, projectId, recordId);
  }

  public purgeRecordPhysically(projectId: string, recordId: string): void {
    this.transaction(() => {
      this.db.prepare(`DELETE FROM record_versions WHERE project_id = ? AND record_id = ?`).run(projectId, recordId);
      this.db.prepare(`DELETE FROM records WHERE project_id = ? AND id = ?`).run(projectId, recordId);
    });
  }

  private mapRecord(row: Record<string, unknown>): RecordItem {
    return {
      id: String(row.id),
      projectId: String(row.project_id),
      collection: String(row.collection),
      currentVersion: Number(row.current_version),
      data: JSON.parse(String(row.data_json)) as Record<string, unknown>,
      encrypted: Boolean(row.encrypted),
      payloadSha256: String(row.payload_sha256),
      telegramMessageId: row.telegram_message_id ? Number(row.telegram_message_id) : null,
      status: String(row.status) as RecordItem['status'],
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
      deletedAt: row.deleted_at ? String(row.deleted_at) : null,
    };
  }

  private mapRecordVersion(row: Record<string, unknown>): RecordVersion {
    return {
      id: String(row.id),
      recordId: String(row.record_id),
      projectId: String(row.project_id),
      collection: String(row.collection),
      version: Number(row.version),
      data: JSON.parse(String(row.data_json)) as Record<string, unknown>,
      encrypted: Boolean(row.encrypted),
      payloadSha256: String(row.payload_sha256),
      telegramMessageId: row.telegram_message_id ? Number(row.telegram_message_id) : null,
      operationId: String(row.operation_id),
      createdAt: String(row.created_at),
    };
  }

  // Files & File Parts
  public upsertFile(file: FileEntry): void {
    this.db
      .prepare(
        `INSERT INTO files (id, project_id, filename, mime_type, total_bytes, sha256, encrypted, part_count, status, manifest_message_id, created_at, updated_at, deleted_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           filename = excluded.filename,
           mime_type = excluded.mime_type,
           total_bytes = excluded.total_bytes,
           sha256 = excluded.sha256,
           encrypted = excluded.encrypted,
           part_count = excluded.part_count,
           status = excluded.status,
           manifest_message_id = COALESCE(excluded.manifest_message_id, files.manifest_message_id),
           updated_at = excluded.updated_at,
           deleted_at = excluded.deleted_at`
      )
      .run(
        file.id,
        file.projectId,
        file.filename,
        file.mimeType,
        file.totalBytes,
        file.sha256,
        file.encrypted ? 1 : 0,
        file.partCount,
        file.status,
        file.manifestMessageId,
        file.createdAt,
        file.updatedAt,
        file.deletedAt
      );
  }

  public upsertFilePart(part: FilePart): void {
    this.db
      .prepare(
        `INSERT INTO file_parts (id, file_id, project_id, part_number, bytes, sha256, telegram_message_id, status, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(file_id, part_number) DO UPDATE SET
           telegram_message_id = COALESCE(excluded.telegram_message_id, file_parts.telegram_message_id),
           status = excluded.status,
           bytes = excluded.bytes,
           sha256 = excluded.sha256`
      )
      .run(
        part.id,
        part.fileId,
        part.projectId,
        part.partNumber,
        part.bytes,
        part.sha256,
        part.telegramMessageId,
        part.status,
        part.createdAt
      );
  }

  public getFile(projectId: string, fileId: string, includeDeleted = false): FileEntry | null {
    const sql = includeDeleted
      ? `SELECT * FROM files WHERE project_id = ? AND id = ?`
      : `SELECT * FROM files WHERE project_id = ? AND id = ? AND status != 'deleted'`;
    const row = this.db.prepare(sql).get(projectId, fileId) as Record<string, unknown> | undefined;
    return row ? this.mapFile(row) : null;
  }

  public listFiles(options: {
    projectId?: string;
    search?: string;
    limit?: number;
    offset?: number;
    includeDeleted?: boolean;
  }): { items: FileEntry[]; total: number } {
    const conditions: string[] = [];
    const params: unknown[] = [];

    if (options.projectId) {
      conditions.push('project_id = ?');
      params.push(options.projectId);
    }
    if (!options.includeDeleted) {
      conditions.push("status != 'deleted'");
    }
    if (options.search && options.search.trim() !== '') {
      conditions.push('(filename LIKE ? OR mime_type LIKE ? OR id LIKE ?)');
      const pattern = `%${options.search.trim()}%`;
      params.push(pattern, pattern, pattern);
    }

    const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const limit = Math.min(Math.max(options.limit ?? 50, 1), 200);
    const offset = Math.max(options.offset ?? 0, 0);

    const totalRow = this.db
      .prepare(`SELECT COUNT(*) as total FROM files ${where}`)
      .get(...params) as { total: number };
    const rows = this.db
      .prepare(`SELECT * FROM files ${where} ORDER BY created_at DESC LIMIT ? OFFSET ?`)
      .all(...params, limit, offset) as Array<Record<string, unknown>>;

    return {
      items: rows.map((r) => this.mapFile(r)),
      total: totalRow.total,
    };
  }

  public listFileParts(fileId: string): FilePart[] {
    const rows = this.db
      .prepare(`SELECT * FROM file_parts WHERE file_id = ? ORDER BY part_number ASC`)
      .all(fileId) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: String(r.id),
      fileId: String(r.file_id),
      projectId: String(r.project_id),
      partNumber: Number(r.part_number),
      bytes: Number(r.bytes),
      sha256: String(r.sha256),
      telegramMessageId: r.telegram_message_id ? Number(r.telegram_message_id) : null,
      status: String(r.status) as FilePart['status'],
      createdAt: String(r.created_at),
    }));
  }

  public renameFile(projectId: string, fileId: string, newFilename: string): void {
    this.db
      .prepare(`UPDATE files SET filename = ?, updated_at = ? WHERE project_id = ? AND id = ?`)
      .run(newFilename, new Date().toISOString(), projectId, fileId);
  }

  public markFileDeleted(projectId: string, fileId: string): void {
    const now = new Date().toISOString();
    this.db
      .prepare(`UPDATE files SET status = 'deleted', deleted_at = ?, updated_at = ? WHERE project_id = ? AND id = ?`)
      .run(now, now, projectId, fileId);
  }

  private mapFile(row: Record<string, unknown>): FileEntry {
    return {
      id: String(row.id),
      projectId: String(row.project_id),
      filename: String(row.filename),
      mimeType: String(row.mime_type),
      totalBytes: Number(row.total_bytes),
      sha256: String(row.sha256),
      encrypted: Boolean(row.encrypted),
      partCount: Number(row.part_count),
      status: String(row.status) as FileEntry['status'],
      manifestMessageId: row.manifest_message_id ? Number(row.manifest_message_id) : null,
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
      deletedAt: row.deleted_at ? String(row.deleted_at) : null,
    };
  }

  // API Keys
  public insertApiKey(key: ApiKeyRecord & { keyHash: string }): void {
    this.db
      .prepare(
        `INSERT INTO api_keys (id, project_id, name, key_prefix, key_hash, permissions, rate_limit_max, status, created_at, last_used_at, revoked_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        key.id,
        key.projectId,
        key.name,
        key.keyPrefix,
        key.keyHash,
        key.permissions,
        key.rateLimitMax,
        key.status,
        key.createdAt,
        key.lastUsedAt,
        key.revokedAt
      );
  }

  public findApiKeyByHash(keyHash: string): (ApiKeyRecord & { keyHash: string }) | null {
    const row = this.db.prepare(`SELECT * FROM api_keys WHERE key_hash = ?`).get(keyHash) as
      | Record<string, unknown>
      | undefined;
    return row ? this.mapApiKey(row) : null;
  }

  public listApiKeys(projectId: string): ApiKeyRecord[] {
    const rows = this.db
      .prepare(`SELECT * FROM api_keys WHERE project_id = ? ORDER BY created_at DESC`)
      .all(projectId) as Array<Record<string, unknown>>;
    return rows.map((r) => {
      const mapped = this.mapApiKey(r);
      return {
        id: mapped.id,
        projectId: mapped.projectId,
        name: mapped.name,
        keyPrefix: mapped.keyPrefix,
        permissions: mapped.permissions,
        rateLimitMax: mapped.rateLimitMax,
        status: mapped.status,
        createdAt: mapped.createdAt,
        lastUsedAt: mapped.lastUsedAt,
        revokedAt: mapped.revokedAt,
      };
    });
  }

  public touchApiKeyLastUsed(keyId: string): void {
    this.db.prepare(`UPDATE api_keys SET last_used_at = ? WHERE id = ?`).run(new Date().toISOString(), keyId);
  }

  public revokeApiKey(projectId: string, keyId: string): boolean {
    const res = this.db
      .prepare(`UPDATE api_keys SET status = 'revoked', revoked_at = ? WHERE id = ? AND project_id = ? AND status = 'active'`)
      .run(new Date().toISOString(), keyId, projectId);
    return res.changes > 0;
  }

  private mapApiKey(row: Record<string, unknown>): ApiKeyRecord & { keyHash: string } {
    return {
      id: String(row.id),
      projectId: String(row.project_id),
      name: String(row.name),
      keyPrefix: String(row.key_prefix),
      keyHash: String(row.key_hash),
      permissions: String(row.permissions) as ApiKeyScope,
      rateLimitMax: Number(row.rate_limit_max),
      status: String(row.status) as 'active' | 'revoked',
      createdAt: String(row.created_at),
      lastUsedAt: row.last_used_at ? String(row.last_used_at) : null,
      revokedAt: row.revoked_at ? String(row.revoked_at) : null,
    };
  }

  // Operations Journal & Idempotency
  public createOperation(op: OperationEntry): void {
    this.db
      .prepare(
        `INSERT INTO operations (id, idempotency_key, project_id, operation_type, status, retry_count, retryable, payload_json, result_json, telegram_message_id, error_code, error_message, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        op.id,
        op.idempotencyKey,
        op.projectId,
        op.operationType,
        op.status,
        op.retryCount,
        op.retryable ? 1 : 0,
        op.payloadJson,
        op.resultJson,
        op.telegramMessageId,
        op.errorCode,
        op.errorMessage,
        op.createdAt,
        op.updatedAt
      );
  }

  public updateOperation(
    operationId: string,
    patch: {
      status?: OperationStatus;
      retryCount?: number;
      retryable?: boolean;
      resultJson?: string | null;
      telegramMessageId?: number | null;
      errorCode?: string | null;
      errorMessage?: string | null;
    }
  ): void {
    const existing = this.getOperation(operationId);
    if (!existing) return;
    this.db
      .prepare(
        `UPDATE operations SET
          status = ?,
          retry_count = ?,
          retryable = ?,
          result_json = ?,
          telegram_message_id = ?,
          error_code = ?,
          error_message = ?,
          updated_at = ?
         WHERE id = ?`
      )
      .run(
        patch.status ?? existing.status,
        patch.retryCount ?? existing.retryCount,
        patch.retryable !== undefined ? (patch.retryable ? 1 : 0) : existing.retryable ? 1 : 0,
        patch.resultJson !== undefined ? patch.resultJson : existing.resultJson,
        patch.telegramMessageId !== undefined ? patch.telegramMessageId : existing.telegramMessageId,
        patch.errorCode !== undefined ? patch.errorCode : existing.errorCode,
        patch.errorMessage !== undefined ? patch.errorMessage : existing.errorMessage,
        new Date().toISOString(),
        operationId
      );
  }

  public getOperation(operationId: string): OperationEntry | null {
    const row = this.db.prepare(`SELECT * FROM operations WHERE id = ?`).get(operationId) as
      | Record<string, unknown>
      | undefined;
    return row ? this.mapOperation(row) : null;
  }

  public findOperationByIdempotency(projectId: string | null, idempotencyKey: string): OperationEntry | null {
    const row = projectId
      ? (this.db
          .prepare(`SELECT * FROM operations WHERE project_id = ? AND idempotency_key = ?`)
          .get(projectId, idempotencyKey) as Record<string, unknown> | undefined)
      : (this.db
          .prepare(`SELECT * FROM operations WHERE project_id IS NULL AND idempotency_key = ?`)
          .get(idempotencyKey) as Record<string, unknown> | undefined);
    return row ? this.mapOperation(row) : null;
  }

  public listOperations(options?: {
    projectId?: string;
    status?: OperationStatus;
    limit?: number;
    offset?: number;
  }): { items: OperationEntry[]; total: number } {
    const conditions: string[] = [];
    const params: unknown[] = [];
    if (options?.projectId) {
      conditions.push('project_id = ?');
      params.push(options.projectId);
    }
    if (options?.status) {
      conditions.push('status = ?');
      params.push(options.status);
    }
    const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const limit = Math.min(Math.max(options?.limit ?? 50, 1), 200);
    const offset = Math.max(options?.offset ?? 0, 0);
    const totalRow = this.db.prepare(`SELECT COUNT(*) as total FROM operations ${where}`).get(...params) as {
      total: number;
    };
    const rows = this.db
      .prepare(`SELECT * FROM operations ${where} ORDER BY created_at DESC LIMIT ? OFFSET ?`)
      .all(...params, limit, offset) as Array<Record<string, unknown>>;
    return {
      items: rows.map((r) => this.mapOperation(r)),
      total: totalRow.total,
    };
  }

  private mapOperation(row: Record<string, unknown>): OperationEntry {
    return {
      id: String(row.id),
      idempotencyKey: row.idempotency_key ? String(row.idempotency_key) : null,
      projectId: row.project_id ? String(row.project_id) : null,
      operationType: String(row.operation_type) as OperationType,
      status: String(row.status) as OperationStatus,
      retryCount: Number(row.retry_count),
      retryable: Boolean(row.retryable),
      payloadJson: row.payload_json ? String(row.payload_json) : null,
      resultJson: row.result_json ? String(row.result_json) : null,
      telegramMessageId: row.telegram_message_id ? Number(row.telegram_message_id) : null,
      errorCode: row.error_code ? String(row.error_code) : null,
      errorMessage: row.error_message ? String(row.error_message) : null,
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    };
  }

  // Processed Events (Duplicate detection)
  public isEventProcessed(eventKey: string): boolean {
    const row = this.db.prepare(`SELECT 1 FROM processed_events WHERE event_key = ?`).get(eventKey);
    return Boolean(row);
  }

  public markEventProcessed(eventKey: string, telegramMessageId: number | null): void {
    this.db
      .prepare(`INSERT OR IGNORE INTO processed_events (event_key, telegram_message_id, processed_at) VALUES (?, ?, ?)`)
      .run(eventKey, telegramMessageId, new Date().toISOString());
  }

  public markEnvelopeProcessed(telegramMessageId: number, envelope: AnyProtocolEnvelope): void {
    const eventKey = `${envelope.type}:${telegramMessageId}:${'operation_id' in envelope ? envelope.operation_id : envelope.snapshot_id}`;
    this.markEventProcessed(eventKey, telegramMessageId);
  }

  // Sync State
  public getSyncState(): SyncState {
    const row = this.db.prepare(`SELECT * FROM sync_state WHERE id = 1`).get() as Record<string, unknown>;
    const pendingRow = this.db
      .prepare(
        `SELECT COUNT(*) as c FROM operations WHERE status IN ('pending', 'uploading', 'telegram_confirmed', 'reconciliation_required')`
      )
      .get() as { c: number };
    return {
      id: 1,
      lastSyncedMessageId: Number(row.last_synced_message_id),
      lastSyncAt: row.last_sync_at ? String(row.last_sync_at) : null,
      lastSyncMode: row.last_sync_mode ? (String(row.last_sync_mode) as SyncState['lastSyncMode']) : null,
      status: String(row.status) as SyncState['status'],
      processedMessages: Number(row.processed_messages),
      failedMessages: Number(row.failed_messages),
      malformedMessages: Number(row.malformed_messages),
      pendingReconciliation: pendingRow.c,
      lastError: row.last_error ? String(row.last_error) : null,
    };
  }

  public updateSyncState(patch: Partial<Omit<SyncState, 'id' | 'pendingReconciliation'>>): void {
    const current = this.getSyncState();
    this.db
      .prepare(
        `UPDATE sync_state SET
          last_synced_message_id = ?,
          last_sync_at = ?,
          last_sync_mode = ?,
          status = ?,
          processed_messages = ?,
          failed_messages = ?,
          malformed_messages = ?,
          last_error = ?
         WHERE id = 1`
      )
      .run(
        patch.lastSyncedMessageId ?? current.lastSyncedMessageId,
        patch.lastSyncAt !== undefined ? patch.lastSyncAt : current.lastSyncAt,
        patch.lastSyncMode !== undefined ? patch.lastSyncMode : current.lastSyncMode,
        patch.status ?? current.status,
        patch.processedMessages ?? current.processedMessages,
        patch.failedMessages ?? current.failedMessages,
        patch.malformedMessages ?? current.malformedMessages,
        patch.lastError !== undefined ? patch.lastError : current.lastError
      );
  }

  // Audit Logs & Snapshots
  public insertAuditLog(entry: AuditLogEntry): void {
    this.db
      .prepare(
        `INSERT INTO audit_logs (id, actor, project_id, action, target_type, target_id, details, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        entry.id,
        entry.actor,
        entry.projectId,
        entry.action,
        entry.targetType,
        entry.targetId,
        entry.details,
        entry.createdAt
      );
  }

  public listAuditLogs(limit = 30): AuditLogEntry[] {
    const rows = this.db
      .prepare(`SELECT * FROM audit_logs ORDER BY created_at DESC LIMIT ?`)
      .all(Math.min(limit, 200)) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: String(r.id),
      actor: String(r.actor),
      projectId: r.project_id ? String(r.project_id) : null,
      action: String(r.action),
      targetType: String(r.target_type),
      targetId: r.target_id ? String(r.target_id) : null,
      details: r.details ? String(r.details) : null,
      createdAt: String(r.created_at),
    }));
  }

  public insertSnapshot(snapshot: SnapshotEntry): void {
    this.db
      .prepare(
        `INSERT OR IGNORE INTO snapshots (id, project_id, record_count, file_count, manifest_sha256, telegram_message_id, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        snapshot.id,
        snapshot.projectId,
        snapshot.recordCount,
        snapshot.fileCount,
        snapshot.manifestSha256,
        snapshot.telegramMessageId,
        snapshot.createdAt
      );
  }

  public listSnapshots(limit = 20): SnapshotEntry[] {
    const rows = this.db
      .prepare(`SELECT * FROM snapshots ORDER BY created_at DESC LIMIT ?`)
      .all(limit) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: String(r.id),
      projectId: r.project_id ? String(r.project_id) : null,
      recordCount: Number(r.record_count),
      fileCount: Number(r.file_count),
      manifestSha256: String(r.manifest_sha256),
      telegramMessageId: r.telegram_message_id ? Number(r.telegram_message_id) : null,
      createdAt: String(r.created_at),
    }));
  }

  public getStatsSummary(): {
    totalProjects: number;
    totalCollections: number;
    totalRecords: number;
    totalFiles: number;
    pendingOperations: number;
    failedOperations: number;
    totalBytesStored: number;
  } {
    const projects = (
      this.db.prepare(`SELECT COUNT(*) as c FROM projects WHERE status != 'deleted'`).get() as { c: number }
    ).c;
    const collections = (
      this.db.prepare(`SELECT COUNT(*) as c FROM collections WHERE status = 'active'`).get() as { c: number }
    ).c;
    const records = (
      this.db.prepare(`SELECT COUNT(*) as c FROM records WHERE status = 'active'`).get() as { c: number }
    ).c;
    const filesRow = this.db
      .prepare(`SELECT COUNT(*) as c, COALESCE(SUM(total_bytes), 0) as b FROM files WHERE status != 'deleted'`)
      .get() as { c: number; b: number };
    const pendingOps = (
      this.db
        .prepare(
          `SELECT COUNT(*) as c FROM operations WHERE status IN ('pending', 'uploading', 'telegram_confirmed', 'reconciliation_required')`
        )
        .get() as { c: number }
    ).c;
    const failedOps = (
      this.db.prepare(`SELECT COUNT(*) as c FROM operations WHERE status = 'failed'`).get() as { c: number }
    ).c;

    return {
      totalProjects: projects,
      totalCollections: collections,
      totalRecords: records,
      totalFiles: filesRow.c,
      pendingOperations: pendingOps,
      failedOperations: failedOps,
      totalBytesStored: filesRow.b,
    };
  }

  // Deterministic replay of a validated TeleStore envelope into the index
  public applyEnvelope(telegramMessageId: number, envelope: AnyProtocolEnvelope): boolean {
    const eventKey = `${envelope.type}:${telegramMessageId}:${'operation_id' in envelope ? envelope.operation_id : envelope.snapshot_id}`;
    if (this.isEventProcessed(eventKey)) {
      return false;
    }

    this.transaction(() => {
      if (envelope.type === 'event') {
        this.applyMetadataEvent(telegramMessageId, envelope);
      } else if (envelope.type === 'record') {
        this.ensureProjectAndCollection(envelope.project_id, envelope.collection, envelope.created_at);
        const existing = this.getRecord(envelope.project_id, envelope.record_id, true);
        const isLatest = !existing || envelope.version >= existing.currentVersion;
        const recordObj: RecordItem = {
          id: envelope.record_id,
          projectId: envelope.project_id,
          collection: envelope.collection,
          currentVersion: isLatest ? envelope.version : existing.currentVersion,
          data: isLatest ? envelope.payload : existing.data,
          encrypted: isLatest ? envelope.payload_encoding === 'aes-256-gcm' : existing.encrypted,
          payloadSha256: isLatest ? envelope.payload_sha256 : existing.payloadSha256,
          telegramMessageId: isLatest ? telegramMessageId : existing.telegramMessageId,
          status: existing?.status === 'deleted' && !isLatest ? 'deleted' : 'active',
          createdAt: existing?.createdAt ?? envelope.created_at,
          updatedAt: isLatest ? envelope.created_at : existing.updatedAt,
          deletedAt: existing?.deletedAt ?? null,
        };
        const versionObj: RecordVersion = {
          id: `rv_${envelope.record_id}_v${envelope.version}`,
          recordId: envelope.record_id,
          projectId: envelope.project_id,
          collection: envelope.collection,
          version: envelope.version,
          data: envelope.payload,
          encrypted: envelope.payload_encoding === 'aes-256-gcm',
          payloadSha256: envelope.payload_sha256,
          telegramMessageId,
          operationId: envelope.operation_id,
          createdAt: envelope.created_at,
        };
        this.upsertRecordAndVersion({ record: recordObj, versionEntry: versionObj });
      } else if (envelope.type === 'file_manifest') {
        this.ensureProjectExists(envelope.project_id, envelope.created_at);
        const existingFile = this.getFile(envelope.project_id, envelope.file_id, true);
        this.upsertFile({
          id: envelope.file_id,
          projectId: envelope.project_id,
          filename: envelope.filename,
          mimeType: envelope.mime_type,
          totalBytes: envelope.total_bytes,
          sha256: envelope.sha256,
          encrypted: envelope.encrypted,
          partCount: envelope.parts.length,
          status: existingFile?.status === 'deleted' ? 'deleted' : 'ready',
          manifestMessageId: telegramMessageId,
          createdAt: existingFile?.createdAt ?? envelope.created_at,
          updatedAt: envelope.created_at,
          deletedAt: existingFile?.deletedAt ?? null,
        });
        for (const p of envelope.parts) {
          this.upsertFilePart({
            id: `fp_${envelope.file_id}_${p.part_number}`,
            fileId: envelope.file_id,
            projectId: envelope.project_id,
            partNumber: p.part_number,
            bytes: p.bytes,
            sha256: p.sha256,
            telegramMessageId: p.telegram_message_id,
            status: 'verified',
            createdAt: envelope.created_at,
          });
        }
      } else if (envelope.type === 'tombstone') {
        if (envelope.target_type === 'record') {
          this.markRecordDeleted(envelope.project_id, envelope.target_id);
        } else if (envelope.target_type === 'collection') {
          this.markCollectionDeleted(envelope.project_id, envelope.target_id);
        } else if (envelope.target_type === 'file') {
          this.markFileDeleted(envelope.project_id, envelope.target_id);
        } else if (envelope.target_type === 'project') {
          this.updateProject(envelope.project_id, {
            status: 'deleted',
            deletedAt: envelope.created_at,
          });
        }
      } else if (envelope.type === 'snapshot') {
        this.insertSnapshot({
          id: envelope.snapshot_id,
          projectId: envelope.project_id,
          recordCount: envelope.record_count,
          fileCount: envelope.file_count,
          manifestSha256: envelope.manifest_sha256,
          telegramMessageId,
          createdAt: envelope.created_at,
        });
      }

      this.markEventProcessed(eventKey, telegramMessageId);
    });

    return true;
  }

  private ensureProjectExists(projectId: string, createdAt: string): void {
    const existing = this.getProject(projectId);
    if (!existing) {
      this.insertProject({
        id: projectId,
        name: projectId,
        description: 'Recovered from Telegram channel history',
        status: 'active',
        createdAt,
        updatedAt: createdAt,
        deletedAt: null,
        telegramMessageId: null,
      });
    }
  }

  private ensureProjectAndCollection(projectId: string, collectionName: string, createdAt: string): void {
    this.ensureProjectExists(projectId, createdAt);
    const existingCol = this.getCollection(projectId, collectionName);
    if (!existingCol) {
      this.upsertCollection({
        id: `col_${projectId}_${collectionName}`,
        projectId,
        name: collectionName,
        description: '',
        status: 'active',
        createdAt,
        updatedAt: createdAt,
        deletedAt: null,
        telegramMessageId: null,
      });
    }
  }

  private applyMetadataEvent(
    telegramMessageId: number,
    envelope: Extract<AnyProtocolEnvelope, { type: 'event' }>
  ): void {
    const meta = envelope.metadata;
    switch (envelope.event_type) {
      case 'project.created':
      case 'project.updated': {
        const existing = this.getProject(envelope.project_id);
        this.insertProject({
          id: envelope.project_id,
          name: typeof meta.name === 'string' ? meta.name : existing?.name ?? envelope.project_id,
          description: typeof meta.description === 'string' ? meta.description : existing?.description ?? '',
          status:
            meta.status === 'disabled' || meta.status === 'deleted' || meta.status === 'active'
              ? meta.status
              : existing?.status ?? 'active',
          createdAt: existing?.createdAt ?? envelope.created_at,
          updatedAt: envelope.created_at,
          deletedAt: existing?.deletedAt ?? null,
          telegramMessageId,
        });
        break;
      }
      case 'project.deleted': {
        this.ensureProjectExists(envelope.project_id, envelope.created_at);
        this.updateProject(envelope.project_id, {
          status: 'deleted',
          deletedAt: envelope.created_at,
        });
        break;
      }
      case 'collection.created': {
        this.ensureProjectExists(envelope.project_id, envelope.created_at);
        const colName = envelope.collection ?? envelope.target_id;
        const colId =
          typeof meta.collectionId === 'string' ? meta.collectionId : `col_${envelope.project_id}_${colName}`;
        const existingById = this.db.prepare(`SELECT id FROM collections WHERE id = ?`).get(colId);
        if (existingById) {
          break;
        }
        this.upsertCollection({
          id: colId,
          projectId: envelope.project_id,
          name: colName,
          description: typeof meta.description === 'string' ? meta.description : '',
          status: 'active',
          createdAt: envelope.created_at,
          updatedAt: envelope.created_at,
          deletedAt: null,
          telegramMessageId,
        });
        break;
      }
      case 'collection.renamed': {
        const oldName = typeof meta.oldName === 'string' ? meta.oldName : envelope.collection ?? '';
        const newName = typeof meta.newName === 'string' ? meta.newName : envelope.target_id;
        if (
          oldName &&
          newName &&
          this.getCollection(envelope.project_id, oldName) &&
          !this.getCollection(envelope.project_id, newName)
        ) {
          this.renameCollection(envelope.project_id, oldName, newName);
        }
        break;
      }
      case 'collection.deleted': {
        const colName = envelope.collection ?? envelope.target_id;
        this.markCollectionDeleted(envelope.project_id, colName);
        break;
      }
      case 'file.renamed': {
        if (typeof meta.newFilename === 'string') {
          this.renameFile(envelope.project_id, envelope.target_id, meta.newFilename);
        }
        break;
      }
      case 'record.purged': {
        this.purgeRecordPhysically(envelope.project_id, envelope.target_id);
        break;
      }
      default:
        break;
    }
  }

  /**
   * Rebuilds the entire SQLite index in a temporary file from Telegram channel envelopes,
   * validates SQLite integrity, copies over local-only operational configs/API keys,
   * and atomically activates the rebuilt database.
   */
  public rebuildInTempAndSwap(
    messages: TelegramStoredMessageRef[],
    malformedErrors: string[]
  ): RebuildStats {
    if (this.dbPath === ':memory:') {
      throw new TeleStoreError(
        'BAD_REQUEST',
        'Temp-file atomic swap rebuild requires a file-backed SQLite database path',
        400,
        false
      );
    }

    const resolvedTarget = path.resolve(this.dbPath);
    const tempPath = `${resolvedTarget}.rebuild.tmp`;
    if (fs.existsSync(tempPath)) {
      fs.unlinkSync(tempPath);
    }

    // Preserve local-only credentials & settings that do not belong on Telegram
    const existingKeys = this.db.prepare(`SELECT * FROM api_keys`).all() as Array<Record<string, unknown>>;
    const existingAdminConfig = this.db.prepare(`SELECT * FROM admin_config`).all() as Array<Record<string, unknown>>;
    const existingSettings = this.db.prepare(`SELECT * FROM settings`).all() as Array<Record<string, unknown>>;
    const existingAuditLogs = this.db.prepare(`SELECT * FROM audit_logs ORDER BY created_at DESC LIMIT 500`).all() as Array<
      Record<string, unknown>
    >;

    const tempDb = new DatabaseIndex(tempPath);
    let appliedEnvelopes = 0;
    let highestMsgId = 0;
    const errors = [...malformedErrors];

    try {
      const sorted = [...messages].sort((a, b) => a.telegramMessageId - b.telegramMessageId);
      for (const item of sorted) {
        if (item.telegramMessageId > highestMsgId) {
          highestMsgId = item.telegramMessageId;
        }
        try {
          const applied = tempDb.applyEnvelope(item.telegramMessageId, item.envelope);
          if (applied) appliedEnvelopes += 1;
        } catch (err) {
          errors.push(
            `Message ${item.telegramMessageId}: ${err instanceof Error ? err.message : 'failed to apply envelope'}`
          );
        }
      }

      // Restore local-only tables for existing recovered projects
      tempDb.transaction(() => {
        for (const k of existingKeys) {
          const projExists = tempDb.getProject(String(k.project_id));
          if (projExists) {
            tempDb.db
              .prepare(
                `INSERT OR IGNORE INTO api_keys (id, project_id, name, key_prefix, key_hash, permissions, rate_limit_max, status, created_at, last_used_at, revoked_at)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
              )
              .run(
                k.id,
                k.project_id,
                k.name,
                k.key_prefix,
                k.key_hash,
                k.permissions,
                k.rate_limit_max,
                k.status,
                k.created_at,
                k.last_used_at,
                k.revoked_at
              );
          }
        }
        for (const cfg of existingAdminConfig) {
          tempDb.db
            .prepare(`INSERT OR REPLACE INTO admin_config (key, value, updated_at) VALUES (?, ?, ?)`)
            .run(cfg.key, cfg.value, cfg.updated_at);
        }
        for (const s of existingSettings) {
          tempDb.db
            .prepare(`INSERT OR REPLACE INTO settings (key, value_json, updated_at) VALUES (?, ?, ?)`)
            .run(s.key, s.value_json, s.updated_at);
        }
        for (const log of existingAuditLogs) {
          tempDb.db
            .prepare(
              `INSERT OR IGNORE INTO audit_logs (id, actor, project_id, action, target_type, target_id, details, created_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
            )
            .run(
              log.id,
              log.actor,
              log.project_id,
              log.action,
              log.target_type,
              log.target_id,
              log.details,
              log.created_at
            );
        }
      });

      tempDb.updateSyncState({
        lastSyncedMessageId: highestMsgId,
        lastSyncAt: new Date().toISOString(),
        lastSyncMode: 'complete_rebuild',
        status: 'idle',
        processedMessages: sorted.length,
        malformedMessages: malformedErrors.length,
        failedMessages: errors.length - malformedErrors.length,
        lastError: errors.length > 0 ? errors[0] : null,
      });

      const integrity = tempDb.checkIntegrity();
      if (!integrity.ok) {
        throw new TeleStoreError('INTEGRITY_ERROR', `Temp database failed integrity check: ${integrity.result}`, 500);
      }

      tempDb.db.pragma('wal_checkpoint(TRUNCATE)');
      tempDb.close();

      // Close active DB, swap temp DB into place, and reopen
      this.db.pragma('wal_checkpoint(TRUNCATE)');
      this.db.close();
      for (const suffix of ['-wal', '-shm']) {
        if (fs.existsSync(resolvedTarget + suffix)) {
          fs.unlinkSync(resolvedTarget + suffix);
        }
        if (fs.existsSync(tempPath + suffix)) {
          fs.unlinkSync(tempPath + suffix);
        }
      }
      fs.renameSync(tempPath, resolvedTarget);
      this.db = new Database(resolvedTarget);
      this.configurePragmas();

      return {
        processedMessages: sorted.length,
        appliedEnvelopes,
        malformedCount: malformedErrors.length,
        errors,
        integrityOk: true,
      };
    } catch (err) {
      try {
        tempDb.close();
      } catch {
        // ignore close error
      }
      if (fs.existsSync(tempPath)) {
        fs.unlinkSync(tempPath);
      }
      throw err;
    }
  }
}
