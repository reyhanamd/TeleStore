import {
  ApiEnvelope,
  Collection,
  FileEntry,
  FilePart,
  RecordItem,
  RecordVersion,
} from '@telestore/shared';

export interface TeleStoreClientConfig {
  baseUrl: string;
  apiKey: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

export class TeleStoreClientError extends Error {
  public readonly code: string;
  public readonly status: number;
  public readonly retryable: boolean;
  public readonly requestId?: string;

  constructor(message: string, code: string, status: number, retryable: boolean, requestId?: string) {
    super(message);
    this.name = 'TeleStoreClientError';
    this.code = code;
    this.status = status;
    this.retryable = retryable;
    this.requestId = requestId;
  }
}

export interface ListRecordsOptions {
  limit?: number;
  offset?: number;
  search?: string;
  sortBy?: 'created_at' | 'updated_at' | 'id';
  sortOrder?: 'asc' | 'desc';
}

export interface InsertRecordOptions {
  recordId?: string;
  idempotencyKey?: string;
  encrypt?: boolean;
  encryptionKey?: string;
}

export interface UpdateRecordOptions {
  expectedVersion?: number;
  idempotencyKey?: string;
  encrypt?: boolean;
  encryptionKey?: string;
}

export class TeleStoreCollectionClient {
  constructor(
    private readonly client: TeleStoreClient,
    private readonly collectionName: string
  ) {}

  public async insert(
    data: Record<string, unknown>,
    options?: InsertRecordOptions
  ): Promise<RecordItem> {
    const res = await this.client.request<{ record: RecordItem; operationId: string }>(
      'POST',
      '/v1/records',
      {
        body: {
          collection: this.collectionName,
          recordId: options?.recordId,
          data,
          encrypt: options?.encrypt,
          encryptionKey: options?.encryptionKey,
        },
        idempotencyKey: options?.idempotencyKey,
      }
    );
    return res.record;
  }

  public async get(recordId: string, encryptionKey?: string): Promise<RecordItem> {
    const headers: Record<string, string> = {};
    if (encryptionKey) {
      headers['X-TeleStore-Encryption-Key'] = encryptionKey;
    }
    return this.client.request<RecordItem>('GET', `/v1/records/${encodeURIComponent(recordId)}`, {
      headers,
    });
  }

  public async update(
    recordId: string,
    data: Record<string, unknown>,
    options?: UpdateRecordOptions
  ): Promise<RecordItem> {
    const res = await this.client.request<{ record: RecordItem; operationId: string }>(
      'PATCH',
      `/v1/records/${encodeURIComponent(recordId)}`,
      {
        body: {
          data,
          expectedVersion: options?.expectedVersion,
          encrypt: options?.encrypt,
          encryptionKey: options?.encryptionKey,
        },
        idempotencyKey: options?.idempotencyKey,
      }
    );
    return res.record;
  }

  public async delete(recordId: string): Promise<void> {
    await this.client.request('DELETE', `/v1/records/${encodeURIComponent(recordId)}`);
  }

  public async list(
    options?: ListRecordsOptions
  ): Promise<{ items: RecordItem[]; total: number; limit: number; offset: number }> {
    const params = new URLSearchParams();
    if (options?.limit !== undefined) params.set('limit', String(options.limit));
    if (options?.offset !== undefined) params.set('offset', String(options.offset));
    if (options?.search) params.set('search', options.search);
    if (options?.sortBy) params.set('sortBy', options.sortBy);
    if (options?.sortOrder) params.set('sortOrder', options.sortOrder);
    const qs = params.toString();
    return this.client.request(
      'GET',
      `/v1/collections/${encodeURIComponent(this.collectionName)}/records${qs ? `?${qs}` : ''}`
    );
  }

  public async versions(recordId: string): Promise<RecordVersion[]> {
    return this.client.request<RecordVersion[]>(
      'GET',
      `/v1/records/${encodeURIComponent(recordId)}/versions`
    );
  }

  public async getVersion(recordId: string, version: number): Promise<RecordVersion> {
    return this.client.request<RecordVersion>(
      'GET',
      `/v1/records/${encodeURIComponent(recordId)}/versions/${version}`
    );
  }

  public async restoreVersion(recordId: string, version: number): Promise<RecordItem> {
    const res = await this.client.request<{ record: RecordItem }>(
      'POST',
      `/v1/records/${encodeURIComponent(recordId)}/versions/${version}`
    );
    return res.record;
  }
}

export class TeleStoreClient {
  private readonly baseUrl: string;
  private readonly apiKey: string;
  private readonly timeoutMs: number;
  private readonly fetchFn: typeof fetch;

  constructor(config: TeleStoreClientConfig) {
    if (!config.apiKey) {
      throw new Error('TeleStoreClient requires a project apiKey');
    }
    this.baseUrl = config.baseUrl.replace(/\/+$/, '');
    this.apiKey = config.apiKey;
    this.timeoutMs = config.timeoutMs ?? 30000;
    this.fetchFn = config.fetchImpl ?? globalThis.fetch.bind(globalThis);
  }

  public collection(name: string): TeleStoreCollectionClient {
    return new TeleStoreCollectionClient(this, name);
  }

  public async listCollections(): Promise<Collection[]> {
    return this.request<Collection[]>('GET', '/v1/collections');
  }

  public async createCollection(name: string, description = ''): Promise<Collection> {
    return this.request<Collection>('POST', '/v1/collections', { body: { name, description } });
  }

  public async deleteCollection(name: string): Promise<void> {
    await this.request('DELETE', `/v1/collections/${encodeURIComponent(name)}`);
  }

  public files = {
    upload: async (input: {
      filename: string;
      content: Uint8Array | Buffer | string;
      mimeType?: string;
      idempotencyKey?: string;
      encrypt?: boolean;
      encryptionKey?: string;
    }): Promise<FileEntry> => {
      const buf =
        typeof input.content === 'string'
          ? Buffer.from(input.content, 'utf8')
          : Buffer.from(input.content);
      const res = await this.request<{ file: FileEntry }>('POST', '/v1/files', {
        body: {
          filename: input.filename,
          mimeType: input.mimeType ?? 'application/octet-stream',
          contentBase64: buf.toString('base64'),
          encrypt: input.encrypt,
          encryptionKey: input.encryptionKey,
        },
        idempotencyKey: input.idempotencyKey,
      });
      return res.file;
    },
    list: async (options?: { limit?: number; offset?: number; search?: string }) => {
      const params = new URLSearchParams();
      if (options?.limit) params.set('limit', String(options.limit));
      if (options?.offset) params.set('offset', String(options.offset));
      if (options?.search) params.set('search', options.search);
      const qs = params.toString();
      return this.request<{ items: FileEntry[]; total: number }>(
        'GET',
        `/v1/files${qs ? `?${qs}` : ''}`
      );
    },
    metadata: async (fileId: string): Promise<{ file: FileEntry; parts: FilePart[] }> => {
      return this.request('GET', `/v1/files/${encodeURIComponent(fileId)}`);
    },
    download: async (fileId: string, encryptionKey?: string): Promise<Uint8Array> => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), this.timeoutMs);
      try {
        const headers: Record<string, string> = {
          Authorization: `Bearer ${this.apiKey}`,
        };
        if (encryptionKey) headers['X-TeleStore-Encryption-Key'] = encryptionKey;
        const resp = await this.fetchFn(
          `${this.baseUrl}/v1/files/${encodeURIComponent(fileId)}/content`,
          { method: 'GET', headers, signal: controller.signal }
        );
        if (!resp.ok) {
          const parsed = (await resp.json().catch(() => null)) as ApiEnvelope<unknown> | null;
          throw new TeleStoreClientError(
            parsed?.error?.message ?? `Download failed with HTTP ${resp.status}`,
            parsed?.error?.code ?? 'INTERNAL_ERROR',
            resp.status,
            Boolean(parsed?.error?.retryable),
            parsed?.request_id
          );
        }
        return new Uint8Array(await resp.arrayBuffer());
      } finally {
        clearTimeout(timer);
      }
    },
    delete: async (fileId: string): Promise<void> => {
      await this.request('DELETE', `/v1/files/${encodeURIComponent(fileId)}`);
    },
  };

  public async request<T>(
    method: string,
    path: string,
    options?: {
      body?: unknown;
      headers?: Record<string, string>;
      idempotencyKey?: string;
    }
  ): Promise<T> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      const headers: Record<string, string> = {
        Authorization: `Bearer ${this.apiKey}`,
        ...options?.headers,
      };
      if (options?.idempotencyKey) {
        headers['Idempotency-Key'] = options.idempotencyKey;
      }
      if (options?.body !== undefined) {
        headers['Content-Type'] = 'application/json';
      }

      const resp = await this.fetchFn(`${this.baseUrl}${path}`, {
        method,
        headers,
        body: options?.body !== undefined ? JSON.stringify(options.body) : undefined,
        signal: controller.signal,
      });

      const envelope = (await resp.json()) as ApiEnvelope<T>;
      if (!resp.ok || !envelope.success) {
        throw new TeleStoreClientError(
          envelope.error?.message ?? `Request failed (${resp.status})`,
          envelope.error?.code ?? 'INTERNAL_ERROR',
          resp.status,
          Boolean(envelope.error?.retryable),
          envelope.request_id
        );
      }
      return envelope.data as T;
    } finally {
      clearTimeout(timer);
    }
  }
}

export function createTeleStore(config: TeleStoreClientConfig): TeleStoreClient {
  return new TeleStoreClient(config);
}
