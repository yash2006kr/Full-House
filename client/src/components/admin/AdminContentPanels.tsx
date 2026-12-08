import { useCallback, useEffect, useState } from 'react';
import { Download, FileUp, Lock, Plus, RefreshCw, Save, Trophy } from 'lucide-react';
import type { LiveTeamMonitorPayload } from '../../types';
import { apiRequest, ApiError, prepareApiFetch } from '../../lib/api';
import { formatDurationMs, formatLocalDateTime, formatLocalTime } from '../../lib/time';
import { FragmentImage } from '../FragmentImage';
import { StatusBadge } from '../ui/StatusBadge';
import { ConfirmDialog } from '../ui/ConfirmDialog';
import { useToast } from '../ui/ToastProvider';

/* ==================== CHECKPOINT MANAGEMENT (CP1 & CP2) ==================== */
export function CheckpointPanel({
  monitor,
  onRefreshGlobal,
}: {
  monitor?: LiveTeamMonitorPayload | null;
  onRefreshGlobal: () => Promise<void>;
}) {
  const { pushToast } = useToast();
  const [tab, setTab] = useState<'cp1' | 'cp2'>('cp1');
  const [data, setData] = useState<{
    checkpointStatus: 'OPEN' | 'FINALIZED';
    checkpointDeadlineAt: string | null;
    eliminationCount: number;
    allowEliminationOverride: boolean;
    rankings: Array<{
      rank: number;
      teamId: string;
      teamCode: string;
      name: string;
      state: string;
      qualificationStatus: string;
      reachedCheckpoint: boolean;
      techCompletedCount: number;
      elapsedMs: number | null;
      willEliminate: boolean;
    }>;
  } | null>(null);
  const [cp2Data, setCp2Data] = useState<{
    checkpoint2Status: 'OPEN' | 'FINALIZED';
    policy: {
      enabled: boolean;
      triggerMode: string;
      rankingRule: string;
      eliminationCount: number;
      approvedByOrganizer: boolean;
    };
    rankings: Array<{
      rank: number;
      teamId: string;
      teamCode: string;
      name: string;
      state: string;
      checkpoint2Status: string;
      tasksCompletedCount: number;
      reached25: boolean;
      elapsedMs: number | null;
      points: number;
      willEliminate: boolean;
    }>;
  } | null>(null);
  const [overrideCount, setOverrideCount] = useState<string>('');
  const [cp2OverrideCount, setCp2OverrideCount] = useState<string>('');
  const [reason, setReason] = useState('');
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [confirmCp2Open, setConfirmCp2Open] = useState(false);

  const load = useCallback(async () => {
    try {
      const [cp1, cp2] = await Promise.all([
        apiRequest<typeof data>('/api/admin/checkpoint/preview', { authKind: 'staff' }),
        apiRequest<typeof cp2Data>('/api/admin/checkpoint2/preview', { authKind: 'staff' }),
      ]);
      setData(
        cp1
          ? {
              ...cp1,
              rankings: Array.isArray(cp1.rankings) ? cp1.rankings : [],
            }
          : null
      );
      setCp2Data(
        cp2
          ? {
              ...cp2,
              policy: cp2.policy || {
                enabled: false,
                triggerMode: 'ON_25_COMPLETE',
                rankingRule: 'ELAPSED_TIME_25',
                eliminationCount: 5,
                approvedByOrganizer: false,
              },
              rankings: Array.isArray(cp2.rankings) ? cp2.rankings : [],
            }
          : null
      );
    } catch {}
  }, []);

  useEffect(() => {
    void load();
  }, [load, monitor?.serverTime]);

  async function finalizeCheckpoint() {
    setConfirmOpen(false);
    try {
      await apiRequest('/api/admin/checkpoint/finalize', {
        method: 'POST',
        authKind: 'staff',
        body: {
          eliminationCountOverride: overrideCount !== '' ? Number(overrideCount) : undefined,
          reason: reason || 'Confirmed from Checkpoint 1 Console',
        },
      });
      pushToast('success', 'Checkpoint 1 finalized! Eliminations applied and survivors unlocked.');
      await Promise.all([load(), onRefreshGlobal()]);
    } catch (err) {
      pushToast('error', err instanceof ApiError ? err.message : 'Failed to finalize Checkpoint 1.');
    }
  }

  async function finalizeCheckpoint2() {
    setConfirmCp2Open(false);
    try {
      await apiRequest('/api/admin/checkpoint2/finalize', {
        method: 'POST',
        authKind: 'staff',
        body: {
          eliminationCountOverride: cp2OverrideCount !== '' ? Number(cp2OverrideCount) : undefined,
          reason: reason || 'Confirmed from Checkpoint 2 Console',
        },
      });
      pushToast('success', 'Checkpoint 2 finalized! Round 3 unlocked for surviving finalists.');
      await Promise.all([load(), onRefreshGlobal()]);
    } catch (err) {
      pushToast('error', err instanceof ApiError ? err.message : 'Failed to finalize Checkpoint 2.');
    }
  }

  if (!data || !cp2Data) return <div className="text-sm text-[#5A6E7E]">Loading checkpoint previews...</div>;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => setTab('cp1')}
          className={`px-4 py-2 rounded-lg text-xs font-bold cursor-pointer border ${
            tab === 'cp1'
              ? 'bg-[#004B59] text-[#FFF4DF] border-[#004B59]'
              : 'bg-white text-[#17364C] border-[#E3DCCB]'
          }`}
        >
          Checkpoint 1 (After T10 — {data.checkpointStatus})
        </button>
        <button
          type="button"
          onClick={() => setTab('cp2')}
          className={`px-4 py-2 rounded-lg text-xs font-bold cursor-pointer border ${
            tab === 'cp2'
              ? 'bg-[#004B59] text-[#FFF4DF] border-[#004B59]'
              : 'bg-white text-[#17364C] border-[#E3DCCB]'
          }`}
        >
          Checkpoint 2 (Pre-Reveal Elimination — {cp2Data.checkpoint2Status})
        </button>
      </div>

      {tab === 'cp1' ? (
        <>
          <div className="saas-card p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div>
              <div className="flex items-center gap-2">
                <span className="text-xs font-semibold uppercase tracking-wider text-[#004B59]">Checkpoint 1</span>
                <StatusBadge value={data.checkpointStatus} />
              </div>
              <h2 className="text-xl font-bold text-[#17364C] mt-1">Qualification &amp; Elimination Preview</h2>
              <p className="text-xs text-[#5A6E7E] mt-0.5">
                Orders checkpoint finishers by elapsed time, then non-finishers by technical tasks completed and earliest finish.
              </p>
            </div>

            {data.checkpointStatus === 'OPEN' && (
              <div className="flex flex-col sm:flex-row gap-2">
                <input
                  type="number"
                  min={0}
                  value={overrideCount}
                  onChange={(e) => setOverrideCount(e.target.value)}
                  placeholder={`Eliminate: ${data.eliminationCount}`}
                  className="w-full sm:w-36 px-3 py-2 rounded-lg bg-[#FFFDF8] border border-[#D7C9AA] text-xs"
                />
                <input
                  type="text"
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder="Audit note..."
                  className="w-full sm:w-44 px-3 py-2 rounded-lg bg-[#FFFDF8] border border-[#D7C9AA] text-xs"
                />
                <button
                  onClick={() => setConfirmOpen(true)}
                  className="px-4 py-2 rounded-lg bg-[#D9AE39] hover:bg-[#c89e2e] text-[#002D38] text-xs font-extrabold cursor-pointer shrink-0"
                >
                  Confirm CP1 Eliminations
                </button>
              </div>
            )}
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div className="saas-card p-3.5 border-l-4 border-l-[#2E6F5E]">
              <div className="text-[11px] font-bold uppercase text-[#5A6E7E]">Reached CP1</div>
              <div className="text-xl font-extrabold text-[#1D5B4B] tabular-nums">
                {data.rankings.filter((r) => r.reachedCheckpoint).length}
              </div>
            </div>
            <div className="saas-card p-3.5 border-l-4 border-l-[#D9AE39]">
              <div className="text-[11px] font-bold uppercase text-[#5A6E7E]">Completing T01–T10</div>
              <div className="text-xl font-extrabold text-[#8F6510] tabular-nums">
                {data.rankings.filter((r) => !r.reachedCheckpoint && r.qualificationStatus !== 'ELIMINATED').length}
              </div>
            </div>
            <div className="saas-card p-3.5 border-l-4 border-l-[#004B59]">
              <div className="text-[11px] font-bold uppercase text-[#5A6E7E]">Disconnected</div>
              <div className="text-xl font-extrabold text-[#004B59] tabular-nums">
                {monitor ? monitor.teams.filter((m) => m.hasLoggedIn && m.presence === 'OFFLINE').length : 0}
              </div>
            </div>
            <div className="saas-card p-3.5 border-l-4 border-l-[#B4232C]">
              <div className="text-[11px] font-bold uppercase text-[#5A6E7E]">Eliminated (CP1)</div>
              <div className="text-xl font-extrabold text-[#B4232C] tabular-nums">
                {data.rankings.filter((r) => r.qualificationStatus === 'ELIMINATED').length}
              </div>
            </div>
          </div>

          <div className="hidden md:block saas-card p-5 overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="text-[#5A6E7E] border-b border-[#E3DCCB]">
                <tr>
                  <th className="py-2 pr-3 font-medium">Rank</th>
                  <th className="py-2 pr-3 font-medium">Team</th>
                  <th className="py-2 pr-3 font-medium">Connection</th>
                  <th className="py-2 pr-3 font-medium">Tech Done</th>
                  <th className="py-2 pr-3 font-medium">CP1 Arrival</th>
                  <th className="py-2 pr-3 font-medium">Elapsed Time</th>
                  <th className="py-2 font-medium">Decision</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EFE7D6]">
                {data.rankings.map((r) => {
                  const mon = monitor?.teams.find((m) => m.teamId === r.teamId);
                  return (
                    <tr key={r.teamId} className={r.willEliminate && data.checkpointStatus === 'OPEN' ? 'bg-[#FEECEC]/50' : ''}>
                      <td className="py-3 pr-3 font-bold tabular-nums">#{r.rank}</td>
                      <td className="py-3 pr-3">
                        <div className="font-semibold text-[#17364C]">{r.name}</div>
                        <div className="font-mono text-[11px] text-[#5A6E7E]">{r.teamCode}</div>
                      </td>
                      <td className="py-3 pr-3">
                        <StatusBadge
                          value={mon?.presence || 'OFFLINE'}
                          tone={mon?.presence === 'ONLINE' ? 'success' : mon?.presence === 'RECONNECTING' ? 'warning' : 'error'}
                        />
                      </td>
                      <td className="py-3 pr-3 tabular-nums">{r.techCompletedCount} / 10</td>
                      <td className="py-3 pr-3 tabular-nums">
                        {r.reachedCheckpoint ? (
                          <span className="font-semibold text-[#1D5B4B]">
                            CP1 Reached ({formatLocalTime(mon?.checkpointReachedAt)})
                          </span>
                        ) : (
                          <span className="text-[#5A6E7E]">In Progress</span>
                        )}
                      </td>
                      <td className="py-3 pr-3 tabular-nums font-medium">{formatDurationMs(r.elapsedMs)}</td>
                      <td className="py-3">
                        <StatusBadge
                          value={
                            data.checkpointStatus === 'FINALIZED'
                              ? r.qualificationStatus
                              : r.willEliminate
                                ? 'WILL ELIMINATE'
                                : 'WILL QUALIFY'
                          }
                          tone={
                            (data.checkpointStatus === 'FINALIZED' ? r.qualificationStatus === 'ELIMINATED' : r.willEliminate)
                              ? 'error'
                              : 'success'
                          }
                        />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <div className="md:hidden space-y-2">
            {data.rankings.map((r) => (
              <div key={r.teamId} className="saas-card p-4 space-y-2">
                <div className="flex items-center justify-between">
                  <div className="font-semibold text-sm text-[#17364C]">#{r.rank} {r.name}</div>
                  <StatusBadge
                    value={data.checkpointStatus === 'FINALIZED' ? r.qualificationStatus : r.willEliminate ? 'WILL ELIMINATE' : 'WILL QUALIFY'}
                    tone={(data.checkpointStatus === 'FINALIZED' ? r.qualificationStatus === 'ELIMINATED' : r.willEliminate) ? 'error' : 'success'}
                  />
                </div>
                <div className="flex justify-between text-xs text-[#5A6E7E] tabular-nums">
                  <span>Tech: {r.techCompletedCount}/10</span>
                  <span>CP1: {r.reachedCheckpoint ? 'Reached' : 'Pending'}</span>
                  <span>Time: {formatDurationMs(r.elapsedMs)}</span>
                </div>
              </div>
            ))}
          </div>
        </>
      ) : (
        <>
          <div className="saas-card p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div>
              <div className="flex items-center gap-2">
                <span className="text-xs font-semibold uppercase tracking-wider text-[#004B59]">Checkpoint 2</span>
                <StatusBadge value={cp2Data.checkpoint2Status} />
                <StatusBadge
                  value={cp2Data.policy.approvedByOrganizer ? 'POLICY APPROVED' : 'NEEDS ORGANIZER APPROVAL'}
                  tone={cp2Data.policy.approvedByOrganizer ? 'success' : 'warning'}
                />
              </div>
              <h2 className="text-xl font-bold text-[#17364C] mt-1">Checkpoint 2 (Pre-Round 3 Elimination)</h2>
              <p className="text-xs text-[#5A6E7E] mt-0.5">
                Status: {cp2Data.policy.enabled ? 'Enabled' : 'Disabled'} &bull; Rule: {cp2Data.policy.rankingRule} &bull; Eliminate: {cp2Data.policy.eliminationCount} teams. Configure &amp; approve in Settings &amp; Scoring.
              </p>
            </div>

            {cp2Data.checkpoint2Status === 'OPEN' && cp2Data.policy.enabled && (
              <div className="flex flex-col sm:flex-row gap-2">
                <input
                  type="number"
                  min={0}
                  value={cp2OverrideCount}
                  onChange={(e) => setCp2OverrideCount(e.target.value)}
                  placeholder={`Eliminate: ${cp2Data.policy.eliminationCount}`}
                  className="w-full sm:w-36 px-3 py-2 rounded-lg bg-[#FFFDF8] border border-[#D7C9AA] text-xs"
                />
                <button
                  type="button"
                  disabled={!cp2Data.policy.approvedByOrganizer}
                  onClick={() => setConfirmCp2Open(true)}
                  className="px-4 py-2 rounded-lg bg-[#D9AE39] hover:bg-[#c89e2e] text-[#002D38] text-xs font-extrabold cursor-pointer disabled:opacity-45 shrink-0"
                >
                  Confirm CP2 Eliminations
                </button>
              </div>
            )}
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div className="saas-card p-3.5 border-l-4 border-l-[#2E6F5E]">
              <div className="text-[11px] font-bold uppercase text-[#5A6E7E]">Completed 25/25</div>
              <div className="text-xl font-extrabold text-[#1D5B4B] tabular-nums">
                {cp2Data.rankings.filter((r) => r.reached25).length}
              </div>
            </div>
            <div className="saas-card p-3.5 border-l-4 border-l-[#D9AE39]">
              <div className="text-[11px] font-bold uppercase text-[#5A6E7E]">Completing Remaining 15</div>
              <div className="text-xl font-extrabold text-[#8F6510] tabular-nums">
                {cp2Data.rankings.filter((r) => !r.reached25).length}
              </div>
            </div>
            <div className="saas-card p-3.5 border-l-4 border-l-[#004B59]">
              <div className="text-[11px] font-bold uppercase text-[#5A6E7E]">Awaiting Host</div>
              <div className="text-xl font-extrabold text-[#004B59] tabular-nums">
                {cp2Data.rankings.filter((r) => r.state === 'CHECKPOINT_2_WAIT').length}
              </div>
            </div>
            <div className="saas-card p-3.5 border-l-4 border-l-[#B4232C]">
              <div className="text-[11px] font-bold uppercase text-[#5A6E7E]">Surviving Roster</div>
              <div className="text-xl font-extrabold text-[#17364C] tabular-nums">
                {cp2Data.rankings.length}
              </div>
            </div>
          </div>

          <div className="saas-card p-5 overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="text-[#5A6E7E] border-b border-[#E3DCCB]">
                <tr>
                  <th className="py-2 pr-3 font-medium">Rank</th>
                  <th className="py-2 pr-3 font-medium">Team</th>
                  <th className="py-2 pr-3 font-medium">Connection</th>
                  <th className="py-2 pr-3 font-medium">Tasks</th>
                  <th className="py-2 pr-3 font-medium">25/25 Timestamp</th>
                  <th className="py-2 pr-3 font-medium">Elapsed</th>
                  <th className="py-2 pr-3 font-medium">Points</th>
                  <th className="py-2 font-medium">Decision</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EFE7D6]">
                {cp2Data.rankings.map((r) => {
                  const mon = monitor?.teams.find((m) => m.teamId === r.teamId);
                  return (
                    <tr key={r.teamId} className={r.willEliminate && cp2Data.checkpoint2Status === 'OPEN' ? 'bg-[#FEECEC]/50' : ''}>
                      <td className="py-3 pr-3 font-bold tabular-nums">#{r.rank}</td>
                      <td className="py-3 pr-3">
                        <div className="font-semibold text-[#17364C]">{r.name}</div>
                        <div className="font-mono text-[11px] text-[#5A6E7E]">{r.teamCode}</div>
                      </td>
                      <td className="py-3 pr-3">
                        <StatusBadge
                          value={mon?.presence || 'OFFLINE'}
                          tone={mon?.presence === 'ONLINE' ? 'success' : mon?.presence === 'RECONNECTING' ? 'warning' : 'error'}
                        />
                      </td>
                      <td className="py-3 pr-3 tabular-nums">{r.tasksCompletedCount}/25</td>
                      <td className="py-3 pr-3 tabular-nums">
                        {r.reached25 ? (
                          <span className="font-semibold text-[#1D5B4B]">
                            CP2 Reached ({formatLocalTime(mon?.checkpoint2ReachedAt)})
                          </span>
                        ) : (
                          <span className="text-[#5A6E7E]">In Progress</span>
                        )}
                      </td>
                      <td className="py-3 pr-3 tabular-nums">{formatDurationMs(r.elapsedMs)}</td>
                      <td className="py-3 pr-3 tabular-nums">{r.points}</td>
                      <td className="py-3">
                        <StatusBadge
                          value={cp2Data.checkpoint2Status === 'FINALIZED' ? r.checkpoint2Status : r.willEliminate ? 'WILL ELIMINATE' : 'WILL QUALIFY'}
                          tone={(cp2Data.checkpoint2Status === 'FINALIZED' ? r.checkpoint2Status === 'ELIMINATED' : r.willEliminate) ? 'error' : 'success'}
                        />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      )}

      <ConfirmDialog
        open={confirmOpen}
        title="Confirm Checkpoint 1 Eliminations?"
        description="Freezes Checkpoint 1 rankings, eliminates the bottom teams, and unlocks the remaining 15 tasks for surviving teams."
        confirmLabel="Confirm CP1 Eliminations"
        variant="warning"
        onConfirm={finalizeCheckpoint}
        onCancel={() => setConfirmOpen(false)}
      />

      <ConfirmDialog
        open={confirmCp2Open}
        title="Confirm Checkpoint 2 Eliminations?"
        description="Finalizes Checkpoint 2 using your approved organizer rule and advances surviving finalists to Round 3 (Mystery Poster Reveal)."
        confirmLabel="Confirm CP2 Eliminations"
        variant="warning"
        onConfirm={finalizeCheckpoint2}
        onCancel={() => setConfirmCp2Open(false)}
      />
    </div>
  );
}

/* ==================== TASKS & UNLOCK QUESTIONS EDITOR ==================== */
export function TasksPanel() {
  const { pushToast } = useToast();
  const [questions, setQuestions] = useState<Array<Record<string, unknown>>>([]);
  const [tasks, setTasks] = useState<Array<Record<string, unknown>>>([]);
  const [stations, setStations] = useState<Array<{ id: string; code: string; name: string }>>([]);
  const [configFrozen, setConfigFrozen] = useState(false);
  const [overrideFrozen, setOverrideFrozen] = useState(false);
  const [overrideReason, setOverrideReason] = useState('');
  const [editingTask, setEditingTask] = useState<Record<string, unknown> | null>(null);
  const [editingQ, setEditingQ] = useState<Record<string, unknown> | null>(null);

  const loadAll = useCallback(async () => {
    try {
      const [uq, tk, st] = await Promise.all([
        apiRequest<{ questions: Array<Record<string, unknown>> }>('/api/admin/unlock-questions', { authKind: 'staff' }),
        apiRequest<{ configFrozen: boolean; tasks: Array<Record<string, unknown>> }>('/api/admin/tasks', { authKind: 'staff' }),
        apiRequest<{ stations: Array<{ id: string; code: string; name: string }> }>('/api/admin/stations', { authKind: 'staff' }),
      ]);
      setQuestions(
        Array.isArray(uq?.questions)
          ? uq.questions.map((q) => ({
              ...q,
              acceptedAnswers: Array.isArray(q.acceptedAnswers)
                ? q.acceptedAnswers
                : Array.isArray(q.accepted_answers_json)
                  ? q.accepted_answers_json
                  : [],
            }))
          : []
      );
      setTasks(
        Array.isArray(tk?.tasks)
          ? tk.tasks.map((t) => ({
              ...t,
              acceptedAnswers: Array.isArray(t.acceptedAnswers)
                ? t.acceptedAnswers
                : Array.isArray(t.accepted_answers_json)
                  ? t.accepted_answers_json
                  : [],
              options: Array.isArray(t.options)
                ? t.options
                : Array.isArray(t.options_json)
                  ? t.options_json
                  : [],
            }))
          : []
      );
      setConfigFrozen(Boolean(tk?.configFrozen));
      setStations(Array.isArray(st?.stations) ? st.stations : []);
    } catch {}
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  async function saveQuestion() {
    if (!editingQ) return;
    try {
      await apiRequest(`/api/admin/unlock-questions/${editingQ.id}`, {
        method: 'PUT',
        authKind: 'staff',
        body: {
          title: editingQ.title,
          dossierTag: editingQ.dossier_tag,
          prompt: editingQ.prompt,
          acceptedAnswers: String(editingQ.acceptedStr || '').split(',').map((s) => s.trim()).filter(Boolean),
          codeCharacter: editingQ.code_character,
          maxRetries: Number(editingQ.max_retries),
          overrideFrozen,
          reason: overrideReason,
        },
      });
      setEditingQ(null);
      pushToast('success', 'Unlock dossier saved.');
      await loadAll();
    } catch (err) {
      pushToast('error', err instanceof ApiError ? err.message : 'Save failed');
    }
  }

  async function saveTask() {
    if (!editingTask) return;
    try {
      await apiRequest(`/api/admin/tasks/${editingTask.id}`, {
        method: 'PUT',
        authKind: 'staff',
        body: {
          code: editingTask.code,
          category: editingTask.category,
          title: editingTask.title,
          prompt: editingTask.prompt,
          codeSnippet: editingTask.code_snippet || null,
          validationType: editingTask.validation_type,
          acceptedAnswers: String(editingTask.acceptedStr || '').split(',').map((s) => s.trim()).filter(Boolean),
          options: String(editingTask.optionsStr || '').split(',').map((s) => s.trim()).filter(Boolean),
          sequentialOrder:
            editingTask.sequential_order === '' || editingTask.sequential_order === null
              ? null
              : Number(editingTask.sequential_order),
          cellIndex: Number(editingTask.cell_index),
          stationId: editingTask.station_id || null,
          maxRetries: Number(editingTask.max_retries),
          overrideFrozen,
          reason: overrideReason,
        },
      });
      setEditingTask(null);
      pushToast('success', 'Task updated.');
      await loadAll();
    } catch (err) {
      pushToast('error', err instanceof ApiError ? err.message : 'Save failed');
    }
  }

  return (
    <div className="space-y-5">
      {configFrozen && (
        <div className="p-4 rounded-xl bg-[#FFFBEB] border border-[#D99124]/30 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex items-center gap-2 font-medium text-[#B47214]">
            <Lock className="w-4 h-4 shrink-0" /> Configuration frozen after launch. Enable audited live override to edit:
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <label className="inline-flex items-center gap-1.5 font-medium text-[#172033] cursor-pointer">
              <input type="checkbox" checked={overrideFrozen} onChange={(e) => setOverrideFrozen(e.target.checked)} />
              Live Override
            </label>
            {overrideFrozen && (
              <input
                type="text"
                value={overrideReason}
                onChange={(e) => setOverrideReason(e.target.value)}
                placeholder="Override reason..."
                className="px-2.5 py-1.5 rounded-lg bg-white border border-[#E5E9F0] text-xs"
              />
            )}
          </div>
        </div>
      )}

      {/* Round 1 Three Official Riddle Sets Preview & Editor */}
      <div className="saas-card p-5 space-y-4">
        <div>
          <h3 className="text-sm font-bold text-[#17364C]">Round 1 — Three Balanced Riddle Code Game Sets</h3>
          <p className="text-xs text-[#5A6E7E]">
            Teams receive balanced random assignments across Set 1 (FISH9), Set 2 (BEAR2), and Set 3 (KITE5), frozen once Round 1 begins.
          </p>
        </div>
        {[1, 2, 3].map((setNum) => {
          const setQs = questions.filter((q) => (Number(q.setNumber ?? q.set_number) || 1) === setNum);
          const masterCode = setQs.map((q) => String(q.code_character)).join('');
          return (
            <div key={setNum} className="rounded-xl border border-[#E3DCCB] bg-[#FFF9EE]/60 p-4 space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-extrabold uppercase tracking-wider text-[#004B59]">
                  Set {setNum} — Riddle Code Game ({setQs.length} Questions)
                </span>
                <span className="px-2.5 py-0.5 rounded bg-[#004B59] text-[#D9AE39] font-mono text-xs font-extrabold">
                  Master Code: {masterCode || '—'}
                </span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
                {setQs.map((q) => (
                  <div key={String(q.id)} className="p-3.5 rounded-xl bg-white border border-[#E3DCCB] flex flex-col justify-between gap-2.5">
                    <div>
                      <div className="flex justify-between text-[11px] font-bold text-[#004B59]">
                        <span>Q{String(q.question_order)}</span>
                        <span className="font-mono text-[#8F6510]">Char: {String(q.code_character)}</span>
                      </div>
                      <div className="text-xs text-[#17364C] mt-1 leading-relaxed">{String(q.prompt)}</div>
                      {Boolean(q.hint) && (
                        <div className="text-[11px] italic text-[#2E6F5E] mt-1">Hint: {String(q.hint)}</div>
                      )}
                      <div className="text-[11px] font-mono text-[#5A6E7E] mt-1">
                        Ans: {(Array.isArray(q.acceptedAnswers) ? (q.acceptedAnswers as string[]) : []).join(' / ')}
                      </div>
                    </div>
                    <button
                      onClick={() =>
                        setEditingQ({
                          ...q,
                          acceptedStr: (Array.isArray(q.acceptedAnswers) ? (q.acceptedAnswers as string[]) : []).join(', '),
                        })
                      }
                      className="w-full py-1.5 rounded-lg bg-[#FFF9EE] border border-[#D7C9AA] text-xs font-semibold text-[#17364C] hover:border-[#004B59] cursor-pointer"
                    >
                      Edit
                    </button>
                  </div>
                ))}
              </div>
            </div>
          );
        })}
      </div>

      {/* Round 2 Tasks */}
      <div className="saas-card p-5 space-y-3">
        <h3 className="text-sm font-semibold text-[#172033]">Round 2 — 25 Grid Tasks</h3>

        {/* Mobile task cards */}
        <div className="md:hidden space-y-2">
          {tasks.map((t) => (
            <div key={String(t.id)} className="p-3.5 rounded-xl bg-[#F7F8FA] border border-[#E5E9F0] flex items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="text-xs font-semibold text-[#172033] truncate">
                  <span className="font-mono text-[#4263EB]">{String(t.code)}</span> {String(t.title)}
                </div>
                <div className="text-[11px] text-[#687386]">
                  {String(t.category)} &bull; {String(t.validation_type)} &bull; Cell #{String(t.cell_index)}
                </div>
              </div>
              <button
                onClick={() =>
                  setEditingTask({
                    ...t,
                    acceptedStr: (Array.isArray(t.acceptedAnswers) ? (t.acceptedAnswers as string[]) : []).join(', '),
                    optionsStr: (Array.isArray(t.options) ? (t.options as string[]) : []).join(', '),
                  })
                }
                className="px-3 py-1.5 rounded-lg bg-white border border-[#E5E9F0] text-xs font-medium cursor-pointer shrink-0"
              >
                Edit
              </button>
            </div>
          ))}
        </div>

        {/* Desktop table */}
        <div className="hidden md:block overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="text-[#687386] border-b border-[#E5E9F0]">
              <tr>
                <th className="py-2 pr-3 font-medium">Cell</th>
                <th className="py-2 pr-3 font-medium">Code</th>
                <th className="py-2 pr-3 font-medium">Category</th>
                <th className="py-2 pr-3 font-medium">Title</th>
                <th className="py-2 pr-3 font-medium">Type</th>
                <th className="py-2 pr-3 font-medium">Seq</th>
                <th className="py-2 pr-3 font-medium">Station</th>
                <th className="py-2 font-medium">Edit</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E5E9F0]">
              {tasks.map((t) => (
                <tr key={String(t.id)}>
                  <td className="py-2.5 pr-3 text-[#687386] tabular-nums">#{String(t.cell_index)}</td>
                  <td className="py-2.5 pr-3 font-mono font-semibold text-[#4263EB]">{String(t.code)}</td>
                  <td className="py-2.5 pr-3">{String(t.category)}</td>
                  <td className="py-2.5 pr-3 font-medium text-[#172033]">{String(t.title)}</td>
                  <td className="py-2.5 pr-3 text-[#687386]">{String(t.validation_type)}</td>
                  <td className="py-2.5 pr-3">{t.sequential_order ? `#${String(t.sequential_order)}` : '—'}</td>
                  <td className="py-2.5 pr-3 text-[#687386]">{String(t.station_name || '—')}</td>
                  <td className="py-2.5">
                    <button
                      onClick={() =>
                        setEditingTask({
                          ...t,
                          acceptedStr: (Array.isArray(t.acceptedAnswers) ? (t.acceptedAnswers as string[]) : []).join(', '),
                          optionsStr: (Array.isArray(t.options) ? (t.options as string[]) : []).join(', '),
                        })
                      }
                      className="px-2.5 py-1 rounded-md bg-white border border-[#E5E9F0] text-xs font-medium hover:border-[#4263EB] cursor-pointer"
                    >
                      Edit
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Edit Dossier Modal */}
      {editingQ && (
        <div className="fixed inset-0 z-50 bg-[#172033]/40 backdrop-blur-[2px] flex items-end sm:items-center justify-center p-0 sm:p-4">
          <div className="bg-white w-full sm:max-w-lg rounded-t-2xl sm:rounded-xl border border-[#E5E9F0] p-6 space-y-4 shadow-2xl">
            <h4 className="text-base font-bold text-[#172033]">Edit Unlock Dossier #{String(editingQ.question_order)}</h4>
            <input
              value={String(editingQ.title)}
              onChange={(e) => setEditingQ({ ...editingQ, title: e.target.value })}
              className="w-full px-3 py-2 rounded-lg bg-[#F7F8FA] border border-[#E5E9F0] text-sm"
              placeholder="Title"
            />
            <textarea
              rows={3}
              value={String(editingQ.prompt)}
              onChange={(e) => setEditingQ({ ...editingQ, prompt: e.target.value })}
              className="w-full px-3 py-2 rounded-lg bg-[#F7F8FA] border border-[#E5E9F0] text-sm"
              placeholder="Prompt"
            />
            <input
              value={String(editingQ.acceptedStr)}
              onChange={(e) => setEditingQ({ ...editingQ, acceptedStr: e.target.value })}
              className="w-full px-3 py-2 rounded-lg bg-[#F7F8FA] border border-[#E5E9F0] font-mono text-xs"
              placeholder="Accepted answers (comma separated)"
            />
            <div className="flex gap-3">
              <input
                maxLength={1}
                value={String(editingQ.code_character)}
                onChange={(e) => setEditingQ({ ...editingQ, code_character: e.target.value.toUpperCase() })}
                className="w-24 px-3 py-2 rounded-lg bg-[#F7F8FA] border border-[#E5E9F0] font-mono text-sm text-center"
              />
              <input
                type="number"
                value={Number(editingQ.max_retries)}
                onChange={(e) => setEditingQ({ ...editingQ, max_retries: Number(e.target.value) })}
                className="w-28 px-3 py-2 rounded-lg bg-[#F7F8FA] border border-[#E5E9F0] text-sm"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button onClick={() => setEditingQ(null)} className="px-4 py-2 rounded-lg border border-[#E5E9F0] text-xs font-medium cursor-pointer">
                Cancel
              </button>
              <button onClick={() => void saveQuestion()} className="px-4 py-2 rounded-lg bg-[#4263EB] text-white text-xs font-semibold cursor-pointer">
                Save Dossier
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Edit Task Modal */}
      {editingTask && (
        <div className="fixed inset-0 z-50 bg-[#172033]/40 backdrop-blur-[2px] flex items-end sm:items-center justify-center p-0 sm:p-4">
          <div className="bg-white w-full sm:max-w-xl rounded-t-2xl sm:rounded-xl border border-[#E5E9F0] p-6 space-y-3 max-h-[90vh] overflow-y-auto shadow-2xl">
            <h4 className="text-base font-bold text-[#172033]">Edit Task {String(editingTask.code)}</h4>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <input
                value={String(editingTask.title)}
                onChange={(e) => setEditingTask({ ...editingTask, title: e.target.value })}
                className="px-3 py-2 rounded-lg bg-[#F7F8FA] border border-[#E5E9F0] text-sm"
              />
              <select
                value={String(editingTask.validation_type)}
                onChange={(e) => setEditingTask({ ...editingTask, validation_type: e.target.value })}
                className="px-3 py-2 rounded-lg bg-[#F7F8FA] border border-[#E5E9F0] text-sm"
              >
                <option value="TEXT">TEXT</option>
                <option value="NUMERIC">NUMERIC</option>
                <option value="MCQ">MCQ</option>
                <option value="PHYSICAL">PHYSICAL</option>
              </select>
            </div>
            <textarea
              rows={3}
              value={String(editingTask.prompt)}
              onChange={(e) => setEditingTask({ ...editingTask, prompt: e.target.value })}
              className="w-full px-3 py-2 rounded-lg bg-[#F7F8FA] border border-[#E5E9F0] text-sm"
            />
            <textarea
              rows={2}
              value={String(editingTask.code_snippet || '')}
              onChange={(e) => setEditingTask({ ...editingTask, code_snippet: e.target.value })}
              className="w-full px-3 py-2 rounded-lg bg-[#F7F8FA] border border-[#E5E9F0] font-mono text-xs"
              placeholder="Optional static code snippet"
            />
            <input
              value={String(editingTask.acceptedStr)}
              onChange={(e) => setEditingTask({ ...editingTask, acceptedStr: e.target.value })}
              className="w-full px-3 py-2 rounded-lg bg-[#F7F8FA] border border-[#E5E9F0] font-mono text-xs"
              placeholder="Accepted answers (comma separated)"
            />
            <input
              value={String(editingTask.optionsStr)}
              onChange={(e) => setEditingTask({ ...editingTask, optionsStr: e.target.value })}
              className="w-full px-3 py-2 rounded-lg bg-[#F7F8FA] border border-[#E5E9F0] font-mono text-xs"
              placeholder="MCQ options (comma separated)"
            />
            <div className="grid grid-cols-3 gap-2">
              <select
                value={String(editingTask.station_id || '')}
                onChange={(e) => setEditingTask({ ...editingTask, station_id: e.target.value || null })}
                className="px-2.5 py-2 rounded-lg bg-[#F7F8FA] border border-[#E5E9F0] text-xs"
              >
                <option value="">No station</option>
                {stations.map((s) => (
                  <option key={s.id} value={s.id}>{s.code}</option>
                ))}
              </select>
              <input
                type="number"
                value={editingTask.sequential_order === null ? '' : Number(editingTask.sequential_order)}
                onChange={(e) =>
                  setEditingTask({ ...editingTask, sequential_order: e.target.value === '' ? null : Number(e.target.value) })
                }
                placeholder="Seq #"
                className="px-2.5 py-2 rounded-lg bg-[#F7F8FA] border border-[#E5E9F0] text-xs"
              />
              <input
                type="number"
                value={Number(editingTask.cell_index)}
                onChange={(e) => setEditingTask({ ...editingTask, cell_index: Number(e.target.value) })}
                placeholder="Cell"
                className="px-2.5 py-2 rounded-lg bg-[#F7F8FA] border border-[#E5E9F0] text-xs"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button onClick={() => setEditingTask(null)} className="px-4 py-2 rounded-lg border border-[#E5E9F0] text-xs font-medium cursor-pointer">
                Cancel
              </button>
              <button onClick={() => void saveTask()} className="px-4 py-2 rounded-lg bg-[#4263EB] text-white text-xs font-semibold cursor-pointer">
                Save Task
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

/* ==================== POSTER & FRAGMENTS MANAGER ==================== */
export function FragmentsPanel() {
  const { pushToast } = useToast();
  const [fragments, setFragments] = useState<
    Array<{ id: string; opaque_id: string; correct_slot: number; assigned_task_id: string | null; is_final_sealed: number }>
  >([]);
  const [tasks, setTasks] = useState<Array<{ id: string; code: string; title: string }>>([]);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const [fr, tk] = await Promise.all([
        apiRequest<{ fragments: typeof fragments }>('/api/admin/fragments', { authKind: 'staff' }),
        apiRequest<{ tasks: typeof tasks }>('/api/admin/tasks', { authKind: 'staff' }),
      ]);
      setFragments(fr.fragments);
      setTasks(tk.tasks);
    } catch {}
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function handleFileUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setBusy(true);
    try {
      const form = new FormData();
      form.append('poster', file);
      await apiRequest('/api/admin/poster/upload', { method: 'POST', authKind: 'staff', body: form });
      pushToast('success', 'Poster uploaded and sliced into 16 fragments.');
      await load();
    } catch (err) {
      pushToast('error', err instanceof ApiError ? err.message : 'Upload failed');
    } finally {
      setBusy(false);
    }
  }

  async function regenerateDefault() {
    setBusy(true);
    try {
      await apiRequest('/api/admin/poster/generate-default', { method: 'POST', authKind: 'staff' });
      pushToast('success', 'Default poster schematic generated and sliced.');
      await load();
    } finally {
      setBusy(false);
    }
  }

  async function saveAssignments() {
    try {
      await apiRequest('/api/admin/fragments/assign', {
        method: 'PUT',
        authKind: 'staff',
        body: {
          assignments: fragments.map((f) => ({
            fragmentId: f.id,
            assignedTaskId: f.assigned_task_id,
            isFinalSealed: f.is_final_sealed === 1,
          })),
        },
      });
      pushToast('success', 'Fragment mapping saved.');
      await load();
    } catch (err) {
      pushToast('error', err instanceof ApiError ? err.message : 'Save failed.');
    }
  }

  return (
    <div className="space-y-5">
      <div className="saas-card p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h3 className="text-base font-bold text-[#172033]">Poster &amp; 16-Fragment Manager</h3>
          <p className="text-xs text-[#687386] mt-0.5">
            Upload a poster image to slice it into 16 opaque PNGs with private slot positions.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <label className="px-4 py-2 rounded-lg bg-[#4263EB] hover:bg-[#3651C9] text-white text-xs font-semibold cursor-pointer inline-flex items-center gap-1.5">
            <FileUp className="w-4 h-4" /> {busy ? 'Processing...' : 'Upload Poster'}
            <input type="file" accept="image/png,image/jpeg" className="hidden" onChange={handleFileUpload} />
          </label>
          <button
            onClick={() => void regenerateDefault()}
            disabled={busy}
            className="px-4 py-2 rounded-lg bg-white border border-[#E5E9F0] text-xs font-semibold text-[#172033] cursor-pointer inline-flex items-center gap-1.5"
          >
            <RefreshCw className="w-3.5 h-3.5" /> Reset Default
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-5 saas-card p-4 space-y-3">
          <div className="text-xs font-semibold text-[#687386]">4×4 Sliced Preview</div>
          <div className="grid grid-cols-4 gap-1.5 bg-[#F7F8FA] p-2 rounded-xl border border-[#E5E9F0]">
            {fragments.map((f) => (
              <div key={f.id} className="relative aspect-[4/5] rounded-md overflow-hidden border border-[#E5E9F0] bg-white">
                <FragmentImage opaqueId={f.opaque_id} authKind="staff" className="w-full h-full object-cover" />
                <span className="absolute top-1 left-1 px-1 rounded bg-[#172033]/80 text-white font-mono text-[9px]">
                  #{f.correct_slot + 1}
                </span>
              </div>
            ))}
          </div>
        </div>

        <div className="lg:col-span-7 saas-card p-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div className="text-sm font-semibold text-[#172033]">Assign Fragments to Task Cells</div>
            <button
              onClick={() => void saveAssignments()}
              className="px-4 py-2 rounded-lg bg-[#4263EB] text-white text-xs font-semibold cursor-pointer inline-flex items-center gap-1.5"
            >
              <Save className="w-3.5 h-3.5" /> Save Mapping
            </button>
          </div>

          <div className="space-y-2 max-h-[420px] overflow-y-auto pr-1">
            {fragments.map((f, idx) => (
              <div key={f.id} className="p-2.5 rounded-lg bg-[#F7F8FA] border border-[#E5E9F0] flex flex-wrap sm:flex-nowrap items-center justify-between gap-2 text-xs">
                <span className="font-mono font-semibold text-[#172033] w-16 shrink-0">Slot #{f.correct_slot + 1}</span>
                <select
                  value={f.assigned_task_id || ''}
                  onChange={(e) => {
                    const next = [...fragments];
                    next[idx] = { ...f, assigned_task_id: e.target.value || null };
                    setFragments(next);
                  }}
                  className="flex-1 min-w-[160px] px-2.5 py-1.5 rounded-lg bg-white border border-[#E5E9F0] text-xs"
                >
                  <option value="">-- Unassigned --</option>
                  {tasks.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.code} — {t.title}
                    </option>
                  ))}
                </select>
                <label className="inline-flex items-center gap-1.5 text-xs font-medium text-[#B47214] cursor-pointer shrink-0">
                  <input
                    type="radio"
                    name="finalSealed"
                    checked={f.is_final_sealed === 1}
                    onChange={() => {
                      setFragments(fragments.map((item) => ({ ...item, is_final_sealed: item.id === f.id ? 1 : 0 })));
                    }}
                  />
                  Final Sealed
                </label>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

/* ==================== STATIONS & STAFF ==================== */
export function StationsPanel() {
  const { pushToast } = useToast();
  const [stations, setStations] = useState<Array<{ id: string; code: string; name: string; location_label: string }>>([]);
  const [staff, setStaff] = useState<Array<{ id: string; username: string; display_name: string; role: string; assigned_station_id: string | null }>>([]);
  const [newSt, setNewSt] = useState({ code: '', name: '', locationLabel: '' });
  const [newUser, setNewUser] = useState({ username: '', displayName: '', role: 'STATION_VOLUNTEER', password: '', assignedStationId: '' });

  const load = useCallback(async () => {
    try {
      const res = await apiRequest<{ stations: typeof stations; staff: typeof staff }>('/api/admin/stations', { authKind: 'staff' });
      setStations(res.stations);
      setStaff(res.staff);
    } catch {}
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function addStation(e: React.FormEvent) {
    e.preventDefault();
    try {
      await apiRequest('/api/admin/stations', { method: 'POST', authKind: 'staff', body: newSt });
      setNewSt({ code: '', name: '', locationLabel: '' });
      pushToast('success', 'Station created.');
      await load();
    } catch (err) {
      pushToast('error', err instanceof ApiError ? err.message : 'Failed to add station');
    }
  }

  async function addStaff(e: React.FormEvent) {
    e.preventDefault();
    try {
      await apiRequest('/api/admin/staff', { method: 'POST', authKind: 'staff', body: newUser });
      setNewUser({ username: '', displayName: '', role: 'STATION_VOLUNTEER', password: '', assignedStationId: '' });
      pushToast('success', 'Staff account created.');
      await load();
    } catch (err) {
      pushToast('error', err instanceof ApiError ? err.message : 'Failed to create staff');
    }
  }

  async function updateStaffStation(staffId: string, assignedStationId: string) {
    await apiRequest(`/api/admin/staff/${staffId}`, {
      method: 'PUT',
      authKind: 'staff',
      body: { assignedStationId: assignedStationId || null },
    });
    pushToast('success', 'Volunteer station assignment updated.');
    await load();
  }

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
      <div className="saas-card p-5 space-y-4">
        <h3 className="text-sm font-semibold text-[#172033]">Physical Stations</h3>
        <form onSubmit={addStation} className="grid grid-cols-1 sm:grid-cols-3 gap-2">
          <input required value={newSt.code} onChange={(e) => setNewSt({ ...newSt, code: e.target.value })} placeholder="Code (A004)" className="px-3 py-2 rounded-lg bg-[#F7F8FA] border border-[#E5E9F0] text-xs" />
          <input required value={newSt.name} onChange={(e) => setNewSt({ ...newSt, name: e.target.value })} placeholder="Name" className="px-3 py-2 rounded-lg bg-[#F7F8FA] border border-[#E5E9F0] text-xs" />
          <input required value={newSt.locationLabel} onChange={(e) => setNewSt({ ...newSt, locationLabel: e.target.value })} placeholder="Location" className="px-3 py-2 rounded-lg bg-[#F7F8FA] border border-[#E5E9F0] text-xs" />
          <button type="submit" className="sm:col-span-3 py-2.5 rounded-lg bg-[#4263EB] text-white text-xs font-semibold cursor-pointer inline-flex items-center justify-center gap-1">
            <Plus className="w-3.5 h-3.5" /> Add Station
          </button>
        </form>
        <div className="space-y-2">
          {stations.map((s) => (
            <div key={s.id} className="p-3 rounded-lg bg-[#F7F8FA] border border-[#E5E9F0] flex justify-between text-xs">
              <span><strong className="font-mono text-[#4263EB]">{s.code}</strong> — {s.name}</span>
              <span className="text-[#687386]">{s.location_label}</span>
            </div>
          ))}
        </div>
      </div>

      <div className="saas-card p-5 space-y-4">
        <h3 className="text-sm font-semibold text-[#172033]">Volunteers &amp; Staff Accounts</h3>
        <form onSubmit={addStaff} className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          <input required value={newUser.username} onChange={(e) => setNewUser({ ...newUser, username: e.target.value })} placeholder="Username" className="px-3 py-2 rounded-lg bg-[#F7F8FA] border border-[#E5E9F0] text-xs" />
          <input required value={newUser.displayName} onChange={(e) => setNewUser({ ...newUser, displayName: e.target.value })} placeholder="Display Name" className="px-3 py-2 rounded-lg bg-[#F7F8FA] border border-[#E5E9F0] text-xs" />
          <input required type="password" value={newUser.password} onChange={(e) => setNewUser({ ...newUser, password: e.target.value })} placeholder="Password" className="px-3 py-2 rounded-lg bg-[#F7F8FA] border border-[#E5E9F0] text-xs" />
          <select value={newUser.assignedStationId} onChange={(e) => setNewUser({ ...newUser, assignedStationId: e.target.value })} className="px-3 py-2 rounded-lg bg-[#F7F8FA] border border-[#E5E9F0] text-xs">
            <option value="">Assign Station...</option>
            {stations.map((s) => (
              <option key={s.id} value={s.id}>{s.code}</option>
            ))}
          </select>
          <button type="submit" className="sm:col-span-2 py-2.5 rounded-lg bg-[#4263EB] text-white text-xs font-semibold cursor-pointer">
            Create Staff / Volunteer
          </button>
        </form>
        <div className="space-y-2 max-h-64 overflow-y-auto">
          {staff.map((u) => (
            <div key={u.id} className="p-3 rounded-lg bg-[#F7F8FA] border border-[#E5E9F0] flex flex-wrap items-center justify-between gap-2 text-xs">
              <div>
                <div className="font-semibold text-[#172033]">{u.display_name}</div>
                <div className="text-[11px] text-[#687386]">{u.username} &bull; {u.role}</div>
              </div>
              {u.role === 'STATION_VOLUNTEER' && (
                <select
                  value={u.assigned_station_id || ''}
                  onChange={(e) => void updateStaffStation(u.id, e.target.value)}
                  className="px-2.5 py-1.5 rounded-lg bg-white border border-[#E5E9F0] text-xs"
                >
                  <option value="">Unassigned</option>
                  {stations.map((s) => (
                    <option key={s.id} value={s.id}>{s.code}</option>
                  ))}
                </select>
              )}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

/* ==================== SETTINGS, SCORING & TECH WARZ ==================== */
export function SettingsAndScoringPanel({
  teams,
  onRefreshGlobal,
}: {
  teams: Array<{ id: string; teamCode: string; name: string }>;
  onRefreshGlobal: () => Promise<void>;
}) {
  const { pushToast } = useToast();
  const [settings, setSettings] = useState<Record<string, any> | null>(null);
  const [eventName, setEventName] = useState('');
  const [techWarzStandings, setTechWarzStandings] = useState<Array<{ teamId: string; teamName: string; totalScore: number }>>([]);
  const [twForm, setTwForm] = useState({ teamId: '', stage: 'SPEED_KILL', score: 80, judgeName: 'Faculty Jury' });

  const load = useCallback(async () => {
    try {
      const [sRes, twRes] = await Promise.all([
        apiRequest<{ event: { name: string }; settings: Record<string, any> }>('/api/admin/settings', { authKind: 'staff' }),
        apiRequest<{ standings: typeof techWarzStandings }>('/api/admin/tech-warz', { authKind: 'staff' }),
      ]);
      setSettings(sRes.settings);
      setEventName(sRes.event.name);
      setTechWarzStandings(twRes.standings);
      if (teams[0] && !twForm.teamId) {
        setTwForm((p) => ({ ...p, teamId: teams[0].id }));
      }
    } catch {}
  }, [teams, twForm.teamId]);

  useEffect(() => {
    void load();
  }, [load]);

  async function saveSettings() {
    if (!settings) return;
    try {
      await apiRequest('/api/admin/settings', {
        method: 'PUT',
        authKind: 'staff',
        body: { eventName, ...settings, reason: 'Updated settings & scoring rules' },
      });
      pushToast('success', 'Settings saved and leaderboard scores recalculated.');
      await Promise.all([load(), onRefreshGlobal()]);
    } catch (err) {
      pushToast('error', err instanceof ApiError ? err.message : 'Save failed');
    }
  }

  async function recordTwScore(e: React.FormEvent) {
    e.preventDefault();
    await apiRequest('/api/admin/tech-warz/score', { method: 'POST', authKind: 'staff', body: twForm });
    pushToast('success', 'Tech Warz stage score recorded.');
    await load();
  }

  if (!settings) return <div className="text-sm text-[#687386]">Loading settings...</div>;

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <div className="saas-card p-5 space-y-4">
          <h3 className="text-sm font-semibold text-[#17364C]">Event Branding, Venue, Schedule &amp; Checkpoint 2</h3>
          <div className="space-y-3 text-xs">
            <div>
              <label className="text-[#5A6E7E] block mb-1 font-medium">Event Name</label>
              <input value={eventName} onChange={(e) => setEventName(e.target.value)} className="w-full px-3 py-2 rounded-lg bg-[#FFFDF8] border border-[#D7C9AA]" />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="text-[#5A6E7E] block mb-1 font-medium">Venue (Editable)</label>
                <input
                  value={settings.branding?.venue || ''}
                  onChange={(e) => setSettings({ ...settings, branding: { ...settings.branding, venue: e.target.value } })}
                  placeholder="Seminar Hall A-001"
                  className="w-full px-3 py-2 rounded-lg bg-[#FFFDF8] border border-[#D7C9AA]"
                />
              </div>
              <div>
                <label className="text-[#5A6E7E] block mb-1 font-medium">Schedule Summary</label>
                <input
                  value={settings.branding?.scheduleSummary || ''}
                  onChange={(e) => setSettings({ ...settings, branding: { ...settings.branding, scheduleSummary: e.target.value } })}
                  placeholder="9:30 AM – 2:00 PM"
                  className="w-full px-3 py-2 rounded-lg bg-[#FFFDF8] border border-[#D7C9AA]"
                />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="text-[#5A6E7E] block mb-1 font-medium">Total Clock (min)</label>
                <input
                  type="number"
                  value={settings.timers.totalDurationMinutes}
                  onChange={(e) => setSettings({ ...settings, timers: { ...settings.timers, totalDurationMinutes: Number(e.target.value) } })}
                  className="w-full px-3 py-2 rounded-lg bg-[#FFFDF8] border border-[#D7C9AA]"
                />
              </div>
              <div>
                <label className="text-[#5A6E7E] block mb-1 font-medium">Checkpoint 1 Cutoff (min)</label>
                <input
                  type="number"
                  value={settings.timers.checkpointDeadlineMinutes}
                  onChange={(e) => setSettings({ ...settings, timers: { ...settings.timers, checkpointDeadlineMinutes: Number(e.target.value) } })}
                  className="w-full px-3 py-2 rounded-lg bg-[#FFFDF8] border border-[#D7C9AA]"
                />
              </div>
              <div>
                <label className="text-[#5A6E7E] block mb-1 font-medium">CP1 Elimination Count</label>
                <input
                  type="number"
                  value={settings.gameplay.eliminationCount}
                  onChange={(e) => setSettings({ ...settings, gameplay: { ...settings.gameplay, eliminationCount: Number(e.target.value) } })}
                  className="w-full px-3 py-2 rounded-lg bg-[#FFFDF8] border border-[#D7C9AA]"
                />
              </div>
              <div>
                <label className="text-[#5A6E7E] block mb-1 font-medium">Winner Policy</label>
                <select
                  value={settings.gameplay.winnerPolicyMode || 'HOST_CONFIRMED_VERBAL'}
                  onChange={(e) => setSettings({ ...settings, gameplay: { ...settings.gameplay, winnerPolicyMode: e.target.value } })}
                  className="w-full px-3 py-2 rounded-lg bg-[#FFFDF8] border border-[#D7C9AA]"
                >
                  <option value="HOST_CONFIRMED_VERBAL">Host Confirms Verbal BINGO</option>
                  <option value="DIGITAL_FIRST_VALID">Instant First Valid Submission</option>
                </select>
              </div>
            </div>

            <div className="flex flex-wrap gap-4 pt-1">
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={settings.gameplay.allowEliminationOverride}
                  onChange={(e) => setSettings({ ...settings, gameplay: { ...settings.gameplay, allowEliminationOverride: e.target.checked } })}
                />
                <span>Allow &le;5 teams override</span>
              </label>
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={settings.gameplay.allowFragmentRotation}
                  onChange={(e) => setSettings({ ...settings, gameplay: { ...settings.gameplay, allowFragmentRotation: e.target.checked } })}
                />
                <span>Enable Fragment Rotation</span>
              </label>
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={settings.leaderboardVisible}
                  onChange={(e) => setSettings({ ...settings, leaderboardVisible: e.target.checked })}
                />
                <span>Public Leaderboard Visible</span>
              </label>
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={settings.techWarzEnabled}
                  onChange={(e) => setSettings({ ...settings, techWarzEnabled: e.target.checked })}
                />
                <span>Enable Tech Warz Finale</span>
              </label>
            </div>

            {settings.gameplay.checkpoint2 && (
              <div className="rounded-xl bg-[#FFF9EE] border border-[#D9AE39]/45 p-3.5 space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-[#17364C]">Checkpoint 2 Policy (5-Team Elimination)</span>
                  <label className="inline-flex items-center gap-1.5 cursor-pointer font-semibold">
                    <input
                      type="checkbox"
                      checked={settings.gameplay.checkpoint2.enabled}
                      onChange={(e) =>
                        setSettings({
                          ...settings,
                          gameplay: {
                            ...settings.gameplay,
                            checkpoint2: { ...settings.gameplay.checkpoint2, enabled: e.target.checked },
                          },
                        })
                      }
                    />
                    Enabled
                  </label>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <select
                    value={settings.gameplay.checkpoint2.triggerMode}
                    onChange={(e) =>
                      setSettings({
                        ...settings,
                        gameplay: {
                          ...settings.gameplay,
                          checkpoint2: { ...settings.gameplay.checkpoint2, triggerMode: e.target.value },
                        },
                      })
                    }
                    className="px-2.5 py-1.5 rounded-lg bg-white border border-[#D7C9AA]"
                  >
                    <option value="ON_25_COMPLETE">Wait at 25/25</option>
                    <option value="ADMIN_CUTOFF">Admin Cutoff</option>
                  </select>
                  <select
                    value={settings.gameplay.checkpoint2.rankingRule}
                    onChange={(e) =>
                      setSettings({
                        ...settings,
                        gameplay: {
                          ...settings.gameplay,
                          checkpoint2: { ...settings.gameplay.checkpoint2, rankingRule: e.target.value },
                        },
                      })
                    }
                    className="px-2.5 py-1.5 rounded-lg bg-white border border-[#D7C9AA]"
                  >
                    <option value="ELAPSED_TIME_25">Time to Reach 25/25</option>
                    <option value="TASKS_THEN_TIME">Tasks Done Then Time</option>
                    <option value="POINTS">Points</option>
                  </select>
                  <input
                    type="number"
                    min={0}
                    value={settings.gameplay.checkpoint2.eliminationCount}
                    onChange={(e) =>
                      setSettings({
                        ...settings,
                        gameplay: {
                          ...settings.gameplay,
                          checkpoint2: { ...settings.gameplay.checkpoint2, eliminationCount: Number(e.target.value) },
                        },
                      })
                    }
                    placeholder="Eliminate 5"
                    className="px-2.5 py-1.5 rounded-lg bg-white border border-[#D7C9AA]"
                  />
                </div>
                <label className="inline-flex items-center gap-2 cursor-pointer font-bold text-[#8F6510]">
                  <input
                    type="checkbox"
                    checked={settings.gameplay.checkpoint2.approvedByOrganizer}
                    onChange={(e) =>
                      setSettings({
                        ...settings,
                        gameplay: {
                          ...settings.gameplay,
                          checkpoint2: { ...settings.gameplay.checkpoint2, approvedByOrganizer: e.target.checked },
                        },
                      })
                    }
                  />
                  <span>Organizer Approved Checkpoint 2 Rule</span>
                </label>
              </div>
            )}
          </div>
        </div>

        <div className="saas-card p-5 space-y-4">
          <h3 className="text-sm font-semibold text-[#172033]">Scoring Engine &amp; Penalty Policy</h3>
          <div className="space-y-3 text-xs">
            <div>
              <label className="text-[#687386] block mb-1 font-medium">Active Ranking Mode</label>
              <select
                value={settings.scoringMode}
                onChange={(e) => setSettings({ ...settings, scoringMode: e.target.value })}
                className="w-full px-3 py-2 rounded-lg bg-[#F7F8FA] border border-[#E5E9F0] font-semibold text-[#172033]"
              >
                <option value="OFFICIAL_SRS">Official SRS Mode (Time Checkpoint + First Valid Puzzle)</option>
                <option value="POINTS_BASED">Points-Based Mode (Formula Standings Authoritative)</option>
              </select>
            </div>

            <div className="grid grid-cols-2 gap-3">
              {[
                ['unlockQuestionPoints', 'Unlock Question Pts'],
                ['unlockCompleteBonus', 'Round 1 Bonus'],
                ['technicalTaskPoints', 'Technical Task Pts'],
                ['funTaskPoints', 'Physical Task Pts'],
                ['checkpointFinishBonus', 'Checkpoint Bonus'],
                ['winnerBonus', 'Winner Bonus'],
              ].map(([key, label]) => (
                <div key={key}>
                  <label className="text-[#687386] block mb-1 font-medium">{label}</label>
                  <input
                    type="number"
                    value={settings.scoringRules[key]}
                    onChange={(e) =>
                      setSettings({
                        ...settings,
                        scoringRules: { ...settings.scoringRules, [key]: Number(e.target.value) },
                      })
                    }
                    className="w-full px-3 py-2 rounded-lg bg-[#F7F8FA] border border-[#E5E9F0] tabular-nums"
                  />
                </div>
              ))}
            </div>

            {settings.gameplay?.penalties && (
              <div className="rounded-xl bg-[#FFF6DB]/65 border border-[#D9AE39]/55 p-3.5 space-y-3">
                <div className="font-bold text-[#17364C]">
                  Anti-Cheating &amp; Point Deduction Policy (Pre-Start Configuration)
                </div>
                <div className="grid grid-cols-2 gap-2.5">
                  <div>
                    <label className="text-[#5A6E7E] block mb-1 font-medium">Tab-Switch Penalty (pts)</label>
                    <input
                      type="number"
                      min={0}
                      value={settings.gameplay.penalties.tabSwitchPenaltyPoints}
                      onChange={(e) =>
                        setSettings({
                          ...settings,
                          gameplay: {
                            ...settings.gameplay,
                            penalties: {
                              ...settings.gameplay.penalties,
                              tabSwitchPenaltyPoints: Math.max(0, Number(e.target.value)),
                            },
                          },
                        })
                      }
                      className="w-full px-3 py-1.5 rounded-lg bg-white border border-[#D7C9AA] tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="text-[#5A6E7E] block mb-1 font-medium">Wrong Retry Penalty (pts)</label>
                    <input
                      type="number"
                      min={0}
                      value={settings.gameplay.penalties.questionRetryPenaltyPoints}
                      onChange={(e) =>
                        setSettings({
                          ...settings,
                          gameplay: {
                            ...settings.gameplay,
                            penalties: {
                              ...settings.gameplay.penalties,
                              questionRetryPenaltyPoints: Math.max(0, Number(e.target.value)),
                            },
                          },
                        })
                      }
                      className="w-full px-3 py-1.5 rounded-lg bg-white border border-[#D7C9AA] tabular-nums"
                    />
                  </div>
                </div>
                <div className="text-[11px] text-[#5A6E7E]">
                  Tab Warning Elimination Threshold: <strong>3 Warnings (Fixed Strict Rule)</strong>. First wrong question attempt has 0 penalty; subsequent wrong retries deduct points.
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {[
                    ['tabMonitoringEnabled', 'Enable Tab-Switch Monitoring'],
                    ['applyRetryPenaltyInRound1', 'Apply Retry Penalty in Round 1'],
                    ['applyRetryPenaltyInRound2', 'Apply Retry Penalty in Round 2'],
                    ['allowNegativeScore', 'Allow Negative Team Score'],
                    ['penaltiesAffectPublicPoints', 'Penalties Affect Public Points'],
                    ['publicShowWarningCount', 'Show Warning Count on Leaderboard'],
                  ].map(([pkey, plabel]) => (
                    <label key={pkey} className="inline-flex items-center gap-2 cursor-pointer text-[#17364C]">
                      <input
                        type="checkbox"
                        checked={Boolean(settings.gameplay.penalties[pkey])}
                        onChange={(e) =>
                          setSettings({
                            ...settings,
                            gameplay: {
                              ...settings.gameplay,
                              penalties: {
                                ...settings.gameplay.penalties,
                                [pkey]: e.target.checked,
                              },
                            },
                          })
                        }
                      />
                      <span>{plabel}</span>
                    </label>
                  ))}
                </div>
                <label className="inline-flex items-center gap-2 cursor-pointer font-bold text-[#004B59] pt-1">
                  <input
                    type="checkbox"
                    checked={Boolean(settings.gameplay.penalties.penaltyPolicyConfirmed)}
                    onChange={(e) =>
                      setSettings({
                        ...settings,
                        gameplay: {
                          ...settings.gameplay,
                          penalties: {
                            ...settings.gameplay.penalties,
                            penaltyPolicyConfirmed: e.target.checked,
                          },
                        },
                      })
                    }
                  />
                  <span>Organizer Confirms Penalty Rules Before Event Starts</span>
                </label>
              </div>
            )}
          </div>

          <button
            onClick={() => void saveSettings()}
            className="w-full py-2.5 rounded-lg bg-[#4263EB] hover:bg-[#3651C9] text-white text-xs font-semibold cursor-pointer inline-flex items-center justify-center gap-1.5"
          >
            <Save className="w-4 h-4" /> Save Settings &amp; Recalculate Scores
          </button>
        </div>
      </div>

      {settings.techWarzEnabled && (
        <div className="saas-card p-5 space-y-4">
          <div className="flex items-center gap-2 text-sm font-semibold text-[#172033]">
            <Trophy className="w-4 h-4 text-[#D99124]" /> Optional Tech Warz Finale
          </div>
          <form onSubmit={recordTwScore} className="grid grid-cols-1 sm:grid-cols-5 gap-2 text-xs">
            <select value={twForm.teamId} onChange={(e) => setTwForm({ ...twForm, teamId: e.target.value })} className="px-3 py-2 rounded-lg bg-[#F7F8FA] border border-[#E5E9F0]">
              {teams.map((t) => (
                <option key={t.id} value={t.id}>{t.name}</option>
              ))}
            </select>
            <select value={twForm.stage} onChange={(e) => setTwForm({ ...twForm, stage: e.target.value })} className="px-3 py-2 rounded-lg bg-[#F7F8FA] border border-[#E5E9F0]">
              <option value="SPEED_KILL">Speed Kill</option>
              <option value="DEBUG_OR_DIE">Debug or Die</option>
              <option value="REVEAL_DEFENSE">Reveal Defense</option>
              <option value="JUDGES">Judges Evaluation</option>
            </select>
            <input type="number" value={twForm.score} onChange={(e) => setTwForm({ ...twForm, score: Number(e.target.value) })} className="px-3 py-2 rounded-lg bg-[#F7F8FA] border border-[#E5E9F0]" />
            <input value={twForm.judgeName} onChange={(e) => setTwForm({ ...twForm, judgeName: e.target.value })} placeholder="Judge Name" className="px-3 py-2 rounded-lg bg-[#F7F8FA] border border-[#E5E9F0]" />
            <button type="submit" className="py-2 rounded-lg bg-[#4263EB] text-white font-semibold cursor-pointer">
              Record Score
            </button>
          </form>

          {techWarzStandings.length > 0 && (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
              {techWarzStandings.map((s, idx) => (
                <div key={s.teamId} className="p-3 rounded-lg bg-[#F7F8FA] border border-[#E5E9F0] flex justify-between">
                  <span className="font-medium">#{idx + 1} {s.teamName}</span>
                  <span className="font-bold text-[#4263EB] tabular-nums">{s.totalScore} pts</span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/* ==================== ACTIVITY LOGS & CSV EXPORTS ==================== */
export function ActivityAndExportsPanel() {
  const [activity, setActivity] = useState<Array<Record<string, unknown>>>([]);
  const [audit, setAudit] = useState<Array<Record<string, unknown>>>([]);
  const [view, setView] = useState<'activity' | 'audit'>('activity');

  useEffect(() => {
    Promise.all([
      apiRequest<{ activity: Array<Record<string, unknown>> }>('/api/admin/activity', { authKind: 'staff' }),
      apiRequest<{ audit: Array<Record<string, unknown>> }>('/api/admin/audit', { authKind: 'staff' }),
    ])
      .then(([a, au]) => {
        setActivity(a.activity);
        setAudit(au.audit);
      })
      .catch(() => {});
  }, []);

  async function downloadCsv(type: string) {
    const reqInit = prepareApiFetch(`/api/admin/export/${type}`, { authKind: 'staff' });
    const res = await fetch(reqInit.url, { headers: reqInit.headers });
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `fullhouse-${type}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="space-y-5">
      <div className="saas-card p-5 space-y-3">
        <div className="text-sm font-semibold text-[#172033]">Export Event Reports (CSV)</div>
        <div className="flex flex-wrap gap-2">
          {[
            ['teams', 'Team Results'],
            ['completions', 'Task Completions'],
            ['checkpoints', 'Checkpoint Rankings'],
            ['approvals', 'Volunteer Approvals'],
            ['scores', 'Point Ledger'],
            ['feedback', 'Feedback'],
            ['audit', 'Audit Logs'],
          ].map(([key, label]) => (
            <button
              key={key}
              onClick={() => void downloadCsv(key)}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-white border border-[#E5E9F0] hover:border-[#4263EB] text-xs font-medium text-[#172033] cursor-pointer"
            >
              <Download className="w-3.5 h-3.5 text-[#4263EB]" /> {label}
            </button>
          ))}
        </div>
      </div>

      <div className="saas-card p-5 space-y-4">
        <div className="flex gap-2">
          <button
            onClick={() => setView('activity')}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer ${
              view === 'activity' ? 'bg-[#4263EB] text-white' : 'bg-[#F7F8FA] text-[#687386] border border-[#E5E9F0]'
            }`}
          >
            Event Activity ({activity.length})
          </button>
          <button
            onClick={() => setView('audit')}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer ${
              view === 'audit' ? 'bg-[#172033] text-white' : 'bg-[#F7F8FA] text-[#687386] border border-[#E5E9F0]'
            }`}
          >
            Audit Trail ({audit.length})
          </button>
        </div>

        <div className="space-y-2 max-h-[460px] overflow-y-auto text-xs">
          {view === 'activity'
            ? activity.map((a) => (
                <div key={String(a.id)} className="p-3 rounded-lg bg-[#F7F8FA] border border-[#E5E9F0] flex flex-col sm:flex-row sm:justify-between gap-1">
                  <div>
                    <span className="font-mono font-semibold text-[#4263EB]">{String(a.event_type)}</span>{' '}
                    <span className="text-[#172033]">{String(a.summary)}</span>
                  </div>
                  <span className="text-[#687386] tabular-nums shrink-0">{formatLocalDateTime(String(a.created_at))}</span>
                </div>
              ))
            : audit.map((au) => (
                <div key={String(au.id)} className="p-3 rounded-lg bg-[#F7F8FA] border border-[#E5E9F0] flex flex-col sm:flex-row sm:justify-between gap-1">
                  <div>
                    <span className="font-mono font-semibold text-[#172033]">{String(au.action)}</span>{' '}
                    <span className="text-[#687386]">by {String(au.actor_name)} ({String(au.actor_role)})</span>
                    {Boolean(au.reason) && <div className="text-[#172033] mt-0.5">Reason: {String(au.reason)}</div>}
                  </div>
                  <span className="text-[#687386] tabular-nums shrink-0">{formatLocalDateTime(String(au.created_at))}</span>
                </div>
              ))}
        </div>
      </div>
    </div>
  );
}
