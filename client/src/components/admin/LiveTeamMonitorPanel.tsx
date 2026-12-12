import { useMemo, useState } from 'react';
import {
  Activity,
  CheckCircle2,
  Clock,
  LogIn,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldAlert,
  Wifi,
  WifiOff,
} from 'lucide-react';
import type { RosterTeamRow, StandingEntry } from '../../types';
import { callCommand, FunctionCallError } from '../../lib/firebase';
import { formatDurationMs, formatLocalTime } from '../../lib/time';
import { StatusBadge } from '../ui/StatusBadge';
import { useToast } from '../ui/ToastProvider';

export interface CombinedTeamRow {
  id: string;
  name: string;
  email: string;
  set: string;
  standing: StandingEntry | null;
  lease: { uid: string; until: number; lastSeen: number } | null;
}

export function LiveTeamMonitorPanel({
  runId,
  eventStatus,
  roster,
  standings,
  leases,
  nowMs,
  onInspectTeam,
  onStartRound1,
  onRebalanceSets,
}: {
  runId: string | null;
  eventStatus?: string | null;
  roster: RosterTeamRow[];
  standings: Map<string, StandingEntry>;
  leases: Map<string, { uid: string; until: number; lastSeen: number }>;
  nowMs: number;
  onInspectTeam?: (teamId: string) => void;
  onStartRound1?: () => void;
  onRebalanceSets?: () => void;
}) {
  const { pushToast } = useToast();
  const [search, setSearch] = useState('');
  const [loginFilter, setLoginFilter] = useState<'ALL' | 'LOGGED_IN' | 'NOT_LOGGED_IN'>('ALL');
  const [presenceFilter, setPresenceFilter] = useState<'ALL' | 'ONLINE' | 'OFFLINE'>('ALL');
  const [readinessFilter, setReadinessFilter] = useState<'ALL' | 'READY' | 'NOT_READY'>('ALL');
  const [stageFilter, setStageFilter] = useState('ALL');
  const [sortBy, setSortBy] = useState<'activity' | 'progress' | 'score' | 'name'>('activity');
  const [busyTeam, setBusyTeam] = useState<string | null>(null);

  const combined = useMemo<CombinedTeamRow[]>(() => {
    return roster.map((r) => ({
      id: r.id,
      name: r.name,
      email: r.email,
      set: r.set,
      standing: standings.get(r.id) || null,
      lease: leases.get(r.id) || null,
    }));
  }, [roster, standings, leases]);

  const kpis = useMemo(() => {
    let loggedIn = 0;
    let online = 0;
    let ready = 0;
    for (const row of combined) {
      const hasLease = Boolean(row.lease && row.lease.until > nowMs);
      if (hasLease) loggedIn++;
      if (row.lease && nowMs - row.lease.lastSeen <= 90_000) online++;
      if (row.standing?.ready) ready++;
    }
    return { total: combined.length, loggedIn, online, ready };
  }, [combined, nowMs]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = combined.filter((row) => {
      if (q && !row.name.toLowerCase().includes(q) && !row.email.toLowerCase().includes(q) && !row.id.toLowerCase().includes(q)) {
        return false;
      }
      const hasLease = Boolean(row.lease && row.lease.until > nowMs);
      const isOnline = Boolean(row.lease && nowMs - row.lease.lastSeen <= 90_000);
      if (loginFilter === 'LOGGED_IN' && !hasLease) return false;
      if (loginFilter === 'NOT_LOGGED_IN' && hasLease) return false;
      if (presenceFilter === 'ONLINE' && !isOnline) return false;
      if (presenceFilter === 'OFFLINE' && isOnline) return false;
      if (readinessFilter === 'READY' && !row.standing?.ready) return false;
      if (readinessFilter === 'NOT_READY' && row.standing?.ready) return false;
      if (stageFilter !== 'ALL' && (row.standing?.stage || 'UNLOCK') !== stageFilter) return false;
      return true;
    });

    list.sort((a, b) => {
      if (sortBy === 'progress') {
        const ca = a.standing?.count ?? 0;
        const cb = b.standing?.count ?? 0;
        if (cb !== ca) return cb - ca;
      } else if (sortBy === 'score') {
        const sa = a.standing?.score ?? 0;
        const sb = b.standing?.score ?? 0;
        if (sb !== sa) return sb - sa;
      } else if (sortBy === 'name') {
        return a.name.localeCompare(b.name);
      } else {
        const aa = a.standing?.lastActivity ?? 0;
        const ab = b.standing?.lastActivity ?? 0;
        if (ab !== aa) return ab - aa;
      }
      return a.name.localeCompare(b.name);
    });
    return list;
  }, [combined, search, loginFilter, presenceFilter, readinessFilter, stageFilter, sortBy, nowMs]);

  async function runTeamAdminAction(teamId: string, action: 'revoke' | 'reinstate' | 'adjustScore', extra: Record<string, unknown> = {}) {
    if (!runId) return;
    setBusyTeam(teamId);
    try {
      await callCommand({ action, runId, team: teamId, ...extra });
      pushToast('success', `Executed ${action} for ${teamId}`);
    } catch (err) {
      pushToast('error', err instanceof FunctionCallError ? err.message : `Failed ${action}`);
    } finally {
      setBusyTeam(null);
    }
  }

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <div className="saas-card p-3.5 border-l-4 border-l-[#004B59]">
          <div className="text-[11px] font-bold uppercase text-[#5A6E7E]">Registered Roster</div>
          <div className="text-xl font-extrabold text-[#17364C] mt-1">{kpis.total}</div>
        </div>
        <div className="saas-card p-3.5 border-l-4 border-l-[#2E6F5E]">
          <div className="text-[11px] font-bold uppercase text-[#5A6E7E]">Active Leases</div>
          <div className="text-xl font-extrabold text-[#2E6F5E] mt-1 flex items-center gap-1.5">
            <LogIn className="w-4 h-4" /> {kpis.loggedIn}
          </div>
        </div>
        <div className="saas-card p-3.5 border-l-4 border-l-[#004B59]">
          <div className="text-[11px] font-bold uppercase text-[#5A6E7E]">Online (&le;90s)</div>
          <div className="text-xl font-extrabold text-[#004B59] mt-1 flex items-center gap-1.5">
            <Wifi className="w-4 h-4" /> {kpis.online}
          </div>
        </div>
        <div className="saas-card p-3.5 border-l-4 border-l-[#D9AE39]">
          <div className="text-[11px] font-bold uppercase text-[#8F6510]">R1 Ready</div>
          <div className="text-xl font-extrabold text-[#8F6510] mt-1 flex items-center gap-1.5">
            <CheckCircle2 className="w-4 h-4" /> {kpis.ready}
          </div>
        </div>
      </div>

      <div className="saas-card p-4 sm:p-5 space-y-4">
        {/* Round 1 Waiting Room & Persistent Roster Bar */}
        <div className="rounded-xl border border-[#E8DCC0] bg-[#FFFDF8] p-3 flex flex-wrap items-center justify-between gap-2.5 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-extrabold text-[#17364C]">
              Persistent Roster ({roster.length} teams)
            </span>
            <span className="text-[#5A6E7E]">
              • Round 1 Waiting Room: <strong>{kpis.ready}</strong> ready • <strong>{kpis.loggedIn}</strong> logged in
            </span>
          </div>
          {eventStatus === 'PREPARED' && (
            <div className="flex flex-wrap gap-2">
              {onRebalanceSets && (
                <button
                  type="button"
                  onClick={onRebalanceSets}
                  className="px-3 py-1.5 rounded-lg bg-white border border-[#D7C9AA] hover:border-[#004B59] text-[#17364C] font-bold cursor-pointer"
                >
                  Balance Riddle Sets
                </button>
              )}
              {onStartRound1 && (
                <button
                  type="button"
                  onClick={onStartRound1}
                  className="px-3.5 py-1.5 rounded-lg bg-[#D9AE39] hover:bg-[#e5be4f] text-[#002D38] font-extrabold cursor-pointer"
                >
                  START ROUND 1
                </button>
              )}
            </div>
          )}
        </div>

        {/* Clean Aligned Filter Toolbar (Zero Sort-By Clipping) */}
        <div
          data-testid="admin-monitor-toolbar"
          className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-2.5 text-xs items-center"
        >
          <div className="relative sm:col-span-2 lg:col-span-3 xl:col-span-2">
            <Search className="w-3.5 h-3.5 text-[#5A6E7E] absolute left-3 top-2.5 pointer-events-none" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search team name, email, or ID..."
              className="w-full h-9 pl-8 pr-3 rounded-lg bg-[#FFFDF8] border border-[#D7C9AA] text-[#17364C] focus:border-[#004B59] focus:outline-none"
            />
          </div>

          <select
            value={loginFilter}
            onChange={(e) => setLoginFilter(e.target.value as typeof loginFilter)}
            aria-label="Filter by login state"
            className="w-full h-9 px-2.5 rounded-lg bg-[#FFFDF8] border border-[#D7C9AA] text-[#17364C]"
          >
            <option value="ALL">Login: All</option>
            <option value="LOGGED_IN">Logged In Only</option>
            <option value="NOT_LOGGED_IN">Not Logged In</option>
          </select>

          <select
            value={presenceFilter}
            onChange={(e) => setPresenceFilter(e.target.value as typeof presenceFilter)}
            aria-label="Filter by presence"
            className="w-full h-9 px-2.5 rounded-lg bg-[#FFFDF8] border border-[#D7C9AA] text-[#17364C]"
          >
            <option value="ALL">Presence: All</option>
            <option value="ONLINE">Online</option>
            <option value="OFFLINE">Offline</option>
          </select>

          <select
            value={readinessFilter}
            onChange={(e) => setReadinessFilter(e.target.value as typeof readinessFilter)}
            aria-label="Filter by readiness"
            className="w-full h-9 px-2.5 rounded-lg bg-[#FFFDF8] border border-[#D7C9AA] text-[#17364C]"
          >
            <option value="ALL">Ready: All</option>
            <option value="READY">Ready</option>
            <option value="NOT_READY">Not Ready</option>
          </select>

          <select
            value={stageFilter}
            onChange={(e) => setStageFilter(e.target.value)}
            aria-label="Filter by stage"
            className="w-full h-9 px-2.5 rounded-lg bg-[#FFFDF8] border border-[#D7C9AA] text-[#17364C]"
          >
            <option value="ALL">Round: All</option>
            {['UNLOCK', 'SEQUENTIAL', 'CP1_WAIT', 'OPEN', 'CHECKPOINT_2_COMPLETE', 'REVEAL', 'FINISHED', 'ELIMINATED'].map((st) => (
              <option key={st} value={st}>{st}</option>
            ))}
          </select>

          <select
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as typeof sortBy)}
            aria-label="Sort teams by"
            data-testid="admin-sort-by"
            className="w-full h-9 px-2.5 rounded-lg bg-[#FFFDF8] border border-[#D7C9AA] font-semibold text-[#17364C]"
          >
            <option value="activity">Sort By: Recent Activity</option>
            <option value="progress">Sort By: Tasks Progress</option>
            <option value="score">Sort By: Score</option>
            <option value="name">Sort By: Team Name</option>
          </select>
        </div>

        {/* Mobile Cards */}
        <div className="md:hidden space-y-2.5">
          {filtered.map((row) => {
            const st = row.standing;
            const hasLease = Boolean(row.lease && row.lease.until > nowMs);
            const isOnline = Boolean(row.lease && nowMs - row.lease.lastSeen <= 90_000);
            return (
              <div key={row.id} className="p-3.5 rounded-xl bg-[#FFFDF8] border border-[#E3DCCB] space-y-2 text-xs">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="font-extrabold text-sm text-[#17364C] truncate">{row.name}</div>
                    <div className="text-[11px] text-[#5A6E7E] truncate">{row.email} &bull; Set #{row.set}</div>
                  </div>
                  <StatusBadge value={st?.stage || 'UNLOCK'} />
                </div>
                <div className="flex flex-wrap gap-2 text-[11px] text-[#4E6272]">
                  <span>Session: <strong>{hasLease ? (isOnline ? 'Online' : 'Idle Lease') : 'Signed Out'}</strong></span>
                  <span>Tasks: <strong>{st?.count ?? 0}/25</strong></span>
                  <span>Score: <strong>{st?.score ?? 0}</strong></span>
                  <span>Warns: <strong>{st?.warnings ?? 0}</strong></span>
                </div>
                <div className="flex flex-wrap gap-1.5 pt-1">
                  {hasLease && (
                    <button
                      type="button"
                      disabled={busyTeam === row.id}
                      onClick={() => void runTeamAdminAction(row.id, 'revoke')}
                      className="px-2.5 py-1 rounded bg-[#FEECEC] text-[#B4232C] font-bold text-[11px] cursor-pointer"
                    >
                      Revoke Session
                    </button>
                  )}
                  {st?.stage === 'ELIMINATED' && (
                    <button
                      type="button"
                      disabled={busyTeam === row.id}
                      onClick={() => void runTeamAdminAction(row.id, 'reinstate', { reason: 'Monitor reinstate' })}
                      className="px-2.5 py-1 rounded bg-[#E8F5EF] text-[#1D5B4B] font-bold text-[11px] cursor-pointer"
                    >
                      Reinstate
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>

        {/* Desktop Table */}
        <div className="hidden md:block overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-[#003A48] text-[#FFF4DF] uppercase text-[10px] tracking-wider">
              <tr>
                <th className="px-3 py-2.5">Team</th>
                <th className="px-3 py-2.5">Session / Presence</th>
                <th className="px-3 py-2.5">Stage</th>
                <th className="px-3 py-2.5">R1 / R2</th>
                <th className="px-3 py-2.5">CP1 / CP2</th>
                <th className="px-3 py-2.5">Warn / Score</th>
                <th className="px-3 py-2.5 text-right">Recovery</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#EFE7D6]">
              {filtered.map((row) => {
                const st = row.standing;
                const hasLease = Boolean(row.lease && row.lease.until > nowMs);
                const isOnline = Boolean(row.lease && nowMs - row.lease.lastSeen <= 90_000);
                return (
                  <tr key={row.id} className="hover:bg-[#FFF9EE]">
                    <td className="px-3 py-2.5">
                      <div className="font-bold text-[#17364C]">{row.name}</div>
                      <div className="text-[11px] text-[#5A6E7E]">
                        {row.id} &bull; {row.email} &bull; Set #{row.set}
                      </div>
                    </td>
                    <td className="px-3 py-2.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        {hasLease ? (
                          <span className={`inline-flex items-center gap-1 font-bold ${isOnline ? 'text-[#2E6F5E]' : 'text-[#8F6510]'}`}>
                            {isOnline ? <Activity className="w-3.5 h-3.5" /> : <Clock className="w-3.5 h-3.5" />}
                            {isOnline ? 'Online' : 'Leased'}
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-[#7B8B98]">
                            <WifiOff className="w-3.5 h-3.5" /> Not Active
                          </span>
                        )}
                        <span className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${st?.ready ? 'bg-[#E8F5EF] text-[#1D5B4B]' : 'bg-[#FFF6DB] text-[#8F6510]'}`}>
                          {st?.ready ? 'R1 Ready' : 'Waiting'}
                        </span>
                      </div>
                      <div className="text-[10px] font-mono text-[#7B8B98] mt-0.5">
                        {st?.lastActivity ? `Act: ${formatLocalTime(new Date(st.lastActivity).toISOString())}` : 'No activity'}
                      </div>
                    </td>
                    <td className="px-3 py-2.5"><StatusBadge value={st?.stage || 'UNLOCK'} /></td>
                    <td className="px-3 py-2.5 font-mono">
                      R1 {st?.solvedCount ?? 0}/5 &bull; {st?.count ?? 0}/25
                    </td>
                    <td className="px-3 py-2.5 font-mono text-[11px]">
                      {st?.cp1Elapsed !== null && st?.cp1Elapsed !== undefined ? formatDurationMs(st.cp1Elapsed) : '—'}
                      {' / '}
                      {st?.cp2Elapsed !== null && st?.cp2Elapsed !== undefined ? formatDurationMs(st.cp2Elapsed) : '—'}
                    </td>
                    <td className="px-3 py-2.5 font-mono">
                      <span className={(st?.warnings ?? 0) > 0 ? 'text-[#B4232C] font-bold' : ''}>
                        {st?.warnings ?? 0}W
                      </span>
                      {' • '}
                      <strong className="text-[#004B59]">{st?.score ?? 0}pt</strong>
                    </td>
                    <td className="px-3 py-2.5 text-right space-x-1">
                      {hasLease && (
                        <button
                          type="button"
                          disabled={busyTeam === row.id}
                          onClick={() => void runTeamAdminAction(row.id, 'revoke')}
                          className="px-2 py-1 rounded bg-[#FEECEC] hover:bg-[#fbd5d5] text-[#B4232C] font-bold text-[10px] cursor-pointer"
                        >
                          Revoke
                        </button>
                      )}
                      {st?.stage === 'ELIMINATED' && (
                        <button
                          type="button"
                          disabled={busyTeam === row.id}
                          onClick={() => void runTeamAdminAction(row.id, 'reinstate', { reason: 'Admin restore' })}
                          className="px-2 py-1 rounded bg-[#E8F5EF] text-[#1D5B4B] font-bold text-[10px] cursor-pointer inline-flex items-center gap-1"
                        >
                          <RotateCcw className="w-3 h-3" /> Reinstate
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={busyTeam === row.id}
                        onClick={() => void runTeamAdminAction(row.id, 'adjustScore', { delta: 5, reason: 'Manual bonus' })}
                        className="px-2 py-1 rounded bg-[#FFF6DB] text-[#8F6510] font-bold text-[10px] cursor-pointer"
                      >
                        +5pt
                      </button>
                      {onInspectTeam && (
                        <button
                          type="button"
                          onClick={() => onInspectTeam(row.id)}
                          className="px-2 py-1 rounded bg-[#FFFDF8] border border-[#D7C9AA] hover:border-[#004B59] text-[#17364C] font-bold text-[10px] cursor-pointer"
                        >
                          Profile
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
