import {
  AppSettings,
  AppSettingsSchema,
  AuditEvent,
  AuditEventSchema,
  DEFAULT_APP_SETTINGS,
  DocumentStatus,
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

export interface ListDocumentsFilter {
  status?: DocumentStatus;
  limit?: number;
}

export interface DocumentStore {
  createDocument(job: DocumentJob): Promise<DocumentJob>;
  getDocument(id: string): Promise<DocumentJob | null>;
  listDocuments(filter?: ListDocumentsFilter): Promise<DocumentJob[]>;
  updateDocument(id: string, patch: DocumentJobPatch): Promise<DocumentJob>;
}

export interface AuditStore {
  appendAuditEvent(event: AuditEvent): Promise<AuditEvent>;
  getAuditEvents(documentId: string): Promise<AuditEvent[]>;
}

export interface SettingsStore {
  getSettings(): Promise<AppSettings>;
  saveSettings(settings: AppSettings): Promise<AppSettings>;
}

export interface SandboxErpStore {
  upsertSandboxErpRecord(record: SandboxErpRecord): Promise<SandboxErpRecord>;
  listSandboxErpRecords(): Promise<SandboxErpRecord[]>;
}

export interface JobRepository
  extends DocumentStore,
    AuditStore,
    SettingsStore,
    SandboxErpStore {
  close(): Promise<void>;
}

function clone<T>(value: T): T {
  return structuredClone(value);
}

export class InMemoryJobRepository implements JobRepository {
  private readonly documents = new Map<string, DocumentJob>();
  private readonly auditEvents = new Map<string, AuditEvent[]>();
  private readonly sandboxRecords = new Map<string, SandboxErpRecord>();
  private settings: AppSettings = clone(DEFAULT_APP_SETTINGS);

  async createDocument(job: DocumentJob): Promise<DocumentJob> {
    const validated = DocumentJobSchema.parse(clone(job));
    this.documents.set(validated.id, validated);
    return clone(validated);
  }

  async getDocument(id: string): Promise<DocumentJob | null> {
    const found = this.documents.get(id);
    return found ? clone(found) : null;
  }

  async listDocuments(filter?: ListDocumentsFilter): Promise<DocumentJob[]> {
    let items = Array.from(this.documents.values());
    if (filter?.status) {
      items = items.filter((d) => d.status === filter.status);
    }
    items.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    if (filter?.limit !== undefined && filter.limit > 0) {
      items = items.slice(0, filter.limit);
    }
    return items.map((item) => clone(item));
  }

  async updateDocument(id: string, patch: DocumentJobPatch): Promise<DocumentJob> {
    const existing = this.documents.get(id);
    if (!existing) {
      throw new NotFoundError(`Document "${id}" not found`);
    }
    const updated = DocumentJobSchema.parse({
      ...existing,
      ...clone(patch),
      id: existing.id,
      createdAt: existing.createdAt,
      updatedAt: patch.updatedAt ?? new Date().toISOString(),
    });
    this.documents.set(id, updated);
    return clone(updated);
  }

  async appendAuditEvent(event: AuditEvent): Promise<AuditEvent> {
    const validated = AuditEventSchema.parse(clone(event));
    const list = this.auditEvents.get(validated.documentId) ?? [];
    list.push(validated);
    this.auditEvents.set(validated.documentId, list);
    return clone(validated);
  }

  async getAuditEvents(documentId: string): Promise<AuditEvent[]> {
    const list = this.auditEvents.get(documentId) ?? [];
    return list.map((ev) => clone(ev));
  }

  async getSettings(): Promise<AppSettings> {
    return clone(this.settings);
  }

  async saveSettings(settings: AppSettings): Promise<AppSettings> {
    this.settings = AppSettingsSchema.parse(settings);
    return clone(this.settings);
  }

  async upsertSandboxErpRecord(record: SandboxErpRecord): Promise<SandboxErpRecord> {
    const validated = SandboxErpRecordSchema.parse(clone(record));
    const existing = this.sandboxRecords.get(validated.idempotencyKey);
    const merged: SandboxErpRecord = existing
      ? {
          ...existing,
          documentId: validated.documentId,
          entityType: validated.entityType,
          externalId: existing.externalId,
          payload: clone(validated.payload),
          updatedAt: validated.updatedAt,
        }
      : validated;
    this.sandboxRecords.set(validated.idempotencyKey, merged);
    return clone(merged);
  }

  async listSandboxErpRecords(): Promise<SandboxErpRecord[]> {
    return Array.from(this.sandboxRecords.values())
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      .map((r) => clone(r));
  }

  async close(): Promise<void> {
    // No external resources to release.
  }
}
