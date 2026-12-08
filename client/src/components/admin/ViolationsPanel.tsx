import { useMemo, useState } from 'react';
import { AlertTriangle, Search, ShieldAlert } from 'lucide-react';
import type { EventViolationsSnapshot } from '../../types';
import { formatIstTime } from '../../lib/time';
import { StatusBadge } from '../ui/StatusBadge';

export function ViolationsPanel({
  violations,
  onInspectTeam,
}: {
  violations: EventViolationsSnapshot | null;
  onInspectTeam: (teamId: string) => void;
}) {
  const [search, setSearch] = useState('');
  const [kindFilter, setKindFilter] = useState<'ALL' | 'TAB_SWITCH' | 'QUESTION_RETRY'>('ALL');

  const filteredFeed = useMemo(() => {
    const feed = violations?.feed || [];
    const q = search.trim().toLowerCase();
    return feed.filter((item) => {
      if (kindFilter !== 'ALL' && item.kind !== kindFilter) return false;
      if (q && !item.teamName.toLowerCase().includes(q) && !item.teamCode.toLowerCase().includes(q) && !item.incident.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [violations, search, kindFilter]);

  const kpis = violations?.kpis || {
    totalTabWarnings: 0,
    teamsWith1Warning: 0,
    teamsWith2Warnings: 0,
    teamsEliminatedByWarnings: 0,
    totalQuestionRetries: 0,
    totalPointsDeducted: 0,
  };

  return (
    <div className="saas-card p-5 space-y-4 border border-[#E3DCCB]" data-testid="live-violations-panel">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-extrabold text-[#17364C] inline-flex items-center gap-2">
            <ShieldAlert className="w-4 h-4 text-[#B4232C]" /> LIVE TEAM WARNINGS &amp; VIOLATIONS
          </h3>
          <p className="text-xs text-[#5A6E7E]">
            Real-time tab-switch warnings (auto-elimination at 3/3) and repeated wrong-answer retry deductions.
          </p>
        </div>
        {kpis.teamsEliminatedByWarnings > 0 && (
          <StatusBadge value={`${kpis.teamsEliminatedByWarnings} ELIMINATED (WARNINGS)`} tone="error" />
        )}
      </div>

      {/* KPI Row */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 text-xs">
        <div className="p-3 rounded-xl bg-[#FFFDF8] border border-[#E3DCCB]">
          <div className="text-[#5A6E7E]">Tab Warnings</div>
          <div className="text-lg font-extrabold text-[#17364C] tabular-nums">{kpis.totalTabWarnings}</div>
        </div>
        <div className="p-3 rounded-xl bg-[#FFFDF8] border border-[#E3DCCB]">
          <div className="text-[#5A6E7E]">At 1 / 3 Warn</div>
          <div className="text-lg font-extrabold text-[#8F6510] tabular-nums">{kpis.teamsWith1Warning}</div>
        </div>
        <div className="p-3 rounded-xl bg-[#FFF6DB] border border-[#D9AE39]/50">
          <div className="text-[#8F6510]">At 2 / 3 (Final)</div>
          <div className="text-lg font-extrabold text-[#8F6510] tabular-nums">{kpis.teamsWith2Warnings}</div>
        </div>
        <div className="p-3 rounded-xl bg-[#FEECEC] border border-[#B4232C]/30">
          <div className="text-[#B4232C]">Eliminated (3/3)</div>
          <div className="text-lg font-extrabold text-[#B4232C] tabular-nums">{kpis.teamsEliminatedByWarnings}</div>
        </div>
        <div className="p-3 rounded-xl bg-[#FFFDF8] border border-[#E3DCCB]">
          <div className="text-[#5A6E7E]">Retry Penalties</div>
          <div className="text-lg font-extrabold text-[#17364C] tabular-nums">{kpis.totalQuestionRetries}</div>
        </div>
        <div className="p-3 rounded-xl bg-[#FFFDF8] border border-[#E3DCCB]">
          <div className="text-[#5A6E7E]">Points Deducted</div>
          <div className="text-lg font-extrabold text-[#B4232C] tabular-nums">-{kpis.totalPointsDeducted}</div>
        </div>
      </div>

      {/* Filters */}
      <div className="flex flex-wrap gap-2">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="w-3.5 h-3.5 text-[#5A6E7E] absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter by team name or incident..."
            className="w-full pl-8 pr-3 py-1.5 rounded-lg bg-[#FFFDF8] border border-[#D7C9AA] text-xs"
          />
        </div>
        <select
          value={kindFilter}
          onChange={(e) => setKindFilter(e.target.value as 'ALL' | 'TAB_SWITCH' | 'QUESTION_RETRY')}
          className="px-3 py-1.5 rounded-lg bg-[#FFFDF8] border border-[#D7C9AA] text-xs font-semibold text-[#17364C]"
        >
          <option value="ALL">All Violations &amp; Penalties</option>
          <option value="TAB_SWITCH">Tab-Switch Warnings Only</option>
          <option value="QUESTION_RETRY">Question Retry Penalties Only</option>
        </select>
      </div>

      {/* Feed Table */}
      {filteredFeed.length === 0 ? (
        <div className="rounded-xl bg-[#FFFDF8] border border-[#EFE7D6] p-6 text-center text-xs text-[#5A6E7E]">
          No tab-switch warnings or retry penalties recorded yet.
        </div>
      ) : (
        <div className="overflow-x-auto max-h-72 overflow-y-auto rounded-xl border border-[#E3DCCB]">
          <table className="w-full text-xs text-left">
            <thead className="bg-[#FFF9EE] text-[#5A6E7E] border-b border-[#E3DCCB] sticky top-0">
              <tr>
                <th className="py-2 px-3 font-bold">Time</th>
                <th className="py-2 px-3 font-bold">Team</th>
                <th className="py-2 px-3 font-bold">Incident</th>
                <th className="py-2 px-3 font-bold">Warning</th>
                <th className="py-2 px-3 font-bold">Points</th>
                <th className="py-2 px-3 font-bold text-right">Status / Inspect</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#EFE7D6] bg-white">
              {filteredFeed.map((item) => (
                <tr key={item.id} className="hover:bg-[#FFFDF8]">
                  <td className="py-2 px-3 tabular-nums text-[#5A6E7E] whitespace-nowrap">{formatIstTime(item.createdAt)}</td>
                  <td className="py-2 px-3 font-semibold text-[#17364C]">
                    {item.teamName}
                    <span className="ml-1.5 font-mono text-[10px] text-[#5A6E7E]">{item.teamCode}</span>
                  </td>
                  <td className="py-2 px-3 text-[#17364C]">
                    <span className="inline-flex items-center gap-1">
                      {item.kind === 'TAB_SWITCH' && <AlertTriangle className="w-3.5 h-3.5 text-[#B4232C] shrink-0" />}
                      {item.incident}
                    </span>
                  </td>
                  <td className="py-2 px-3 tabular-nums">
                    {item.kind === 'TAB_SWITCH' ? (
                      <StatusBadge
                        value={`${item.warningNumber}/3`}
                        tone={item.warningNumber && item.warningNumber >= 3 ? 'error' : item.warningNumber === 2 ? 'warning' : 'accent'}
                      />
                    ) : (
                      <span className="text-[#5A6E7E]">{item.warningLabel}</span>
                    )}
                  </td>
                  <td className="py-2 px-3 font-mono font-bold tabular-nums text-[#B4232C]">
                    {item.pointsDelta !== 0 ? `${item.pointsDelta} pts (${item.previousScore}→${item.newScore})` : '0 pts'}
                  </td>
                  <td className="py-2 px-3 text-right">
                    <button
                      type="button"
                      onClick={() => onInspectTeam(item.teamId)}
                      className="px-2.5 py-1 rounded-lg bg-[#FFF9EE] border border-[#D7C9AA] hover:border-[#004B59] font-semibold text-[#004B59] cursor-pointer"
                    >
                      History
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
