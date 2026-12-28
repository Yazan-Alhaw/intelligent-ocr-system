import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  CheckCircle2,
  FileText,
  Loader2,
  Play,
  Send,
  Sparkles,
} from 'lucide-react';
import { StatusBadge } from '../components/StatusBadge';
import { AuditTimeline } from '../components/workbench/AuditTimeline';
import {
  ExtractedFieldsEditor,
  type DocTypeSelection,
} from '../components/workbench/ExtractedFieldsEditor';
import { IntegrationSyncPanel } from '../components/workbench/IntegrationSyncPanel';
import { LineItemsEditor } from '../components/workbench/LineItemsEditor';
import { SourcePreviewPane } from '../components/workbench/SourcePreviewPane';
import type {
  AuditEvent,
  DocumentJob,
  DocumentOcrInspection,
  DocumentType,
  DryRunSyncResult,
  ExtractedField,
  IntegrationPluginInfo,
  LineItem,
} from '../types';
import { formatBytes } from '../utils/format';

interface WorkbenchViewProps {
  document: DocumentJob | null;
  ocrInspection?: DocumentOcrInspection | null;
  auditEvents: AuditEvent[];
  integrations: IntegrationPluginInfo[];
  defaultIntegrationId: string;
  onBack: () => void;
  onRunOcr: (docId: string) => Promise<void>;
  onRunExtract: (docId: string, documentTypeHint?: DocumentType) => Promise<void>;
  onReview: (
    docId: string,
    action: 'save' | 'approve' | 'reject',
    payload: {
      documentType: DocumentType;
      fields: Record<string, ExtractedField>;
      lineItems: LineItem[];
    },
  ) => Promise<void>;
  onSync: (
    docId: string,
    opts: { integrationId: string; targetEntity: string; dryRun: boolean },
  ) => Promise<DryRunSyncResult | null>;
}

function parseEditableValue(raw: string, original: unknown): unknown {
  if (typeof original === 'number') {
    const trimmed = raw.trim();
    if (trimmed === '') return '';
    const num = Number(trimmed);
    return Number.isNaN(num) ? raw : num;
  }
  if (typeof original === 'boolean') {
    if (raw.toLowerCase() === 'true') return true;
    if (raw.toLowerCase() === 'false') return false;
  }
  return raw;
}

export function WorkbenchView({
  document: doc,
  ocrInspection,
  auditEvents,
  integrations,
  defaultIntegrationId,
  onBack,
  onRunOcr,
  onRunExtract,
  onReview,
  onSync,
}: WorkbenchViewProps) {
  // Editable structured data state
  const [docType, setDocType] = useState<DocTypeSelection>('auto');
  const [fields, setFields] = useState<Record<string, ExtractedField>>({});
  const [lineItems, setLineItems] = useState<LineItem[]>([]);
  const [dirty, setDirty] = useState(false);
  const [hasBackgroundUpdate, setHasBackgroundUpdate] = useState(false);

  const dirtyRef = useRef(false);
  const lastDocIdRef = useRef<string | null>(null);
  const lastSyncedUpdatedAtRef = useRef<string | null>(null);

  function markDirty(next: boolean) {
    dirtyRef.current = next;
    setDirty(next);
  }

  // Action loading states
  const [busyAction, setBusyAction] = useState<string | null>(null);

  // Sync panel state
  const [selectedIntegrationId, setSelectedIntegrationId] = useState<string>(
    defaultIntegrationId || 'mock-erp',
  );
  const [selectedEntity, setSelectedEntity] = useState<string>('invoice');
  const [dryRunPreview, setDryRunPreview] = useState<DryRunSyncResult | null>(null);

  // Sync local form state when a different document is opened or background update arrives
  useEffect(() => {
    if (!doc) {
      lastDocIdRef.current = null;
      lastSyncedUpdatedAtRef.current = null;
      setHasBackgroundUpdate(false);
      return;
    }

    const isDifferentDoc = doc.id !== lastDocIdRef.current;

    if (isDifferentDoc) {
      lastDocIdRef.current = doc.id;
      lastSyncedUpdatedAtRef.current = doc.updatedAt;
      markDirty(false);
      setHasBackgroundUpdate(false);
      setDryRunPreview(null);
      if (doc.extractedDoc) {
        setDocType(doc.extractedDoc.documentType);
        setFields(structuredClone(doc.extractedDoc.fields));
        setLineItems(structuredClone(doc.extractedDoc.lineItems ?? []));
      } else {
        setDocType('auto');
        setFields({});
        setLineItems([]);
      }
      return;
    }

    if (doc.updatedAt === lastSyncedUpdatedAtRef.current) {
      return;
    }

    if (dirtyRef.current) {
      setHasBackgroundUpdate(true);
      return;
    }

    lastSyncedUpdatedAtRef.current = doc.updatedAt;
    setHasBackgroundUpdate(false);
    if (doc.extractedDoc) {
      setDocType(doc.extractedDoc.documentType);
      setFields(structuredClone(doc.extractedDoc.fields));
      setLineItems(structuredClone(doc.extractedDoc.lineItems ?? []));
    }
  }, [doc]);

  // Keep selected integration & targetEntity valid when plugins load or change
  const activeAdapter = useMemo(
    () => integrations.find((i) => i.id === selectedIntegrationId) ?? integrations[0],
    [integrations, selectedIntegrationId],
  );

  useEffect(() => {
    if (!activeAdapter) return;
    if (activeAdapter.id !== selectedIntegrationId) {
      setSelectedIntegrationId(activeAdapter.id);
    }
    if (!activeAdapter.supportedEntities.includes(selectedEntity)) {
      const preferred =
        activeAdapter.supportedEntities.find((e) => e === docType) ??
        activeAdapter.supportedEntities[0] ??
        'invoice';
      setSelectedEntity(preferred);
    }
  }, [activeAdapter, selectedIntegrationId, selectedEntity, docType]);

  if (!doc) {
    return (
      <div className="flex h-full items-center justify-center p-8">
        <div className="max-w-md rounded-xl border border-[#E4E2DC] bg-white p-8 text-center shadow-2xs">
          <FileText className="mx-auto h-10 w-10 text-[#8C8F96]" />
          <h2 className="mt-3 text-base font-bold text-[#141517]">No document selected</h2>
          <p className="mt-1.5 text-xs text-[#6B7078]">
            Select any document from the Queue to inspect its source file, OCR markdown, and
            structured extraction fields.
          </p>
          <button
            type="button"
            onClick={onBack}
            className="mt-5 inline-flex items-center gap-1.5 rounded-lg bg-[#141517] px-4 py-2 text-xs font-semibold text-white hover:bg-[#1D4ED8]"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Return to Queue
          </button>
        </div>
      </div>
    );
  }

  // Pipeline step completion indicators
  const step1Done = Boolean(doc.ocrResult);
  const step2Done = Boolean(doc.extractedDoc);
  const step3Done = doc.status === 'approved' || doc.status === 'synced';
  const step4Done = doc.status === 'synced';
  const canSyncLive = doc.status === 'approved' || doc.status === 'synced';

  const resolvedReviewDocType: DocumentType =
    docType === 'auto' ? (doc.extractedDoc?.documentType ?? 'generic') : docType;

  async function runAction(key: string, fn: () => Promise<void>) {
    setBusyAction(key);
    try {
      await fn();
    } finally {
      setBusyAction(null);
    }
  }

  function handleReloadLatest() {
    if (!doc) return;
    lastSyncedUpdatedAtRef.current = doc.updatedAt;
    markDirty(false);
    setHasBackgroundUpdate(false);
    if (doc.extractedDoc) {
      setDocType(doc.extractedDoc.documentType);
      setFields(structuredClone(doc.extractedDoc.fields));
      setLineItems(structuredClone(doc.extractedDoc.lineItems ?? []));
    } else {
      setDocType('auto');
      setFields({});
      setLineItems([]);
    }
  }

  function handleKeepEdits() {
    if (!doc) return;
    lastSyncedUpdatedAtRef.current = doc.updatedAt;
    setHasBackgroundUpdate(false);
  }

  function handleDocTypeChange(next: DocTypeSelection) {
    setDocType(next);
    if (doc?.extractedDoc) {
      markDirty(true);
    }
  }

  function handleFieldValueChange(fieldKey: string, nextRaw: string) {
    setFields((prev) => {
      const existing = prev[fieldKey];
      if (!existing) return prev;
      return {
        ...prev,
        [fieldKey]: {
          ...existing,
          value: parseEditableValue(nextRaw, existing.value),
          confidence: 1,
        },
      };
    });
    markDirty(true);
  }

  function handleAddField(key: string, value: string) {
    setFields((prev) => ({
      ...prev,
      [key]: { value, confidence: 1 },
    }));
    markDirty(true);
  }

  function handleDeleteField(fieldKey: string) {
    setFields((prev) => {
      const next = { ...prev };
      delete next[fieldKey];
      return next;
    });
    markDirty(true);
  }

  function handleVerifyField(fieldKey: string) {
    setFields((prev) => {
      const existing = prev[fieldKey];
      if (!existing) return prev;
      return {
        ...prev,
        [fieldKey]: { ...existing, confidence: 1 },
      };
    });
    markDirty(true);
  }

  function handleLineItemChange(index: number, patch: Partial<LineItem>) {
    setLineItems((prev) =>
      prev.map((item, idx) => (idx === index ? { ...item, ...patch } : item)),
    );
    markDirty(true);
  }

  function handleAddLineItem() {
    setLineItems((prev) => [
      ...prev,
      { description: '', quantity: 1, unitPrice: 0, total: 0, confidence: 1 },
    ]);
    markDirty(true);
  }

  function handleDeleteLineItem(index: number) {
    setLineItems((prev) => prev.filter((_, idx) => idx !== index));
    markDirty(true);
  }

  function handleReviewAction(action: 'save' | 'reject' | 'approve', busyKey?: string) {
    if (!doc) return;
    void runAction(busyKey ?? action, async () => {
      await onReview(doc.id, action, {
        documentType: resolvedReviewDocType,
        fields,
        lineItems,
      });
      markDirty(false);
      setHasBackgroundUpdate(false);
    });
  }

  return (
    <div className="flex h-full flex-col overflow-hidden">
      {/* Top Workbench Header & Pipeline Step Bar */}
      <header className="shrink-0 border-b border-[#E4E2DC] bg-white px-5 py-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            <button
              type="button"
              onClick={onBack}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#DDD9CE] bg-[#FAF9F6] px-2.5 py-1.5 text-xs font-semibold text-[#141517] transition hover:bg-[#EFECE4]"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Queue
            </button>
            <div className="min-w-0">
              <div className="flex items-center gap-2.5">
                <h1 className="truncate text-sm font-extrabold text-[#141517]">{doc.filename}</h1>
                <StatusBadge status={doc.status} />
                {dirty && (
                  <span className="rounded bg-amber-100 px-1.5 py-0.5 font-mono-tabular text-[10px] font-semibold text-amber-900">
                    Unsaved edits
                  </span>
                )}
              </div>
              <div className="mt-0.5 flex flex-wrap items-center gap-2 font-mono-tabular text-[11px] text-[#6B7078]">
                <span>ID: {doc.id.slice(0, 12)}</span>
                <span>·</span>
                <span>{doc.mimeType}</span>
                <span>·</span>
                <span>{formatBytes(doc.fileSize)}</span>
                {doc.ocrProviderId && (
                  <>
                    <span>·</span>
                    {doc.ocrProviderId === 'mcp-harness' ? (
                      <span className="inline-flex items-center gap-1 rounded-full border border-indigo-200 bg-indigo-50 px-2 py-0.5 font-sans text-[10px] font-semibold text-indigo-800">
                        MCP Harness OCR
                      </span>
                    ) : (
                      <span>OCR: {doc.ocrProviderId}</span>
                    )}
                  </>
                )}
              </div>
            </div>
          </div>

          {/* Pipeline Quick Step Bar */}
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              disabled={busyAction !== null}
              onClick={() => void runAction('ocr', () => onRunOcr(doc.id))}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold transition disabled:opacity-50 ${
                step1Done
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-900 hover:bg-emerald-100'
                  : 'border-[#141517] bg-[#141517] text-white hover:border-[#1D4ED8] hover:bg-[#1D4ED8]'
              }`}
            >
              {busyAction === 'ocr' ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Play className="h-3 w-3" />
              )}
              1. Run OCR
            </button>

            <span className="text-[#C5C1B6]">→</span>

            <button
              type="button"
              disabled={!step1Done || busyAction !== null}
              onClick={() =>
                void runAction('extract', async () => {
                  markDirty(false);
                  setHasBackgroundUpdate(false);
                  await onRunExtract(doc.id, docType === 'auto' ? undefined : docType);
                })
              }
              className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold transition disabled:opacity-40 ${
                step2Done
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-900 hover:bg-emerald-100'
                  : 'border-indigo-600 bg-indigo-600 text-white hover:bg-indigo-700'
              }`}
            >
              {busyAction === 'extract' ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Sparkles className="h-3.5 w-3.5" />
              )}
              2. Extract Fields
            </button>

            <span className="text-[#C5C1B6]">→</span>

            <button
              type="button"
              disabled={!step2Done || busyAction !== null}
              onClick={() => handleReviewAction('approve', 'approve')}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold transition disabled:opacity-40 ${
                step3Done
                  ? 'border-emerald-300 bg-emerald-50 text-emerald-900'
                  : 'border-emerald-700 bg-emerald-700 text-white hover:bg-emerald-800'
              }`}
            >
              {busyAction === 'approve' ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <CheckCircle2 className="h-3.5 w-3.5" />
              )}
              3. Approve
            </button>

            <span className="text-[#C5C1B6]">→</span>

            <button
              type="button"
              disabled={!canSyncLive || busyAction !== null}
              onClick={() =>
                void runAction('sync-live', async () => {
                  await onSync(doc.id, {
                    integrationId: selectedIntegrationId,
                    targetEntity: selectedEntity,
                    dryRun: false,
                  });
                })
              }
              className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold transition disabled:opacity-40 ${
                step4Done
                  ? 'border-emerald-300 bg-emerald-600 text-white'
                  : 'border-[#1D4ED8] bg-[#1D4ED8] text-white hover:bg-[#1E40AF]'
              }`}
            >
              {busyAction === 'sync-live' ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Send className="h-3.5 w-3.5" />
              )}
              4. Push to ERP
            </button>
          </div>
        </div>
      </header>

      {/* Split Pane Body */}
      <div className="grid min-h-0 flex-1 grid-cols-1 lg:grid-cols-2">
        <SourcePreviewPane document={doc} ocrInspection={ocrInspection} />

        <section className="min-h-0 overflow-y-auto bg-[#F6F5F0] p-5">
          <div className="space-y-5">
            <ExtractedFieldsEditor
              document={doc}
              docType={docType}
              fields={fields}
              hasBackgroundUpdate={hasBackgroundUpdate}
              onDocTypeChange={handleDocTypeChange}
              onFieldValueChange={handleFieldValueChange}
              onAddField={handleAddField}
              onDeleteField={handleDeleteField}
              onVerifyField={handleVerifyField}
              onReloadLatest={handleReloadLatest}
              onKeepEdits={handleKeepEdits}
            />

            <LineItemsEditor
              lineItems={lineItems}
              canReview={Boolean(doc.extractedDoc)}
              busyAction={busyAction}
              onLineItemChange={handleLineItemChange}
              onAddLineItem={handleAddLineItem}
              onDeleteLineItem={handleDeleteLineItem}
              onReviewAction={(action) =>
                handleReviewAction(action, action === 'approve' ? 'approve-bar' : action)
              }
            />

            <IntegrationSyncPanel
              document={doc}
              integrations={integrations}
              selectedIntegrationId={selectedIntegrationId}
              selectedEntity={selectedEntity}
              supportedEntities={activeAdapter?.supportedEntities ?? ['invoice']}
              canSyncLive={canSyncLive}
              busyAction={busyAction}
              dryRunPreview={dryRunPreview}
              onSelectIntegration={(id) => {
                setSelectedIntegrationId(id);
                setDryRunPreview(null);
              }}
              onSelectEntity={(entity) => {
                setSelectedEntity(entity);
                setDryRunPreview(null);
              }}
              onDryRun={() =>
                void runAction('dry-run', async () => {
                  const res = await onSync(doc.id, {
                    integrationId: selectedIntegrationId,
                    targetEntity: selectedEntity,
                    dryRun: true,
                  });
                  if (res) setDryRunPreview(res);
                })
              }
              onPushLive={() =>
                void runAction('push-live', async () => {
                  await onSync(doc.id, {
                    integrationId: selectedIntegrationId,
                    targetEntity: selectedEntity,
                    dryRun: false,
                  });
                })
              }
              onDismissDryRun={() => setDryRunPreview(null)}
            />

            <AuditTimeline auditEvents={auditEvents} />
          </div>
        </section>
      </div>
    </div>
  );
}
