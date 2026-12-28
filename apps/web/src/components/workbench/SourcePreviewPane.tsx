import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Copy,
  Eye,
  FileCode2,
  FileText,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { api } from '../../api/client';
import type { DocumentJob, DocumentOcrInspection } from '../../types';

type SourceTab = 'file' | 'markdown' | 'json';

interface SourcePreviewPaneProps {
  document: DocumentJob;
  ocrInspection?: DocumentOcrInspection | null;
}

export function SourcePreviewPane({
  document: doc,
  ocrInspection,
}: SourcePreviewPaneProps) {
  const [sourceTab, setSourceTab] = useState<SourceTab>('file');
  const [zoomed, setZoomed] = useState(false);
  const [textPreview, setTextPreview] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // Reset zoom when switching documents
  useEffect(() => {
    setZoomed(false);
  }, [doc.id]);

  // Load plain text preview when viewing text files
  useEffect(() => {
    const isText =
      doc.mimeType.startsWith('text/') ||
      doc.mimeType === 'application/json' ||
      doc.filename.endsWith('.txt') ||
      doc.filename.endsWith('.md');
    if (!isText) {
      setTextPreview(null);
      return;
    }
    let cancelled = false;
    fetch(api.getDocumentFileUrl(doc.id))
      .then((res) => (res.ok ? res.text() : Promise.reject(new Error('Failed to load text'))))
      .then((txt) => {
        if (!cancelled) setTextPreview(txt);
      })
      .catch(() => {
        if (!cancelled) setTextPreview(null);
      });
    return () => {
      cancelled = true;
    };
  }, [doc.id, doc.mimeType, doc.filename]);

  async function copyText(key: string, text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey((prev) => (prev === key ? null : prev)), 1800);
    } catch {
      // ignore clipboard errors
    }
  }

  const fileUrl = api.getDocumentFileUrl(doc.id);
  const isImage = doc.mimeType.startsWith('image/');
  const isPdf = doc.mimeType === 'application/pdf' || doc.filename.toLowerCase().endsWith('.pdf');
  const isScannedPdf =
    doc.ocrResult?.metadata?.isLikelyScanned === true ||
    ocrInspection?.category === 'scanned-pdf';

  return (
    <section className="flex min-h-0 flex-col border-b border-[#E4E2DC] bg-[#FAF9F6] lg:border-b-0 lg:border-r">
      <div className="flex shrink-0 items-center justify-between border-b border-[#E4E2DC] bg-white px-4 py-2.5">
        <div className="flex items-center gap-1">
          {(
            [
              { id: 'file', label: 'Original File', icon: Eye },
              { id: 'markdown', label: 'OCR Markdown', icon: FileText },
              { id: 'json', label: 'OCR JSON', icon: FileCode2 },
            ] as const
          ).map((tab) => {
            const Icon = tab.icon;
            const active = sourceTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setSourceTab(tab.id)}
                className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition ${
                  active
                    ? 'bg-[#141517] text-white'
                    : 'text-[#5A5E66] hover:bg-[#F2F0EA] hover:text-[#141517]'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                {tab.label}
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-2">
          {sourceTab === 'file' && isImage && (
            <button
              type="button"
              onClick={() => setZoomed((z) => !z)}
              className="inline-flex items-center gap-1 rounded-md border border-[#DDD9CE] bg-white px-2.5 py-1 text-[11px] font-semibold text-[#141517] hover:bg-[#FAF9F6]"
            >
              {zoomed ? <ZoomOut className="h-3.5 w-3.5" /> : <ZoomIn className="h-3.5 w-3.5" />}
              {zoomed ? 'Fit' : 'Zoom 150%'}
            </button>
          )}
          {sourceTab === 'markdown' && doc.ocrResult?.markdown && (
            <button
              type="button"
              onClick={() => void copyText('markdown', doc.ocrResult!.markdown)}
              className="inline-flex items-center gap-1 rounded-md border border-[#DDD9CE] bg-white px-2.5 py-1 text-[11px] font-semibold text-[#141517] hover:bg-[#FAF9F6]"
            >
              {copiedKey === 'markdown' ? (
                <Check className="h-3.5 w-3.5 text-emerald-600" />
              ) : (
                <Copy className="h-3.5 w-3.5" />
              )}
              {copiedKey === 'markdown' ? 'Copied' : 'Copy Markdown'}
            </button>
          )}
          {sourceTab === 'json' && doc.ocrResult && (
            <button
              type="button"
              onClick={() =>
                void copyText('ocr-json', JSON.stringify(doc.ocrResult, null, 2))
              }
              className="inline-flex items-center gap-1 rounded-md border border-[#DDD9CE] bg-white px-2.5 py-1 text-[11px] font-semibold text-[#141517] hover:bg-[#FAF9F6]"
            >
              {copiedKey === 'ocr-json' ? (
                <Check className="h-3.5 w-3.5 text-emerald-600" />
              ) : (
                <Copy className="h-3.5 w-3.5" />
              )}
              {copiedKey === 'ocr-json' ? 'Copied' : 'Copy JSON'}
            </button>
          )}
        </div>
      </div>

      {/* Viewer Body */}
      <div className="paper-grid min-h-0 flex-1 overflow-auto p-4">
        {isScannedPdf && (
          <div className="mb-3 flex items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50/90 px-3.5 py-2.5 text-xs text-amber-900">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
            <div>
              Scanned/image-based PDF detected (no text layer). Select a Vision OCR provider (
              <code className="font-mono-tabular font-semibold">vlm-ocr</code>) or let your
              connected MCP harness (e.g. Claude Code) scan this document via{' '}
              <code className="font-mono-tabular font-semibold">ocr_document</code>.
            </div>
          </div>
        )}

        {sourceTab === 'file' && (
          <div className="flex h-full min-h-[420px] items-start justify-center">
            {isImage ? (
              <img
                src={fileUrl}
                alt={doc.filename}
                onClick={() => setZoomed((z) => !z)}
                className={`cursor-zoom-in rounded-lg border border-[#DDD9CE] bg-white shadow-sm transition-all ${
                  zoomed
                    ? 'w-[150%] max-w-none cursor-zoom-out'
                    : 'max-h-full max-w-full object-contain'
                }`}
              />
            ) : isPdf ? (
              <iframe
                src={fileUrl}
                title={doc.filename}
                className="h-full min-h-[560px] w-full rounded-lg border border-[#DDD9CE] bg-white shadow-xs"
              />
            ) : textPreview !== null ? (
              <pre className="w-full whitespace-pre-wrap rounded-lg border border-[#DDD9CE] bg-white p-5 font-mono-tabular text-xs leading-relaxed text-[#141517] shadow-2xs">
                {textPreview}
              </pre>
            ) : (
              <div className="rounded-xl border border-[#E4E2DC] bg-white p-6 text-center">
                <p className="text-xs font-semibold text-[#141517]">
                  Inline preview unavailable for {doc.mimeType}
                </p>
                <a
                  href={fileUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="mt-2 inline-block text-xs font-semibold text-[#1D4ED8] hover:underline"
                >
                  Open raw file in new tab
                </a>
              </div>
            )}
          </div>
        )}

        {sourceTab === 'markdown' && (
          <div className="h-full">
            {doc.ocrResult ? (
              <div className="rounded-xl border border-[#E4E2DC] bg-white p-5 shadow-2xs">
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-[#EFECE4] pb-2.5 font-mono-tabular text-[11px] text-[#6B7078]">
                  <span className="inline-flex items-center gap-1.5">
                    <span>Provider:</span>
                    {doc.ocrResult.providerId === 'mcp-harness' ||
                    doc.ocrProviderId === 'mcp-harness' ? (
                      <span className="inline-flex items-center rounded-full border border-indigo-200 bg-indigo-50 px-2 py-0.5 font-sans text-[10px] font-semibold text-indigo-800">
                        MCP Harness OCR
                      </span>
                    ) : (
                      <span>{doc.ocrResult.providerId}</span>
                    )}
                  </span>
                  <span>
                    Avg Confidence: {Math.round(doc.ocrResult.averageConfidence * 100)}% ·{' '}
                    {doc.ocrResult.durationMs}ms
                  </span>
                </div>
                <pre className="whitespace-pre-wrap font-mono-tabular text-xs leading-relaxed text-[#141517]">
                  {doc.ocrResult.markdown || doc.ocrResult.rawText}
                </pre>
              </div>
            ) : (
              <div className="rounded-xl border border-[#E4E2DC] bg-white p-8 text-center">
                <p className="text-sm font-semibold text-[#141517]">No OCR output yet</p>
                <p className="mt-1 text-xs text-[#6B7078]">
                  Click &ldquo;1. Run OCR&rdquo; above to extract text and markdown.
                </p>
              </div>
            )}
          </div>
        )}

        {sourceTab === 'json' && (
          <div className="h-full">
            {doc.ocrResult ? (
              <pre className="rounded-xl border border-[#E4E2DC] bg-white p-4 font-mono-tabular text-[11px] leading-relaxed text-[#141517] shadow-2xs">
                {JSON.stringify(doc.ocrResult, null, 2)}
              </pre>
            ) : (
              <div className="rounded-xl border border-[#E4E2DC] bg-white p-8 text-center text-xs text-[#6B7078]">
                Run OCR first to inspect raw OCRResult JSON.
              </div>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
