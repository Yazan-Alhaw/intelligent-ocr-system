import {
  ChevronLeft,
  ChevronRight,
  Database,
  FileScan,
  Inbox,
  Settings2,
  SlidersHorizontal,
} from 'lucide-react';
import type { ActiveView, HealthResponse } from '../types';

interface SidebarProps {
  activeView: ActiveView;
  onSelectView: (view: ActiveView) => void;
  collapsed: boolean;
  onToggleCollapse: () => void;
  health: HealthResponse | null;
  apiReachable: boolean;
  counts: {
    queue: number;
    pendingReview: number;
    erpRecords: number;
  };
  hasSelectedDoc: boolean;
}

export function Sidebar({
  activeView,
  onSelectView,
  collapsed,
  onToggleCollapse,
  health,
  apiReachable,
  counts,
  hasSelectedDoc,
}: SidebarProps) {
  const queueStats = health?.status.queue;
  const activeWorkers = (queueStats?.running ?? 0) + (queueStats?.queued ?? 0);

  const navItems: Array<{
    id: ActiveView;
    label: string;
    shortLabel: string;
    icon: typeof Inbox;
    badge?: number | string;
    badgeTone?: 'default' | 'amber' | 'indigo';
  }> = [
    {
      id: 'queue',
      label: 'Queue & Upload',
      shortLabel: 'Queue',
      icon: Inbox,
      badge: counts.queue,
    },
    {
      id: 'workbench',
      label: 'HITL Workbench',
      shortLabel: 'Review',
      icon: SlidersHorizontal,
      badge: counts.pendingReview > 0 ? counts.pendingReview : hasSelectedDoc ? '1' : undefined,
      badgeTone: counts.pendingReview > 0 ? 'amber' : 'indigo',
    },
    {
      id: 'integrations',
      label: 'Integrations & ERP',
      shortLabel: 'ERP',
      icon: Database,
      badge: counts.erpRecords,
    },
    {
      id: 'settings',
      label: 'Settings & MCP',
      shortLabel: 'Settings',
      icon: Settings2,
    },
  ];

  return (
    <aside
      className={`flex h-full shrink-0 flex-col border-r border-[#E4E2DC] bg-[#FDFCF9] transition-all duration-200 ${
        collapsed ? 'w-[68px]' : 'w-[248px]'
      }`}
    >
      {/* Brand header */}
      <div className="flex h-16 items-center justify-between border-b border-[#E4E2DC] px-3.5">
        <div className="flex items-center gap-2.5 overflow-hidden">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[#141517] text-[#F6F5F0] shadow-xs">
            <FileScan className="h-4.5 w-4.5" />
          </div>
          {!collapsed && (
            <div className="min-w-0">
              <div className="truncate text-[14px] font-extrabold tracking-tight text-[#141517]">
                DocFlow OCR
              </div>
              <div className="truncate font-mono-tabular text-[10px] font-medium uppercase tracking-wider text-[#6B7078]">
                Intelligent OCR MVP
              </div>
            </div>
          )}
        </div>
        <button
          type="button"
          onClick={onToggleCollapse}
          title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-[#6B7078] transition-colors hover:bg-[#EFECE4] hover:text-[#141517]"
        >
          {collapsed ? <ChevronRight className="h-4 w-4" /> : <ChevronLeft className="h-4 w-4" />}
        </button>
      </div>

      {/* Navigation */}
      <nav className="flex-1 space-y-1 p-2.5">
        {!collapsed && (
          <div className="px-2.5 pb-1.5 pt-1 font-mono-tabular text-[10px] font-semibold uppercase tracking-widest text-[#8C8F96]">
            Workspace
          </div>
        )}
        {navItems.map((item) => {
          const Icon = item.icon;
          const isActive = activeView === item.id;
          const badgeClass =
            item.badgeTone === 'amber'
              ? 'bg-amber-100 text-amber-900 border-amber-200'
              : item.badgeTone === 'indigo'
                ? 'bg-indigo-100 text-indigo-800 border-indigo-200'
                : isActive
                  ? 'bg-[#141517]/10 text-[#141517] border-transparent'
                  : 'bg-[#EFECE4] text-[#5A5E66] border-transparent';

          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelectView(item.id)}
              title={collapsed ? item.label : undefined}
              className={`group flex w-full items-center rounded-lg px-2.5 py-2.5 text-left text-[13px] font-semibold transition-all ${
                collapsed ? 'justify-center' : 'justify-between gap-2'
              } ${
                isActive
                  ? 'bg-[#EFECE4] text-[#141517] shadow-[inset_0_0_0_1px_#DDD9CE]'
                  : 'text-[#5A5E66] hover:bg-[#F4F2EC] hover:text-[#141517]'
              }`}
            >
              <span className="flex min-w-0 items-center gap-2.5">
                <Icon
                  className={`h-4 w-4 shrink-0 ${
                    isActive ? 'text-[#1D4ED8]' : 'text-[#767A82] group-hover:text-[#141517]'
                  }`}
                />
                {!collapsed && <span className="truncate">{item.label}</span>}
              </span>
              {!collapsed && item.badge !== undefined && (
                <span
                  className={`rounded-full border px-2 py-0.5 font-mono-tabular text-[10px] font-semibold ${badgeClass}`}
                >
                  {item.badge}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      {/* Live API & Worker Queue Status */}
      <div className="border-t border-[#E4E2DC] p-3">
        {collapsed ? (
          <div
            className="flex flex-col items-center gap-1.5"
            title={
              apiReachable
                ? `API Healthy • ${activeWorkers} active jobs`
                : 'API Unreachable'
            }
          >
            <span
              className={`h-2.5 w-2.5 rounded-full ${
                apiReachable ? 'bg-emerald-500 animate-pulse' : 'bg-rose-500'
              }`}
            />
            <span className="font-mono-tabular text-[10px] font-semibold text-[#6B7078]">
              {activeWorkers}
            </span>
          </div>
        ) : (
          <div className="rounded-lg border border-[#E4E2DC] bg-white p-2.5">
            <div className="flex items-center justify-between">
              <span className="flex items-center gap-1.5 text-[11px] font-semibold text-[#141517]">
                <span
                  className={`h-2 w-2 rounded-full ${
                    apiReachable ? 'bg-emerald-500 animate-pulse' : 'bg-rose-500'
                  }`}
                />
                {apiReachable ? 'API Connected' : 'API Offline'}
              </span>
              <span className="font-mono-tabular text-[10px] font-medium text-[#6B7078]">
                {health?.status.settings.aiMode === 'mcp_harness'
                  ? 'MCP'
                  : health?.status.settings.aiMode === 'api'
                    ? 'API'
                    : 'LOCAL'}
              </span>
            </div>
            <div className="mt-2 grid grid-cols-3 gap-1 border-t border-[#F0EFEA] pt-2 text-center font-mono-tabular">
              <div>
                <div className="text-[11px] font-bold text-[#141517]">
                  {queueStats?.running ?? 0}
                </div>
                <div className="text-[9px] uppercase tracking-wider text-[#8C8F96]">Run</div>
              </div>
              <div>
                <div className="text-[11px] font-bold text-[#141517]">
                  {queueStats?.queued ?? 0}
                </div>
                <div className="text-[9px] uppercase tracking-wider text-[#8C8F96]">Queue</div>
              </div>
              <div>
                <div className="text-[11px] font-bold text-emerald-700">
                  {queueStats?.completed ?? 0}
                </div>
                <div className="text-[9px] uppercase tracking-wider text-[#8C8F96]">Done</div>
              </div>
            </div>
          </div>
        )}
      </div>
    </aside>
  );
}
