import { useMemo, useState } from 'react';
import { AlertTriangle, Search, ShieldAlert } from 'lucide-react';
import type { StandingEntry, WarningLogEntry } from '../../types';
import { formatLocalTime } from '../../lib/time';
import { StatusBadge } from '../ui/StatusBadge';

export function ViolationsPanel({
  warnings,
  standings,
  maxWarnings = 3,
  onInspectTeam,
}: {
  warnings: WarningLogEntry[];
  standings: Map<string, StandingEntry>;
  maxWarnings?: number;
  onInspectTeam: (teamId: string) => void;
}) {
  const [search, setSearch] = useState('');
  const [filterMode, setFilterMode] = useState<'ALL' | 'ELIMINATED' | 'WARNING'>('ALL');

  const kpis = useMemo(() => {
    const list = Array.from(standings.values());
    let teamsWith1 = 0;
    let teamsWith2 = 0;
    let teamsEliminated = 0;
    let totalRetries = 0;
    for (const st of list) {
      const w = st.warnings || 0;
      totalRetries += st.retries || 0;
      if (st.stage === 'ELIMINATED' && w >= maxWarnings) teamsEliminated++;
      else if (w === 1) teamsWith1++;
      else if (w >= 2) teamsWith2++;
    }
    const totalPointsDeducted = warnings.reduce((acc, w) => acc + (w.penaltyApplied || 0), 0);
    return {
      totalTabWarnings: warnings.length,
      teamsWith1,
      teamsWith2,
      teamsEliminated,
      totalRetries,
      totalPointsDeducted,
    };
  }, [warnings, standings, maxWarnings]);

  const filteredFeed = useMemo(() => {
    const q = search.trim().toLowerCase();
    return warnings.filter((w) => {
      if (filterMode === 'ELIMINATED' && !w.eliminated) return false;
      if (filterMode === 'WARNING' && w.eliminated) return false;
      if (
        q &&
        !(w.teamName || '').toLowerCase().includes(q) &&
        !(w.team || '').toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [warnings, search, filterMode]);

  return (
    <div className="saas-card p-5 space-y-4 border border-[#E3DCCB]" data-testid="live-violations-panel">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-extrabold text-[#17364C] inline-flex items-center gap-2">
            <ShieldAlert className="w-4 h-4 text-[#B4232C]" /> LIVE TEAM WARNINGS &amp; VIOLATIONS
          </h3>
          <p className="text-xs text-[#5A6E7E]">
            Real-time tab-switch warnings (auto-elimination at {maxWarnings}/{maxWarnings}) and repeated wrong-answer retry deductions.
          </p>
        </div>
        {kpis.teamsEliminated > 0 && (
          <StatusBadge value={`${kpis.teamsEliminated} ELIMINATED (WARNINGS)`} tone="error" />
        )}
      </div>

      {/* KPI Row */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 text-xs">
        <div className="p-3 rounded-xl bg-[#FFFDF8] border border-[#E3DCCB]">
          <div className="text-[#5A6E7E]">Tab Warnings</div>
          <div className="text-lg font-extrabold text-[#17364C] tabular-nums">{kpis.totalTabWarnings}</div>
        </div>
        <div className="p-3 rounded-xl bg-[#FFFDF8] border border-[#E3DCCB]">
          <div className="text-[#5A6E7E]">At 1 / {maxWarnings} Warn</div>
          <div className="text-lg font-extrabold text-[#8F6510] tabular-nums">{kpis.teamsWith1}</div>
        </div>
        <div className="p-3 rounded-xl bg-[#FFF6DB] border border-[#D9AE39]/50">
          <div className="text-[#8F6510]">At 2 / {maxWarnings} (Final)</div>
          <div className="text-lg font-extrabold text-[#8F6510] tabular-nums">{kpis.teamsWith2}</div>
        </div>
        <div className="p-3 rounded-xl bg-[#FEECEC] border border-[#B4232C]/30">
          <div className="text-[#B4232C]">Eliminated ({maxWarnings}/{maxWarnings})</div>
          <div className="text-lg font-extrabold text-[#B4232C] tabular-nums">{kpis.teamsEliminated}</div>
        </div>
        <div className="p-3 rounded-xl bg-[#FFFDF8] border border-[#E3DCCB]">
          <div className="text-[#5A6E7E]">Wrong Attempts</div>
          <div className="text-lg font-extrabold text-[#17364C] tabular-nums">{kpis.totalRetries}</div>
        </div>
        <div className="p-3 rounded-xl bg-[#FFFDF8] border border-[#E3DCCB]">
          <div className="text-[#5A6E7E]">Tab Penalties</div>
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
            placeholder="Filter by team name or ID..."
            className="w-full pl-8 pr-3 py-1.5 rounded-lg bg-[#FFFDF8] border border-[#D7C9AA] text-xs"
          />
        </div>
        <select
          value={filterMode}
          onChange={(e) => setFilterMode(e.target.value as 'ALL' | 'ELIMINATED' | 'WARNING')}
          className="px-3 py-1.5 rounded-lg bg-[#FFFDF8] border border-[#D7C9AA] text-xs font-semibold text-[#17364C]"
        >
          <option value="ALL">All Tab Warnings</option>
          <option value="WARNING">Non-Eliminating Warnings</option>
          <option value="ELIMINATED">Triggered Elimination</option>
        </select>
      </div>

      {/* Feed Table */}
      {filteredFeed.length === 0 ? (
        <div className="rounded-xl bg-[#FFFDF8] border border-[#EFE7D6] p-6 text-center text-xs text-[#5A6E7E]">
          No tab-switch warnings recorded in this run yet.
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
                <th className="py-2 px-3 font-bold">Penalty</th>
                <th className="py-2 px-3 font-bold text-right">Inspect</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#EFE7D6] bg-white">
              {filteredFeed.map((item) => (
                <tr key={item.id} className="hover:bg-[#FFFDF8]">
                  <td className="py-2 px-3 tabular-nums text-[#5A6E7E] whitespace-nowrap">
                    {formatLocalTime(new Date(item.at).toISOString())}
                  </td>
                  <td className="py-2 px-3 font-semibold text-[#17364C]">
                    {item.teamName || item.team}
                    <span className="ml-1.5 font-mono text-[10px] text-[#5A6E7E]">{item.team}</span>
                  </td>
                  <td className="py-2 px-3 text-[#17364C]">
                    <span className="inline-flex items-center gap-1">
                      <AlertTriangle className="w-3.5 h-3.5 text-[#B4232C] shrink-0" />
                      {item.eliminated ? 'Tab-switch limit reached (Eliminated)' : 'Competition tab switch detected'}
                    </span>
                  </td>
                  <td className="py-2 px-3 tabular-nums">
                    <StatusBadge
                      value={`${item.warningNumber}/${maxWarnings}`}
                      tone={item.warningNumber >= maxWarnings || item.eliminated ? 'error' : item.warningNumber >= 2 ? 'warning' : 'accent'}
                    />
                  </td>
                  <td className="py-2 px-3 font-mono font-bold tabular-nums text-[#B4232C]">
                    -{item.penaltyApplied || 0} pts
                  </td>
                  <td className="py-2 px-3 text-right">
                    <button
                      type="button"
                      onClick={() => onInspectTeam(item.team)}
                      className="px-2.5 py-1 rounded-lg bg-[#FFF9EE] border border-[#D7C9AA] hover:border-[#004B59] font-semibold text-[#004B59] cursor-pointer"
                    >
                      Profile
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
