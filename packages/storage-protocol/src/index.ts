import { z } from 'zod';
import { TELESTORE_PROTOCOL, TELESTORE_SCHEMA_VERSION } from '@telestore/shared';
import { computePayloadSha256 } from '@telestore/security';

export const RecordEnvelopeSchema = z.object({
  protocol: z.literal(TELESTORE_PROTOCOL),
  type: z.literal('record'),
  schema_version: z.literal(TELESTORE_SCHEMA_VERSION),
  operation_id: z.string().min(1),
  project_id: z.string().min(1),
  collection: z.string().min(1),
  record_id: z.string().min(1),
  version: z.number().int().min(1),
  created_at: z.string().datetime({ offset: true }).or(z.string().min(10)),
  payload_encoding: z.enum(['json', 'aes-256-gcm']),
  payload_sha256: z.string().regex(/^[a-f0-9]{64}$/),
  payload: z.record(z.string(), z.unknown()),
});

export const MetadataEventTypeSchema = z.enum([
  'project.created',
  'project.updated',
  'project.deleted',
  'collection.created',
  'collection.renamed',
  'collection.deleted',
  'record.created',
  'record.updated',
  'record.deleted',
  'record.restored',
  'record.purged',
  'file.created',
  'file.renamed',
  'file.deleted',
  'snapshot.created',
]);

export const MetadataEventEnvelopeSchema = z.object({
  protocol: z.literal(TELESTORE_PROTOCOL),
  type: z.literal('event'),
  schema_version: z.literal(TELESTORE_SCHEMA_VERSION),
  operation_id: z.string().min(1),
  event_id: z.string().min(1),
  event_type: MetadataEventTypeSchema,
  project_id: z.string().min(1),
  collection: z.string().optional(),
  target_id: z.string().min(1),
  version: z.number().int().min(1).optional(),
  created_at: z.string().min(10),
  metadata: z.record(z.string(), z.unknown()),
});

export const FilePartEnvelopeSchema = z.object({
  protocol: z.literal(TELESTORE_PROTOCOL),
  type: z.literal('file_part'),
  schema_version: z.literal(TELESTORE_SCHEMA_VERSION),
  operation_id: z.string().min(1),
  file_id: z.string().min(1),
  project_id: z.string().min(1),
  part_number: z.number().int().min(1),
  total_parts: z.number().int().min(1),
  bytes: z.number().int().min(0),
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
  created_at: z.string().min(10),
});

export const FileManifestPartSchema = z.object({
  part_number: z.number().int().min(1),
  telegram_message_id: z.number().int().min(1),
  bytes: z.number().int().min(0),
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
});

export const FileManifestEnvelopeSchema = z.object({
  protocol: z.literal(TELESTORE_PROTOCOL),
  type: z.literal('file_manifest'),
  schema_version: z.literal(TELESTORE_SCHEMA_VERSION),
  operation_id: z.string().min(1),
  file_id: z.string().min(1),
  project_id: z.string().min(1),
  filename: z.string().min(1),
  mime_type: z.string().min(1),
  total_bytes: z.number().int().min(0),
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
  encrypted: z.boolean().default(false),
  created_at: z.string().min(10),
  parts: z.array(FileManifestPartSchema).min(1),
});

export const TombstoneEnvelopeSchema = z.object({
  protocol: z.literal(TELESTORE_PROTOCOL),
  type: z.literal('tombstone'),
  schema_version: z.literal(TELESTORE_SCHEMA_VERSION),
  operation_id: z.string().min(1),
  project_id: z.string().min(1),
  target_type: z.enum(['project', 'collection', 'record', 'file']),
  target_id: z.string().min(1),
  collection: z.string().optional(),
  reason: z.string().optional(),
  created_at: z.string().min(10),
});

export const SnapshotEnvelopeSchema = z.object({
  protocol: z.literal(TELESTORE_PROTOCOL),
  type: z.literal('snapshot'),
  schema_version: z.literal(TELESTORE_SCHEMA_VERSION),
  snapshot_id: z.string().min(1),
  project_id: z.string().nullable(),
  record_count: z.number().int().min(0),
  file_count: z.number().int().min(0),
  manifest_sha256: z.string().regex(/^[a-f0-9]{64}$/),
  created_at: z.string().min(10),
});

export const AnyProtocolEnvelopeSchema = z.discriminatedUnion('type', [
  RecordEnvelopeSchema,
  MetadataEventEnvelopeSchema,
  FilePartEnvelopeSchema,
  FileManifestEnvelopeSchema,
  TombstoneEnvelopeSchema,
  SnapshotEnvelopeSchema,
]);

export type RecordEnvelope = z.infer<typeof RecordEnvelopeSchema>;
export type MetadataEventEnvelope = z.infer<typeof MetadataEventEnvelopeSchema>;
export type MetadataEventType = z.infer<typeof MetadataEventTypeSchema>;
export type FilePartEnvelope = z.infer<typeof FilePartEnvelopeSchema>;
export type FileManifestEnvelope = z.infer<typeof FileManifestEnvelopeSchema>;
export type TombstoneEnvelope = z.infer<typeof TombstoneEnvelopeSchema>;
export type SnapshotEnvelope = z.infer<typeof SnapshotEnvelopeSchema>;
export type AnyProtocolEnvelope = z.infer<typeof AnyProtocolEnvelopeSchema>;

export function buildRecordEnvelope(input: {
  operationId: string;
  projectId: string;
  collection: string;
  recordId: string;
  version: number;
  payload: Record<string, unknown>;
  payloadEncoding?: 'json' | 'aes-256-gcm';
  createdAt?: string;
}): RecordEnvelope {
  const createdAt = input.createdAt ?? new Date().toISOString();
  const payloadSha256 = computePayloadSha256(input.payload);
  const envelope: RecordEnvelope = {
    protocol: TELESTORE_PROTOCOL,
    type: 'record',
    schema_version: TELESTORE_SCHEMA_VERSION,
    operation_id: input.operationId,
    project_id: input.projectId,
    collection: input.collection,
    record_id: input.recordId,
    version: input.version,
    created_at: createdAt,
    payload_encoding: input.payloadEncoding ?? 'json',
    payload_sha256: payloadSha256,
    payload: input.payload,
  };
  return RecordEnvelopeSchema.parse(envelope);
}

export function buildEventEnvelope(input: {
  operationId: string;
  eventId: string;
  eventType: MetadataEventType;
  projectId: string;
  collection?: string;
  targetId: string;
  version?: number;
  metadata?: Record<string, unknown>;
  createdAt?: string;
}): MetadataEventEnvelope {
  return MetadataEventEnvelopeSchema.parse({
    protocol: TELESTORE_PROTOCOL,
    type: 'event',
    schema_version: TELESTORE_SCHEMA_VERSION,
    operation_id: input.operationId,
    event_id: input.eventId,
    event_type: input.eventType,
    project_id: input.projectId,
    collection: input.collection,
    target_id: input.targetId,
    version: input.version,
    created_at: input.createdAt ?? new Date().toISOString(),
    metadata: input.metadata ?? {},
  });
}

export function buildFilePartEnvelope(input: {
  operationId: string;
  fileId: string;
  projectId: string;
  partNumber: number;
  totalParts: number;
  bytes: number;
  sha256: string;
  createdAt?: string;
}): FilePartEnvelope {
  return FilePartEnvelopeSchema.parse({
    protocol: TELESTORE_PROTOCOL,
    type: 'file_part',
    schema_version: TELESTORE_SCHEMA_VERSION,
    operation_id: input.operationId,
    file_id: input.fileId,
    project_id: input.projectId,
    part_number: input.partNumber,
    total_parts: input.totalParts,
    bytes: input.bytes,
    sha256: input.sha256,
    created_at: input.createdAt ?? new Date().toISOString(),
  });
}

export function buildFileManifestEnvelope(input: {
  operationId: string;
  fileId: string;
  projectId: string;
  filename: string;
  mimeType: string;
  totalBytes: number;
  sha256: string;
  encrypted?: boolean;
  parts: Array<{ part_number: number; telegram_message_id: number; bytes: number; sha256: string }>;
  createdAt?: string;
}): FileManifestEnvelope {
  return FileManifestEnvelopeSchema.parse({
    protocol: TELESTORE_PROTOCOL,
    type: 'file_manifest',
    schema_version: TELESTORE_SCHEMA_VERSION,
    operation_id: input.operationId,
    file_id: input.fileId,
    project_id: input.projectId,
    filename: input.filename,
    mime_type: input.mimeType,
    total_bytes: input.totalBytes,
    sha256: input.sha256,
    encrypted: input.encrypted ?? false,
    created_at: input.createdAt ?? new Date().toISOString(),
    parts: input.parts,
  });
}

export function buildTombstoneEnvelope(input: {
  operationId: string;
  projectId: string;
  targetType: 'project' | 'collection' | 'record' | 'file';
  targetId: string;
  collection?: string;
  reason?: string;
  createdAt?: string;
}): TombstoneEnvelope {
  return TombstoneEnvelopeSchema.parse({
    protocol: TELESTORE_PROTOCOL,
    type: 'tombstone',
    schema_version: TELESTORE_SCHEMA_VERSION,
    operation_id: input.operationId,
    project_id: input.projectId,
    target_type: input.targetType,
    target_id: input.targetId,
    collection: input.collection,
    reason: input.reason,
    created_at: input.createdAt ?? new Date().toISOString(),
  });
}

export function buildSnapshotEnvelope(input: {
  snapshotId: string;
  projectId: string | null;
  recordCount: number;
  fileCount: number;
  manifestSha256: string;
  createdAt?: string;
}): SnapshotEnvelope {
  return SnapshotEnvelopeSchema.parse({
    protocol: TELESTORE_PROTOCOL,
    type: 'snapshot',
    schema_version: TELESTORE_SCHEMA_VERSION,
    snapshot_id: input.snapshotId,
    project_id: input.projectId,
    record_count: input.recordCount,
    file_count: input.fileCount,
    manifest_sha256: input.manifestSha256,
    created_at: input.createdAt ?? new Date().toISOString(),
  });
}

export type ParseEnvelopeResult =
  | { valid: true; envelope: AnyProtocolEnvelope }
  | { valid: false; isTeleStoreCandidate: boolean; error: string };

export function parseAndValidateProtocolMessage(rawText: string): ParseEnvelopeResult {
  const trimmed = rawText.trim();
  if (!trimmed.startsWith('{')) {
    return { valid: false, isTeleStoreCandidate: false, error: 'Message is not JSON' };
  }
  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(trimmed);
  } catch (err) {
    const looksLikeTeleStore = trimmed.includes(TELESTORE_PROTOCOL);
    return {
      valid: false,
      isTeleStoreCandidate: looksLikeTeleStore,
      error: `Invalid JSON: ${err instanceof Error ? err.message : 'parse failure'}`,
    };
  }

  const candidate =
    typeof parsedJson === 'object' &&
    parsedJson !== null &&
    ('protocol' in parsedJson || 'type' in parsedJson);

  const schemaResult = AnyProtocolEnvelopeSchema.safeParse(parsedJson);
  if (!schemaResult.success) {
    return {
      valid: false,
      isTeleStoreCandidate: Boolean(candidate),
      error: schemaResult.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '),
    };
  }

  const envelope = schemaResult.data;
  if (envelope.type === 'record') {
    const expectedSha = computePayloadSha256(envelope.payload);
    if (expectedSha !== envelope.payload_sha256) {
      return {
        valid: false,
        isTeleStoreCandidate: true,
        error: `Record checksum mismatch for ${envelope.record_id} v${envelope.version}: expected ${envelope.payload_sha256}, computed ${expectedSha}`,
      };
    }
  }

  return { valid: true, envelope };
}
