import { CheckCircle2, Loader2, Plus, Save, Trash2, XCircle } from 'lucide-react';
import type { LineItem } from '../../types';

interface LineItemsEditorProps {
  lineItems: LineItem[];
  canReview: boolean;
  busyAction: string | null;
  onLineItemChange: (index: number, patch: Partial<LineItem>) => void;
  onAddLineItem: () => void;
  onDeleteLineItem: (index: number) => void;
  onReviewAction: (action: 'save' | 'reject' | 'approve') => void;
}

export function LineItemsEditor({
  lineItems,
  canReview,
  busyAction,
  onLineItemChange,
  onAddLineItem,
  onDeleteLineItem,
  onReviewAction,
}: LineItemsEditorProps) {
  return (
    <div className="rounded-xl border border-[#E4E2DC] bg-white p-4 shadow-[0_1px_2px_rgba(20,21,23,0.03)]">
      <div className="flex items-center justify-between border-b border-[#EFECE4] pb-3">
        <h2 className="text-xs font-bold uppercase tracking-wider text-[#141517]">
          Line Items ({lineItems.length})
        </h2>
        <button
          type="button"
          onClick={onAddLineItem}
          className="inline-flex items-center gap-1 rounded-md border border-[#DDD9CE] bg-[#FAF9F6] px-2.5 py-1 text-[11px] font-semibold text-[#141517] hover:border-[#1D4ED8] hover:text-[#1D4ED8]"
        >
          <Plus className="h-3.5 w-3.5" />
          Add Row
        </button>
      </div>

      {lineItems.length === 0 ? (
        <div className="py-6 text-center text-xs text-[#8C8F96]">
          No line items extracted. Click &ldquo;Add Row&rdquo; to add one manually.
        </div>
      ) : (
        <div className="mt-3 overflow-x-auto">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-[#E4E2DC] font-mono-tabular text-[10px] font-semibold uppercase tracking-wider text-[#6B7078]">
                <th className="pb-2 pr-2">Description</th>
                <th className="w-20 pb-2 px-1">Qty</th>
                <th className="w-24 pb-2 px-1">Unit Price</th>
                <th className="w-24 pb-2 px-1">Total</th>
                <th className="w-9 pb-2 pl-1" />
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F2F0EA]">
              {lineItems.map((item, idx) => (
                <tr key={idx}>
                  <td className="py-2 pr-2">
                    <input
                      type="text"
                      value={item.description}
                      onChange={(e) =>
                        onLineItemChange(idx, { description: e.target.value })
                      }
                      className="w-full rounded border border-[#E0DDD5] bg-[#FAF9F6] px-2 py-1 text-xs focus:border-[#1D4ED8] focus:bg-white focus:outline-none"
                    />
                  </td>
                  <td className="py-2 px-1">
                    <input
                      type="number"
                      step="any"
                      value={item.quantity ?? ''}
                      onChange={(e) =>
                        onLineItemChange(idx, {
                          quantity:
                            e.target.value === '' ? undefined : Number(e.target.value),
                        })
                      }
                      className="w-full rounded border border-[#E0DDD5] bg-[#FAF9F6] px-2 py-1 font-mono-tabular text-xs focus:border-[#1D4ED8] focus:bg-white focus:outline-none"
                    />
                  </td>
                  <td className="py-2 px-1">
                    <input
                      type="number"
                      step="any"
                      value={item.unitPrice ?? ''}
                      onChange={(e) =>
                        onLineItemChange(idx, {
                          unitPrice:
                            e.target.value === '' ? undefined : Number(e.target.value),
                        })
                      }
                      className="w-full rounded border border-[#E0DDD5] bg-[#FAF9F6] px-2 py-1 font-mono-tabular text-xs focus:border-[#1D4ED8] focus:bg-white focus:outline-none"
                    />
                  </td>
                  <td className="py-2 px-1">
                    <input
                      type="number"
                      step="any"
                      value={item.total ?? ''}
                      onChange={(e) =>
                        onLineItemChange(idx, {
                          total:
                            e.target.value === '' ? undefined : Number(e.target.value),
                        })
                      }
                      className="w-full rounded border border-[#E0DDD5] bg-[#FAF9F6] px-2 py-1 font-mono-tabular text-xs font-semibold focus:border-[#1D4ED8] focus:bg-white focus:outline-none"
                    />
                  </td>
                  <td className="py-2 pl-1 text-right">
                    <button
                      type="button"
                      onClick={() => onDeleteLineItem(idx)}
                      title="Delete row"
                      className="rounded p-1 text-[#8C8F96] hover:bg-rose-50 hover:text-rose-600"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Review Action Bar */}
      <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-[#EFECE4] pt-4">
        <span className="text-[11px] text-[#6B7078]">
          Human-in-the-Loop Decision Gate
        </span>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={!canReview || busyAction !== null}
            onClick={() => onReviewAction('save')}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#D2CFC6] bg-white px-3 py-1.5 text-xs font-semibold text-[#141517] transition hover:bg-[#FAF9F6] disabled:opacity-40"
          >
            {busyAction === 'save' ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Save className="h-3.5 w-3.5" />
            )}
            Save Draft
          </button>

          <button
            type="button"
            disabled={!canReview || busyAction !== null}
            onClick={() => onReviewAction('reject')}
            className="inline-flex items-center gap-1.5 rounded-lg border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-semibold text-rose-800 transition hover:bg-rose-100 disabled:opacity-40"
          >
            {busyAction === 'reject' ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <XCircle className="h-3.5 w-3.5" />
            )}
            Reject
          </button>

          <button
            type="button"
            disabled={!canReview || busyAction !== null}
            onClick={() => onReviewAction('approve')}
            className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-3.5 py-1.5 text-xs font-semibold text-white shadow-2xs transition hover:bg-emerald-800 disabled:opacity-40"
          >
            {busyAction === 'approve-bar' ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <CheckCircle2 className="h-3.5 w-3.5" />
            )}
            Approve
          </button>
        </div>
      </div>
    </div>
  );
}
