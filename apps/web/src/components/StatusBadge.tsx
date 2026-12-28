import type { ActorType, AiMode, DocumentStatus } from '../types';

const STATUS_STYLES: Record<
  DocumentStatus,
  { label: string; bg: string; text: string; dot: string; pulse?: boolean }
> = {
  uploaded: {
    label: 'Uploaded',
    bg: 'bg-stone-100 border-stone-200',
    text: 'text-stone-700',
    dot: 'bg-stone-400',
  },
  ocr_queued: {
    label: 'OCR Queued',
    bg: 'bg-sky-50 border-sky-200',
    text: 'text-sky-700',
    dot: 'bg-sky-500',
    pulse: true,
  },
  ocr_processing: {
    label: 'OCR Running',
    bg: 'bg-sky-50 border-sky-200',
    text: 'text-sky-800',
    dot: 'bg-sky-600',
    pulse: true,
  },
  ocr_completed: {
    label: 'OCR Ready',
    bg: 'bg-indigo-50 border-indigo-200',
    text: 'text-indigo-700',
    dot: 'bg-indigo-500',
  },
  ai_structuring: {
    label: 'Structuring',
    bg: 'bg-violet-50 border-violet-200',
    text: 'text-violet-700',
    dot: 'bg-violet-500',
    pulse: true,
  },
  pending_review: {
    label: 'Pending Review',
    bg: 'bg-amber-50 border-amber-200',
    text: 'text-amber-800',
    dot: 'bg-amber-500',
  },
  approved: {
    label: 'Approved',
    bg: 'bg-emerald-50 border-emerald-200',
    text: 'text-emerald-800',
    dot: 'bg-emerald-500',
  },
  rejected: {
    label: 'Rejected',
    bg: 'bg-rose-50 border-rose-200',
    text: 'text-rose-800',
    dot: 'bg-rose-500',
  },
  syncing: {
    label: 'Syncing',
    bg: 'bg-blue-50 border-blue-200',
    text: 'text-blue-700',
    dot: 'bg-blue-500',
    pulse: true,
  },
  synced: {
    label: 'Synced',
    bg: 'bg-emerald-50 border-emerald-300',
    text: 'text-emerald-900',
    dot: 'bg-emerald-600',
  },
  failed: {
    label: 'Failed',
    bg: 'bg-rose-50 border-rose-300',
    text: 'text-rose-800',
    dot: 'bg-rose-600',
  },
};

export function StatusBadge({ status }: { status: DocumentStatus }) {
  const cfg = STATUS_STYLES[status] ?? STATUS_STYLES.uploaded;
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold tracking-tight ${cfg.bg} ${cfg.text}`}
    >
      <span
        className={`h-1.5 w-1.5 rounded-full ${cfg.dot} ${cfg.pulse ? 'animate-pulse' : ''}`}
      />
      {cfg.label}
    </span>
  );
}

export function AiModeBadge({ mode }: { mode: AiMode | 'local-heuristic' | null | undefined }) {
  if (!mode) {
    return <span className="font-mono-tabular text-xs text-[#8C8F96]">—</span>;
  }

  if (mode === 'mcp_harness') {
    return (
      <span className="inline-flex items-center gap-1 rounded-md border border-indigo-200 bg-indigo-50 px-2 py-0.5 text-[11px] font-semibold text-indigo-800">
        MCP Harness
      </span>
    );
  }
  if (mode === 'api') {
    return (
      <span className="inline-flex items-center gap-1 rounded-md border border-sky-200 bg-sky-50 px-2 py-0.5 text-[11px] font-semibold text-sky-800">
        AI API
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 rounded-md border border-stone-200 bg-stone-100 px-2 py-0.5 text-[11px] font-semibold text-stone-700">
      Heuristic
    </span>
  );
}

export function ActorBadge({ type }: { type: ActorType }) {
  const styles: Record<ActorType, string> = {
    user: 'border-emerald-200 bg-emerald-50 text-emerald-800',
    mcp_harness: 'border-indigo-200 bg-indigo-50 text-indigo-800',
    ai_api: 'border-sky-200 bg-sky-50 text-sky-800',
    system: 'border-stone-200 bg-stone-100 text-stone-700',
  };
  const labels: Record<ActorType, string> = {
    user: 'User',
    mcp_harness: 'MCP Harness',
    ai_api: 'AI API',
    system: 'System',
  };
  return (
    <span
      className={`inline-flex items-center rounded border px-1.5 py-0.5 font-mono-tabular text-[10px] font-semibold uppercase tracking-wide ${styles[type]}`}
    >
      {labels[type]}
    </span>
  );
}

export function ConfidencePill({
  value,
  compact = false,
}: {
  value: number | null | undefined;
  compact?: boolean;
}) {
  if (value === null || value === undefined || Number.isNaN(value)) {
    return <span className="font-mono-tabular text-xs text-[#8C8F96]">—</span>;
  }

  const pct = Math.round(value * 100);
  const tone =
    pct >= 85
      ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
      : pct >= 65
        ? 'border-amber-200 bg-amber-50 text-amber-800'
        : 'border-rose-200 bg-rose-50 text-rose-800';

  return (
    <span
      className={`inline-flex items-center rounded border font-mono-tabular font-semibold ${tone} ${
        compact ? 'px-1.5 py-0.5 text-[10px]' : 'px-2 py-0.5 text-xs'
      }`}
    >
      {pct}%
    </span>
  );
}

export function ConfidenceBar({ value }: { value: number | null | undefined }) {
  if (value === null || value === undefined || Number.isNaN(value)) {
    return <span className="font-mono-tabular text-xs text-[#8C8F96]">—</span>;
  }
  const pct = Math.max(0, Math.min(100, Math.round(value * 100)));
  const barColor =
    pct >= 85 ? 'bg-emerald-600' : pct >= 65 ? 'bg-amber-500' : 'bg-rose-500';
  const textColor =
    pct >= 85 ? 'text-emerald-800' : pct >= 65 ? 'text-amber-800' : 'text-rose-800';

  return (
    <div className="flex items-center gap-2">
      <div className="h-1.5 w-16 overflow-hidden rounded-full bg-stone-200">
        <div
          className={`h-full rounded-full transition-all duration-300 ${barColor}`}
          style={{ width: `${pct}%` }}
        />
      </div>
      <span className={`font-mono-tabular text-xs font-semibold ${textColor}`}>
        {pct}%
      </span>
    </div>
  );
}
