import { Clock, History } from 'lucide-react';
import type { AuditEvent } from '../../types';
import { formatTimestamp } from '../../utils/format';
import { ActorBadge } from '../StatusBadge';

interface AuditTimelineProps {
  auditEvents: AuditEvent[];
}

export function AuditTimeline({ auditEvents }: AuditTimelineProps) {
  return (
    <div className="rounded-xl border border-[#E4E2DC] bg-white p-4 shadow-[0_1px_2px_rgba(20,21,23,0.03)]">
      <div className="flex items-center justify-between border-b border-[#EFECE4] pb-3">
        <div className="flex items-center gap-2">
          <History className="h-4 w-4 text-[#6B7078]" />
          <h2 className="text-xs font-bold uppercase tracking-wider text-[#141517]">
            Audit Timeline
          </h2>
        </div>
        <span className="font-mono-tabular text-[11px] text-[#8C8F96]">
          {auditEvents.length} events
        </span>
      </div>

      {auditEvents.length === 0 ? (
        <div className="py-6 text-center text-xs text-[#8C8F96]">
          No audit events recorded yet.
        </div>
      ) : (
        <ol className="mt-3 space-y-2.5">
          {auditEvents.map((ev) => (
            <li
              key={ev.id}
              className="rounded-lg border border-[#EFECE4] bg-[#FAF9F6] px-3 py-2.5"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <ActorBadge type={ev.actorType} />
                  <span className="font-mono-tabular text-xs font-bold text-[#141517]">
                    {ev.action}
                  </span>
                  <span className="font-mono-tabular text-[10px] text-[#8C8F96]">
                    by {ev.actorId}
                  </span>
                </div>
                <span className="inline-flex items-center gap-1 font-mono-tabular text-[10px] text-[#6B7078]">
                  <Clock className="h-3 w-3" />
                  {formatTimestamp(ev.createdAt)}
                </span>
              </div>
              {ev.payload && Object.keys(ev.payload).length > 0 && (
                <pre className="mt-1.5 overflow-x-auto font-mono-tabular text-[10px] text-[#5A5E66]">
                  {JSON.stringify(ev.payload)}
                </pre>
              )}
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
