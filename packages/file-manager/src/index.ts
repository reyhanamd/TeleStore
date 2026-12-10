import {
  FileEntry,
  FilePart,
  OperationalSettings,
  TeleStoreError,
} from '@telestore/shared';
import {
  decryptBuffer,
  encryptBuffer,
  generateId,
  sha256Hex,
} from '@telestore/security';
import {
  buildEventEnvelope,
  buildFileManifestEnvelope,
  buildFilePartEnvelope,
  buildTombstoneEnvelope,
} from '@telestore/storage-protocol';
import { DatabaseIndex } from '@telestore/database-index';
import { TelegramTransport } from '@telestore/telegram-adapter';

export interface UploadFileInput {
  projectId: string;
  filename: string;
  mimeType: string;
  buffer: Buffer;
  idempotencyKey?: string;
  encrypt?: boolean;
  encryptionKey?: string;
  existingFileId?: string;
  existingOperationId?: string;
}

export class FileStorageEngine {
  constructor(
    private readonly index: DatabaseIndex,
    private readonly transport: TelegramTransport,
    private readonly getSettings: () => OperationalSettings
  ) {}

  private async runWithConcurrency<T>(
    items: T[],
    concurrency: number,
    worker: (item: T) => Promise<void>
  ): Promise<void> {
    const queue = [...items];
    const runners = Array.from({ length: Math.min(concurrency, Math.max(items.length, 1)) }, async () => {
      while (queue.length > 0) {
        const next = queue.shift();
        if (next !== undefined) {
          await worker(next);
        }
      }
    });
    await Promise.all(runners);
  }

  public async uploadFile(input: UploadFileInput): Promise<{ file: FileEntry; operationId: string }> {
    const settings = this.getSettings();
    const project = this.index.getProject(input.projectId);
    if (!project || project.status !== 'active') {
      throw new TeleStoreError('NOT_FOUND', `Active project ${input.projectId} not found`, 404, false);
    }

    if (input.buffer.length > settings.maxUploadBytes) {
      throw new TeleStoreError(
        'PAYLOAD_TOO_LARGE',
        `File size ${input.buffer.length} bytes exceeds configured MAX_UPLOAD_BYTES (${settings.maxUploadBytes})`,
        413,
        false
      );
    }

    if (
      settings.allowedMimeTypes.length > 0 &&
      !settings.allowedMimeTypes.includes('*/*') &&
      !settings.allowedMimeTypes.includes(input.mimeType)
    ) {
      throw new TeleStoreError(
        'VALIDATION_ERROR',
        `MIME type ${input.mimeType} is not allowed by current settings`,
        400,
        false
      );
    }

    if (input.idempotencyKey && !input.existingOperationId) {
      const existingOp = this.index.findOperationByIdempotency(input.projectId, input.idempotencyKey);
      if (existingOp && existingOp.status === 'completed' && existingOp.resultJson) {
        const parsed = JSON.parse(existingOp.resultJson) as { fileId: string };
        const existingFile = this.index.getFile(input.projectId, parsed.fileId);
        if (existingFile) {
          return { file: existingFile, operationId: existingOp.id };
        }
      }
    }

    const encrypt = Boolean(input.encrypt);
    if (encrypt && !input.encryptionKey) {
      throw new TeleStoreError(
        'VALIDATION_ERROR',
        'An encryption key is required when encrypt=true',
        400,
        false
      );
    }

    const bytesToStore = encrypt
      ? encryptBuffer(input.buffer, input.encryptionKey!)
      : input.buffer;

    const wholeFileSha256 = sha256Hex(bytesToStore);
    const chunkSize = Math.max(1024, settings.fileChunkBytes);
    const totalParts = Math.max(1, Math.ceil(bytesToStore.length / chunkSize));
    const fileId = input.existingFileId ?? generateId('file');
    const operationId = input.existingOperationId ?? generateId('op');
    const now = new Date().toISOString();

    if (!input.existingOperationId) {
      this.index.createOperation({
        id: operationId,
        idempotencyKey: input.idempotencyKey ?? null,
        projectId: input.projectId,
        operationType: 'file.upload',
        status: 'uploading',
        retryCount: 0,
        retryable: true,
        payloadJson: JSON.stringify({
          fileId,
          filename: input.filename,
          mimeType: input.mimeType,
          totalBytes: bytesToStore.length,
          sha256: wholeFileSha256,
          encrypted: encrypt,
        }),
        resultJson: null,
        telegramMessageId: null,
        errorCode: null,
        errorMessage: null,
        createdAt: now,
        updatedAt: now,
      });

      this.index.upsertFile({
        id: fileId,
        projectId: input.projectId,
        filename: input.filename,
        mimeType: input.mimeType,
        totalBytes: bytesToStore.length,
        sha256: wholeFileSha256,
        encrypted: encrypt,
        partCount: totalParts,
        status: 'uploading',
        manifestMessageId: null,
        createdAt: now,
        updatedAt: now,
        deletedAt: null,
      });
    } else {
      this.index.updateOperation(operationId, { status: 'uploading', errorCode: null, errorMessage: null });
    }

    const existingParts = new Map<number, FilePart>();
    for (const ep of this.index.listFileParts(fileId)) {
      existingParts.set(ep.partNumber, ep);
    }

    interface ChunkTask {
      partNumber: number;
      chunk: Buffer;
      partSha256: string;
    }

    const tasks: ChunkTask[] = [];
    for (let i = 0; i < totalParts; i += 1) {
      const start = i * chunkSize;
      const end = Math.min(start + chunkSize, bytesToStore.length);
      const chunk = bytesToStore.subarray(start, end);
      const partSha256 = sha256Hex(chunk);
      const partNumber = i + 1;

      const existing = existingParts.get(partNumber);
      if (
        existing &&
        existing.status === 'verified' &&
        existing.telegramMessageId &&
        existing.sha256 === partSha256
      ) {
        continue;
      }

      this.index.upsertFilePart({
        id: `fp_${fileId}_${partNumber}`,
        fileId,
        projectId: input.projectId,
        partNumber,
        bytes: chunk.length,
        sha256: partSha256,
        telegramMessageId: existing?.telegramMessageId ?? null,
        status: 'pending',
        createdAt: now,
      });

      tasks.push({ partNumber, chunk, partSha256 });
    }

    try {
      await this.runWithConcurrency(tasks, settings.maxConcurrentUploads, async (task) => {
        let attempts = 0;
        let lastErr: unknown;
        while (attempts < 3) {
          attempts += 1;
          try {
            const partEnvelope = buildFilePartEnvelope({
              operationId,
              fileId,
              projectId: input.projectId,
              partNumber: task.partNumber,
              totalParts,
              bytes: task.chunk.length,
              sha256: task.partSha256,
            });
            const uploaded = await this.transport.uploadDocument({
              filename: `${fileId}.part${task.partNumber}of${totalParts}.bin`,
              buffer: task.chunk,
              mimeType: 'application/octet-stream',
              captionEnvelope: partEnvelope,
            });
            this.index.upsertFilePart({
              id: `fp_${fileId}_${task.partNumber}`,
              fileId,
              projectId: input.projectId,
              partNumber: task.partNumber,
              bytes: task.chunk.length,
              sha256: task.partSha256,
              telegramMessageId: uploaded.telegramMessageId,
              status: 'verified',
              createdAt: now,
            });
            return;
          } catch (err) {
            lastErr = err;
            if (err instanceof TeleStoreError && !err.retryable) {
              throw err;
            }
          }
        }
        this.index.upsertFilePart({
          id: `fp_${fileId}_${task.partNumber}`,
          fileId,
          projectId: input.projectId,
          partNumber: task.partNumber,
          bytes: task.chunk.length,
          sha256: task.partSha256,
          telegramMessageId: null,
          status: 'failed',
          createdAt: now,
        });
        throw lastErr;
      });

      const verifiedParts = this.index.listFileParts(fileId);
      if (
        verifiedParts.length !== totalParts ||
        verifiedParts.some((p) => p.status !== 'verified' || !p.telegramMessageId)
      ) {
        throw new TeleStoreError(
          'INTEGRITY_ERROR',
          `File ${fileId} part verification incomplete; manifest will not be published.`,
          500,
          true
        );
      }

      const manifestEnvelope = buildFileManifestEnvelope({
        operationId,
        fileId,
        projectId: input.projectId,
        filename: input.filename,
        mimeType: input.mimeType,
        totalBytes: bytesToStore.length,
        sha256: wholeFileSha256,
        encrypted: encrypt,
        parts: verifiedParts.map((p) => ({
          part_number: p.partNumber,
          telegram_message_id: p.telegramMessageId!,
          bytes: p.bytes,
          sha256: p.sha256,
        })),
      });

      const manifestMsg = await this.transport.sendProtocolMessage(manifestEnvelope);
      this.index.updateOperation(operationId, {
        status: 'telegram_confirmed',
        telegramMessageId: manifestMsg.telegramMessageId,
      });

      const eventEnvelope = buildEventEnvelope({
        operationId,
        eventId: generateId('evt'),
        eventType: 'file.created',
        projectId: input.projectId,
        targetId: fileId,
        metadata: {
          filename: input.filename,
          mimeType: input.mimeType,
          totalBytes: bytesToStore.length,
          partCount: totalParts,
        },
      });
      await this.transport.sendProtocolMessage(eventEnvelope);

      const readyFile: FileEntry = {
        id: fileId,
        projectId: input.projectId,
        filename: input.filename,
        mimeType: input.mimeType,
        totalBytes: bytesToStore.length,
        sha256: wholeFileSha256,
        encrypted: encrypt,
        partCount: totalParts,
        status: 'ready',
        manifestMessageId: manifestMsg.telegramMessageId,
        createdAt: now,
        updatedAt: new Date().toISOString(),
        deletedAt: null,
      };
      this.index.upsertFile(readyFile);
      this.index.updateOperation(operationId, {
        status: 'completed',
        resultJson: JSON.stringify({ fileId }),
        telegramMessageId: manifestMsg.telegramMessageId,
      });

      return { file: readyFile, operationId };
    } catch (err) {
      const code = err instanceof TeleStoreError ? err.code : 'INTERNAL_ERROR';
      const message = err instanceof Error ? err.message : 'File upload failed';
      const retryable = err instanceof TeleStoreError ? err.retryable : true;
      this.index.updateOperation(operationId, {
        status: 'failed',
        retryable,
        errorCode: code,
        errorMessage: message,
      });
      throw err;
    }
  }

  public async downloadFile(
    projectId: string,
    fileId: string,
    encryptionKey?: string
  ): Promise<{ file: FileEntry; buffer: Buffer }> {
    const file = this.index.getFile(projectId, fileId);
    if (!file) {
      throw new TeleStoreError('NOT_FOUND', `File ${fileId} not found in project ${projectId}`, 404, false);
    }
    if (file.status !== 'ready') {
      throw new TeleStoreError(
        'INTEGRITY_ERROR',
        `File ${fileId} is in status '${file.status}' and cannot be downloaded until upload completes`,
        409,
        false
      );
    }

    const parts = this.index.listFileParts(fileId);
    if (parts.length !== file.partCount || parts.length === 0) {
      throw new TeleStoreError(
        'INTEGRITY_ERROR',
        `File ${fileId} manifest expects ${file.partCount} parts but found ${parts.length}`,
        500,
        false
      );
    }

    const partBuffers: Buffer[] = [];
    for (const part of parts) {
      if (!part.telegramMessageId) {
        throw new TeleStoreError(
          'INTEGRITY_ERROR',
          `File ${fileId} part ${part.partNumber} is missing its Telegram message reference`,
          500,
          false
        );
      }
      const partBuf = await this.transport.downloadDocument(part.telegramMessageId);
      const actualPartSha = sha256Hex(partBuf);
      if (actualPartSha !== part.sha256) {
        throw new TeleStoreError(
          'CORRUPT_DATA',
          `Checksum mismatch for file ${fileId} part ${part.partNumber}: expected ${part.sha256}, got ${actualPartSha}`,
          500,
          false
        );
      }
      partBuffers.push(partBuf);
    }

    const reconstructed = Buffer.concat(partBuffers);
    const wholeSha = sha256Hex(reconstructed);
    if (wholeSha !== file.sha256) {
      throw new TeleStoreError(
        'CORRUPT_DATA',
        `Whole-file checksum mismatch for ${fileId}: expected ${file.sha256}, got ${wholeSha}`,
        500,
        false
      );
    }

    if (file.encrypted) {
      if (!encryptionKey) {
        throw new TeleStoreError(
          'VALIDATION_ERROR',
          `File ${fileId} is encrypted; provide X-TeleStore-Encryption-Key to decrypt`,
          400,
          false
        );
      }
      return { file, buffer: decryptBuffer(reconstructed, encryptionKey) };
    }

    return { file, buffer: reconstructed };
  }

  public async renameFile(projectId: string, fileId: string, newFilename: string): Promise<FileEntry> {
    const file = this.index.getFile(projectId, fileId);
    if (!file) {
      throw new TeleStoreError('NOT_FOUND', `File ${fileId} not found`, 404, false);
    }
    const opId = generateId('op');
    const event = buildEventEnvelope({
      operationId: opId,
      eventId: generateId('evt'),
      eventType: 'file.renamed',
      projectId,
      targetId: fileId,
      metadata: { oldFilename: file.filename, newFilename },
    });
    await this.transport.sendProtocolMessage(event);
    this.index.renameFile(projectId, fileId, newFilename);
    return this.index.getFile(projectId, fileId)!;
  }

  public async deleteFile(projectId: string, fileId: string): Promise<void> {
    const file = this.index.getFile(projectId, fileId);
    if (!file) {
      throw new TeleStoreError('NOT_FOUND', `File ${fileId} not found`, 404, false);
    }
    const opId = generateId('op');
    const tombstone = buildTombstoneEnvelope({
      operationId: opId,
      projectId,
      targetType: 'file',
      targetId: fileId,
      reason: 'logical_delete',
    });
    await this.transport.sendProtocolMessage(tombstone);
    this.index.markFileDeleted(projectId, fileId);
  }
}
