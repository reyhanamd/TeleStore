import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { TelegramClient } from 'telegram';
import { StringSession } from 'telegram/sessions';
import { CustomFile } from 'telegram/client/uploads';
import { computeCheck } from 'telegram/Password';
import { Api } from 'telegram/tl';
import {
  TeleStoreConfig,
  TeleStoreError,
  TelegramChannelOption,
  TelegramStatus,
} from '@telestore/shared';
import {
  decryptSessionString,
  encryptSessionString,
  redactSensitiveText,
} from '@telestore/security';
import {
  AnyProtocolEnvelope,
  parseAndValidateProtocolMessage,
} from '@telestore/storage-protocol';

export interface ChannelRawMessage {
  telegramMessageId: number;
  rawText: string;
  hasDocument: boolean;
  date: string;
}

export interface ChannelHistoryPage {
  messages: ChannelRawMessage[];
  hasMore: boolean;
  nextOffsetId?: number;
}

export interface TelegramTransport {
  getStatus(): Promise<TelegramStatus>;
  connect(): Promise<void>;
  disconnect(): Promise<void>;
  verifyChannelAccess(): Promise<{ canRead: boolean; canWrite: boolean; channelTitle: string | null }>;
  sendProtocolMessage(envelope: AnyProtocolEnvelope): Promise<{ telegramMessageId: number }>;
  uploadDocument(options: {
    filename: string;
    buffer: Buffer;
    mimeType: string;
    captionEnvelope: AnyProtocolEnvelope;
  }): Promise<{ telegramMessageId: number }>;
  downloadDocument(telegramMessageId: number): Promise<Buffer>;
  fetchHistoryPage(options: {
    minId?: number;
    offsetId?: number;
    limit?: number;
  }): Promise<ChannelHistoryPage>;
}

const TELEGRAM_TEXT_MESSAGE_LIMIT = 3900;

export class GramJSTelegramTransport implements TelegramTransport {
  private config: TeleStoreConfig;
  private client: TelegramClient | null = null;
  private connected = false;
  private channelEntity: Api.TypeEntityLike | null = null;
  private channelTitle: string | null = null;
  private accountLabel: string | null = null;
  private canRead = false;
  private canWrite = false;
  private lastError: string | null = null;
  private lastSuccessfulOpAt: string | null = null;
  private lastSuccessfulSyncAt: string | null = null;

  constructor(config: TeleStoreConfig) {
    this.config = config;
  }

  public updateConfig(nextConfig: TeleStoreConfig): void {
    const credentialsChanged =
      this.config.TELEGRAM_API_ID !== nextConfig.TELEGRAM_API_ID ||
      this.config.TELEGRAM_API_HASH !== nextConfig.TELEGRAM_API_HASH ||
      this.config.TELEGRAM_SESSION_FILE !== nextConfig.TELEGRAM_SESSION_FILE;
    const channelChanged = this.config.TELEGRAM_CHANNEL_ID !== nextConfig.TELEGRAM_CHANNEL_ID;
    this.config = nextConfig;
    if (credentialsChanged) {
      void this.disconnect();
    }
    if (credentialsChanged || channelChanged) {
      this.channelEntity = null;
      this.channelTitle = null;
      this.canRead = false;
      this.canWrite = false;
      this.lastError = null;
    }
  }

  private getMissingRequirements(): string[] {
    const missing: string[] = [];
    if (!this.config.TELEGRAM_API_ID) missing.push('TELEGRAM_API_ID');
    if (!this.config.TELEGRAM_API_HASH) missing.push('TELEGRAM_API_HASH');
    if (!this.config.TELEGRAM_CHANNEL_ID) missing.push('TELEGRAM_CHANNEL_ID');
    if (!this.config.TELEGRAM_SESSION_ENCRYPTION_KEY) {
      missing.push('TELEGRAM_SESSION_ENCRYPTION_KEY');
    }
    if (!this.hasEncryptedSessionFile()) {
      missing.push('Encrypted MTProto session (authenticate on Telegram page or run `npm run telegram:login`)');
    }
    return missing;
  }

  private hasEncryptedSessionFile(): boolean {
    try {
      return fs.existsSync(path.resolve(this.config.TELEGRAM_SESSION_FILE));
    } catch {
      return false;
    }
  }

  private loadSessionString(): string {
    const sessionPath = path.resolve(this.config.TELEGRAM_SESSION_FILE);
    if (!fs.existsSync(sessionPath)) {
      throw new TeleStoreError(
        'TELEGRAM_NOT_CONFIGURED',
        'Telegram MTProto session not found. Run `npm run telegram:login` on the server to authenticate.',
        503,
        false
      );
    }
    if (!this.config.TELEGRAM_SESSION_ENCRYPTION_KEY) {
      throw new TeleStoreError(
        'TELEGRAM_NOT_CONFIGURED',
        'TELEGRAM_SESSION_ENCRYPTION_KEY is required to decrypt the stored Telegram session.',
        503,
        false
      );
    }
    const encrypted = fs.readFileSync(sessionPath, 'utf8');
    return decryptSessionString(encrypted, this.config.TELEGRAM_SESSION_ENCRYPTION_KEY);
  }

  public static saveEncryptedSession(
    sessionFile: string,
    sessionString: string,
    encryptionKey: string
  ): void {
    const resolved = path.resolve(sessionFile);
    fs.mkdirSync(path.dirname(resolved), { recursive: true });
    const encrypted = encryptSessionString(sessionString, encryptionKey);
    fs.writeFileSync(resolved, encrypted, { mode: 0o600 });
  }

  public markSyncSuccess(): void {
    this.lastSuccessfulSyncAt = new Date().toISOString();
  }

  public async getStatus(): Promise<TelegramStatus> {
    const missing = this.getMissingRequirements();
    const configured = missing.length === 0;
    return {
      configured,
      connected: this.connected,
      mode: configured ? 'gramjs' : 'unconfigured',
      accountLabel: this.accountLabel,
      channelId: this.config.TELEGRAM_CHANNEL_ID ?? null,
      channelTitle: this.channelTitle,
      canRead: this.canRead,
      canWrite: this.canWrite,
      hasEncryptedSession: this.hasEncryptedSessionFile(),
      lastSuccessfulSyncAt: this.lastSuccessfulSyncAt,
      lastSuccessfulOpAt: this.lastSuccessfulOpAt,
      lastError: this.lastError ? redactSensitiveText(this.lastError) : null,
      missingRequirements: missing,
    };
  }

  private ensureConfigured(): void {
    const missing = this.getMissingRequirements();
    if (missing.length > 0) {
      throw new TeleStoreError(
        'TELEGRAM_NOT_CONFIGURED',
        `Telegram MTProto storage is not configured. Missing: ${missing.join(', ')}`,
        503,
        false,
        { missingRequirements: missing }
      );
    }
  }

  public async connect(): Promise<void> {
    this.ensureConfigured();
    if (this.connected && this.client) {
      return;
    }

    try {
      const sessionStr = this.loadSessionString();
      const client = new TelegramClient(
        new StringSession(sessionStr),
        this.config.TELEGRAM_API_ID!,
        this.config.TELEGRAM_API_HASH!,
        { connectionRetries: 3 }
      );
      await client.connect();
      const authorized = await client.isUserAuthorized();
      if (!authorized) {
        await client.disconnect();
        this.connected = false;
        this.lastError = 'Telegram authorization expired. Re-run `npm run telegram:login`.';
        throw new TeleStoreError(
          'TELEGRAM_AUTH_EXPIRED',
          'Telegram session authorization expired. Re-authenticate via `npm run telegram:login`.',
          503,
          false
        );
      }

      const me = (await client.getMe()) as { username?: string; firstName?: string; id?: unknown } | null;
      this.accountLabel = me?.username ? `@${me.username}` : me?.firstName ?? 'Authorized Account';
      this.client = client;
      this.connected = true;
      this.lastError = null;
      await this.verifyChannelAccess();
    } catch (err) {
      this.connected = false;
      const msg = err instanceof Error ? redactSensitiveText(err.message) : 'Telegram connection error';
      this.lastError = msg;
      if (err instanceof TeleStoreError) throw err;
      throw new TeleStoreError('TELEGRAM_UNAVAILABLE', `Unable to connect to Telegram: ${msg}`, 503, true);
    }
  }

  public async disconnect(): Promise<void> {
    if (this.client) {
      try {
        await this.client.disconnect();
      } catch {
        // ignore disconnect cleanup error
      }
      this.client = null;
    }
    this.connected = false;
  }

  public async listChannels(): Promise<TelegramChannelOption[]> {
    if (!this.config.TELEGRAM_API_ID || !this.config.TELEGRAM_API_HASH) {
      throw new TeleStoreError(
        'TELEGRAM_NOT_CONFIGURED',
        'TELEGRAM_API_ID and TELEGRAM_API_HASH are required to list channels.',
        400,
        false
      );
    }

    const sessionStr = this.loadSessionString();
    let tempClient: TelegramClient | null = null;
    const activeClient =
      this.connected && this.client
        ? this.client
        : (tempClient = new TelegramClient(
            new StringSession(sessionStr),
            this.config.TELEGRAM_API_ID,
            this.config.TELEGRAM_API_HASH,
            { connectionRetries: 3 }
          ));

    try {
      if (tempClient) {
        await tempClient.connect();
        const authorized = await tempClient.isUserAuthorized();
        if (!authorized) {
          throw new TeleStoreError(
            'TELEGRAM_AUTH_EXPIRED',
            'Telegram authorization expired. Authenticate your account again.',
            503,
            false
          );
        }
      }

      const dialogs = await activeClient.getDialogs({ limit: 80 });
      const results: TelegramChannelOption[] = [];
      for (const dialog of dialogs) {
        if (!dialog.isChannel || dialog.id === undefined) continue;
        const entity = dialog.entity as { username?: string } | undefined;
        results.push({
          id: dialog.id.toString(),
          title: dialog.title || 'Untitled Channel',
          username: entity?.username ?? null,
        });
      }
      return results;
    } catch (err) {
      if (err instanceof TeleStoreError) throw err;
      const msg = err instanceof Error ? redactSensitiveText(err.message) : 'Unable to list channels';
      throw new TeleStoreError('TELEGRAM_UNAVAILABLE', `Unable to list Telegram channels: ${msg}`, 503, true);
    } finally {
      if (tempClient) {
        try {
          await tempClient.disconnect();
        } catch {
          // ignore cleanup failure
        }
      }
    }
  }

  public async verifyChannelAccess(): Promise<{ canRead: boolean; canWrite: boolean; channelTitle: string | null }> {
    await this.connect();
    const client = this.client!;
    const rawChannel = this.config.TELEGRAM_CHANNEL_ID!;
    const channelRef = /^-?\d+$/.test(rawChannel) ? Number(rawChannel) : rawChannel;

    try {
      const entity = await client.getEntity(channelRef);
      this.channelEntity = entity;
      const title = (entity as { title?: string }).title ?? rawChannel;
      this.channelTitle = title;

      await client.getMessages(entity, { limit: 1 });
      this.canRead = true;

      // Determine write capability from channel admin/creator status if available
      const chat = entity as { creator?: boolean; adminRights?: { postMessages?: boolean }; defaultBannedRights?: { sendMessages?: boolean } };
      this.canWrite = Boolean(chat.creator || chat.adminRights?.postMessages || !chat.defaultBannedRights?.sendMessages);
      return { canRead: this.canRead, canWrite: this.canWrite, channelTitle: this.channelTitle };
    } catch (err) {
      this.canRead = false;
      this.canWrite = false;
      const msg = err instanceof Error ? redactSensitiveText(err.message) : 'Channel verification failed';
      this.lastError = msg;
      throw new TeleStoreError(
        'TELEGRAM_UNAVAILABLE',
        `Cannot access configured Telegram storage channel: ${msg}`,
        503,
        true
      );
    }
  }

  private mapTelegramError(err: unknown): TeleStoreError {
    if (err instanceof TeleStoreError) return err;
    const rawMsg = err instanceof Error ? err.message : 'Unknown Telegram error';
    const msg = redactSensitiveText(rawMsg);
    this.lastError = msg;
    if (rawMsg.includes('AUTH_KEY_UNREGISTERED') || rawMsg.includes('SESSION_REVOKED')) {
      this.connected = false;
      return new TeleStoreError(
        'TELEGRAM_AUTH_EXPIRED',
        'Telegram session expired or revoked. Re-run `npm run telegram:login`.',
        503,
        false
      );
    }
    return new TeleStoreError('TELEGRAM_UNAVAILABLE', `Telegram operation failed: ${msg}`, 503, true);
  }

  public async sendProtocolMessage(envelope: AnyProtocolEnvelope): Promise<{ telegramMessageId: number }> {
    await this.connect();
    const client = this.client!;
    const entity = this.channelEntity ?? this.config.TELEGRAM_CHANNEL_ID!;
    const serialized = JSON.stringify(envelope);

    try {
      let sent: Api.Message;
      if (Buffer.byteLength(serialized, 'utf8') <= TELEGRAM_TEXT_MESSAGE_LIMIT) {
        sent = (await client.sendMessage(entity, { message: serialized })) as Api.Message;
      } else {
        const buf = Buffer.from(serialized, 'utf8');
        const file = new CustomFile(`${envelope.type}.telestore.json`, buf.length, '', buf);
        sent = (await client.sendFile(entity, {
          file,
          caption: JSON.stringify({
            protocol: envelope.protocol,
            type: envelope.type,
            envelope_attachment: true,
          }),
          forceDocument: true,
        })) as Api.Message;
      }
      this.lastSuccessfulOpAt = new Date().toISOString();
      this.lastError = null;
      return { telegramMessageId: sent.id };
    } catch (err) {
      throw this.mapTelegramError(err);
    }
  }

  public async uploadDocument(options: {
    filename: string;
    buffer: Buffer;
    mimeType: string;
    captionEnvelope: AnyProtocolEnvelope;
  }): Promise<{ telegramMessageId: number }> {
    await this.connect();
    const client = this.client!;
    const entity = this.channelEntity ?? this.config.TELEGRAM_CHANNEL_ID!;

    try {
      const file = new CustomFile(options.filename, options.buffer.length, '', options.buffer);
      const sent = (await client.sendFile(entity, {
        file,
        caption: JSON.stringify(options.captionEnvelope),
        forceDocument: true,
      })) as Api.Message;
      this.lastSuccessfulOpAt = new Date().toISOString();
      this.lastError = null;
      return { telegramMessageId: sent.id };
    } catch (err) {
      throw this.mapTelegramError(err);
    }
  }

  public async downloadDocument(telegramMessageId: number): Promise<Buffer> {
    await this.connect();
    const client = this.client!;
    const entity = this.channelEntity ?? this.config.TELEGRAM_CHANNEL_ID!;

    try {
      const messages = await client.getMessages(entity, { ids: [telegramMessageId] });
      const msg = messages[0];
      if (!msg || !msg.media) {
        throw new TeleStoreError(
          'INTEGRITY_ERROR',
          `Telegram message ${telegramMessageId} or its document attachment was not found`,
          404,
          false
        );
      }
      const downloaded = await client.downloadMedia(msg, {});
      if (!downloaded) {
        throw new TeleStoreError(
          'INTEGRITY_ERROR',
          `Failed to download media bytes from Telegram message ${telegramMessageId}`,
          500,
          true
        );
      }
      this.lastSuccessfulOpAt = new Date().toISOString();
      return Buffer.isBuffer(downloaded) ? downloaded : Buffer.from(downloaded);
    } catch (err) {
      throw this.mapTelegramError(err);
    }
  }

  public async fetchHistoryPage(options: {
    minId?: number;
    offsetId?: number;
    limit?: number;
  }): Promise<ChannelHistoryPage> {
    await this.connect();
    const client = this.client!;
    const entity = this.channelEntity ?? this.config.TELEGRAM_CHANNEL_ID!;
    const limit = Math.min(Math.max(options.limit ?? 50, 1), 100);

    try {
      const rawMessages = await client.getMessages(entity, {
        limit,
        minId: options.minId ?? 0,
        offsetId: options.offsetId ?? 0,
      });

      const results: ChannelRawMessage[] = [];
      for (const msg of rawMessages) {
        if (!msg || typeof msg.id !== 'number') continue;
        let text = msg.message ?? '';
        const hasDocument = Boolean(msg.media);

        if (hasDocument && text.includes('"envelope_attachment":true')) {
          const downloaded = await client.downloadMedia(msg, {});
          if (downloaded) {
            text = Buffer.isBuffer(downloaded) ? downloaded.toString('utf8') : String(downloaded);
          }
        }

        results.push({
          telegramMessageId: msg.id,
          rawText: text,
          hasDocument,
          date: msg.date ? new Date(msg.date * 1000).toISOString() : new Date().toISOString(),
        });
      }

      const lowestId = results.length > 0 ? Math.min(...results.map((r) => r.telegramMessageId)) : undefined;
      this.lastSuccessfulSyncAt = new Date().toISOString();
      return {
        messages: results,
        hasMore: rawMessages.length === limit,
        nextOffsetId: lowestId,
      };
    } catch (err) {
      throw this.mapTelegramError(err);
    }
  }
}

interface StoredMemoryMsg {
  id: number;
  rawText: string;
  documentBuffer?: Buffer;
  date: string;
}

/**
 * Deterministic in-memory MTProto channel simulator strictly for automated Vitest suites.
 * Supports disconnection injection, corruption injection, and bounded history pagination.
 */
export class InMemoryTelegramTransport implements TelegramTransport {
  private nextId = 1;
  private messages: StoredMemoryMsg[] = [];
  public connected = true;
  public simulateUnavailable = false;
  public simulateAuthExpired = false;
  public channelTitle = 'TeleStore Test Channel';
  public lastSuccessfulOpAt: string | null = null;
  public lastSuccessfulSyncAt: string | null = null;
  public lastError: string | null = null;

  public async getStatus(): Promise<TelegramStatus> {
    return {
      configured: true,
      connected: this.connected && !this.simulateUnavailable && !this.simulateAuthExpired,
      mode: 'memory',
      accountLabel: 'Test Transport',
      channelId: 'test_channel',
      channelTitle: this.channelTitle,
      canRead: !this.simulateUnavailable && !this.simulateAuthExpired,
      canWrite: !this.simulateUnavailable && !this.simulateAuthExpired,
      hasEncryptedSession: true,
      lastSuccessfulSyncAt: this.lastSuccessfulSyncAt,
      lastSuccessfulOpAt: this.lastSuccessfulOpAt,
      lastError: this.lastError,
      missingRequirements: [],
    };
  }

  private assertAvailable(): void {
    if (this.simulateAuthExpired) {
      this.lastError = 'Session expired';
      throw new TeleStoreError('TELEGRAM_AUTH_EXPIRED', 'Simulated Telegram auth expired', 503, false);
    }
    if (this.simulateUnavailable || !this.connected) {
      this.lastError = 'Telegram unavailable';
      throw new TeleStoreError('TELEGRAM_UNAVAILABLE', 'Simulated Telegram connection unavailable', 503, true);
    }
  }

  public async connect(): Promise<void> {
    this.assertAvailable();
    this.connected = true;
  }

  public async disconnect(): Promise<void> {
    this.connected = false;
  }

  public async verifyChannelAccess(): Promise<{ canRead: boolean; canWrite: boolean; channelTitle: string | null }> {
    this.assertAvailable();
    return { canRead: true, canWrite: true, channelTitle: this.channelTitle };
  }

  public async sendProtocolMessage(envelope: AnyProtocolEnvelope): Promise<{ telegramMessageId: number }> {
    this.assertAvailable();
    const id = this.nextId++;
    this.messages.push({
      id,
      rawText: JSON.stringify(envelope),
      date: new Date().toISOString(),
    });
    this.lastSuccessfulOpAt = new Date().toISOString();
    return { telegramMessageId: id };
  }

  public async uploadDocument(options: {
    filename: string;
    buffer: Buffer;
    mimeType: string;
    captionEnvelope: AnyProtocolEnvelope;
  }): Promise<{ telegramMessageId: number }> {
    this.assertAvailable();
    const id = this.nextId++;
    this.messages.push({
      id,
      rawText: JSON.stringify(options.captionEnvelope),
      documentBuffer: Buffer.from(options.buffer),
      date: new Date().toISOString(),
    });
    this.lastSuccessfulOpAt = new Date().toISOString();
    return { telegramMessageId: id };
  }

  public async downloadDocument(telegramMessageId: number): Promise<Buffer> {
    this.assertAvailable();
    const found = this.messages.find((m) => m.id === telegramMessageId);
    if (!found || !found.documentBuffer) {
      throw new TeleStoreError(
        'INTEGRITY_ERROR',
        `Document for Telegram message ${telegramMessageId} not found`,
        404,
        false
      );
    }
    return Buffer.from(found.documentBuffer);
  }

  public async fetchHistoryPage(options: {
    minId?: number;
    offsetId?: number;
    limit?: number;
  }): Promise<ChannelHistoryPage> {
    this.assertAvailable();
    const limit = Math.min(Math.max(options.limit ?? 50, 1), 100);
    // Match Telegram's newest-first ordering
    let filtered = [...this.messages].sort((a, b) => b.id - a.id);
    if (options.minId && options.minId > 0) {
      filtered = filtered.filter((m) => m.id > options.minId!);
    }
    if (options.offsetId && options.offsetId > 0) {
      filtered = filtered.filter((m) => m.id < options.offsetId!);
    }
    const page = filtered.slice(0, limit);
    const lowestId = page.length > 0 ? page[page.length - 1].id : undefined;
    this.lastSuccessfulSyncAt = new Date().toISOString();
    return {
      messages: page.map((m) => ({
        telegramMessageId: m.id,
        rawText: m.rawText,
        hasDocument: Boolean(m.documentBuffer),
        date: m.date,
      })),
      hasMore: filtered.length > limit,
      nextOffsetId: lowestId,
    };
  }

  // Test helper methods for injecting corrupted messages or missing parts
  public injectRawMessage(rawText: string, documentBuffer?: Buffer): number {
    const id = this.nextId++;
    this.messages.push({
      id,
      rawText,
      documentBuffer,
      date: new Date().toISOString(),
    });
    return id;
  }

  public corruptDocument(telegramMessageId: number, corruptedBuffer: Buffer): void {
    const msg = this.messages.find((m) => m.id === telegramMessageId);
    if (msg) {
      msg.documentBuffer = corruptedBuffer;
    }
  }

  public deleteRawMessage(telegramMessageId: number): void {
    this.messages = this.messages.filter((m) => m.id !== telegramMessageId);
  }

  public getRawMessagesCount(): number {
    return this.messages.length;
  }
}

export async function collectAllChannelMessages(
  transport: TelegramTransport,
  minId = 0,
  pageSize = 50
): Promise<{
  envelopes: Array<{ telegramMessageId: number; envelope: AnyProtocolEnvelope }>;
  malformedErrors: string[];
  highestMessageId: number;
  rawCount: number;
}> {
  const allRaw: ChannelRawMessage[] = [];
  let offsetId: number | undefined = undefined;
  let safetyCounter = 0;

  while (safetyCounter < 1000) {
    safetyCounter += 1;
    const page = await transport.fetchHistoryPage({ minId, offsetId, limit: pageSize });
    allRaw.push(...page.messages);
    if (!page.hasMore || !page.nextOffsetId) {
      break;
    }
    offsetId = page.nextOffsetId;
  }

  allRaw.sort((a, b) => a.telegramMessageId - b.telegramMessageId);
  const envelopes: Array<{ telegramMessageId: number; envelope: AnyProtocolEnvelope }> = [];
  const malformedErrors: string[] = [];
  let highestMessageId = minId;

  for (const raw of allRaw) {
    if (raw.telegramMessageId > highestMessageId) {
      highestMessageId = raw.telegramMessageId;
    }
    const parsed = parseAndValidateProtocolMessage(raw.rawText);
    if (parsed.valid) {
      envelopes.push({
        telegramMessageId: raw.telegramMessageId,
        envelope: parsed.envelope,
      });
    } else if (parsed.isTeleStoreCandidate) {
      malformedErrors.push(`Telegram message #${raw.telegramMessageId}: ${parsed.error}`);
    }
  }

  return {
    envelopes,
    malformedErrors,
    highestMessageId,
    rawCount: allRaw.length,
  };
}

interface PendingTelegramAuth {
  id: string;
  client: TelegramClient;
  apiId: number;
  apiHash: string;
  phoneNumber: string;
  phoneCodeHash: string;
  step: 'code_required' | 'password_required';
  createdAt: number;
}

const AUTH_SESSION_TTL_MS = 10 * 60 * 1000;

declare global {
  var __teleStorePendingTelegramAuth: Map<string, PendingTelegramAuth> | undefined;
}

function getPendingAuthMap(): Map<string, PendingTelegramAuth> {
  if (!globalThis.__teleStorePendingTelegramAuth) {
    globalThis.__teleStorePendingTelegramAuth = new Map();
  }
  return globalThis.__teleStorePendingTelegramAuth;
}

async function cleanupPendingAuth(entry: PendingTelegramAuth, map: Map<string, PendingTelegramAuth>): Promise<void> {
  map.delete(entry.id);
  try {
    await entry.client.disconnect();
  } catch {
    // ignore disconnect cleanup failure
  }
}

async function pruneExpiredPendingAuth(): Promise<void> {
  const map = getPendingAuthMap();
  const now = Date.now();
  for (const entry of map.values()) {
    if (now - entry.createdAt > AUTH_SESSION_TTL_MS) {
      await cleanupPendingAuth(entry, map);
    }
  }
}

function formatGramJsAuthError(err: unknown, fallback: string): string {
  const raw = err instanceof Error ? err.message : fallback;
  const msg = redactSensitiveText(raw);
  if (msg.includes('PHONE_NUMBER_INVALID')) {
    return 'Invalid phone number format. Include your country code (for example +15551234567).';
  }
  if (msg.includes('PHONE_CODE_INVALID')) {
    return 'Invalid verification code. Double-check the code sent to your Telegram app.';
  }
  if (msg.includes('PHONE_CODE_EXPIRED')) {
    return 'Verification code expired. Request a new code and try again.';
  }
  if (msg.includes('PASSWORD_HASH_INVALID')) {
    return 'Incorrect 2FA password.';
  }
  if (msg.includes('API_ID_INVALID')) {
    return 'Invalid TELEGRAM_API_ID or TELEGRAM_API_HASH from my.telegram.org.';
  }
  return msg;
}

export class TelegramWebAuthManager {
  public static async startPhoneLogin(options: {
    apiId: number;
    apiHash: string;
    phoneNumber: string;
  }): Promise<{ authSessionId: string; step: 'code_required'; isCodeViaApp: boolean }> {
    await pruneExpiredPendingAuth();
    const phone = options.phoneNumber.trim();
    if (!phone || phone.length < 6) {
      throw new TeleStoreError('VALIDATION_ERROR', 'Valid phone number with country code is required.', 400, false);
    }

    const client = new TelegramClient(new StringSession(''), options.apiId, options.apiHash, {
      connectionRetries: 3,
    });

    try {
      await client.connect();
      const sent = await client.sendCode(
        { apiId: options.apiId, apiHash: options.apiHash },
        phone
      );

      const authSessionId = `tgauth_${crypto.randomBytes(16).toString('hex')}`;
      getPendingAuthMap().set(authSessionId, {
        id: authSessionId,
        client,
        apiId: options.apiId,
        apiHash: options.apiHash,
        phoneNumber: phone,
        phoneCodeHash: sent.phoneCodeHash,
        step: 'code_required',
        createdAt: Date.now(),
      });

      return {
        authSessionId,
        step: 'code_required',
        isCodeViaApp: sent.isCodeViaApp,
      };
    } catch (err) {
      try {
        await client.disconnect();
      } catch {
        // ignore cleanup error
      }
      throw new TeleStoreError(
        'VALIDATION_ERROR',
        formatGramJsAuthError(err, 'Failed to send Telegram login code'),
        400,
        false
      );
    }
  }

  public static async submitPhoneCode(options: {
    authSessionId: string;
    phoneCode: string;
  }): Promise<
    | { step: 'authenticated'; sessionString: string }
    | { step: 'password_required'; authSessionId: string; passwordHint: string | null }
  > {
    await pruneExpiredPendingAuth();
    const map = getPendingAuthMap();
    const entry = map.get(options.authSessionId);
    if (!entry) {
      throw new TeleStoreError(
        'BAD_REQUEST',
        'Login session expired or not found. Request a new Telegram login code.',
        400,
        false
      );
    }

    const code = options.phoneCode.trim();
    if (!code) {
      throw new TeleStoreError('VALIDATION_ERROR', 'Telegram verification code is required.', 400, false);
    }

    try {
      const result = await entry.client.invoke(
        new Api.auth.SignIn({
          phoneNumber: entry.phoneNumber,
          phoneCodeHash: entry.phoneCodeHash,
          phoneCode: code,
        })
      );

      if (result instanceof Api.auth.AuthorizationSignUpRequired) {
        await cleanupPendingAuth(entry, map);
        throw new TeleStoreError(
          'BAD_REQUEST',
          'This phone number is not registered on Telegram. Please register in the official Telegram app first.',
          400,
          false
        );
      }

      const sessionString = String(entry.client.session.save());
      await cleanupPendingAuth(entry, map);
      return { step: 'authenticated', sessionString };
    } catch (err) {
      if (err instanceof TeleStoreError) throw err;
      const msg = err instanceof Error ? err.message : '';
      if (msg.includes('SESSION_PASSWORD_NEEDED')) {
        const pwdInfo = await entry.client.invoke(new Api.account.GetPassword());
        entry.step = 'password_required';
        return {
          step: 'password_required',
          authSessionId: entry.id,
          passwordHint: pwdInfo.hint ?? null,
        };
      }
      if (msg.includes('PHONE_CODE_EXPIRED')) {
        await cleanupPendingAuth(entry, map);
      }
      throw new TeleStoreError(
        'VALIDATION_ERROR',
        formatGramJsAuthError(err, 'Failed to verify Telegram code'),
        400,
        false
      );
    }
  }

  public static async submitTwoFactorPassword(options: {
    authSessionId: string;
    password: string;
  }): Promise<{ step: 'authenticated'; sessionString: string }> {
    await pruneExpiredPendingAuth();
    const map = getPendingAuthMap();
    const entry = map.get(options.authSessionId);
    if (!entry) {
      throw new TeleStoreError(
        'BAD_REQUEST',
        'Login session expired or not found. Request a new Telegram login code.',
        400,
        false
      );
    }
    if (!options.password) {
      throw new TeleStoreError('VALIDATION_ERROR', '2FA password is required.', 400, false);
    }

    try {
      const passwordSrp = await entry.client.invoke(new Api.account.GetPassword());
      const passwordCheck = await computeCheck(passwordSrp, options.password);
      await entry.client.invoke(
        new Api.auth.CheckPassword({
          password: passwordCheck,
        })
      );
      const sessionString = String(entry.client.session.save());
      await cleanupPendingAuth(entry, map);
      return { step: 'authenticated', sessionString };
    } catch (err) {
      throw new TeleStoreError(
        'VALIDATION_ERROR',
        formatGramJsAuthError(err, '2FA verification failed'),
        400,
        false
      );
    }
  }

  public static async cancelLogin(authSessionId: string): Promise<void> {
    const map = getPendingAuthMap();
    const entry = map.get(authSessionId);
    if (entry) {
      await cleanupPendingAuth(entry, map);
    }
  }
}
