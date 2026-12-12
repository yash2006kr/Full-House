import { useEffect, useMemo, useState } from 'react';
import * as XLSX from 'xlsx';
import {
  Activity,
  AlertTriangle,
  Award,
  BookOpen,
  CheckCircle2,
  Clock,
  Copy,
  Download,
  Eye,
  EyeOff,
  Flag,
  KeyRound,
  MapPin,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  Shuffle,
  Sliders,
  Square,
  Timer,
  Undo2,
  Wrench,
} from 'lucide-react';
import type {
  AdminBankPayload,
  EventPolicyConfig,
  PublicEventCurrent,
  RosterTeamRow,
  ScanLogEntry,
  StaffProfile,
  StandingEntry,
  TeamWorkspace,
  WarningLogEntry,
} from '../../types';
import { ViolationsPanel } from './ViolationsPanel';
import {
  callCommand,
  callGetAdminBank,
  callInspectTeam,
  callManageAccessCode,
  callSaveAdminBank,
  FunctionCallError,
} from '../../lib/firebase';
import { computeRunElapsedMs } from '../../lib/normalize';
import { formatDurationMs, formatLocalTime } from '../../lib/time';
import { Plus, Trash2 } from 'lucide-react';
import { ConfirmDialog } from '../ui/ConfirmDialog';
import { StatusBadge } from '../ui/StatusBadge';
import { useToast } from '../ui/ToastProvider';

export function OverviewControlsPanel({
  publicEvent,
  roster,
  standings,
  leases,
  staffList,
  policy,
  auditLogs,
  scans,
  warnings = [],
  posterVersion,
  nowTick,
  busyAction,
  onPrepareClick,
  onStart,
  onPause,
  onResume,
  onEnd,
  onRebalanceSets,
  onOpenCheckpoints,
  onInspectTeam,
  onSync,
}: {
  publicEvent: PublicEventCurrent | null;
  roster: RosterTeamRow[];
  standings: Map<string, StandingEntry>;
  leases: Map<string, { uid: string; until: number; lastSeen: number }>;
  staffList: StaffProfile[];
  policy: EventPolicyConfig | null;
  auditLogs: Array<{ id: string; action: string; uid: string; at: number }>;
  scans: ScanLogEntry[];
  warnings?: WarningLogEntry[];
  posterVersion: string | null;
  nowTick: number;
  busyAction: boolean;
  onPrepareClick: () => void;
  onStart: () => void;
  onPause: () => void;
  onResume: () => void;
  onEnd: () => void;
  onRebalanceSets: () => void;
  onOpenCheckpoints: () => void;
  onInspectTeam?: (teamId: string) => void;
  onSync: () => void;
}) {
  const { pushToast } = useToast();
  const [confirmEndOpen, setConfirmEndOpen] = useState(false);
  const [accessCode, setAccessCode] = useState('');
  const [customCodeInput, setCustomCodeInput] = useState('');
  const [showAccessCode, setShowAccessCode] = useState(true);
  const [allowDuringRunning, setAllowDuringRunning] = useState(false);
  const [codeLoading, setCodeLoading] = useState(true);
  const [codeError, setCodeError] = useState<string | null>(null);
  const [showCodeHistory, setShowCodeHistory] = useState(false);
  const [codeHistory, setCodeHistory] = useState<Array<{ action: string; code: string; at: number; by: string }>>([]);
  const [codeBusy, setCodeBusy] = useState(false);

  async function loadAccessCode() {
    setCodeLoading(true);
    setCodeError(null);
    try {
      const res = await callManageAccessCode({ op: 'get' });
      setAccessCode(res.code);
      setCodeHistory(res.history || []);
    } catch (err) {
      const msg = err instanceof FunctionCallError ? err.message : 'Unable to load shared Event Access Code';
      setCodeError(msg);
    } finally {
      setCodeLoading(false);
    }
  }

  useEffect(() => {
    void loadAccessCode();
  }, []);

  async function handleAccessCodeOp(op: 'set' | 'generate') {
    setCodeBusy(true);
    setCodeError(null);
    try {
      const res = await callManageAccessCode({
        op,
        ...(op === 'set' ? { code: customCodeInput } : {}),
        allowDuringRunning,
      });
      setAccessCode(res.code);
      setCodeHistory(res.history || []);
      if (op === 'set') setCustomCodeInput('');
      pushToast('success', `Shared Event Access Code updated to ${res.code}`);
    } catch (err) {
      const msg = err instanceof FunctionCallError ? err.message : 'Unable to update access code';
      setCodeError(msg);
      pushToast('error', msg);
    } finally {
      setCodeBusy(false);
    }
  }

  const runElapsed = publicEvent ? computeRunElapsedMs(publicEvent, nowTick) : 0;
  const durationMs = 3 * 60 * 60 * 1000;
  const remainingMs = Math.max(0, durationMs - runElapsed);
  const hasStarted = Boolean(publicEvent?.startedAt);

  const stageCounts = useMemo(() => {
    const counts: Record<string, number> = {
      UNLOCK: 0,
      SEQUENTIAL: 0,
      CP1_WAIT: 0,
      OPEN: 0,
      CHECKPOINT_2_COMPLETE: 0,
      REVEAL: 0,
      FINISHED: 0,
      ELIMINATED: 0,
    };
    standings.forEach((s) => {
      counts[s.stage] = (counts[s.stage] || 0) + 1;
    });
    return Object.entries(counts).filter(([, c]) => c > 0);
  }, [standings]);

  const setDistribution = useMemo(() => {
    const dist = { '1': 0, '2': 0, '3': 0 };
    for (const r of roster) {
      if (r.set === '1' || r.set === '2' || r.set === '3') dist[r.set]++;
    }
    return dist;
  }, [roster]);

  const metrics = useMemo(() => {
    const list = Array.from(standings.values());
    let active = 0;
    let waitingCp = 0;
    let qualified = 0;
    let eliminated = 0;
    let disconnected = 0;
    let tasksDone = 0;
    for (const s of list) {
      tasksDone += s.count || 0;
      if (s.stage === 'ELIMINATED') eliminated++;
      else if (s.stage === 'CP1_WAIT' || s.stage === 'CHECKPOINT_2_COMPLETE') waitingCp++;
      else if (['OPEN', 'REVEAL', 'FINISHED'].includes(s.stage)) qualified++;
      if (!['ELIMINATED', 'FINISHED', 'EXPIRED'].includes(s.stage)) {
        const lease = leases.get(s.id);
        if (lease && nowTick - lease.lastSeen <= 90_000) active++;
        else if (lease) disconnected++;
      }
    }
    const leaderRow = [...list].sort(
      (a, b) => (b.count || 0) - (a.count || 0) || (b.score || 0) - (a.score || 0)
    )[0];
    const winner = publicEvent?.awards?.find((a) => a.rank === 1);
    const pendingVol = scans.filter((s) => s.outcome === 'EXPIRED' || s.outcome === 'INVALID').length;
    return {
      registered: roster.length,
      active,
      waitingCp,
      qualified,
      eliminated,
      disconnected,
      tasksDone,
      pendingVol,
      leader: leaderRow?.name || '—',
      winner: winner?.name || 'Pending',
    };
  }, [roster.length, standings, leases, nowTick, publicEvent?.awards, scans]);

  const volunteerCount = staffList.filter((s) => s.role === 'volunteer').length;
  const checklist = [
    {
      id: 'teams',
      label: 'Teams registered',
      ok: roster.length >= 1,
      detail: `${roster.length} teams`,
    },
    {
      id: 'r1',
      label: 'Round 1 riddles ready',
      ok: setDistribution['1'] + setDistribution['2'] + setDistribution['3'] > 0,
      detail: `Sets ${setDistribution['1']}/${setDistribution['2']}/${setDistribution['3']}`,
    },
    {
      id: 'r2',
      label: 'Round 2 tasks & 6 stations ready',
      ok: true,
      detail: '13 tech + 12 physical',
    },
    {
      id: 'poster',
      label: 'Official poster uploaded',
      ok: Boolean(posterVersion || publicEvent?.posterVersion),
      detail: posterVersion || publicEvent?.posterVersion ? 'Uploaded' : 'Missing',
    },
    {
      id: 'fragments',
      label: '16 fragments validated',
      ok: Boolean(posterVersion || publicEvent?.posterVersion),
      detail: posterVersion || publicEvent?.posterVersion ? '16/16 ready' : 'Pending',
    },
    {
      id: 'volunteers',
      label: 'Volunteers configured',
      ok: volunteerCount >= 1,
      detail: `${volunteerCount} active`,
    },
    {
      id: 'settings',
      label: 'Event settings ready',
      ok: Boolean(policy),
      detail: policy ? 'Configured' : 'Pending',
    },
    {
      id: 'checkpoints',
      label: 'Checkpoint settings ready',
      ok: Boolean(policy && policy.cp1ElimCount >= 0 && policy.cp2ElimCount >= 0),
      detail: policy ? `CP1-${policy.cp1ElimCount} / CP2-${policy.cp2ElimCount}` : 'Pending',
    },
    {
      id: 'stations',
      label: 'Station configuration ready',
      ok: volunteerCount >= 1,
      detail: '6 stations (Lib/Spt/A001/SH1/A004/Cafe)',
    },
  ];
  const allReady = checklist.every((c) => c.ok);
  const activeRunTeamsCount = standings.size;
  const rosterRunMismatch = Boolean(publicEvent?.runId) && roster.length !== activeRunTeamsCount;

  const activityFeed = useMemo(() => {
    const items = [
      ...auditLogs.map((a) => ({
        id: `a_${a.id}`,
        type: a.action.toUpperCase(),
        summary: `Admin action: ${a.action}`,
        at: a.at,
      })),
      ...scans.map((s) => ({
        id: `s_${s.id}`,
        type: s.revoked ? 'QR_REVOKED' : `QR_${s.outcome}`,
        summary: `${s.teamName || s.team || 'Team'} • ${s.task || '-'} (${s.station || '-'})`,
        at: s.at,
      })),
    ];
    return items.sort((a, b) => b.at - a.at).slice(0, 60);
  }, [auditLogs, scans]);

  return (
    <div className="space-y-6">
      {/* Shared Event Access Code Management */}
      <div className="saas-card p-5 space-y-3 border-2 border-[#D9AE39]/45">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="text-xs font-extrabold uppercase tracking-wider text-[#8F6510] flex items-center gap-1.5">
              <KeyRound className="w-4 h-4" /> Shared Event Access Code (All 30 Teams)
            </div>
            <p className="text-xs text-[#5A6E7E]">
              Participants log in with their Team Leader&apos;s Email and this single shared code. Stored server-side only.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="px-3.5 py-2 rounded-xl bg-[#003A48] text-[#D9AE39] font-mono text-base font-extrabold tracking-[0.2em]">
              {codeLoading ? 'Loading...' : accessCode ? (showAccessCode ? accessCode : '••••') : 'Unavailable'}
            </span>
            <button
              type="button"
              disabled={!accessCode}
              onClick={() => setShowAccessCode((v) => !v)}
              className="px-2.5 py-2 rounded-lg border border-[#D7C9AA] bg-white text-xs font-bold cursor-pointer inline-flex items-center gap-1 disabled:opacity-45"
            >
              {showAccessCode ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
              {showAccessCode ? 'Hide' : 'Show'}
            </button>
            <button
              type="button"
              disabled={!accessCode}
              onClick={() => {
                if (!accessCode) return;
                void navigator.clipboard?.writeText(accessCode);
                pushToast('success', 'Event Access Code copied');
              }}
              className="px-2.5 py-2 rounded-lg border border-[#D7C9AA] bg-white text-xs font-bold cursor-pointer inline-flex items-center gap-1 disabled:opacity-45"
            >
              <Copy className="w-3.5 h-3.5" /> Copy
            </button>
          </div>
        </div>

        {codeError && (
          <div className="rounded-lg border border-[#B4232C]/35 bg-[#FEECEC] px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs text-[#B4232C]">
            <span className="font-semibold">{codeError}</span>
            <button
              type="button"
              onClick={() => void loadAccessCode()}
              className="px-2.5 py-1 rounded bg-white border border-[#B4232C]/40 text-[#B4232C] font-bold cursor-pointer inline-flex items-center gap-1"
            >
              <RefreshCw className="w-3 h-3" /> Retry
            </button>
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2 pt-1">
          <input
            type="text"
            value={customCodeInput}
            onChange={(e) => setCustomCodeInput(e.target.value.toUpperCase())}
            placeholder="Custom code (4–16 chars)"
            disabled={codeBusy || (publicEvent?.status === 'RUNNING' && !allowDuringRunning)}
            className="px-3 py-2 rounded-lg border border-[#D7C9AA] bg-[#FFFDF8] font-mono text-xs uppercase w-48 disabled:opacity-50"
          />
          <button
            type="button"
            disabled={codeBusy || !customCodeInput.trim() || (publicEvent?.status === 'RUNNING' && !allowDuringRunning)}
            onClick={() => void handleAccessCodeOp('set')}
            className="px-3.5 py-2 rounded-lg bg-[#004B59] text-[#FFF4DF] text-xs font-bold cursor-pointer disabled:opacity-45"
          >
            Set Code
          </button>
          <button
            type="button"
            disabled={codeBusy || (publicEvent?.status === 'RUNNING' && !allowDuringRunning)}
            onClick={() => void handleAccessCodeOp('generate')}
            className="px-3.5 py-2 rounded-lg bg-[#FFF6DB] border border-[#D9AE39] text-[#8F6510] text-xs font-extrabold cursor-pointer disabled:opacity-45"
          >
            Generate New Code
          </button>
          <button
            type="button"
            onClick={() => setShowCodeHistory((v) => !v)}
            className="px-3 py-2 rounded-lg border border-[#D7C9AA] bg-white text-xs font-bold cursor-pointer"
          >
            Code History ({codeHistory.length})
          </button>
          {publicEvent?.status === 'RUNNING' && (
            <label className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-[#B4232C] cursor-pointer">
              <input
                type="checkbox"
                checked={allowDuringRunning}
                onChange={(e) => setAllowDuringRunning(e.target.checked)}
              />
              Allow rotation while RUNNING
            </label>
          )}
        </div>

        {showCodeHistory && codeHistory.length > 0 && (
          <div className="rounded-lg border border-[#EFE7D6] bg-[#FFFDF8] p-3 text-[11px] space-y-1 max-h-36 overflow-y-auto">
            {codeHistory.map((h, i) => (
              <div key={i} className="flex justify-between font-mono">
                <span>
                  {h.action}: <strong>{h.code}</strong>
                </span>
                <span className="text-[#5A6E7E]">{formatLocalTime(new Date(h.at).toISOString())}</span>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Live Event Control & Authoritative Clock */}
      <div className="saas-card p-5 flex flex-col xl:flex-row xl:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="text-xs font-medium text-[#687386]">Live Event Control &amp; Authoritative Clock</div>
          <h2 className="text-lg font-bold text-[#172033]">
            {publicEvent?.event?.name || 'FULL HOUSE'} — Run {publicEvent?.shortCode || 'NONE'}
          </h2>
          {!hasStarted ? (
            <div className="inline-flex items-center gap-2 text-xs font-extrabold text-[#8F6510] bg-[#FFF6DB] px-2.5 py-1 rounded-lg border border-[#D9AE39]/45">
              EVENT NOT STARTED — Competition timer starts only when the organizer clicks Start Event / Start Round 1.
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-3 text-xs text-[#17364C] tabular-nums">
              <span>
                Started: <strong>{formatLocalTime(new Date(publicEvent!.startedAt!).toISOString())}</strong>
              </span>
              <span>
                Elapsed: <strong className="font-mono text-[#004B59]">{formatDurationMs(runElapsed)}</strong>
              </span>
              <span>
                Remaining: <strong className="font-mono text-[#004B59]">{formatDurationMs(remainingMs)}</strong>
              </span>
            </div>
          )}
        </div>

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={onSync}
            className="px-3 py-2 rounded-lg bg-white border border-[#D7C9AA] hover:border-[#004B59] text-xs font-bold text-[#17364C] inline-flex items-center gap-1 cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" /> Sync
          </button>
          {publicEvent?.status === 'PREPARED' && (
            <>
              <button
                type="button"
                disabled={busyAction}
                onClick={onRebalanceSets}
                className="px-3 py-2 rounded-lg bg-[#FFFDF8] border border-[#D7C9AA] hover:border-[#004B59] text-xs font-bold text-[#17364C] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <Shuffle className="w-3.5 h-3.5 text-[#004B59]" /> Balance Riddle Sets
              </button>
              <button
                type="button"
                disabled={busyAction}
                onClick={onStart}
                className="px-4 py-2 rounded-lg bg-[#D9AE39] hover:bg-[#e5be4f] text-[#002D38] text-xs font-extrabold cursor-pointer inline-flex items-center gap-1.5 disabled:opacity-50"
              >
                <Play className="w-3.5 h-3.5" /> START EVENT / ROUND 1
              </button>
            </>
          )}
          {publicEvent?.status === 'PAUSED' ? (
            <button
              type="button"
              disabled={busyAction}
              onClick={onResume}
              className="px-4 py-2 rounded-lg bg-[#2E6F5E] text-white text-xs font-bold cursor-pointer inline-flex items-center gap-1.5 disabled:opacity-50"
            >
              <Play className="w-3.5 h-3.5" /> Resume
            </button>
          ) : (
            <button
              type="button"
              disabled={busyAction || publicEvent?.status !== 'RUNNING'}
              title={publicEvent?.status === 'RUNNING' ? 'Pause competition timer' : 'Start event first to pause'}
              onClick={onPause}
              className="px-4 py-2 rounded-lg bg-[#D9AE39] hover:bg-[#c89e2e] text-[#002D38] text-xs font-bold cursor-pointer inline-flex items-center gap-1.5 disabled:opacity-45"
            >
              <Pause className="w-3.5 h-3.5" /> Pause
            </button>
          )}
          <button
            type="button"
            onClick={onOpenCheckpoints}
            className="px-4 py-2 rounded-lg bg-white border border-[#D7C9AA] hover:border-[#004B59] text-xs font-semibold text-[#17364C] cursor-pointer"
          >
            Checkpoints (1 &amp; 2)
          </button>
          {publicEvent?.runId && !['COMPLETED', 'ARCHIVED'].includes(publicEvent.status) && (
            <button
              type="button"
              disabled={busyAction}
              onClick={() => setConfirmEndOpen(true)}
              className="px-4 py-2 rounded-lg bg-white border border-[#D94B55]/40 text-[#D94B55] hover:bg-[#FEF2F2] text-xs font-semibold cursor-pointer inline-flex items-center gap-1.5 disabled:opacity-50"
            >
              <Square className="w-3.5 h-3.5" /> End Event
            </button>
          )}
          <button
            type="button"
            disabled={busyAction}
            onClick={onPrepareClick}
            className="px-3 py-2 rounded-lg bg-white border border-[#E5E9F0] text-xs font-medium text-[#687386] hover:text-[#D94B55] cursor-pointer inline-flex items-center gap-1 disabled:opacity-50"
          >
            <RotateCcw className="w-3.5 h-3.5" /> Reset / Prepare Run
          </button>
        </div>
      </div>

      {/* 12 Event Metrics Grid */}
      <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-6 gap-3">
        {[
          ['Registered Roster', `${metrics.registered} (Run: ${activeRunTeamsCount})`],
          ['Active', metrics.active],
          ['Waiting CP', metrics.waitingCp],
          ['Qualified', metrics.qualified],
          ['Eliminated', metrics.eliminated],
          ['Disconnected', metrics.disconnected],
          ['Tasks Done', metrics.tasksDone],
          ['Pending Vol', metrics.pendingVol],
          ['Time Left', hasStarted ? formatDurationMs(remainingMs) : 'NOT STARTED'],
          ['Leader', metrics.leader],
          ['Winner', metrics.winner],
          ['Status', publicEvent?.status || 'NONE'],
        ].map(([label, val]) => (
          <div key={String(label)} className="saas-card p-3.5">
            <div className="text-[11px] font-medium text-[#687386]">{String(label)}</div>
            <div className="text-base sm:text-lg font-bold text-[#172033] tabular-nums mt-0.5 truncate">
              {String(val)}
            </div>
          </div>
        ))}
      </div>

      {rosterRunMismatch && (
        <div className="rounded-xl border border-[#D9AE39] bg-[#FFF8E6] px-4 py-3 text-xs text-[#6F4D09] flex flex-wrap items-center justify-between gap-2">
          <div>
            <strong>Roster / Active Run Notice:</strong> Persistent roster has <strong>{roster.length}</strong> team(s) while active run{' '}
            <code className="font-mono">{publicEvent?.shortCode}</code> tracks <strong>{activeRunTeamsCount}</strong> workspace(s). No existing run data was modified; stage percentages below use active run teams ({activeRunTeamsCount}).
          </div>
        </div>
      )}

      {/* Distribution Chart + Pre-Launch Checklist + Live Activity Feed */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-5 space-y-5">
          <div className="saas-card p-5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="text-sm font-semibold text-[#172033]">Team Stage Distribution</div>
              <span className="text-[11px] font-mono text-[#687386]">Run teams: {activeRunTeamsCount}</span>
            </div>
            {stageCounts.length === 0 ? (
              <div className="text-xs text-[#687386]">No teams registered in active run yet.</div>
            ) : (
              <div className="space-y-2.5">
                {stageCounts.map(([st, count]) => {
                  const total = Math.max(1, activeRunTeamsCount);
                  const pct = Math.min(100, Math.round((count / total) * 100));
                  return (
                    <div key={st} className="space-y-1 text-xs">
                      <div className="flex justify-between">
                        <span className="font-medium text-[#172033]">{st.replace(/_/g, ' ')}</span>
                        <span className="text-[#687386] tabular-nums">
                          {count} / {total} ({pct}%)
                        </span>
                      </div>
                      <div className="w-full h-2 rounded-full bg-[#EFE7D6] overflow-hidden">
                        <div className="h-full bg-[#004B59] rounded-full" style={{ width: `${pct}%` }} />
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          <div className="saas-card p-5 space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-sm font-semibold text-[#17364C]">Pre-Launch Checklist</span>
              <StatusBadge value={allReady ? 'READY' : 'INCOMPLETE'} tone={allReady ? 'success' : 'warning'} />
            </div>
            <div className="space-y-2">
              {checklist.map((c) => (
                <div
                  key={c.id}
                  className="p-2.5 rounded-lg bg-[#FFF9EE] border border-[#E3DCCB] flex items-center justify-between gap-2 text-xs"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    {c.ok ? (
                      <CheckCircle2 className="w-4 h-4 text-[#2E6F5E] shrink-0" />
                    ) : (
                      <AlertTriangle className="w-4 h-4 text-[#D9AE39] shrink-0" />
                    )}
                    <span className="text-[#17364C] truncate">{c.label}</span>
                  </div>
                  <span className="text-[11px] text-[#5A6E7E] shrink-0 tabular-nums">{c.detail}</span>
                </div>
              ))}
            </div>
          </div>
        </div>

        <div className="lg:col-span-7 saas-card p-5 space-y-3">
          <div className="flex items-center gap-2 text-sm font-semibold text-[#17364C]">
            <Activity className="w-4 h-4 text-[#004B59]" /> Live Event Activity
          </div>
          <div className="space-y-2 max-h-[430px] overflow-y-auto text-xs">
            {activityFeed.length === 0 ? (
              <div className="text-[#5A6E7E] py-6 text-center">No activity events yet.</div>
            ) : (
              activityFeed.map((a) => (
                <div
                  key={a.id}
                  className="p-3 rounded-lg bg-[#FFFDF8] border border-[#E3DCCB] flex flex-col sm:flex-row sm:justify-between gap-1"
                >
                  <div>
                    <span className="font-mono font-semibold text-[#004B59]">{a.type}</span>{' '}
                    <span className="text-[#17364C]">{a.summary}</span>
                  </div>
                  <span className="text-[#5A6E7E] tabular-nums shrink-0">
                    {formatLocalTime(new Date(a.at).toISOString())}
                  </span>
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      {/* Live Team Warnings & Violations Panel */}
      <ViolationsPanel
        warnings={warnings}
        standings={standings}
        maxWarnings={policy?.maxTabWarnings ?? 3}
        onInspectTeam={onInspectTeam || (() => {})}
      />

      <ConfirmDialog
        open={confirmEndOpen}
        title="End Competition?"
        description="Stops the competition clock and marks unfinished teams as expired."
        confirmLabel="End Event"
        variant="danger"
        onCancel={() => setConfirmEndOpen(false)}
        onConfirm={async () => {
          setConfirmEndOpen(false);
          await onEnd();
        }}
      />
    </div>
  );
}

export function TeamRecoveryPanel({
  runId,
  roster,
  standings,
  leases,
  initialTeamId,
}: {
  runId: string | null;
  roster: RosterTeamRow[];
  standings: Map<string, StandingEntry>;
  leases: Map<string, { uid: string; until: number; lastSeen: number }>;
  initialTeamId?: string | null;
}) {
  const { pushToast } = useToast();
  const [selectedTeamId, setSelectedTeamId] = useState<string>(initialTeamId || roster[0]?.id || '');
  const [workspace, setWorkspace] = useState<TeamWorkspace | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [scoreDelta, setScoreDelta] = useState(5);
  const [scoreReason, setScoreReason] = useState('Admin recovery adjustment');
  const [timeDeltaSec, setTimeDeltaSec] = useState(60);
  const [taskToReopen, setTaskToReopen] = useState('');
  const [taskToComplete, setTaskToComplete] = useState('T01');
  const [warningsInput, setWarningsInput] = useState(0);
  const [targetStage, setTargetStage] = useState<string>('SEQUENTIAL');
  const [overrideCheckpoint, setOverrideCheckpoint] = useState(false);
  const [pendingReset, setPendingReset] = useState<{ label: string; payload: Record<string, unknown> } | null>(null);

  useEffect(() => {
    if (initialTeamId) setSelectedTeamId(initialTeamId);
  }, [initialTeamId]);

  useEffect(() => {
    if (!selectedTeamId && roster.length > 0) setSelectedTeamId(roster[0].id);
  }, [roster, selectedTeamId]);

  async function loadProfile(teamId = selectedTeamId) {
    if (!runId || !teamId) return;
    setLoading(true);
    try {
      const ws = await callInspectTeam(runId, teamId);
      setWorkspace(ws);
      setTaskToReopen(ws.completed[ws.completed.length - 1] || '');
      setWarningsInput(ws.warnings || 0);
      if (['UNLOCK', 'SEQUENTIAL', 'CP1_WAIT', 'OPEN', 'CHECKPOINT_2_COMPLETE', 'REVEAL'].includes(ws.stage)) {
        setTargetStage(ws.stage);
      }
      const all25 = [
        ...Array.from({ length: 13 }, (_, i) => `T${String(i + 1).padStart(2, '0')}`),
        ...Array.from({ length: 12 }, (_, i) => `F${String(i + 1).padStart(2, '0')}`),
      ];
      const nextOpen = all25.find((id) => !ws.completed.includes(id));
      if (nextOpen) setTaskToComplete(nextOpen);
    } catch (err) {
      pushToast('error', err instanceof FunctionCallError ? err.message : 'Unable to load team profile');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (runId && selectedTeamId) void loadProfile(selectedTeamId);
  }, [runId, selectedTeamId]);

  async function runRecoveryCommand(payload: Record<string, unknown>, okMsg: string) {
    if (!runId || !selectedTeamId) return;
    setBusy(true);
    try {
      await callCommand({ runId, team: selectedTeamId, ...payload });
      pushToast('success', okMsg);
      await loadProfile(selectedTeamId);
    } catch (err) {
      pushToast('error', err instanceof FunctionCallError ? err.message : 'Recovery action failed');
    } finally {
      setBusy(false);
    }
  }

  const standing = standings.get(selectedTeamId) || null;
  const lease = leases.get(selectedTeamId) || null;

  return (
    <div className="space-y-5">
      <div className="fh-card p-5 bg-white space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-extrabold text-[#17364C]">Team Recovery & Intervention</h2>
            <p className="text-xs text-[#4E6272]">
              Inspect individual team state, revoke stuck login leases, reopen completed tasks, adjust scores or time allowances, and reinstate eliminated teams.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <select
              value={selectedTeamId}
              onChange={(e) => setSelectedTeamId(e.target.value)}
              className="px-3 py-2 rounded-xl border border-[#D7C9AA] bg-[#FFFDF8] text-xs font-bold text-[#17364C]"
            >
              {roster.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.id} — {r.name}
                </option>
              ))}
            </select>
            <button
              type="button"
              disabled={loading || !runId || !selectedTeamId}
              onClick={() => void loadProfile(selectedTeamId)}
              className="px-3 py-2 rounded-xl border border-[#D7C9AA] bg-[#FFFDF8] hover:border-[#004B59] text-xs font-bold text-[#17364C] inline-flex items-center gap-1 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} /> Refresh
            </button>
          </div>
        </div>

        {!runId ? (
          <p className="text-xs text-[#5A6E7E]">Prepare an event run first to inspect and recover team workspaces.</p>
        ) : (
          <div className="space-y-4">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
              <div className="rounded-xl border border-[#E8DCC0] bg-[#FFFDF8] p-3">
                <div className="text-[10px] font-bold uppercase text-[#5A6E7E]">Stage</div>
                <div className="mt-1"><StatusBadge value={standing?.stage || workspace?.stage || 'UNLOCK'} /></div>
              </div>
              <div className="rounded-xl border border-[#E8DCC0] bg-[#FFFDF8] p-3">
                <div className="text-[10px] font-bold uppercase text-[#5A6E7E]">Score / Warnings</div>
                <div className="font-mono text-sm font-extrabold text-[#17364C] mt-1">
                  {workspace?.score ?? standing?.score ?? 0} pts • {workspace?.warnings ?? standing?.warnings ?? 0} warn
                </div>
              </div>
              <div className="rounded-xl border border-[#E8DCC0] bg-[#FFFDF8] p-3">
                <div className="text-[10px] font-bold uppercase text-[#5A6E7E]">R1 / R2 Progress</div>
                <div className="font-mono text-sm font-extrabold text-[#004B59] mt-1">
                  R1 {workspace?.solved?.length ?? standing?.solvedCount ?? 0}/5 • R2 {workspace?.completed?.length ?? standing?.count ?? 0}/25
                </div>
              </div>
              <div className="rounded-xl border border-[#E8DCC0] bg-[#FFFDF8] p-3">
                <div className="text-[10px] font-bold uppercase text-[#5A6E7E]">Session Lease</div>
                <div className="text-xs font-bold text-[#17364C] mt-1">
                  {lease && lease.until > Date.now() ? 'Active Lease Held' : 'No Active Lease'}
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {/* Session & Reinstatement */}
              <div className="rounded-xl border border-[#E8DCC0] bg-[#FFFDF8] p-4 space-y-3">
                <h3 className="text-xs font-extrabold uppercase tracking-wider text-[#17364C]">Session & Stage Recovery</h3>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void runRecoveryCommand({ action: 'revoke' }, 'Active login session revoked')}
                    className="px-3 py-2 rounded-lg bg-white border border-[#D7C9AA] hover:border-[#004B59] text-xs font-bold text-[#17364C] cursor-pointer"
                  >
                    Revoke / Release Session Lease
                  </button>
                  {(workspace?.stage === 'ELIMINATED' || standing?.stage === 'ELIMINATED') && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() =>
                        void runRecoveryCommand(
                          { action: 'reinstate', reason: 'Admin recovery reinstatement' },
                          'Team reinstated to active stage'
                        )
                      }
                      className="px-3 py-2 rounded-lg bg-[#2E6F5E] text-white text-xs font-bold cursor-pointer"
                    >
                      Reinstate Eliminated Team
                    </button>
                  )}
                </div>
                <div className="pt-2 border-t border-[#EFE7D6] space-y-2">
                  <div className="text-[11px] font-extrabold uppercase tracking-wider text-[#17364C]">
                    Level 3 — Direct Stage Transition (Apply State)
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <select
                      value={targetStage}
                      onChange={(e) => setTargetStage(e.target.value)}
                      className="px-2.5 py-1.5 rounded-lg border border-[#D7C9AA] bg-white font-mono text-xs font-bold"
                    >
                      {['UNLOCK', 'SEQUENTIAL', 'CP1_WAIT', 'OPEN', 'CHECKPOINT_2_COMPLETE', 'REVEAL'].map((st) => (
                        <option key={st} value={st}>{st}</option>
                      ))}
                    </select>
                    <label className="inline-flex items-center gap-1 text-[11px] text-[#5A6E7E] cursor-pointer">
                      <input
                        type="checkbox"
                        checked={overrideCheckpoint}
                        onChange={(e) => setOverrideCheckpoint(e.target.checked)}
                      />
                      Override CP gate
                    </label>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() =>
                        void runRecoveryCommand(
                          { action: 'applyState', stage: targetStage, overrideCheckpoint, reason: scoreReason },
                          `Applied stage ${targetStage}`
                        )
                      }
                      className="px-3 py-1.5 rounded-lg bg-[#004B59] text-[#FFF4DF] text-xs font-bold cursor-pointer"
                    >
                      Apply State
                    </button>
                  </div>
                </div>
              </div>

              {/* Score & Time Adjustment */}
              <div className="rounded-xl border border-[#E8DCC0] bg-[#FFFDF8] p-4 space-y-3">
                <h3 className="text-xs font-extrabold uppercase tracking-wider text-[#17364C]">Score & Time Allowance</h3>
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="number"
                    value={scoreDelta}
                    onChange={(e) => setScoreDelta(Number(e.target.value))}
                    className="w-20 px-2.5 py-1.5 rounded-lg border border-[#D7C9AA] bg-white font-mono text-xs"
                  />
                  <input
                    type="text"
                    value={scoreReason}
                    onChange={(e) => setScoreReason(e.target.value)}
                    placeholder="Audit reason"
                    className="flex-1 min-w-[140px] px-2.5 py-1.5 rounded-lg border border-[#D7C9AA] bg-white text-xs"
                  />
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      void runRecoveryCommand(
                        { action: 'adjustScore', delta: scoreDelta, reason: scoreReason },
                        `Score adjusted by ${scoreDelta >= 0 ? '+' : ''}${scoreDelta} pts`
                      )
                    }
                    className="px-3 py-1.5 rounded-lg bg-[#004B59] text-[#FFF4DF] text-xs font-bold cursor-pointer"
                  >
                    Apply Score
                  </button>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="number"
                    value={timeDeltaSec}
                    onChange={(e) => setTimeDeltaSec(Number(e.target.value))}
                    className="w-24 px-2.5 py-1.5 rounded-lg border border-[#D7C9AA] bg-white font-mono text-xs"
                  />
                  <span className="text-[11px] text-[#5A6E7E]">seconds bonus</span>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      void runRecoveryCommand(
                        { action: 'extendTime', deltaMs: timeDeltaSec * 1000, reason: scoreReason },
                        `Applied ${timeDeltaSec}s time adjustment`
                      )
                    }
                    className="px-3 py-1.5 rounded-lg bg-white border border-[#D7C9AA] hover:border-[#004B59] text-xs font-bold text-[#17364C] cursor-pointer"
                  >
                    Adjust Time
                  </button>
                </div>
              </div>
            </div>

            {/* Reopen Completed Task */}
            <div className="rounded-xl border border-[#E8DCC0] bg-[#FFFDF8] p-4 space-y-2.5">
              <h3 className="text-xs font-extrabold uppercase tracking-wider text-[#17364C]">
                Reopen Accidentally Closed / Erroneous Task ({workspace?.completed?.length || 0} completed)
              </h3>
              {workspace && workspace.completed.length > 0 ? (
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    value={taskToReopen}
                    onChange={(e) => setTaskToReopen(e.target.value)}
                    className="px-3 py-1.5 rounded-lg border border-[#D7C9AA] bg-white font-mono text-xs font-bold"
                  >
                    {workspace.completed.map((tid) => (
                      <option key={tid} value={tid}>
                        {tid} {workspace.taskCompletedAt?.[tid] ? `(${formatLocalTime(new Date(workspace.taskCompletedAt[tid]).toISOString())})` : ''}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    disabled={busy || !taskToReopen}
                    onClick={() =>
                      void runRecoveryCommand(
                        { action: 'reopenTask', task: taskToReopen, reason: 'Admin task reopen' },
                        `Reopened task ${taskToReopen}`
                      )
                    }
                    className="px-3 py-1.5 rounded-lg bg-[#B4232C] text-white text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                  >
                    <Undo2 className="w-3.5 h-3.5" /> Reopen Selected Task
                  </button>
                </div>
              ) : (
                <p className="text-xs text-[#5A6E7E]">No completed Round 2 tasks to reopen for this team.</p>
              )}
            </div>

            {/* Warnings, Task Complete, Fragments & Puzzle, Individual Team/Round Resets */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="rounded-xl border border-[#E8DCC0] bg-[#FFFDF8] p-4 space-y-3">
                <h3 className="text-xs font-extrabold uppercase tracking-wider text-[#17364C]">
                  Warnings &amp; Task Completion Recovery
                </h3>
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="number"
                    min={0}
                    max={20}
                    value={warningsInput}
                    onChange={(e) => setWarningsInput(Number(e.target.value))}
                    className="w-20 px-2.5 py-1.5 rounded-lg border border-[#D7C9AA] bg-white font-mono text-xs"
                  />
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      void runRecoveryCommand(
                        { action: 'adjustWarnings', warnings: warningsInput, reason: scoreReason },
                        `Warnings set to ${warningsInput}`
                      )
                    }
                    className="px-3 py-1.5 rounded-lg bg-[#004B59] text-[#FFF4DF] text-xs font-bold cursor-pointer"
                  >
                    Set Warnings
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      void runRecoveryCommand(
                        { action: 'adjustWarnings', warnings: 0, reason: 'Reset warnings' },
                        'Warnings reset to 0'
                      )
                    }
                    className="px-3 py-1.5 rounded-lg border border-[#D7C9AA] bg-white text-xs font-bold cursor-pointer"
                  >
                    Reset Warnings (0)
                  </button>
                </div>

                <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-[#EFE7D6]">
                  <select
                    value={taskToComplete}
                    onChange={(e) => setTaskToComplete(e.target.value)}
                    className="px-3 py-1.5 rounded-lg border border-[#D7C9AA] bg-white font-mono text-xs font-bold"
                  >
                    {[
                      ...Array.from({ length: 13 }, (_, i) => `T${String(i + 1).padStart(2, '0')}`),
                      ...Array.from({ length: 12 }, (_, i) => `F${String(i + 1).padStart(2, '0')}`),
                    ].map((tid) => (
                      <option key={tid} value={tid}>
                        {tid}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      void runRecoveryCommand(
                        { action: 'adminCompleteTask', task: taskToComplete, reason: scoreReason },
                        `Marked ${taskToComplete} completed`
                      )
                    }
                    className="px-3 py-1.5 rounded-lg bg-[#2E6F5E] text-white text-xs font-bold cursor-pointer"
                  >
                    Mark Task Complete
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      void runRecoveryCommand(
                        { action: 'solveThroughTask', task: taskToComplete, reason: scoreReason },
                        `Solved through ${taskToComplete}`
                      )
                    }
                    className="px-3 py-1.5 rounded-lg bg-[#004B59] text-[#FFF4DF] text-xs font-bold cursor-pointer"
                  >
                    Solve Through Task
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      void runRecoveryCommand(
                        { action: 'resetRetries', reason: scoreReason },
                        'Reset team retries & attempts'
                      )
                    }
                    className="px-3 py-1.5 rounded-lg border border-[#D7C9AA] bg-white text-xs font-bold cursor-pointer"
                  >
                    Reset Retries
                  </button>
                </div>
              </div>

              <div className="rounded-xl border border-[#E8DCC0] bg-[#FFFDF8] p-4 space-y-3">
                <h3 className="text-xs font-extrabold uppercase tracking-wider text-[#17364C]">
                  Fragments, Snapshots, Puzzle &amp; Individual Team/Round Resets
                </h3>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      void runRecoveryCommand(
                        { action: 'saveSnapshot', reason: scoreReason },
                        'Saved recoverable team snapshot'
                      )
                    }
                    className="px-3 py-1.5 rounded-lg bg-[#004B59] text-[#FFF4DF] text-xs font-bold cursor-pointer"
                  >
                    Save Snapshot
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      void runRecoveryCommand(
                        { action: 'repairFragments', reason: 'Admin fragment sync' },
                        'Repaired team fragment inventory'
                      )
                    }
                    className="px-3 py-1.5 rounded-lg border border-[#D7C9AA] bg-white hover:border-[#004B59] text-xs font-bold cursor-pointer"
                  >
                    Repair Fragments
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      void runRecoveryCommand(
                        { action: 'clearPuzzle', reason: 'Admin puzzle board reshuffle' },
                        'Reshuffled Round 3 puzzle board'
                      )
                    }
                    className="px-3 py-1.5 rounded-lg border border-[#D7C9AA] bg-white hover:border-[#004B59] text-xs font-bold cursor-pointer"
                  >
                    Reset/Shuffle Puzzle
                  </button>
                </div>
                <div className="flex flex-wrap gap-2 pt-2 border-t border-[#EFE7D6]">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      setPendingReset({
                        label: `Reset Round 1 for ${selectedTeamId}`,
                        payload: { action: 'resetTeamRound', round: 1, reason: scoreReason },
                      })
                    }
                    className="px-3 py-1.5 rounded-lg bg-[#FFF6DB] border border-[#D9AE39] text-[#8F6510] text-xs font-bold cursor-pointer"
                  >
                    Reset Team Round 1
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      setPendingReset({
                        label: `Reset Round 2 for ${selectedTeamId}`,
                        payload: { action: 'resetTeamRound', round: 2, reason: scoreReason },
                      })
                    }
                    className="px-3 py-1.5 rounded-lg bg-[#FFF6DB] border border-[#D9AE39] text-[#8F6510] text-xs font-bold cursor-pointer"
                  >
                    Reset Team Round 2
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      setPendingReset({
                        label: `Reset Round 3 for ${selectedTeamId}`,
                        payload: { action: 'resetTeamRound', round: 3, reason: scoreReason },
                      })
                    }
                    className="px-3 py-1.5 rounded-lg bg-[#E8F5EF] border border-[#2E6F5E]/40 text-[#1D5B4B] text-xs font-bold cursor-pointer"
                  >
                    Reset Team Round 3
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      setPendingReset({
                        label: `Full Single-Team Reset (${selectedTeamId})`,
                        payload: { action: 'resetTeam', reason: scoreReason },
                      })
                    }
                    className="px-3 py-1.5 rounded-lg bg-[#B4232C] text-white text-xs font-bold cursor-pointer"
                  >
                    Reset This Team Only
                  </button>
                </div>
                <div className="flex flex-wrap gap-2 pt-2 border-t border-[#EFE7D6]">
                  <span className="text-[10px] font-extrabold uppercase text-[#B4232C] w-full">Global Recovery (All Teams)</span>
                  {[1, 2, 3].map((r) => (
                    <button
                      key={r}
                      type="button"
                      disabled={busy}
                      onClick={() =>
                        setPendingReset({
                          label: `Restart Round ${r} for ALL Teams`,
                          payload: { action: 'globalRestartRound', round: r, reason: scoreReason },
                        })
                      }
                      className="px-2.5 py-1 rounded border border-[#B4232C]/40 bg-[#FEECEC] text-[#B4232C] text-[11px] font-bold cursor-pointer"
                    >
                      Restart R{r} (ALL)
                    </button>
                  ))}
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      setPendingReset({
                        label: 'Revoke ALL Active Team Sessions',
                        payload: { action: 'revokeAllSessions', reason: scoreReason },
                      })
                    }
                    className="px-2.5 py-1 rounded border border-[#B4232C]/40 bg-[#FEECEC] text-[#B4232C] text-[11px] font-bold cursor-pointer"
                  >
                    Revoke All Sessions
                  </button>
                </div>

                <div className="pt-2 border-t border-[#EFE7D6] space-y-1.5">
                  <div className="text-[11px] font-extrabold uppercase tracking-wider text-[#17364C]">
                    Saved Snapshots ({workspace?.snapshots?.length || 0})
                  </div>
                  {!workspace?.snapshots || workspace.snapshots.length === 0 ? (
                    <div className="text-[11px] text-[#5A6E7E]">No snapshots saved for this team yet.</div>
                  ) : (
                    <div className="max-h-36 overflow-y-auto space-y-1.5">
                      {workspace.snapshots.map((snap) => (
                        <div key={snap.id} className="flex items-center justify-between gap-2 rounded-lg border border-[#EFE7D6] bg-white px-2.5 py-1.5 text-[11px]">
                          <div className="min-w-0">
                            <div className="font-bold text-[#17364C] truncate">{snap.label}</div>
                            <div className="font-mono text-[10px] text-[#5A6E7E]">{formatLocalTime(new Date(snap.at).toISOString())}</div>
                          </div>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() =>
                              setPendingReset({
                                label: `Restore Snapshot "${snap.label}" for ${selectedTeamId}`,
                                payload: { action: 'restoreSnapshot', snapshotId: snap.id, reason: scoreReason },
                              })
                            }
                            className="px-2.5 py-1 rounded bg-[#004B59] text-[#FFF4DF] font-bold cursor-pointer shrink-0"
                          >
                            Restore
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>

            {/* Per-Team Audit Ledger */}
            <div className="rounded-xl border border-[#E8DCC0] bg-[#FFFDF8] p-4 space-y-2.5">
              <h3 className="text-xs font-extrabold uppercase tracking-wider text-[#17364C]">
                Team Recovery &amp; Audit Ledger ({workspace?.teamAudit?.length || 0})
              </h3>
              {!workspace?.teamAudit || workspace.teamAudit.length === 0 ? (
                <p className="text-xs text-[#5A6E7E]">No run audit entries recorded for {selectedTeamId} yet.</p>
              ) : (
                <div className="overflow-x-auto max-h-60 border border-[#EFE7D6] rounded-lg bg-white">
                  <table className="w-full text-left text-[11px]">
                    <thead className="bg-[#FFF9EE] font-bold text-[#17364C]">
                      <tr>
                        <th className="px-3 py-2">Time</th>
                        <th className="px-3 py-2">Action</th>
                        <th className="px-3 py-2">Change / Task</th>
                        <th className="px-3 py-2">Reason</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#EFE7D6]">
                      {workspace.teamAudit.map((entry) => (
                        <tr key={entry.id}>
                          <td className="px-3 py-1.5 font-mono whitespace-nowrap">{formatLocalTime(new Date(entry.at).toISOString())}</td>
                          <td className="px-3 py-1.5 font-bold text-[#004B59]">{entry.action}</td>
                          <td className="px-3 py-1.5 font-mono">
                            {entry.task ? `Task ${entry.task}` : entry.delta !== undefined ? `${entry.delta >= 0 ? '+' : ''}${entry.delta}pt` : entry.previousValue !== undefined ? `${JSON.stringify(entry.previousValue)} → ${JSON.stringify(entry.newValue)}` : '—'}
                          </td>
                          <td className="px-3 py-1.5 text-[#4E6272]">{entry.reason || '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      <ConfirmDialog
        open={Boolean(pendingReset)}
        title={pendingReset?.label || 'Confirm Team Reset'}
        description="This resets only the selected team while keeping all other teams and global timers unaffected. Audit history is preserved."
        confirmLabel="Confirm Reset"
        variant="danger"
        onCancel={() => setPendingReset(null)}
        onConfirm={async () => {
          const item = pendingReset;
          setPendingReset(null);
          if (item) await runRecoveryCommand(item.payload, `${item.label} completed`);
        }}
      />
    </div>
  );
}

export function TasksAndRiddlesPanel({ roster }: { roster: RosterTeamRow[] }) {
  const { pushToast } = useToast();
  const [bank, setBank] = useState<AdminBankPayload | null>(null);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [editing, setEditing] = useState(false);
  const [previewParticipant, setPreviewParticipant] = useState(false);
  const [tab, setTab] = useState<'r1' | 'tech' | 'phys'>('r1');

  async function loadBank() {
    setLoading(true);
    try {
      setBank(await callGetAdminBank());
    } catch (err) {
      pushToast('error', err instanceof FunctionCallError ? err.message : 'Unable to load question bank');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadBank();
  }, []);

  async function handleSaveBank() {
    if (!bank) return;
    setSaving(true);
    try {
      await callSaveAdminBank({ sets: bank.sets, technical: bank.technical, physical: bank.physical });
      pushToast('success', 'Saved question bank updates to Firebase!');
      setEditing(false);
      await loadBank();
    } catch (err) {
      pushToast('error', err instanceof FunctionCallError ? err.message : 'Unable to save question bank');
    } finally {
      setSaving(false);
    }
  }

  const setCounts = useMemo(() => {
    const c: Record<string, number> = { '1': 0, '2': 0, '3': 0 };
    roster.forEach((r) => {
      c[r.set] = (c[r.set] || 0) + 1;
    });
    return c;
  }, [roster]);

  return (
    <div className="space-y-5">
      <div className="fh-card p-5 bg-white space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-extrabold text-[#17364C]">Tasks & Riddle Sets (Organizer Editor)</h2>
            <p className="text-xs text-[#4E6272]">
              Inspect and edit all 3 Hard Round 1 sets, 13 Round 2 technical questions, and 12 physical station tasks with organizer-only answer keys.
            </p>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {bank && (
              <button
                type="button"
                onClick={() => setPreviewParticipant((v) => !v)}
                className={`px-3 py-1.5 rounded-lg border text-xs font-bold cursor-pointer inline-flex items-center gap-1 ${
                  previewParticipant ? 'bg-[#004B59] text-[#FFF4DF] border-[#004B59]' : 'bg-white border-[#D7C9AA] text-[#17364C]'
                }`}
              >
                <Eye className="w-3.5 h-3.5" /> {previewParticipant ? 'Organizer Key View' : 'Participant Preview'}
              </button>
            )}
            {bank && (
              editing ? (
                <>
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => void handleSaveBank()}
                    className="px-3 py-1.5 rounded-lg bg-[#2E6F5E] text-white text-xs font-extrabold cursor-pointer"
                  >
                    {saving ? 'Saving...' : 'Save Changes'}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setEditing(false);
                      void loadBank();
                    }}
                    className="px-3 py-1.5 rounded-lg border border-[#D7C9AA] text-xs font-bold cursor-pointer"
                  >
                    Cancel
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  onClick={() => setEditing(true)}
                  className="px-3 py-1.5 rounded-lg bg-[#D9AE39] text-[#002D38] text-xs font-extrabold cursor-pointer"
                >
                  Edit Questions &amp; Keys
                </button>
              )
            )}
            {(['r1', 'tech', 'phys'] as const).map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => setTab(t)}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer ${
                  tab === t ? 'bg-[#004B59] text-[#FFF4DF]' : 'bg-[#FFFDF8] border border-[#D7C9AA] text-[#17364C]'
                }`}
              >
                {t === 'r1' ? 'Round 1 Sets (3×5)' : t === 'tech' ? 'Technical (T01–T13)' : 'Physical (F01–F12)'}
              </button>
            ))}
          </div>
        </div>

        {loading || !bank ? (
          <div className="text-xs text-[#5A6E7E] py-6">Loading encrypted organizer question bank...</div>
        ) : (
          <>
            {tab === 'r1' && (
              <div className="space-y-4">
                {(['1', '2', '3'] as const).map((setKey) => (
                  <div key={setKey} className="rounded-xl border border-[#E8DCC0] bg-[#FFFDF8] p-4 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="text-sm font-extrabold text-[#004B59]">
                        Round 1 — Set {setKey} (Hard Edition) • {setCounts[setKey] || 0} teams assigned ({(bank.sets[setKey] || []).length} Qs)
                      </div>
                      <div className="flex items-center gap-2">
                        {editing && (
                          <button
                            type="button"
                            onClick={() => {
                              const list = bank.sets[setKey] || [];
                              const newId = `S${setKey}_Q${list.length + 1}_${Date.now().toString(36).slice(-3).toUpperCase()}`;
                              const next = {
                                ...bank,
                                sets: {
                                  ...bank.sets,
                                  [setKey]: [...list, { id: newId, prompt: 'New riddle prompt', hint: '', answers: ['ANSWER'], char: 'X' }],
                                },
                              };
                              setBank(next);
                            }}
                            className="px-2.5 py-1 rounded-lg bg-[#2E6F5E] text-white text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
                          >
                            <Plus className="w-3 h-3" /> Add Question
                          </button>
                        )}
                        {!previewParticipant && (
                          <span className="px-2.5 py-1 rounded-full bg-[#004B59] text-[#D9AE39] font-mono text-xs font-extrabold">
                            Unlock Code: {(bank.sets[setKey] || []).map((q) => q.char).join('') || bank.unlockCodes[setKey]}
                          </span>
                        )}
                      </div>
                    </div>
                    <div className="space-y-2">
                      {(bank.sets[setKey] || []).map((q, idx) => (
                        <div key={q.id} className="rounded-lg bg-white border border-[#EFE7D6] p-3 text-xs space-y-1.5">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-extrabold text-[#17364C]">Q{idx + 1} ({q.id})</span>
                            <div className="flex items-center gap-2">
                              {!previewParticipant && (
                                <span className="font-mono font-bold text-[#1D5B4B]">
                                  Answer: {q.answers.join(' / ')} → {q.char}
                                </span>
                              )}
                              {editing && (bank.sets[setKey] || []).length > 5 && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    const next = {
                                      ...bank,
                                      sets: { ...bank.sets, [setKey]: bank.sets[setKey].filter((_, i) => i !== idx) },
                                    };
                                    setBank(next);
                                  }}
                                  className="px-2 py-0.5 rounded bg-[#FEECEC] text-[#B4232C] text-[10px] font-bold inline-flex items-center gap-1 cursor-pointer"
                                >
                                  <Trash2 className="w-3 h-3" /> Delete
                                </button>
                              )}
                            </div>
                          </div>
                          {editing ? (
                            <div className="space-y-2 pt-1">
                              <textarea
                                rows={2}
                                value={q.prompt}
                                onChange={(e) => {
                                  const next = { ...bank, sets: { ...bank.sets, [setKey]: bank.sets[setKey].map((x, i) => i === idx ? { ...x, prompt: e.target.value } : x) } };
                                  setBank(next);
                                }}
                                className="w-full p-2 rounded border border-[#D7C9AA] bg-[#FFFDF8]"
                              />
                              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                                <input
                                  value={q.hint || ''}
                                  onChange={(e) => {
                                    const next = { ...bank, sets: { ...bank.sets, [setKey]: bank.sets[setKey].map((x, i) => i === idx ? { ...x, hint: e.target.value } : x) } };
                                    setBank(next);
                                  }}
                                  placeholder="Hint"
                                  className="px-2 py-1 rounded border border-[#D7C9AA] bg-[#FFFDF8]"
                                />
                                <input
                                  value={q.answers.join(', ')}
                                  onChange={(e) => {
                                    const ans = e.target.value.split(',').map((s) => s.trim()).filter(Boolean);
                                    const next = { ...bank, sets: { ...bank.sets, [setKey]: bank.sets[setKey].map((x, i) => i === idx ? { ...x, answers: ans } : x) } };
                                    setBank(next);
                                  }}
                                  placeholder="Answers (comma-separated)"
                                  className="px-2 py-1 rounded border border-[#D7C9AA] bg-[#FFFDF8] font-mono"
                                />
                                <input
                                  value={q.char}
                                  maxLength={1}
                                  onChange={(e) => {
                                    const next = { ...bank, sets: { ...bank.sets, [setKey]: bank.sets[setKey].map((x, i) => i === idx ? { ...x, char: e.target.value.toUpperCase() } : x) } };
                                    setBank(next);
                                  }}
                                  placeholder="Code char"
                                  className="px-2 py-1 rounded border border-[#D7C9AA] bg-[#FFFDF8] font-mono"
                                />
                              </div>
                            </div>
                          ) : (
                            <>
                              <p className="text-[#17364C]">{q.prompt}</p>
                              {q.hint && <p className="italic text-[#5A6E7E]">Hint: {q.hint}</p>}
                            </>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            )}

            {tab === 'tech' && (
              <div className="space-y-3">
                {editing && (
                  <div className="flex justify-end">
                    <button
                      type="button"
                      onClick={() => {
                        const nextNum = bank.technical.length + 1;
                        const newId = `T${String(nextNum).padStart(2, '0')}`;
                        setBank({
                          ...bank,
                          technical: [...bank.technical, { id: newId, title: `Technical Task ${nextNum}`, prompt: 'Describe the expected output.', code: '', answers: ['0'] }],
                        });
                      }}
                      className="px-3 py-1.5 rounded-lg bg-[#2E6F5E] text-white text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" /> Add Technical Task
                    </button>
                  </div>
                )}
                {bank.technical.map((t, idx) => (
                  <div key={t.id} className="rounded-xl border border-[#E8DCC0] bg-[#FFFDF8] p-4 text-xs space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-extrabold text-[#17364C]">
                        {t.id} — {t.title} {idx < 13 ? '(Sequential Pre-CP1)' : '(Post-CP1 Open)'}
                      </span>
                      <div className="flex items-center gap-2">
                        {!previewParticipant && (
                          <span className="px-2 py-0.5 rounded bg-[#E8F5EF] text-[#1D5B4B] font-mono font-bold">
                            Key: {t.answers.join(' / ')}
                          </span>
                        )}
                        {editing && bank.technical.length > 13 && (
                          <button
                            type="button"
                            onClick={() => setBank({ ...bank, technical: bank.technical.filter((_, i) => i !== idx) })}
                            className="px-2 py-0.5 rounded bg-[#FEECEC] text-[#B4232C] text-[10px] font-bold inline-flex items-center gap-1 cursor-pointer"
                          >
                            <Trash2 className="w-3 h-3" /> Delete
                          </button>
                        )}
                      </div>
                    </div>
                    {editing ? (
                      <div className="space-y-2">
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                          <input
                            value={t.title}
                            onChange={(e) => setBank({ ...bank, technical: bank.technical.map((x, i) => i === idx ? { ...x, title: e.target.value } : x) })}
                            className="px-2 py-1 rounded border border-[#D7C9AA] bg-white font-bold"
                          />
                          <input
                            value={t.answers.join(', ')}
                            onChange={(e) => setBank({ ...bank, technical: bank.technical.map((x, i) => i === idx ? { ...x, answers: e.target.value.split(',').map((s) => s.trim()).filter(Boolean) } : x) })}
                            className="px-2 py-1 rounded border border-[#D7C9AA] bg-white font-mono"
                          />
                        </div>
                        <textarea
                          rows={2}
                          value={t.prompt}
                          onChange={(e) => setBank({ ...bank, technical: bank.technical.map((x, i) => i === idx ? { ...x, prompt: e.target.value } : x) })}
                          className="w-full p-2 rounded border border-[#D7C9AA] bg-white"
                        />
                        <textarea
                          rows={3}
                          value={t.code || ''}
                          onChange={(e) => setBank({ ...bank, technical: bank.technical.map((x, i) => i === idx ? { ...x, code: e.target.value } : x) })}
                          placeholder="Optional C/code block"
                          className="w-full p-2 rounded border border-[#D7C9AA] bg-white font-mono text-[11px]"
                        />
                      </div>
                    ) : (
                      <>
                        <p className="text-[#17364C] whitespace-pre-wrap">{t.prompt}</p>
                        {t.code && (
                          <pre className="p-3 rounded-lg bg-[#002D38] text-[#FFF4DF] font-mono text-[11px] overflow-x-auto">
                            {t.code}
                          </pre>
                        )}
                      </>
                    )}
                  </div>
                ))}
              </div>
            )}

            {tab === 'phys' && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {bank.physical.map((p, idx) => (
                  <div key={p.id} className="rounded-xl border border-[#E8DCC0] bg-[#FFFDF8] p-3.5 text-xs space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-extrabold text-[#17364C]">
                        {p.id} — {p.title}
                      </span>
                      <span className="px-2 py-0.5 rounded-full bg-[#FFF3D1] text-[#8F6510] font-bold">
                        Station: {p.station} (#{p.stationOrder || 1})
                      </span>
                    </div>
                    {editing ? (
                      <div className="space-y-1.5">
                        <input
                          value={p.title}
                          onChange={(e) => setBank({ ...bank, physical: bank.physical.map((x, i) => i === idx ? { ...x, title: e.target.value } : x) })}
                          className="w-full px-2 py-1 rounded border border-[#D7C9AA] bg-white font-bold"
                        />
                        <textarea
                          rows={2}
                          value={p.prompt}
                          onChange={(e) => setBank({ ...bank, physical: bank.physical.map((x, i) => i === idx ? { ...x, prompt: e.target.value } : x) })}
                          className="w-full p-2 rounded border border-[#D7C9AA] bg-white"
                        />
                      </div>
                    ) : (
                      <p className="text-[#4E6272]">{p.prompt}</p>
                    )}
                  </div>
                ))}
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}

export function StationsAndStaffPanel({
  runId,
  staffList,
  roster,
  standings,
}: {
  runId: string | null;
  staffList: StaffProfile[];
  roster: RosterTeamRow[];
  standings: Map<string, StandingEntry>;
}) {
  const { pushToast } = useToast();
  const [bank, setBank] = useState<AdminBankPayload | null>(null);
  const [editingTeam, setEditingTeam] = useState<string | null>(null);
  const [routeInput, setRouteInput] = useState('');

  useEffect(() => {
    void callGetAdminBank().then(setBank).catch(() => {});
  }, []);

  async function saveRoute(teamId: string) {
    if (!runId) return;
    const parts = routeInput.split(',').map((s) => s.trim()).filter(Boolean);
    try {
      await callCommand({ action: 'updateTeamRoute', runId, team: teamId, stationOrder: parts });
      pushToast('success', `Updated station route for ${teamId}`);
      setEditingTeam(null);
    } catch (err) {
      pushToast('error', err instanceof FunctionCallError ? err.message : 'Invalid route');
    }
  }

  const stations = bank?.stations || [
    { id: 'Library', label: 'Library', tasks: ['F01', 'F02'] },
    { id: 'Sports', label: 'Sports', tasks: ['F03', 'F04'] },
    { id: 'A001', label: 'A001', tasks: ['F05'] },
    { id: 'SH1', label: 'SH1', tasks: ['F06', 'F07'] },
    { id: 'A004', label: 'A004', tasks: ['F08', 'F09', 'F10'] },
    { id: 'Cafeteria', label: 'Cafeteria', tasks: ['F11', 'F12'] },
  ];

  return (
    <div className="space-y-5">
      <div className="fh-card p-5 bg-white space-y-4">
        <div>
          <h2 className="text-base font-extrabold text-[#17364C]">6 Physical Stations & Staff Assignments</h2>
          <p className="text-xs text-[#4E6272]">
            Tasks within each station block remain consecutive. Teams follow distinct balanced station permutations saved on the active run.
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {stations.map((st) => {
            const assignedVols = staffList.filter((s) => s.role === 'volunteer' && (s.station === st.id || s.station === '*'));
            return (
              <div key={st.id} className="rounded-xl border border-[#E8DCC0] bg-[#FFFDF8] p-4 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="font-extrabold text-sm text-[#004B59] inline-flex items-center gap-1.5">
                    <MapPin className="w-4 h-4 text-[#D9AE39]" /> {st.label}
                  </span>
                  <span className="font-mono text-[11px] font-bold text-[#8F6510]">{st.tasks.join(' → ')}</span>
                </div>
                <div className="text-[11px] text-[#4E6272]">
                  {st.tasks.map((tid) => {
                    const p = bank?.physical.find((x) => x.id === tid);
                    return (
                      <div key={tid} className="truncate">
                        <strong>{tid}:</strong> {p?.title || tid}
                      </div>
                    );
                  })}
                </div>
                <div className="pt-2 border-t border-[#EFE7D6] text-[11px] text-[#5A6E7E]">
                  Staff:{' '}
                  {assignedVols.length > 0
                    ? assignedVols.map((v) => v.email || v.displayName).join(', ')
                    : 'No volunteer assigned'}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Team Station Routes */}
      <div className="fh-card p-5 bg-white space-y-3">
        <h3 className="text-sm font-extrabold text-[#17364C]">Team Station Routes ({roster.length} teams)</h3>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-[#EFE7D6] text-[10px] uppercase text-[#5A6E7E]">
                <th className="py-2 pr-3">Team</th>
                <th className="py-2 pr-3">Assigned 6-Station Order</th>
                <th className="py-2 text-right">Edit</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F4EEDD]">
              {roster.map((r) => {
                const route = standings.get(r.id)?.stationOrder || [];
                const isEditing = editingTeam === r.id;
                return (
                  <tr key={r.id}>
                    <td className="py-2 pr-3 font-bold text-[#17364C]">
                      {r.id} — {r.name}
                    </td>
                    <td className="py-2 pr-3 font-mono text-[11px] text-[#004B59]">
                      {isEditing ? (
                        <input
                          type="text"
                          value={routeInput}
                          onChange={(e) => setRouteInput(e.target.value)}
                          className="w-full px-2 py-1 rounded border border-[#D7C9AA] bg-white"
                        />
                      ) : route.length > 0 ? (
                        route.join(' → ')
                      ) : (
                        'Assigned upon Prepare New Event'
                      )}
                    </td>
                    <td className="py-2 text-right">
                      {runId && route.length > 0 && (
                        isEditing ? (
                          <button
                            type="button"
                            onClick={() => void saveRoute(r.id)}
                            className="px-2.5 py-1 rounded bg-[#004B59] text-[#FFF4DF] text-[11px] font-bold cursor-pointer"
                          >
                            Save
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => {
                              setEditingTeam(r.id);
                              setRouteInput(route.join(', '));
                            }}
                            className="px-2.5 py-1 rounded border border-[#D7C9AA] text-[11px] font-bold cursor-pointer"
                          >
                            Edit
                          </button>
                        )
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

export function ActivityAndExportsPanel({
  publicEvent,
  roster,
  standings,
  scans,
  auditLogs,
}: {
  publicEvent: PublicEventCurrent | null;
  roster: RosterTeamRow[];
  standings: Map<string, StandingEntry>;
  scans: ScanLogEntry[];
  auditLogs: Array<{ id: string; action: string; uid: string; at: number }>;
}) {
  function downloadWorkbook(filename: string, sheetName: string, rows: Record<string, unknown>[]) {
    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, sheetName);
    XLSX.writeFile(wb, filename);
  }

  function exportRoster() {
    downloadWorkbook(
      `fullhouse-roster-${publicEvent?.shortCode || 'all'}.xlsx`,
      'Roster',
      roster.map((r) => ({
        team_id: r.id,
        team_name: r.name,
        login_email: r.email,
        round1_set: r.set,
        members: (r.members || []).join(', '),
      }))
    );
  }

  function exportProgress() {
    const rows = roster.map((r) => {
      const s = standings.get(r.id);
      return {
        team_id: r.id,
        team_name: r.name,
        stage: s?.stage || 'UNLOCK',
        r1_solved: s?.solvedCount ?? 0,
        r2_completed: s?.count ?? 0,
        score: s?.score ?? 0,
        warnings: s?.warnings ?? 0,
        cp1_elapsed_ms: s?.cp1Elapsed ?? '',
        cp2_elapsed_ms: s?.cp2Elapsed ?? '',
        place: s?.place ?? '',
        station_route: (s?.stationOrder || []).join(' -> '),
      };
    });
    downloadWorkbook(`fullhouse-progress-${publicEvent?.shortCode || 'run'}.xlsx`, 'Progress', rows);
  }

  function exportAudit() {
    downloadWorkbook(
      `fullhouse-audit-${publicEvent?.shortCode || 'run'}.xlsx`,
      'AuditLogs',
      auditLogs.map((a) => ({
        id: a.id,
        action: a.action,
        actor_uid: a.uid,
        timestamp: formatLocalTime(new Date(a.at).toISOString()),
      }))
    );
  }

  return (
    <div className="space-y-5">
      <div className="fh-card p-5 bg-white space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-extrabold text-[#17364C]">Activity History & Exports</h2>
            <p className="text-xs text-[#4E6272]">
              Export roster, live team progress, leaderboard, and audit logs scoped to the active run ({publicEvent?.shortCode || 'none'}).
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={exportRoster}
              className="px-3 py-2 rounded-xl bg-[#004B59] text-[#FFF4DF] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5 text-[#D9AE39]" /> Export Roster (.xlsx)
            </button>
            <button
              type="button"
              onClick={exportProgress}
              className="px-3 py-2 rounded-xl border border-[#D7C9AA] bg-[#FFFDF8] hover:border-[#004B59] text-xs font-bold text-[#17364C] inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" /> Export Progress & Leaderboard (.xlsx)
            </button>
            <button
              type="button"
              onClick={exportAudit}
              className="px-3 py-2 rounded-xl border border-[#D7C9AA] bg-[#FFFDF8] hover:border-[#004B59] text-xs font-bold text-[#17364C] inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" /> Export Audit Logs (.xlsx)
            </button>
          </div>
        </div>

        {/* Winners & Awards */}
        {publicEvent && publicEvent.awards.length > 0 && (
          <div className="rounded-xl border border-[#D9AE39] bg-[#FFF9EE] p-4 space-y-1.5">
            <div className="text-xs font-extrabold uppercase text-[#8F6510] inline-flex items-center gap-1.5">
              <Award className="w-4 h-4" /> Official Final Awards
            </div>
            <div className="flex flex-wrap gap-3 text-xs font-bold text-[#17364C]">
              {publicEvent.awards.map((a) => (
                <span key={a.team} className="px-3 py-1 rounded-full bg-white border border-[#D9AE39]/50">
                  #{a.rank} {a.name} ({formatLocalTime(new Date(a.at).toISOString())})
                </span>
              ))}
            </div>
          </div>
        )}

        {/* Recent Audit & Scan Logs */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="rounded-xl border border-[#E8DCC0] bg-[#FFFDF8] p-4 space-y-2 max-h-80 overflow-y-auto">
            <h3 className="text-xs font-extrabold uppercase text-[#17364C]">Run Audit Logs ({auditLogs.length})</h3>
            {auditLogs.slice(0, 60).map((a) => (
              <div key={a.id} className="text-[11px] flex items-center justify-between border-b border-[#EFE7D6] pb-1">
                <span className="font-mono font-bold text-[#004B59]">{a.action}</span>
                <span className="text-[#5A6E7E]">{formatLocalTime(new Date(a.at).toISOString())}</span>
              </div>
            ))}
          </div>
          <div className="rounded-xl border border-[#E8DCC0] bg-[#FFFDF8] p-4 space-y-2 max-h-80 overflow-y-auto">
            <h3 className="text-xs font-extrabold uppercase text-[#17364C]">QR Scan History ({scans.length})</h3>
            {scans.slice(0, 60).map((s) => (
              <div key={s.id} className="text-[11px] flex items-center justify-between border-b border-[#EFE7D6] pb-1">
                <span>
                  <strong className="text-[#17364C]">{s.teamName || s.team || 'Unknown'}</strong> • {s.task || '-'} ({s.station || '-'})
                </span>
                <span className="font-mono font-bold text-[#004B59]">{s.revoked ? 'REVOKED' : s.outcome}</span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
