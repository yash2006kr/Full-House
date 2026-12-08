import { useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Clock,
  LogIn,
  Play,
  RefreshCw,
  Search,
  Shuffle,
  Users,
  Wifi,
  WifiOff,
} from 'lucide-react';
import type { LiveTeamMonitorEntry, LiveTeamMonitorPayload } from '../../types';
import { ApiError, apiRequest } from '../../lib/api';
import { formatLocalTime } from '../../lib/time';
import { StatusBadge } from '../ui/StatusBadge';
import { ConfirmDialog } from '../ui/ConfirmDialog';
import { useToast } from '../ui/ToastProvider';

function presenceTone(p: LiveTeamMonitorEntry['presence']): 'success' | 'warning' | 'error' {
  if (p === 'ONLINE') return 'success';
  if (p === 'RECONNECTING') return 'warning';
  return 'error';
}

function readinessTone(r: string): 'success' | 'warning' | 'error' | 'accent' | 'neutral' {
  if (r === 'READY' || r === 'FINISHED') return 'success';
  if (r === 'WAITING AT CHECKPOINT' || r === 'NOT READY') return 'warning';
  if (r === 'ELIMINATED') return 'error';
  if (r === 'ACTIVE') return 'accent';
  return 'neutral';
}

export function LiveTeamMonitorPanel({
  monitor,
  onRefresh,
  onStartEvent,
  onInspectTeam,
}: {
  monitor: LiveTeamMonitorPayload | null;
  onRefresh: () => Promise<void>;
  onStartEvent: (forceOverride?: boolean) => Promise<void>;
  onInspectTeam: (teamId: string) => Promise<void>;
}) {
  const { pushToast } = useToast();
  const [subTab, setSubTab] = useState<'roster' | 'readiness'>('roster');
  const [search, setSearch] = useState('');
  const [loginFilter, setLoginFilter] = useState<'ALL' | 'LOGGED_IN' | 'NOT_LOGGED_IN'>('ALL');
  const [presenceFilter, setPresenceFilter] = useState<'ALL' | 'ONLINE' | 'RECONNECTING' | 'OFFLINE'>('ALL');
  const [stageFilter, setStageFilter] = useState('ALL');
  const [readinessFilter, setReadinessFilter] = useState('ALL');
  const [sortBy, setSortBy] = useState<'activity' | 'progress' | 'name'>('activity');
  const [confirmStartOpen, setConfirmStartOpen] = useState(false);
  const [setBusyTeamId, setSetBusyTeamId] = useState<string | null>(null);
  const [rebalancing, setRebalancing] = useState(false);

  const teams = monitor?.teams || [];
  const summary = monitor?.summary || {
    totalRegistered: 0,
    loggedIn: 0,
    online: 0,
    reconnecting: 0,
    ready: 0,
    offline: 0,
    notLoggedIn: 0,
  };
  const eventFrozen = monitor?.event.status === 'RUNNING' || monitor?.event.status === 'PAUSED' || monitor?.event.status === 'ENDED';

  const filteredTeams = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = teams.filter((t) => {
      if (
        q &&
        !t.name.toLowerCase().includes(q) &&
        !t.teamCode.toLowerCase().includes(q) &&
        !(t.leaderEmail || '').toLowerCase().includes(q)
      ) {
        return false;
      }
      if (loginFilter === 'LOGGED_IN' && !t.hasLoggedIn) return false;
      if (loginFilter === 'NOT_LOGGED_IN' && t.hasLoggedIn) return false;
      if (presenceFilter !== 'ALL' && t.presence !== presenceFilter) return false;
      if (stageFilter !== 'ALL' && t.state !== stageFilter) return false;
      if (readinessFilter !== 'ALL' && t.readinessStatus !== readinessFilter) return false;
      return true;
    });

    list.sort((a, b) => {
      if (sortBy === 'progress') {
        if (b.totalProgressPct !== a.totalProgressPct) return b.totalProgressPct - a.totalProgressPct;
        return a.name.localeCompare(b.name);
      }
      if (sortBy === 'name') {
        return a.name.localeCompare(b.name);
      }
      // activity descending
      const aa = a.lastActivityAt ? new Date(a.lastActivityAt).getTime() : 0;
      const ab = b.lastActivityAt ? new Date(b.lastActivityAt).getTime() : 0;
      if (ab !== aa) return ab - aa;
      return a.name.localeCompare(b.name);
    });

    return list;
  }, [teams, search, loginFilter, presenceFilter, stageFilter, readinessFilter, sortBy]);

  async function handleChangeUnlockSet(teamId: string, setNumber: number) {
    setSetBusyTeamId(teamId);
    try {
      await apiRequest(`/api/admin/teams/${teamId}/unlock-set`, {
        method: 'PUT',
        authKind: 'staff',
        body: { setNumber },
      });
      pushToast('success', `Updated team riddle assignment to Set ${setNumber}.`);
      await onRefresh();
    } catch (err) {
      pushToast('error', err instanceof ApiError ? err.message : 'Unable to change set assignment');
    } finally {
      setSetBusyTeamId(null);
    }
  }

  async function handleRebalanceSets() {
    setRebalancing(true);
    try {
      const res = await apiRequest<{ distribution: { set1: number; set2: number; set3: number } }>(
        '/api/admin/teams/rebalance-sets',
        { method: 'POST', authKind: 'staff' }
      );
      pushToast(
        'success',
        `Balanced riddle sets allocated: Set 1 (${res.distribution.set1}), Set 2 (${res.distribution.set2}), Set 3 (${res.distribution.set3}).`
      );
      await onRefresh();
    } catch (err) {
      pushToast('error', err instanceof ApiError ? err.message : 'Unable to rebalance riddle sets');
    } finally {
      setRebalancing(false);
    }
  }

  if (!monitor) {
    return <div className="saas-card p-6 text-sm text-[#5A6E7E]">Loading live team telemetry...</div>;
  }

  // Round 1 Lobby groupings
  const readyLogged = teams.filter((t) => t.hasLoggedIn && t.round1Ready);
  const notReadyLogged = teams.filter((t) => t.hasLoggedIn && !t.round1Ready);
  const notLoggedInTeams = teams.filter((t) => !t.hasLoggedIn);
  const disconnectedTeams = teams.filter((t) => t.hasLoggedIn && t.presence === 'OFFLINE');

  return (
    <div className="space-y-5">
      {/* Top 6 KPI Summary Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-6 gap-3">
        <div className="saas-card p-4 border-l-4 border-l-[#004B59]">
          <div className="text-[11px] font-bold uppercase tracking-wider text-[#5A6E7E]">Registered</div>
          <div className="text-2xl font-extrabold text-[#17364C] tabular-nums mt-1 flex items-center gap-2">
            <Users className="w-5 h-5 text-[#004B59]" /> {summary.totalRegistered}
          </div>
        </div>
        <div className="saas-card p-4 border-l-4 border-l-[#004B59]">
          <div className="text-[11px] font-bold uppercase tracking-wider text-[#5A6E7E]">Logged In</div>
          <div className="text-2xl font-extrabold text-[#004B59] tabular-nums mt-1 flex items-center gap-2">
            <LogIn className="w-5 h-5 text-[#004B59]" /> {summary.loggedIn}
          </div>
        </div>
        <div className="saas-card p-4 border-l-4 border-l-[#2E6F5E]">
          <div className="text-[11px] font-bold uppercase tracking-wider text-[#5A6E7E]">Online Now</div>
          <div className="text-2xl font-extrabold text-[#1D5B4B] tabular-nums mt-1 flex items-center gap-2">
            <Wifi className="w-5 h-5 text-[#2E6F5E]" /> {summary.online}
          </div>
        </div>
        <div className="saas-card p-4 border-l-4 border-l-[#D9AE39] bg-[#FFF9EE]">
          <div className="text-[11px] font-bold uppercase tracking-wider text-[#8F6510]">Ready (Round 1)</div>
          <div className="text-2xl font-extrabold text-[#8F6510] tabular-nums mt-1 flex items-center gap-2">
            <CheckCircle2 className="w-5 h-5 text-[#D9AE39]" /> {summary.ready}
          </div>
        </div>
        <div className="saas-card p-4 border-l-4 border-l-[#B4232C]">
          <div className="text-[11px] font-bold uppercase tracking-wider text-[#5A6E7E]">Offline (Logged)</div>
          <div className="text-2xl font-extrabold text-[#B4232C] tabular-nums mt-1 flex items-center gap-2">
            <WifiOff className="w-5 h-5 text-[#B4232C]" /> {summary.offline}
          </div>
        </div>
        <div className="saas-card p-4 border-l-4 border-l-[#9BA8B4]">
          <div className="text-[11px] font-bold uppercase tracking-wider text-[#5A6E7E]">Yet to Log In</div>
          <div className="text-2xl font-extrabold text-[#4E6272] tabular-nums mt-1 flex items-center gap-2">
            <Clock className="w-5 h-5 text-[#7B8B98]" /> {summary.notLoggedIn}
          </div>
        </div>
      </div>

      {/* Sub-view Switcher & Global Actions */}
      <div className="saas-card p-4 flex flex-col md:flex-row md:items-center justify-between gap-3 bg-white">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setSubTab('roster')}
            className={`px-4 py-2 rounded-lg text-xs font-bold cursor-pointer border transition-colors ${
              subTab === 'roster'
                ? 'bg-[#004B59] text-[#FFF4DF] border-[#004B59]'
                : 'bg-[#FFF9EE] text-[#17364C] border-[#E3DCCB] hover:border-[#D9AE39]'
            }`}
          >
            Persistent 30-Team Roster ({teams.length})
          </button>
          <button
            type="button"
            onClick={() => setSubTab('readiness')}
            className={`px-4 py-2 rounded-lg text-xs font-bold cursor-pointer border transition-colors ${
              subTab === 'readiness'
                ? 'bg-[#004B59] text-[#FFF4DF] border-[#004B59]'
                : 'bg-[#FFF9EE] text-[#17364C] border-[#E3DCCB] hover:border-[#D9AE39]'
            }`}
          >
            Round 1 Waiting Room ({summary.ready}/{summary.totalRegistered} Ready)
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {!eventFrozen && (
            <>
              <button
                type="button"
                disabled={rebalancing}
                onClick={() => void handleRebalanceSets()}
                className="px-3 py-2 rounded-lg bg-[#FFF9EE] hover:bg-[#FFF0CC] border border-[#D9AE39]/50 text-[#8F6510] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Shuffle className="w-3.5 h-3.5" /> {rebalancing ? 'Allocating...' : 'Balance Riddle Sets'}
              </button>
              <button
                type="button"
                onClick={() => setConfirmStartOpen(true)}
                className="px-4 py-2 rounded-lg bg-[#D9AE39] hover:bg-[#e5be4f] text-[#002D38] text-xs font-extrabold uppercase tracking-wide inline-flex items-center gap-1.5 cursor-pointer shadow-xs"
              >
                <Play className="w-3.5 h-3.5" /> Start Round 1
              </button>
            </>
          )}
          <button
            type="button"
            onClick={() => void onRefresh()}
            className="px-3 py-2 rounded-lg bg-white border border-[#D7C9AA] hover:border-[#004B59] text-xs font-semibold text-[#17364C] inline-flex items-center gap-1.5 cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" /> Sync
          </button>
        </div>
      </div>

      {subTab === 'roster' ? (
        <div className="saas-card p-5 space-y-4">
          {/* Search & Multi-Facet Filters */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2.5 text-xs">
            <div className="relative lg:col-span-2">
              <Search className="w-3.5 h-3.5 text-[#5A6E7E] absolute left-3 top-2.5" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search team name, leader email, or ID..."
                className="w-full pl-8 pr-3 py-2 rounded-lg bg-[#FFFDF8] border border-[#D7C9AA] text-[#17364C] focus:border-[#004B59] focus:outline-none"
              />
            </div>

            <select
              value={loginFilter}
              onChange={(e) => setLoginFilter(e.target.value as typeof loginFilter)}
              className="px-2.5 py-2 rounded-lg bg-[#FFFDF8] border border-[#D7C9AA] text-[#17364C]"
              aria-label="Filter by login status"
            >
              <option value="ALL">Login: All</option>
              <option value="LOGGED_IN">Logged In Only</option>
              <option value="NOT_LOGGED_IN">Not Logged In Only</option>
            </select>

            <select
              value={presenceFilter}
              onChange={(e) => setPresenceFilter(e.target.value as typeof presenceFilter)}
              className="px-2.5 py-2 rounded-lg bg-[#FFFDF8] border border-[#D7C9AA] text-[#17364C]"
              aria-label="Filter by presence"
            >
              <option value="ALL">Presence: All</option>
              <option value="ONLINE">Online</option>
              <option value="RECONNECTING">Reconnecting</option>
              <option value="OFFLINE">Offline</option>
            </select>

            <select
              value={readinessFilter}
              onChange={(e) => setReadinessFilter(e.target.value)}
              className="px-2.5 py-2 rounded-lg bg-[#FFFDF8] border border-[#D7C9AA] text-[#17364C]"
              aria-label="Filter by readiness"
            >
              <option value="ALL">Readiness: All</option>
              {['NOT LOGGED IN', 'NOT READY', 'READY', 'ACTIVE', 'WAITING AT CHECKPOINT', 'ELIMINATED', 'FINISHED'].map((r) => (
                <option key={r} value={r}>{r}</option>
              ))}
            </select>

            <div className="flex gap-1.5">
              <select
                value={stageFilter}
                onChange={(e) => setStageFilter(e.target.value)}
                className="flex-1 px-2.5 py-2 rounded-lg bg-[#FFFDF8] border border-[#D7C9AA] text-[#17364C]"
                aria-label="Filter by round"
              >
                <option value="ALL">Round: All</option>
                {['REGISTERED', 'UNLOCK_ACTIVE', 'BINGO_SEQUENTIAL', 'CHECKPOINT_WAIT', 'BINGO_OPEN', 'CHECKPOINT_2_WAIT', 'REVEAL_ACTIVE', 'FINISHED', 'ELIMINATED'].map((st) => (
                  <option key={st} value={st}>{st}</option>
                ))}
              </select>
              <select
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as typeof sortBy)}
                className="px-2.5 py-2 rounded-lg bg-[#FFFDF8] border border-[#D7C9AA] text-[#17364C]"
                aria-label="Sort teams"
              >
                <option value="activity">Sort: Activity</option>
                <option value="progress">Sort: Progress</option>
                <option value="name">Sort: Name</option>
              </select>
            </div>
          </div>

          {/* Mobile Cards */}
          <div className="md:hidden space-y-2.5">
            {filteredTeams.map((t) => (
              <div key={t.teamId} className="p-3.5 rounded-xl bg-[#FFFDF8] border border-[#E3DCCB] space-y-2 text-xs">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="font-extrabold text-sm text-[#17364C] truncate">{t.name}</div>
                    <div className="text-[11px] text-[#5A6E7E] truncate">{t.leaderEmail || 'No email'} &bull; {t.teamCode}</div>
                  </div>
                  <StatusBadge value={t.presence} tone={presenceTone(t.presence)} />
                </div>
                <div className="flex flex-wrap gap-1.5">
                  <StatusBadge value={t.hasLoggedIn ? 'LOGGED IN' : 'NOT LOGGED IN'} tone={t.hasLoggedIn ? 'accent' : 'neutral'} />
                  <StatusBadge value={t.readinessStatus} tone={readinessTone(t.readinessStatus)} />
                </div>
                <div className="flex justify-between text-[11px] text-[#4E6272] tabular-nums">
                  <span>{t.currentRound}</span>
                  <span>{t.tasksCompletedCount}/25 ({t.totalProgressPct}%)</span>
                </div>
                <div className="flex items-center justify-between gap-2 pt-1">
                  <select
                    disabled={eventFrozen || setBusyTeamId === t.teamId}
                    value={t.unlockSetNumber}
                    onChange={(e) => void handleChangeUnlockSet(t.teamId, Number(e.target.value))}
                    className="px-2 py-1 rounded bg-white border border-[#D7C9AA] text-[11px] disabled:opacity-60"
                  >
                    <option value={1}>Set 1 (FISH9)</option>
                    <option value={2}>Set 2 (BEAR2)</option>
                    <option value={3}>Set 3 (KITE5)</option>
                  </select>
                  <button
                    type="button"
                    onClick={() => void onInspectTeam(t.teamId)}
                    className="px-3 py-1 rounded bg-[#004B59] text-[#FFF4DF] text-[11px] font-bold cursor-pointer"
                  >
                    Inspect
                  </button>
                </div>
              </div>
            ))}
          </div>

          {/* Desktop Live Team Monitor Table */}
          <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-[#FFF9EE] text-[#5A6E7E] border-b border-[#E3DCCB]">
                <tr>
                  <th className="py-2.5 px-3 font-bold">Team &amp; ID</th>
                  <th className="py-2.5 px-3 font-bold">Login</th>
                  <th className="py-2.5 px-3 font-bold">Presence</th>
                  <th className="py-2.5 px-3 font-bold">Current Stage</th>
                  <th className="py-2.5 px-3 font-bold">Progress</th>
                  <th className="py-2.5 px-3 font-bold">Readiness</th>
                  <th className="py-2.5 px-3 font-bold">R1 Set</th>
                  <th className="py-2.5 px-3 font-bold">Last Activity</th>
                  <th className="py-2.5 px-3 font-bold">Profile</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EFE7D6]">
                {filteredTeams.map((t) => (
                  <tr
                    key={t.teamId}
                    className={
                      t.state === 'ELIMINATED'
                        ? 'bg-[#FEECEC]/35 opacity-85'
                        : t.presence === 'ONLINE'
                          ? 'hover:bg-[#FFFDF8]'
                          : 'bg-[#F8F5EC]/60'
                    }
                  >
                    <td className="py-3 px-3">
                      <div className="font-bold text-[#17364C]">{t.name}</div>
                      <div className="text-[11px] text-[#5A6E7E]">{t.leaderEmail || '—'}</div>
                      <div className="font-mono text-[10px] text-[#004B59]">{t.teamCode}</div>
                    </td>
                    <td className="py-3 px-3">
                      <StatusBadge value={t.hasLoggedIn ? 'LOGGED IN' : 'NOT LOGGED IN'} tone={t.hasLoggedIn ? 'accent' : 'neutral'} />
                    </td>
                    <td className="py-3 px-3">
                      <StatusBadge value={t.presence} tone={presenceTone(t.presence)} />
                      {t.activeSessionCount > 1 && (
                        <div className="text-[10px] text-[#8F6510] mt-0.5">{t.activeSessionCount} sessions</div>
                      )}
                    </td>
                    <td className="py-3 px-3">
                      <div className="font-semibold text-[#17364C]">{t.currentRound}</div>
                      <div className="text-[10px] font-mono text-[#5A6E7E]">{t.state}</div>
                    </td>
                    <td className="py-3 px-3 tabular-nums">
                      <div className="font-bold text-[#004B59]">
                        {t.tasksCompletedCount}/25 tasks ({t.totalProgressPct}%)
                      </div>
                      <div className="w-24 h-1.5 rounded-full bg-[#EFE7D6] mt-1 overflow-hidden">
                        <div className="h-full bg-[#004B59]" style={{ width: `${t.totalProgressPct}%` }} />
                      </div>
                    </td>
                    <td className="py-3 px-3">
                      <StatusBadge value={t.readinessStatus} tone={readinessTone(t.readinessStatus)} />
                    </td>
                    <td className="py-3 px-3">
                      <select
                        disabled={eventFrozen || setBusyTeamId === t.teamId}
                        value={t.unlockSetNumber}
                        onChange={(e) => void handleChangeUnlockSet(t.teamId, Number(e.target.value))}
                        className="px-2 py-1 rounded bg-white border border-[#D7C9AA] text-[11px] font-semibold disabled:opacity-65"
                      >
                        <option value={1}>Set 1</option>
                        <option value={2}>Set 2</option>
                        <option value={3}>Set 3</option>
                      </select>
                    </td>
                    <td className="py-3 px-3 font-mono text-[11px] text-[#5A6E7E] tabular-nums">
                      {t.lastActivityAt ? formatLocalTime(t.lastActivityAt) : '—'}
                    </td>
                    <td className="py-3 px-3">
                      <button
                        type="button"
                        onClick={() => void onInspectTeam(t.teamId)}
                        className="px-2.5 py-1 rounded bg-white border border-[#D7C9AA] hover:border-[#004B59] text-[11px] font-bold text-[#17364C] cursor-pointer"
                      >
                        Inspect
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        /* ROUND 1 WAITING ROOM READINESS GROUPED SCREEN */
        <div className="space-y-4">
          <div className="saas-card p-5 bg-[#003A48] text-[#FFF4DF] flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-2 border-[#D9AE39]">
            <div>
              <div className="text-[11px] font-extrabold uppercase tracking-[0.16em] text-[#D9AE39]">
                Round 1 Pre-Start Lobby Monitor
              </div>
              <h2 className="text-2xl font-extrabold text-white mt-0.5 tabular-nums">
                {summary.ready} / {summary.totalRegistered} TEAMS READY
              </h2>
              <p className="text-xs text-[#FFF4DF]/80 mt-0.5">
                {eventFrozen
                  ? 'Round 1 readiness snapshot is frozen because competition has launched.'
                  : 'Event never auto-starts. Review missing/not-ready teams below, then click Start Round 1 when ready.'}
              </p>
            </div>
            {!eventFrozen && (
              <button
                type="button"
                onClick={() => setConfirmStartOpen(true)}
                className="px-5 py-3 rounded-xl bg-[#D9AE39] hover:bg-[#e5be4f] text-[#002D38] text-xs font-extrabold uppercase tracking-wider inline-flex items-center gap-2 cursor-pointer shrink-0"
              >
                <Play className="w-4 h-4" /> Start Round 1 Now
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {/* Group 1: Logged in and ready */}
            <ReadinessBucketCard
              title={`1. Logged In & Ready (${readyLogged.length})`}
              tone="success"
              emptyText="No teams have pressed WE ARE READY yet."
              teams={readyLogged}
              onInspect={onInspectTeam}
            />
            {/* Group 2: Logged in but not ready */}
            <ReadinessBucketCard
              title={`2. Logged In — Not Ready Yet (${notReadyLogged.length})`}
              tone="warning"
              emptyText="All logged-in teams are marked Ready!"
              teams={notReadyLogged}
              onInspect={onInspectTeam}
            />
            {/* Group 3: Not logged in */}
            <ReadinessBucketCard
              title={`3. Not Logged In (${notLoggedInTeams.length})`}
              tone="neutral"
              emptyText="Every registered team has logged in."
              teams={notLoggedInTeams}
              onInspect={onInspectTeam}
            />
            {/* Group 4: Disconnected (was logged in, now offline) */}
            <ReadinessBucketCard
              title={`4. Disconnected (${disconnectedTeams.length})`}
              tone="error"
              emptyText="Zero logged-in teams are disconnected."
              teams={disconnectedTeams}
              onInspect={onInspectTeam}
            />
          </div>
        </div>
      )}

      <ConfirmDialog
        open={confirmStartOpen}
        title="Start Round 1 Competition?"
        description={`Current Lobby Readiness: ${summary.ready} / ${summary.totalRegistered} teams Ready (${notReadyLogged.length} logged in not ready, ${notLoggedInTeams.length} yet to log in). Starting freezes Round 1 riddle set assignments and begins the live clock.`}
        confirmLabel="Confirm & Start Event"
        variant="warning"
        onConfirm={async () => {
          setConfirmStartOpen(false);
          await onStartEvent();
        }}
        onCancel={() => setConfirmStartOpen(false)}
      />
    </div>
  );
}

function ReadinessBucketCard({
  title,
  tone,
  emptyText,
  teams,
  onInspect,
}: {
  title: string;
  tone: 'success' | 'warning' | 'error' | 'neutral';
  emptyText: string;
  teams: LiveTeamMonitorEntry[];
  onInspect: (teamId: string) => Promise<void>;
}) {
  const borderCls =
    tone === 'success'
      ? 'border-t-4 border-t-[#2E6F5E]'
      : tone === 'warning'
        ? 'border-t-4 border-t-[#D9AE39]'
        : tone === 'error'
          ? 'border-t-4 border-t-[#B4232C]'
          : 'border-t-4 border-t-[#7B8B98]';

  return (
    <div className={`saas-card p-4 space-y-3 ${borderCls}`}>
      <h3 className="text-sm font-extrabold text-[#17364C]">{title}</h3>
      {teams.length === 0 ? (
        <div className="rounded-lg bg-[#FFFDF8] border border-[#EFE7D6] p-4 text-xs text-[#5A6E7E]">
          {emptyText}
        </div>
      ) : (
        <div className="space-y-2 max-h-72 overflow-y-auto">
          {teams.map((t) => (
            <div
              key={t.teamId}
              className="p-2.5 rounded-lg bg-[#FFFDF8] border border-[#E3DCCB] flex items-center justify-between gap-2 text-xs"
            >
              <div className="min-w-0">
                <div className="font-bold text-[#17364C] truncate">{t.name}</div>
                <div className="text-[11px] text-[#5A6E7E] truncate">
                  {t.leaderEmail || t.teamCode} &bull; Set {t.unlockSetNumber}
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <StatusBadge value={t.presence} tone={presenceTone(t.presence)} />
                <button
                  type="button"
                  onClick={() => void onInspect(t.teamId)}
                  className="px-2 py-1 rounded bg-white border border-[#D7C9AA] text-[11px] font-semibold cursor-pointer"
                >
                  Inspect
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
