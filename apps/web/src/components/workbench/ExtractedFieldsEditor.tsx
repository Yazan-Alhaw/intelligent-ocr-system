import { useState } from 'react';
import {
  AlertTriangle,
  Check,
  Plus,
  RefreshCw,
  Trash2,
  XCircle,
} from 'lucide-react';
import type { DocumentJob, DocumentType, ExtractedField } from '../../types';
import { AiModeBadge, ConfidencePill } from '../StatusBadge';

export type DocTypeSelection = DocumentType | 'auto';

const DOCUMENT_TYPES: Array<{ value: DocumentType; label: string }> = [
  { value: 'invoice', label: 'Invoice' },
  { value: 'receipt', label: 'Receipt' },
  { value: 'purchase_order', label: 'Purchase Order' },
  { value: 'contact', label: 'Contact' },
  { value: 'generic', label: 'Generic Document' },
];

interface ExtractedFieldsEditorProps {
  document: DocumentJob;
  docType: DocTypeSelection;
  fields: Record<string, ExtractedField>;
  hasBackgroundUpdate: boolean;
  onDocTypeChange: (next: DocTypeSelection) => void;
  onFieldValueChange: (fieldKey: string, nextRaw: string) => void;
  onAddField: (key: string, value: string) => void;
  onDeleteField: (fieldKey: string) => void;
  onVerifyField: (fieldKey: string) => void;
  onReloadLatest: () => void;
  onKeepEdits: () => void;
}

export function ExtractedFieldsEditor({
  document: doc,
  docType,
  fields,
  hasBackgroundUpdate,
  onDocTypeChange,
  onFieldValueChange,
  onAddField,
  onDeleteField,
  onVerifyField,
  onReloadLatest,
  onKeepEdits,
}: ExtractedFieldsEditorProps) {
  const [addingField, setAddingField] = useState(false);
  const [newFieldKey, setNewFieldKey] = useState('');
  const [newFieldVal, setNewFieldVal] = useState('');

  function handleSubmitNewField() {
    const trimmedKey = newFieldKey.trim();
    if (!trimmedKey) return;
    onAddField(trimmedKey, newFieldVal);
    setNewFieldKey('');
    setNewFieldVal('');
    setAddingField(false);
  }

  return (
    <>
      {doc.errorMessage && (
        <div className="flex items-start gap-2.5 rounded-xl border border-rose-200 bg-rose-50 p-3.5 text-xs text-rose-900">
          <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
          <div>
            <div className="font-bold">Pipeline Error</div>
            <div className="mt-0.5 font-mono-tabular">{doc.errorMessage}</div>
          </div>
        </div>
      )}

      {hasBackgroundUpdate && (
        <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-950">
          <div className="flex items-center gap-2">
            <RefreshCw className="h-4 w-4 shrink-0 text-amber-700" />
            <span>
              <strong>Document updated in the background.</strong> Reload latest changes?
            </span>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={onReloadLatest}
              className="rounded-md bg-amber-900 px-2.5 py-1 text-[11px] font-semibold text-white transition hover:bg-amber-800"
            >
              Reload latest
            </button>
            <button
              type="button"
              onClick={onKeepEdits}
              className="rounded-md border border-amber-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-amber-900 transition hover:bg-amber-100"
            >
              Keep my edits
            </button>
          </div>
        </div>
      )}

      {/* Extraction Header & Metadata */}
      <div className="rounded-xl border border-[#E4E2DC] bg-white p-4 shadow-[0_1px_2px_rgba(20,21,23,0.03)]">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div>
              <label
                htmlFor="wb-doc-type"
                className="block font-mono-tabular text-[10px] font-semibold uppercase tracking-wider text-[#6B7078]"
              >
                Document Type
              </label>
              <select
                id="wb-doc-type"
                value={docType}
                onChange={(e) => onDocTypeChange(e.target.value as DocTypeSelection)}
                className="mt-1 rounded-lg border border-[#D8D5CC] bg-[#FAF9F6] px-2.5 py-1.5 text-xs font-bold text-[#141517] focus:border-[#1D4ED8] focus:outline-none"
              >
                <option value="auto">Auto-detect</option>
                {DOCUMENT_TYPES.map((dt) => (
                  <option key={dt.value} value={dt.value}>
                    {dt.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <div className="font-mono-tabular text-[10px] font-semibold uppercase tracking-wider text-[#6B7078]">
                Confidence
              </div>
              <div className="mt-1.5">
                <ConfidencePill
                  value={doc.extractedDoc?.overallConfidence ?? doc.overallConfidence}
                />
              </div>
            </div>

            <div>
              <div className="font-mono-tabular text-[10px] font-semibold uppercase tracking-wider text-[#6B7078]">
                Extracted By
              </div>
              <div className="mt-1.5 flex items-center gap-1.5">
                <AiModeBadge mode={doc.extractedDoc?.extractedBy.mode ?? doc.aiMode} />
                {doc.extractedDoc?.extractedBy.actor && (
                  <span className="font-mono-tabular text-[10px] text-[#6B7078]">
                    ({doc.extractedDoc.extractedBy.actor})
                  </span>
                )}
              </div>
            </div>
          </div>
        </div>

        {/* Warnings Alert */}
        {doc.extractedDoc && doc.extractedDoc.warnings.length > 0 && (
          <div className="mt-3.5 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
            <div className="flex items-center gap-1.5 font-bold">
              <AlertTriangle className="h-3.5 w-3.5 text-amber-600" />
              Extraction Warnings ({doc.extractedDoc.warnings.length})
            </div>
            <ul className="mt-1 list-disc space-y-0.5 pl-5 text-[11px]">
              {doc.extractedDoc.warnings.map((w, i) => (
                <li key={i}>{w}</li>
              ))}
            </ul>
          </div>
        )}
      </div>

      {/* Editable Fields Editor */}
      <div className="rounded-xl border border-[#E4E2DC] bg-white p-4 shadow-[0_1px_2px_rgba(20,21,23,0.03)]">
        <div className="flex items-center justify-between border-b border-[#EFECE4] pb-3">
          <div>
            <h2 className="text-xs font-bold uppercase tracking-wider text-[#141517]">
              Extracted Fields
            </h2>
            <p className="text-[11px] text-[#6B7078]">
              Inline review & correction — edited or verified fields are set to 100% confidence.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setAddingField((v) => !v)}
            className="inline-flex items-center gap-1 rounded-md border border-[#DDD9CE] bg-[#FAF9F6] px-2.5 py-1 text-[11px] font-semibold text-[#141517] hover:border-[#1D4ED8] hover:text-[#1D4ED8]"
          >
            <Plus className="h-3.5 w-3.5" />
            Add Field
          </button>
        </div>

        {addingField && (
          <div className="mt-3 flex flex-wrap items-center gap-2 rounded-lg border border-indigo-200 bg-indigo-50/50 p-2.5">
            <input
              type="text"
              placeholder="Field key (e.g. poNumber)"
              value={newFieldKey}
              onChange={(e) => setNewFieldKey(e.target.value)}
              className="flex-1 rounded-md border border-[#D8D5CC] bg-white px-2.5 py-1.5 font-mono-tabular text-xs focus:border-[#1D4ED8] focus:outline-none"
            />
            <input
              type="text"
              placeholder="Value"
              value={newFieldVal}
              onChange={(e) => setNewFieldVal(e.target.value)}
              className="flex-1 rounded-md border border-[#D8D5CC] bg-white px-2.5 py-1.5 text-xs focus:border-[#1D4ED8] focus:outline-none"
            />
            <button
              type="button"
              onClick={handleSubmitNewField}
              className="rounded-md bg-[#141517] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#1D4ED8]"
            >
              Add
            </button>
          </div>
        )}

        {Object.keys(fields).length === 0 ? (
          <div className="py-8 text-center text-xs text-[#6B7078]">
            No structured fields yet. Click &ldquo;2. Extract Fields&rdquo; or let an MCP harness
            submit structured data.
          </div>
        ) : (
          <div className="mt-3 grid gap-2.5 sm:grid-cols-2">
            {Object.entries(fields).map(([key, field]) => (
              <div
                key={key}
                className="rounded-lg border border-[#EAE8E1] bg-[#FAF9F6] p-2.5 transition focus-within:border-[#1D4ED8] focus-within:bg-white"
              >
                <div className="flex items-center justify-between gap-1.5">
                  <label
                    htmlFor={`field-${key}`}
                    className="truncate font-mono-tabular text-[11px] font-semibold text-[#5A5E66]"
                  >
                    {key}
                  </label>
                  <div className="flex shrink-0 items-center gap-1">
                    <ConfidencePill value={field.confidence} compact />
                    {field.confidence < 1 && (
                      <button
                        type="button"
                        onClick={() => onVerifyField(key)}
                        title="Verify field (100%)"
                        className="rounded p-0.5 text-[#6B7078] hover:bg-emerald-50 hover:text-emerald-700"
                      >
                        <Check className="h-3 w-3" />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => onDeleteField(key)}
                      title="Delete field"
                      className="rounded p-0.5 text-[#8C8F96] hover:bg-rose-50 hover:text-rose-600"
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  </div>
                </div>
                <input
                  id={`field-${key}`}
                  type="text"
                  value={
                    field.value === null || field.value === undefined
                      ? ''
                      : String(field.value)
                  }
                  onChange={(e) => onFieldValueChange(key, e.target.value)}
                  className="mt-1.5 w-full rounded border border-[#E0DDD5] bg-white px-2.5 py-1.5 font-mono-tabular text-xs font-medium text-[#141517] focus:border-[#1D4ED8] focus:outline-none"
                />
              </div>
            ))}
          </div>
        )}
      </div>
    </>
  );
}
