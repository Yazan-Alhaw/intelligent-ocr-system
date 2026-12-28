import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  AppSettings,
  AppSettingsSchema,
  AuditEvent,
  AuditEventSchema,
  DEFAULT_APP_SETTINGS,
} from '../contracts/common.js';
import {
  DocumentJob,
  DocumentJobPatch,
  DocumentJobSchema,
} from '../contracts/document.js';
import {
  SandboxErpRecord,
  SandboxErpRecordSchema,
} from '../contracts/integration.js';
import { NotFoundError } from '../errors.js';
import type { JobRepository, ListDocumentsFilter } from './repository.js';

export interface BusyRetryOptions {
  maxRetries?: number;
  baseDelayMs?: number;
}

export function isSqliteBusyError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const record = err as { code?: unknown; errcode?: unknown; message?: unknown };
  const code = String(record.code ?? '');
  const errcode = Number(record.errcode ?? NaN);
  const message = String(record.message ?? '').toLowerCase();
  return (
    code === 'SQLITE_BUSY' ||
    code === 'SQLITE_LOCKED' ||
    errcode === 5 ||
    errcode === 6 ||
    message.includes('sqlite_busy') ||
    message.includes('database is locked') ||
    message.includes('database table is locked')
  );
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function withBusyRetry<T>(
  fn: () => T,
  opts?: BusyRetryOptions,
): Promise<T> {
  const maxRetries = opts?.maxRetries ?? 6;
  const baseDelayMs = opts?.baseDelayMs ?? 15;
  let attempt = 0;

  while (true) {
    try {
      return fn();
    } catch (err) {
      if (!isSqliteBusyError(err) || attempt >= maxRetries) {
        throw err;
      }
      const backoff = baseDelayMs * Math.pow(2, attempt);
      const jitter = Math.floor(Math.random() * baseDelayMs);
      attempt += 1;
      await sleep(Math.min(backoff + jitter, 500));
    }
  }
}

interface DocumentRow {
  id: string;
  filename: string;
  mime_type: string;
  file_path: string;
  file_size: number;
  sha256: string;
  status: string;
  ocr_provider_id: string | null;
  ocr_result_json: string | null;
  ai_mode: string | null;
  ai_provider_id: string | null;
  extracted_doc_json: string | null;
  overall_confidence: number | null;
  target_integration_id: string | null;
  target_entity: string | null;
  sync_receipt_json: string | null;
  error_message: string | null;
  created_at: string;
  updated_at: string;
}

interface AuditRow {
  id: string;
  document_id: string;
  actor_type: string;
  actor_id: string;
  action: string;
  payload_json: string | null;
  created_at: string;
}

interface SandboxErpRow {
  id: string;
  idempotency_key: string;
  document_id: string;
  entity_type: string;
  external_id: string;
  payload_json: string;
  created_at: string;
  updated_at: string;
}

function parseJsonOrNull<T>(raw: string | null): T | null {
  if (!raw) return null;
  return JSON.parse(raw) as T;
}

function rowToDocumentJob(row: DocumentRow): DocumentJob {
  return DocumentJobSchema.parse({
    id: row.id,
    filename: row.filename,
    mimeType: row.mime_type,
    filePath: row.file_path,
    fileSize: row.file_size,
    sha256: row.sha256,
    status: row.status,
    ocrProviderId: row.ocr_provider_id,
    ocrResult: parseJsonOrNull(row.ocr_result_json),
    aiMode: row.ai_mode,
    aiProviderId: row.ai_provider_id,
    extractedDoc: parseJsonOrNull(row.extracted_doc_json),
    overallConfidence: row.overall_confidence,
    targetIntegrationId: row.target_integration_id,
    targetEntity: row.target_entity,
    syncReceipt: parseJsonOrNull(row.sync_receipt_json),
    errorMessage: row.error_message,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  });
}

function rowToAuditEvent(row: AuditRow): AuditEvent {
  return AuditEventSchema.parse({
    id: row.id,
    documentId: row.document_id,
    actorType: row.actor_type,
    actorId: row.actor_id,
    action: row.action,
    payload: row.payload_json ? (JSON.parse(row.payload_json) as Record<string, unknown>) : undefined,
    createdAt: row.created_at,
  });
}

function rowToSandboxErpRecord(row: SandboxErpRow): SandboxErpRecord {
  return SandboxErpRecordSchema.parse({
    id: row.id,
    idempotencyKey: row.idempotency_key,
    documentId: row.document_id,
    entityType: row.entity_type,
    externalId: row.external_id,
    payload: JSON.parse(row.payload_json) as Record<string, unknown>,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  });
}

export class SqliteJobRepository implements JobRepository {
  private readonly db: DatabaseSync;
  private closed = false;

  constructor(dbPath: string, private readonly retryOpts?: BusyRetryOptions) {
    if (dbPath !== ':memory:') {
      fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    }
    this.db = new DatabaseSync(dbPath);
    this.configurePragmas();
    this.initSchema();
  }

  private configurePragmas(): void {
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA busy_timeout = 5000;
      PRAGMA synchronous = NORMAL;
      PRAGMA foreign_keys = ON;
    `);
  }

  private initSchema(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS documents (
        id TEXT PRIMARY KEY,
        filename TEXT NOT NULL,
        mime_type TEXT NOT NULL,
        file_path TEXT NOT NULL,
        file_size INTEGER NOT NULL,
        sha256 TEXT NOT NULL,
        status TEXT NOT NULL,
        ocr_provider_id TEXT,
        ocr_result_json TEXT,
        ai_mode TEXT,
        ai_provider_id TEXT,
        extracted_doc_json TEXT,
        overall_confidence REAL,
        target_integration_id TEXT,
        target_entity TEXT,
        sync_receipt_json TEXT,
        error_message TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_documents_status ON documents(status);
      CREATE INDEX IF NOT EXISTS idx_documents_created_at ON documents(created_at DESC);

      CREATE TABLE IF NOT EXISTS audit_events (
        id TEXT PRIMARY KEY,
        document_id TEXT NOT NULL,
        actor_type TEXT NOT NULL,
        actor_id TEXT NOT NULL,
        action TEXT NOT NULL,
        payload_json TEXT,
        created_at TEXT NOT NULL,
        FOREIGN KEY (document_id) REFERENCES documents(id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_audit_events_document_id ON audit_events(document_id, created_at ASC);

      CREATE TABLE IF NOT EXISTS settings (
        key TEXT PRIMARY KEY,
        value_json TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS erp_sandbox_records (
        id TEXT PRIMARY KEY,
        idempotency_key TEXT NOT NULL UNIQUE,
        document_id TEXT NOT NULL,
        entity_type TEXT NOT NULL,
        external_id TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_erp_sandbox_updated_at ON erp_sandbox_records(updated_at DESC);
    `);
  }

  getJournalMode(): string {
    const row = this.db.prepare('PRAGMA journal_mode;').get() as { journal_mode?: string } | undefined;
    return String(row?.journal_mode ?? '').toLowerCase();
  }

  async createDocument(job: DocumentJob): Promise<DocumentJob> {
    const validated = DocumentJobSchema.parse(job);
    await withBusyRetry(() => {
      const stmt = this.db.prepare(`
        INSERT INTO documents (
          id, filename, mime_type, file_path, file_size, sha256, status,
          ocr_provider_id, ocr_result_json, ai_mode, ai_provider_id,
          extracted_doc_json, overall_confidence, target_integration_id,
          target_entity, sync_receipt_json, error_message, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      stmt.run(
        validated.id,
        validated.filename,
        validated.mimeType,
        validated.filePath,
        validated.fileSize,
        validated.sha256,
        validated.status,
        validated.ocrProviderId,
        validated.ocrResult ? JSON.stringify(validated.ocrResult) : null,
        validated.aiMode,
        validated.aiProviderId,
        validated.extractedDoc ? JSON.stringify(validated.extractedDoc) : null,
        validated.overallConfidence,
        validated.targetIntegrationId,
        validated.targetEntity,
        validated.syncReceipt ? JSON.stringify(validated.syncReceipt) : null,
        validated.errorMessage,
        validated.createdAt,
        validated.updatedAt,
      );
    }, this.retryOpts);
    return validated;
  }

  async getDocument(id: string): Promise<DocumentJob | null> {
    return withBusyRetry(() => {
      const row = this.db
        .prepare('SELECT * FROM documents WHERE id = ?')
        .get(id) as DocumentRow | undefined;
      return row ? rowToDocumentJob(row) : null;
    }, this.retryOpts);
  }

  async listDocuments(filter?: ListDocumentsFilter): Promise<DocumentJob[]> {
    return withBusyRetry(() => {
      const clauses: string[] = [];
      const params: Array<string | number> = [];

      if (filter?.status) {
        clauses.push('status = ?');
        params.push(filter.status);
      }

      let sql = 'SELECT * FROM documents';
      if (clauses.length > 0) {
        sql += ` WHERE ${clauses.join(' AND ')}`;
      }
      sql += ' ORDER BY created_at DESC';

      if (filter?.limit !== undefined && filter.limit > 0) {
        sql += ' LIMIT ?';
        params.push(filter.limit);
      }

      const rows = this.db.prepare(sql).all(...params) as unknown as DocumentRow[];
      return rows.map(rowToDocumentJob);
    }, this.retryOpts);
  }

  async updateDocument(id: string, patch: DocumentJobPatch): Promise<DocumentJob> {
    return withBusyRetry(() => {
      const existingRow = this.db
        .prepare('SELECT * FROM documents WHERE id = ?')
        .get(id) as DocumentRow | undefined;

      if (!existingRow) {
        throw new NotFoundError(`Document "${id}" not found`);
      }

      const existing = rowToDocumentJob(existingRow);
      const merged = DocumentJobSchema.parse({
        ...existing,
        ...patch,
        id: existing.id,
        createdAt: existing.createdAt,
        updatedAt: patch.updatedAt ?? new Date().toISOString(),
      });

      const stmt = this.db.prepare(`
        UPDATE documents SET
          filename = ?,
          mime_type = ?,
          file_path = ?,
          file_size = ?,
          sha256 = ?,
          status = ?,
          ocr_provider_id = ?,
          ocr_result_json = ?,
          ai_mode = ?,
          ai_provider_id = ?,
          extracted_doc_json = ?,
          overall_confidence = ?,
          target_integration_id = ?,
          target_entity = ?,
          sync_receipt_json = ?,
          error_message = ?,
          updated_at = ?
        WHERE id = ?
      `);

      stmt.run(
        merged.filename,
        merged.mimeType,
        merged.filePath,
        merged.fileSize,
        merged.sha256,
        merged.status,
        merged.ocrProviderId,
        merged.ocrResult ? JSON.stringify(merged.ocrResult) : null,
        merged.aiMode,
        merged.aiProviderId,
        merged.extractedDoc ? JSON.stringify(merged.extractedDoc) : null,
        merged.overallConfidence,
        merged.targetIntegrationId,
        merged.targetEntity,
        merged.syncReceipt ? JSON.stringify(merged.syncReceipt) : null,
        merged.errorMessage,
        merged.updatedAt,
        merged.id,
      );

      return merged;
    }, this.retryOpts);
  }

  async appendAuditEvent(event: AuditEvent): Promise<AuditEvent> {
    const validated = AuditEventSchema.parse(event);
    await withBusyRetry(() => {
      const stmt = this.db.prepare(`
        INSERT INTO audit_events (
          id, document_id, actor_type, actor_id, action, payload_json, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?)
      `);
      stmt.run(
        validated.id,
        validated.documentId,
        validated.actorType,
        validated.actorId,
        validated.action,
        validated.payload ? JSON.stringify(validated.payload) : null,
        validated.createdAt,
      );
    }, this.retryOpts);
    return validated;
  }

  async getAuditEvents(documentId: string): Promise<AuditEvent[]> {
    return withBusyRetry(() => {
      const rows = this.db
        .prepare('SELECT * FROM audit_events WHERE document_id = ? ORDER BY created_at ASC')
        .all(documentId) as unknown as AuditRow[];
      return rows.map(rowToAuditEvent);
    }, this.retryOpts);
  }

  async getSettings(): Promise<AppSettings> {
    return withBusyRetry(() => {
      const row = this.db
        .prepare("SELECT value_json FROM settings WHERE key = 'app_settings'")
        .get() as { value_json?: string } | undefined;
      if (!row?.value_json) {
        return AppSettingsSchema.parse(DEFAULT_APP_SETTINGS);
      }
      return AppSettingsSchema.parse(JSON.parse(row.value_json));
    }, this.retryOpts);
  }

  async saveSettings(settings: AppSettings): Promise<AppSettings> {
    const validated = AppSettingsSchema.parse(settings);
    const now = new Date().toISOString();
    await withBusyRetry(() => {
      const stmt = this.db.prepare(`
        INSERT INTO settings (key, value_json, updated_at)
        VALUES ('app_settings', ?, ?)
        ON CONFLICT(key) DO UPDATE SET
          value_json = excluded.value_json,
          updated_at = excluded.updated_at
      `);
      stmt.run(JSON.stringify(validated), now);
    }, this.retryOpts);
    return validated;
  }

  async upsertSandboxErpRecord(record: SandboxErpRecord): Promise<SandboxErpRecord> {
    const validated = SandboxErpRecordSchema.parse(record);
    return withBusyRetry(() => {
      const stmt = this.db.prepare(`
        INSERT INTO erp_sandbox_records (
          id, idempotency_key, document_id, entity_type, external_id, payload_json, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(idempotency_key) DO UPDATE SET
          document_id = excluded.document_id,
          entity_type = excluded.entity_type,
          payload_json = excluded.payload_json,
          updated_at = excluded.updated_at
      `);
      stmt.run(
        validated.id,
        validated.idempotencyKey,
        validated.documentId,
        validated.entityType,
        validated.externalId,
        JSON.stringify(validated.payload),
        validated.createdAt,
        validated.updatedAt,
      );

      const saved = this.db
        .prepare('SELECT * FROM erp_sandbox_records WHERE idempotency_key = ?')
        .get(validated.idempotencyKey) as unknown as SandboxErpRow;
      return rowToSandboxErpRecord(saved);
    }, this.retryOpts);
  }

  async listSandboxErpRecords(): Promise<SandboxErpRecord[]> {
    return withBusyRetry(() => {
      const rows = this.db
        .prepare('SELECT * FROM erp_sandbox_records ORDER BY updated_at DESC')
        .all() as unknown as SandboxErpRow[];
      return rows.map(rowToSandboxErpRecord);
    }, this.retryOpts);
  }

  async close(): Promise<void> {
    if (!this.closed) {
      this.closed = true;
      this.db.close();
    }
  }
}
