import { useRef, useState } from 'react';
import {
  ArrowUpRight,
  FileImage,
  FileText,
  FlaskConical,
  Loader2,
  Play,
  RefreshCw,
  Sparkles,
  UploadCloud,
} from 'lucide-react';
import {
  AiModeBadge,
  ConfidenceBar,
  StatusBadge,
} from '../components/StatusBadge';
import type { DocumentJob, DocumentStatus, OCRPluginInfo, SampleInfo } from '../types';
import { formatBytes, formatShortId, formatTimestamp } from '../utils/format';

type StatusFilterKey =
  | 'all'
  | 'uploaded'
  | 'processing'
  | 'ocr_completed'
  | 'pending_review'
  | 'approved'
  | 'rejected'
  | 'synced'
  | 'failed';

const FILTER_PILLS: Array<{ key: StatusFilterKey; label: string }> = [
  { key: 'all', label: 'All' },
  { key: 'uploaded', label: 'Uploaded' },
  { key: 'processing', label: 'Processing' },
  { key: 'ocr_completed', label: 'OCR Ready' },
  { key: 'pending_review', label: 'Pending Review' },
  { key: 'approved', label: 'Approved' },
  { key: 'rejected', label: 'Rejected' },
  { key: 'synced', label: 'Synced' },
  { key: 'failed', label: 'Failed' },
];

const FALLBACK_OCR_PROVIDERS: Array<{ id: string; name: string }> = [
  { id: 'mock-ocr', name: 'Mock OCR (mock-ocr)' },
  { id: 'pdf-text', name: 'PDF Text (pdf-text)' },
  { id: 'tesseract', name: 'Tesseract (tesseract)' },
  { id: 'vlm-ocr', name: 'Vision LLM OCR (vlm-ocr)' },
];

function matchesFilter(status: DocumentStatus, filter: StatusFilterKey): boolean {
  if (filter === 'all') return true;
  if (filter === 'processing') {
    return (
      status === 'ocr_queued' ||
      status === 'ocr_processing' ||
      status === 'ai_structuring' ||
      status === 'syncing'
    );
  }
  return status === filter;
}

interface QueueViewProps {
  documents: DocumentJob[];
  samples: SampleInfo[];
  ocrPlugins: OCRPluginInfo[];
  lastSyncedAt: Date | null;
  isRefreshing: boolean;
  onRefresh: () => void;
  onUpload: (input: { file: File; ocrProviderId: string; autoOcr: boolean }) => Promise<void>;
  onLoadSample: (sampleName: string, ocrProviderId: string, autoOcr: boolean) => Promise<void>;
  onOpenWorkbench: (docId: string) => void;
  onRunOcr: (docId: string) => Promise<void>;
  onRunExtract: (docId: string) => Promise<void>;
}

export function QueueView({
  documents,
  samples,
  ocrPlugins,
  lastSyncedAt,
  isRefreshing,
  onRefresh,
  onUpload,
  onLoadSample,
  onOpenWorkbench,
  onRunOcr,
  onRunExtract,
}: QueueViewProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [ocrProviderId, setOcrProviderId] = useState<string>('auto');
  const [autoOcr, setAutoOcr] = useState<boolean>(true);
  const [uploading, setUploading] = useState<boolean>(false);
  const [loadingSample, setLoadingSample] = useState<string | null>(null);
  const [busyDocId, setBusyDocId] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<StatusFilterKey>('all');

  const providerOptions = [
    { id: 'auto', name: 'Auto (Best Fit)' },
    ...(ocrPlugins.length > 0
      ? ocrPlugins.map((p) => ({ id: p.id, name: `${p.name} (${p.id})` }))
      : FALLBACK_OCR_PROVIDERS),
  ];

  async function handleFiles(files: FileList | null) {
    if (!files || files.length === 0) return;
    setUploading(true);
    try {
      for (const file of Array.from(files)) {
        await onUpload({ file, ocrProviderId, autoOcr });
      }
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  }

  async function handleSampleClick(name: string) {
    setLoadingSample(name);
    try {
      await onLoadSample(name, ocrProviderId, autoOcr);
    } finally {
      setLoadingSample(null);
    }
  }

  async function handleQuickAction(docId: string, fn: (id: string) => Promise<void>) {
    setBusyDocId(docId);
    try {
      await fn(docId);
    } finally {
      setBusyDocId(null);
    }
  }

  const filteredDocs = documents.filter((doc) => matchesFilter(doc.status, statusFilter));

  const filterCounts = FILTER_PILLS.reduce<Record<StatusFilterKey, number>>(
    (acc, pill) => {
      acc[pill.key] = documents.filter((d) => matchesFilter(d.status, pill.key)).length;
      return acc;
    },
    {
      all: 0,
      uploaded: 0,
      processing: 0,
      ocr_completed: 0,
      pending_review: 0,
      approved: 0,
      rejected: 0,
      synced: 0,
      failed: 0,
    },
  );

  return (
    <div className="animate-fade-in mx-auto max-w-[1440px] space-y-6 p-6 lg:p-8">
      {/* Header row */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="font-mono-tabular text-[11px] font-semibold uppercase tracking-widest text-[#6B7078]">
            Document Intake & Processing Pipeline
          </div>
          <h1 className="mt-1 text-2xl font-extrabold tracking-tight text-[#141517]">
            Document Queue & Upload
          </h1>
        </div>

        <div className="flex items-center gap-3">
          <div className="flex items-center gap-2 rounded-full border border-[#E4E2DC] bg-white px-3 py-1.5 text-xs text-[#5A5E66]">
            <span className="h-2 w-2 rounded-full bg-emerald-500 animate-pulse" />
            <span className="font-medium">Live sync</span>
            {lastSyncedAt && (
              <span className="font-mono-tabular text-[11px] text-[#8C8F96]">
                · {lastSyncedAt.toLocaleTimeString()}
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={onRefresh}
            disabled={isRefreshing}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#D2CFC6] bg-white px-3 py-1.5 text-xs font-semibold text-[#141517] shadow-2xs transition hover:bg-[#FAF9F6] disabled:opacity-60"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${isRefreshing ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>
      </div>

      {/* Upload Dropzone + Controls */}
      <section className="rounded-xl border border-[#E4E2DC] bg-white p-5 shadow-[0_1px_2px_rgba(20,21,23,0.03)]">
        <div className="grid gap-5 lg:grid-cols-[1fr_300px]">
          {/* Dropzone */}
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setIsDragging(false);
              void handleFiles(e.dataTransfer.files);
            }}
            onClick={() => fileInputRef.current?.click()}
            className={`paper-grid group flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed px-6 py-8 text-center transition-all ${
              isDragging
                ? 'border-[#1D4ED8] bg-[#EFF6FF]/60'
                : 'border-[#D5D2C9] hover:border-[#1D4ED8]/70 hover:bg-[#F7F6F2]'
            }`}
          >
            <input
              ref={fileInputRef}
              type="file"
              multiple
              accept=".png,.jpg,.jpeg,.webp,.pdf,.txt,.md,.csv"
              className="hidden"
              onChange={(e) => void handleFiles(e.target.files)}
            />
            <div className="flex h-11 w-11 items-center justify-center rounded-xl border border-[#E4E2DC] bg-white text-[#1D4ED8] shadow-2xs transition group-hover:scale-105">
              {uploading ? (
                <Loader2 className="h-5 w-5 animate-spin" />
              ) : (
                <UploadCloud className="h-5 w-5" />
              )}
            </div>
            <p className="mt-3 text-sm font-bold text-[#141517]">
              {uploading
                ? 'Uploading document to queue…'
                : 'Drop invoices, receipts, POs, or PDFs here'}
            </p>
            <p className="mt-1 text-xs text-[#6B7078]">
              Supports PNG, JPG, WebP, PDF, and TXT up to 25 MB · Click to browse
            </p>
          </div>

          {/* Upload Options */}
          <div className="flex flex-col justify-between rounded-xl border border-[#ECEAE3] bg-[#FAF9F6] p-4">
            <div className="space-y-4">
              <div>
                <label
                  htmlFor="ocr-provider-select"
                  className="block font-mono-tabular text-[10px] font-semibold uppercase tracking-wider text-[#6B7078]"
                >
                  OCR Provider
                </label>
                <select
                  id="ocr-provider-select"
                  value={ocrProviderId}
                  onChange={(e) => setOcrProviderId(e.target.value)}
                  className="mt-1.5 w-full rounded-lg border border-[#D8D5CC] bg-white px-3 py-2 text-xs font-semibold text-[#141517] focus:border-[#1D4ED8] focus:outline-none"
                >
                  {providerOptions.map((opt) => (
                    <option key={opt.id} value={opt.id}>
                      {opt.name}
                    </option>
                  ))}
                </select>
              </div>

              <label className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-[#E4E2DC] bg-white px-3 py-2.5">
                <input
                  type="checkbox"
                  checked={autoOcr}
                  onChange={(e) => setAutoOcr(e.target.checked)}
                  className="mt-0.5 h-4 w-4 rounded border-[#D2CFC6] accent-[#1D4ED8]"
                />
                <span>
                  <span className="block text-xs font-semibold text-[#141517]">
                    Auto-run OCR on upload
                  </span>
                  <span className="block text-[11px] text-[#6B7078]">
                    Dispatches immediately to Worker Thread pool
                  </span>
                </span>
              </label>
            </div>

            <div className="mt-4 border-t border-[#E4E2DC] pt-3 font-mono-tabular text-[11px] text-[#6B7078]">
              Updates from Worker Threads & external MCP harnesses appear live every 2.5s.
            </div>
          </div>
        </div>

        {/* 1-Click Sample Fixtures Bar */}
        <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-[#EFECE4] pt-4">
          <span className="inline-flex items-center gap-1.5 font-mono-tabular text-[11px] font-semibold uppercase tracking-wider text-[#6B7078]">
            <FlaskConical className="h-3.5 w-3.5 text-[#1D4ED8]" />
            1-Click Samples:
          </span>
          {samples.length === 0 ? (
            <span className="text-xs text-[#8C8F96]">No sample fixtures found</span>
          ) : (
            samples.map((sample) => {
              const isBusy = loadingSample === sample.name;
              const isImage = sample.mimeType.startsWith('image/');
              return (
                <button
                  key={sample.name}
                  type="button"
                  disabled={loadingSample !== null}
                  onClick={() => void handleSampleClick(sample.name)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#DDD9CE] bg-[#FAF9F6] px-3 py-1.5 text-xs font-semibold text-[#141517] transition hover:border-[#1D4ED8] hover:bg-[#EFF6FF] hover:text-[#1D4ED8] disabled:opacity-50"
                >
                  {isBusy ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin text-[#1D4ED8]" />
                  ) : isImage ? (
                    <FileImage className="h-3.5 w-3.5 text-[#6B7078]" />
                  ) : (
                    <FileText className="h-3.5 w-3.5 text-[#6B7078]" />
                  )}
                  <span>{sample.filename}</span>
                  <span className="font-mono-tabular text-[10px] text-[#8C8F96]">
                    {formatBytes(sample.size)}
                  </span>
                </button>
              );
            })
          )}
        </div>
      </section>

      {/* Filter Pills + Document Table */}
      <section className="overflow-hidden rounded-xl border border-[#E4E2DC] bg-white shadow-[0_1px_2px_rgba(20,21,23,0.03)]">
        {/* Status Filter Pills */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E4E2DC] bg-[#FAF9F6] px-4 py-3">
          <div className="flex flex-wrap items-center gap-1.5">
            {FILTER_PILLS.map((pill) => {
              const active = statusFilter === pill.key;
              return (
                <button
                  key={pill.key}
                  type="button"
                  onClick={() => setStatusFilter(pill.key)}
                  className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-semibold transition ${
                    active
                      ? 'border-[#141517] bg-[#141517] text-white'
                      : 'border-[#E0DDD5] bg-white text-[#5A5E66] hover:border-[#C5C1B6] hover:text-[#141517]'
                  }`}
                >
                  <span>{pill.label}</span>
                  <span
                    className={`font-mono-tabular text-[10px] ${
                      active ? 'text-stone-300' : 'text-[#8C8F96]'
                    }`}
                  >
                    {filterCounts[pill.key]}
                  </span>
                </button>
              );
            })}
          </div>
          <div className="font-mono-tabular text-[11px] text-[#6B7078]">
            Showing {filteredDocs.length} of {documents.length}
          </div>
        </div>

        {/* Table */}
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left">
            <thead>
              <tr className="border-b border-[#E4E2DC] bg-[#FDFCF9] font-mono-tabular text-[10px] font-semibold uppercase tracking-wider text-[#6B7078]">
                <th className="px-4 py-3">Document</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">OCR Provider</th>
                <th className="px-4 py-3">AI Mode</th>
                <th className="px-4 py-3">Confidence</th>
                <th className="px-4 py-3">Updated</th>
                <th className="px-4 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#EFECE4] text-sm">
              {filteredDocs.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-14 text-center">
                    <div className="mx-auto max-w-sm">
                      <p className="text-sm font-semibold text-[#141517]">
                        No documents match this filter
                      </p>
                      <p className="mt-1 text-xs text-[#6B7078]">
                        Upload a document above or click any 1-click sample fixture to run the pipeline.
                      </p>
                    </div>
                  </td>
                </tr>
              ) : (
                filteredDocs.map((doc) => {
                  const isBusy = busyDocId === doc.id;
                  const canRunOcr =
                    doc.status === 'uploaded' ||
                    doc.status === 'failed' ||
                    doc.status === 'ocr_completed';
                  const canExtract = Boolean(doc.ocrResult);

                  return (
                    <tr
                      key={doc.id}
                      onClick={() => onOpenWorkbench(doc.id)}
                      className="group cursor-pointer transition-colors hover:bg-[#FAF9F6]"
                    >
                      <td className="px-4 py-3.5">
                        <div className="flex items-center gap-3">
                          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[#E4E2DC] bg-[#FAF9F6] text-[#5A5E66] group-hover:border-[#1D4ED8]/40 group-hover:text-[#1D4ED8]">
                            {doc.mimeType.startsWith('image/') ? (
                              <FileImage className="h-4 w-4" />
                            ) : (
                              <FileText className="h-4 w-4" />
                            )}
                          </div>
                          <div className="min-w-0">
                            <div className="max-w-[260px] truncate text-[13px] font-bold text-[#141517] group-hover:text-[#1D4ED8]">
                              {doc.filename}
                            </div>
                            <div className="flex items-center gap-2 font-mono-tabular text-[11px] text-[#8C8F96]">
                              <span>{formatShortId(doc.id)}</span>
                              <span>·</span>
                              <span>{formatBytes(doc.fileSize)}</span>
                              {doc.extractedDoc?.documentType && (
                                <>
                                  <span>·</span>
                                  <span className="uppercase text-[#5A5E66]">
                                    {doc.extractedDoc.documentType.replace('_', ' ')}
                                  </span>
                                </>
                              )}
                            </div>
                          </div>
                        </div>
                      </td>

                      <td className="px-4 py-3.5">
                        <StatusBadge status={doc.status} />
                        {doc.errorMessage && (
                          <div
                            title={doc.errorMessage}
                            className="mt-1 max-w-[180px] truncate text-[11px] text-rose-700"
                          >
                            {doc.errorMessage}
                          </div>
                        )}
                      </td>

                      <td className="px-4 py-3.5 font-mono-tabular text-xs text-[#5A5E66]">
                        {doc.ocrProviderId === 'mcp-harness' ? (
                          <span className="inline-flex items-center gap-1 rounded-full border border-indigo-200 bg-indigo-50 px-2.5 py-0.5 font-sans text-[11px] font-semibold text-indigo-800">
                            MCP Harness OCR
                          </span>
                        ) : (
                          (doc.ocrProviderId ?? '—')
                        )}
                      </td>

                      <td className="px-4 py-3.5">
                        <AiModeBadge mode={doc.aiMode ?? doc.extractedDoc?.extractedBy.mode} />
                      </td>

                      <td className="px-4 py-3.5">
                        <ConfidenceBar
                          value={doc.overallConfidence ?? doc.ocrResult?.averageConfidence}
                        />
                      </td>

                      <td className="px-4 py-3.5 font-mono-tabular text-xs text-[#6B7078]">
                        {formatTimestamp(doc.updatedAt)}
                      </td>

                      <td
                        className="px-4 py-3.5 text-right"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <div className="inline-flex items-center gap-1.5">
                          {canRunOcr && (
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void handleQuickAction(doc.id, onRunOcr)}
                              title="Run OCR"
                              className="inline-flex items-center gap-1 rounded-md border border-[#DDD9CE] bg-white px-2.5 py-1 text-[11px] font-semibold text-[#141517] transition hover:border-[#1D4ED8] hover:text-[#1D4ED8] disabled:opacity-50"
                            >
                              {isBusy ? (
                                <Loader2 className="h-3 w-3 animate-spin" />
                              ) : (
                                <Play className="h-3 w-3" />
                              )}
                              Run OCR
                            </button>
                          )}
                          {canExtract && (
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void handleQuickAction(doc.id, onRunExtract)}
                              title="Extract structured fields"
                              className="inline-flex items-center gap-1 rounded-md border border-[#DDD9CE] bg-white px-2.5 py-1 text-[11px] font-semibold text-[#141517] transition hover:border-indigo-500 hover:text-indigo-700 disabled:opacity-50"
                            >
                              <Sparkles className="h-3 w-3" />
                              Extract
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => onOpenWorkbench(doc.id)}
                            className="inline-flex items-center gap-1 rounded-md bg-[#141517] px-2.5 py-1 text-[11px] font-semibold text-white transition hover:bg-[#1D4ED8]"
                          >
                            Workbench
                            <ArrowUpRight className="h-3 w-3" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
