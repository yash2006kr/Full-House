import { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, ShieldCheck, Undo2, Wrench } from 'lucide-react';
import { apiRequest, ApiError } from '../../lib/api';
import { formatLocalDateTime } from '../../lib/time';
import { ConfirmDialog } from '../ui/ConfirmDialog';
import { StatusBadge } from '../ui/StatusBadge';
import { useToast } from '../ui/ToastProvider';

interface TeamSummary {
  id: string;
  teamCode: string;
  name: string;
  state: string;
  qualificationStatus: string;
  tasksCompletedCount: number;
  points: number;
  online: boolean;
}

interface TeamProfileDetail {
  team: {
    id: string;
    teamCode: string;
    name: string;
    state: string;
    qualificationStatus: string;
    checkpointReachedAt: string | null;
    points: number;
  };
  sessions: Array<{ id: string; device_info: string; ip_address: string; revoked: number; last_seen_at: string }>;
  allTasksAdmin: Array<{
    id: string;
    code: string;
    category: string;
    title: string;
    completed_at: string | null;
  }>;
  snapshots: Array<{ id: string; label: string; created_at: string }>;
  interventions: Array<{
    id: string;
    action: string;
    actor_name: string;
    reason: string | null;
    created_at: string;
    rollback_data: string | null;
    rolled_back_at: string | null;
  }>;
}

export function AdminRecoveryPanel({
  teams,
  onRefreshGlobal,
}: {
  teams: TeamSummary[];
  onRefreshGlobal: () => Promise<void>;
}) {
  const { pushToast } = useToast();
  const [selectedTeamId, setSelectedTeamId] = useState<string>(teams[0]?.id || '');
  const [detail, setDetail] = useState<TeamProfileDetail | null>(null);
  const [selectedTaskId, setSelectedTaskId] = useState<string>('');
  const [transferTargetTeamId, setTransferTargetTeamId] = useState<string>('');
  const [targetState, setTargetState] = useState<string>('BINGO_OPEN');
  const [timeMinutes, setTimeMinutes] = useState<number>(5);
  const [pointDelta, setPointDelta] = useState<number>(10);
  const [reason, setReason] = useState<string>('');
  const [destructiveDialog, setDestructiveDialog] = useState<{
    title: string;
    description: string;
    confirmLabel: string;
    variant: 'danger' | 'warning';
    requireMatch?: string;
    onRun: () => Promise<void>;
  } | null>(null);

  const loadDetail = useCallback(async (teamId: string) => {
    if (!teamId) return;
    try {
      const res = await apiRequest<TeamProfileDetail>(`/api/admin/teams/${teamId}`, { authKind: 'staff' });
      setDetail(res);
      if (res.allTasksAdmin.length > 0) {
        setSelectedTaskId((prev) => prev || res.allTasksAdmin[0].id);
      }
    } catch {}
  }, []);

  useEffect(() => {
    if (!selectedTeamId && teams.length > 0) {
      setSelectedTeamId(teams[0].id);
    }
  }, [teams, selectedTeamId]);

  useEffect(() => {
    if (selectedTeamId) void loadDetail(selectedTeamId);
  }, [selectedTeamId, loadDetail]);

  async function runAction(url: string, body: Record<string, unknown>, label: string) {
    try {
      await apiRequest(url, { method: 'POST', authKind: 'staff', body });
      pushToast('success', `${label} applied and logged in audit trail.`);
      await Promise.all([loadDetail(selectedTeamId), onRefreshGlobal()]);
    } catch (err) {
      pushToast('error', err instanceof ApiError ? err.message : 'Recovery operation failed.');
    }
  }

  return (
    <div className="space-y-5">
      {/* Selector Header */}
      <div className="saas-card p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <h2 className="text-lg font-bold text-[#172033]">Team Recovery &amp; Intervention</h2>
          <p className="text-xs text-[#687386] mt-0.5">
            Repair a single team&apos;s session, task, round, timer, or puzzle state without interrupting other teams.
          </p>
        </div>

        <div className="w-full lg:w-72">
          <label className="block text-[11px] font-medium text-[#687386] mb-1">Target Team</label>
          <select
            value={selectedTeamId}
            onChange={(e) => setSelectedTeamId(e.target.value)}
            className="w-full px-3 py-2.5 rounded-lg bg-[#F7F8FA] border border-[#E5E9F0] text-xs font-semibold text-[#172033]"
          >
            {teams.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name} ({t.teamCode}) — {t.state}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Audit Reason Bar */}
      <div className="saas-card p-4 flex flex-col sm:flex-row sm:items-center gap-3">
        <label className="text-xs font-semibold text-[#172033] shrink-0">Audit Reason</label>
        <input
          type="text"
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          placeholder="Describe why this correction is being made (required for task/round/score interventions)..."
          className="flex-1 w-full px-3.5 py-2 rounded-lg bg-[#F7F8FA] border border-[#E5E9F0] text-sm text-[#172033] focus:bg-white focus:border-[#4263EB] focus:outline-none"
        />
      </div>

      {detail && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          {/* SAFE OPERATIONS COLUMN */}
          <div className="space-y-5">
            <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[#15966B]">
              <ShieldCheck className="w-4 h-4" /> Safe &amp; Targeted Operations (Levels 1–3)
            </div>

            {/* Level 1: Sessions & Sync */}
            <div className="saas-card p-5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-semibold text-[#172033]">Level 1 — Connection &amp; Sessions</h3>
                  <p className="text-xs text-[#687386]">Push fresh state or revoke stale devices.</p>
                </div>
                <button
                  onClick={() => void runAction(`/api/admin/recovery/${detail.team.id}/force-sync`, {}, 'Live state sync')}
                  className="px-3 py-2 rounded-lg bg-[#4263EB] hover:bg-[#3651C9] text-white text-xs font-semibold cursor-pointer"
                >
                  Force Resync
                </button>
              </div>

              <div className="space-y-2 max-h-40 overflow-y-auto">
                {detail.sessions.map((s) => (
                  <div
                    key={s.id}
                    className="p-2.5 rounded-lg bg-[#F7F8FA] border border-[#E5E9F0] flex items-center justify-between gap-2 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="text-[#172033] font-medium truncate">{s.device_info}</div>
                      <div className="text-[11px] text-[#687386]">Last seen: {formatLocalDateTime(s.last_seen_at)}</div>
                    </div>
                    {s.revoked ? (
                      <StatusBadge value="REVOKED" tone="error" />
                    ) : (
                      <button
                        onClick={() =>
                          void runAction(
                            `/api/admin/recovery/${detail.team.id}/session-revoke`,
                            { sessionId: s.id, reason: reason || 'Stale session cleanup' },
                            'Session revoked'
                          )
                        }
                        className="px-2.5 py-1 rounded-md border border-[#E5E9F0] bg-white text-[#D94B55] hover:bg-[#FEF2F2] text-xs font-medium cursor-pointer shrink-0"
                      >
                        Revoke
                      </button>
                    )}
                  </div>
                ))}
              </div>

              <button
                onClick={() =>
                  void runAction(
                    `/api/admin/recovery/${detail.team.id}/session-revoke`,
                    { revokeAll: true, reason: reason || 'Force clean re-login' },
                    'All sessions revoked'
                  )
                }
                className="w-full py-2 rounded-lg border border-[#E5E9F0] bg-white text-xs font-medium text-[#687386] hover:text-[#D94B55] hover:bg-[#FEF2F2] cursor-pointer"
              >
                Revoke All Active Sessions
              </button>
            </div>

            {/* Level 2: Task Repair */}
            <div className="saas-card p-5 space-y-3">
              <div>
                <h3 className="text-sm font-semibold text-[#172033]">Level 2 — Task &amp; Verification Repair</h3>
                <p className="text-xs text-[#687386]">Unlock, reset attempts, mark complete, or transfer wrong-team verification.</p>
              </div>

              <select
                value={selectedTaskId}
                onChange={(e) => setSelectedTaskId(e.target.value)}
                className="w-full px-3 py-2 rounded-lg bg-[#F7F8FA] border border-[#E5E9F0] text-xs font-medium text-[#172033]"
              >
                {detail.allTasksAdmin.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.code} — {t.title} {t.completed_at ? '(Completed)' : '(Pending/Locked)'}
                  </option>
                ))}
              </select>

              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                <button
                  onClick={() =>
                    void runAction(`/api/admin/recovery/${detail.team.id}/task-unlock`, { taskId: selectedTaskId, reason }, 'Task unlocked')
                  }
                  className="py-2 px-3 rounded-lg bg-white border border-[#E5E9F0] hover:border-[#4263EB] text-xs font-medium text-[#172033] cursor-pointer"
                >
                  Unlock Task
                </button>
                <button
                  onClick={() =>
                    void runAction(`/api/admin/recovery/${detail.team.id}/task-relock`, { taskId: selectedTaskId, reason }, 'Task re-locked')
                  }
                  className="py-2 px-3 rounded-lg bg-white border border-[#E5E9F0] hover:bg-[#F7F8FA] text-xs font-medium text-[#687386] cursor-pointer"
                >
                  Re-lock Task
                </button>
                <button
                  onClick={() =>
                    void runAction(
                      `/api/admin/recovery/${detail.team.id}/task-reset-attempts`,
                      { taskId: selectedTaskId, reason },
                      'Retry counter reset'
                    )
                  }
                  className="py-2 px-3 rounded-lg bg-white border border-[#E5E9F0] hover:bg-[#F7F8FA] text-xs font-medium text-[#172033] cursor-pointer"
                >
                  Reset Retries
                </button>
                <button
                  onClick={() =>
                    void runAction(
                      `/api/admin/recovery/${detail.team.id}/task-complete`,
                      { taskId: selectedTaskId, reason },
                      'Task marked complete'
                    )
                  }
                  className="py-2 px-3 rounded-lg bg-[#15966B] text-white text-xs font-semibold hover:opacity-95 cursor-pointer"
                >
                  Mark Complete
                </button>
                <button
                  onClick={() =>
                    setDestructiveDialog({
                      title: 'Revoke Task Completion?',
                      description: 'This unmarks the task and revokes any unlocked fragment associated with it (auto-saves snapshot).',
                      confirmLabel: 'Revoke Completion',
                      variant: 'warning',
                      onRun: async () => {
                        setDestructiveDialog(null);
                        await runAction(
                          `/api/admin/recovery/${detail.team.id}/task-revoke`,
                          { taskId: selectedTaskId, reason },
                          'Completion revoked'
                        );
                      },
                    })
                  }
                  className="py-2 px-3 rounded-lg bg-white border border-[#D94B55]/40 text-[#D94B55] hover:bg-[#FEF2F2] text-xs font-semibold cursor-pointer"
                >
                  Revoke Done
                </button>
              </div>

              <div className="pt-2 border-t border-[#E5E9F0] flex flex-col sm:flex-row gap-2">
                <select
                  value={transferTargetTeamId}
                  onChange={(e) => setTransferTargetTeamId(e.target.value)}
                  className="flex-1 px-2.5 py-2 rounded-lg bg-[#F7F8FA] border border-[#E5E9F0] text-xs text-[#172033]"
                >
                  <option value="">Transfer wrong-team approval to...</option>
                  {teams
                    .filter((x) => x.id !== detail.team.id)
                    .map((x) => (
                      <option key={x.id} value={x.id}>
                        {x.name} ({x.teamCode})
                      </option>
                    ))}
                </select>
                <button
                  disabled={!transferTargetTeamId}
                  onClick={() =>
                    void runAction(
                      `/api/admin/recovery/${detail.team.id}/volunteer-transfer`,
                      { taskId: selectedTaskId, targetTeamId: transferTargetTeamId, reason },
                      'Approval transferred'
                    )
                  }
                  className="px-4 py-2 rounded-lg bg-[#4263EB] text-white text-xs font-semibold disabled:opacity-40 cursor-pointer"
                >
                  Transfer
                </button>
              </div>
            </div>

            {/* Level 3: Time & Qualification */}
            <div className="saas-card p-5 space-y-3">
              <h3 className="text-sm font-semibold text-[#172033]">Level 3 — State, Reinstatement &amp; Time</h3>
              <div className="flex flex-col sm:flex-row gap-2">
                <select
                  value={targetState}
                  onChange={(e) => setTargetState(e.target.value)}
                  className="flex-1 px-3 py-2 rounded-lg bg-[#F7F8FA] border border-[#E5E9F0] text-xs font-medium text-[#172033]"
                >
                  {[
                    'REGISTERED',
                    'UNLOCK_ACTIVE',
                    'BINGO_SEQUENTIAL',
                    'CHECKPOINT_WAIT',
                    'BINGO_OPEN',
                    'REVEAL_ACTIVE',
                    'FINISHED',
                    'ELIMINATED',
                    'EXPIRED',
                  ].map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </select>
                <button
                  onClick={() =>
                    void runAction(
                      `/api/admin/recovery/${detail.team.id}/round-transition`,
                      { targetState, reason },
                      `Transitioned to ${targetState}`
                    )
                  }
                  className="px-4 py-2 rounded-lg bg-[#4263EB] text-white text-xs font-semibold cursor-pointer"
                >
                  Apply State
                </button>
              </div>

              <div className="flex flex-wrap gap-2">
                <button
                  onClick={() =>
                    void runAction(`/api/admin/recovery/${detail.team.id}/reinstate`, { reason }, 'Team reinstated')
                  }
                  className="px-3 py-2 rounded-lg bg-[#ECFDF5] border border-[#15966B]/30 text-[#15966B] text-xs font-semibold cursor-pointer"
                >
                  Reinstate Eliminated Team
                </button>
                <button
                  onClick={() =>
                    void runAction(`/api/admin/recovery/${detail.team.id}/fragments-repair`, { reason: reason || 'Repair inventory' }, 'Fragments repaired')
                  }
                  className="px-3 py-2 rounded-lg bg-white border border-[#E5E9F0] text-xs font-medium text-[#172033] cursor-pointer"
                >
                  Repair Fragment Inventory
                </button>
              </div>

              <div className="flex items-center gap-2 pt-2 border-t border-[#E5E9F0]">
                <input
                  type="number"
                  value={timeMinutes}
                  onChange={(e) => setTimeMinutes(Number(e.target.value))}
                  className="w-20 px-3 py-2 rounded-lg bg-[#F7F8FA] border border-[#E5E9F0] text-xs tabular-nums"
                />
                <span className="text-xs text-[#687386]">minutes</span>
                <button
                  onClick={() =>
                    void runAction(
                      `/api/admin/recovery/${detail.team.id}/time-extend`,
                      { additionalMinutes: timeMinutes, reason },
                      `Added ${timeMinutes}m extension`
                    )
                  }
                  className="ml-auto px-3.5 py-2 rounded-lg bg-[#4263EB] text-white text-xs font-semibold cursor-pointer"
                >
                  Extend Clock
                </button>
              </div>
            </div>
          </div>

          {/* HIGH-IMPACT & SNAPSHOT COLUMN */}
          <div className="space-y-5">
            <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[#D94B55]">
              <AlertTriangle className="w-4 h-4" /> High-Impact &amp; Destructive Actions (Levels 4–5)
            </div>

            {/* Snapshots & Points */}
            <div className="saas-card p-5 space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold text-[#172033]">Level 4 — Snapshots &amp; Points Ledger</h3>
                <button
                  onClick={() =>
                    void runAction(
                      `/api/admin/recovery/${detail.team.id}/snapshot-create`,
                      { label: reason || 'Manual Checkpoint Snapshot' },
                      'Snapshot saved'
                    )
                  }
                  className="px-3 py-1.5 rounded-lg bg-[#EEF2FF] text-[#4263EB] text-xs font-semibold cursor-pointer"
                >
                  Save Snapshot
                </button>
              </div>

              {detail.snapshots.length === 0 ? (
                <div className="text-xs text-[#687386] bg-[#F7F8FA] p-3 rounded-lg">
                  No snapshots yet. Snapshots are created automatically before destructive interventions.
                </div>
              ) : (
                <div className="space-y-2 max-h-36 overflow-y-auto">
                  {detail.snapshots.map((sn) => (
                    <div key={sn.id} className="p-2.5 rounded-lg bg-[#F7F8FA] border border-[#E5E9F0] flex items-center justify-between gap-2 text-xs">
                      <span className="text-[#172033] font-medium truncate">{sn.label}</span>
                      <button
                        onClick={() =>
                          setDestructiveDialog({
                            title: 'Restore Team Snapshot?',
                            description: `Restores ${detail.team.name} back to "${sn.label}". An automatic backup of current state is saved first.`,
                            confirmLabel: 'Restore Snapshot',
                            variant: 'warning',
                            onRun: async () => {
                              setDestructiveDialog(null);
                              await runAction(
                                `/api/admin/recovery/${detail.team.id}/snapshot-restore`,
                                { snapshotId: sn.id, reason },
                                'Snapshot restored'
                              );
                            },
                          })
                        }
                        className="px-2.5 py-1 rounded-md bg-white border border-[#E5E9F0] text-[#4263EB] font-semibold cursor-pointer shrink-0"
                      >
                        Restore
                      </button>
                    </div>
                  ))}
                </div>
              )}

              <div className="pt-2 border-t border-[#E5E9F0] flex items-center gap-2">
                <input
                  type="number"
                  value={pointDelta}
                  onChange={(e) => setPointDelta(Number(e.target.value))}
                  className="w-24 px-3 py-2 rounded-lg bg-[#F7F8FA] border border-[#E5E9F0] text-xs tabular-nums"
                />
                <button
                  onClick={() =>
                    void runAction(
                      '/api/admin/scoring/adjust',
                      { teamId: detail.team.id, delta: pointDelta, reason },
                      'Point ledger adjusted'
                    )
                  }
                  className="px-4 py-2 rounded-lg bg-[#172033] text-white text-xs font-semibold cursor-pointer"
                >
                  Adjust Points
                </button>
              </div>
            </div>

            {/* Destructive Round Restarts & Full Reset */}
            <div className="saas-card p-5 border-[#D94B55]/30 bg-[#FEF2F2]/40 space-y-4">
              <div>
                <h3 className="text-sm font-semibold text-[#D94B55]">Level 5 — Round Restarts &amp; Single-Team Reset</h3>
                <p className="text-xs text-[#687386] mt-0.5">
                  Every destructive reset captures a recoverable snapshot beforehand and never affects other teams.
                </p>
              </div>

              <div className="flex flex-wrap gap-2">
                {([1, 2, 3] as const).map((r) => (
                  <button
                    key={r}
                    onClick={() =>
                      setDestructiveDialog({
                        title: `Restart Round ${r} for ${detail.team.name}?`,
                        description: `Clears Round ${r} progress for this team only while keeping other rounds intact.`,
                        confirmLabel: `Restart Round ${r}`,
                        variant: 'warning',
                        onRun: async () => {
                          setDestructiveDialog(null);
                          await runAction(
                            `/api/admin/recovery/${detail.team.id}/round-restart`,
                            { round: r, reason },
                            `Round ${r} restarted`
                          );
                        },
                      })
                    }
                    className="px-3 py-2 rounded-lg bg-white border border-[#E5E9F0] text-xs font-semibold text-[#172033] hover:border-[#D99124] cursor-pointer"
                  >
                    Restart Round {r}
                  </button>
                ))}
                <button
                  onClick={() =>
                    setDestructiveDialog({
                      title: 'Clear Team Puzzle Board?',
                      description: 'Returns all placed fragments on this team’s 4×4 board back to their tray.',
                      confirmLabel: 'Clear Board',
                      variant: 'warning',
                      onRun: async () => {
                        setDestructiveDialog(null);
                        await runAction(
                          `/api/admin/recovery/${detail.team.id}/puzzle-clear`,
                          { reason: reason || 'Clear board' },
                          'Puzzle board cleared'
                        );
                      },
                    })
                  }
                  className="px-3 py-2 rounded-lg bg-white border border-[#E5E9F0] text-xs font-semibold text-[#172033] cursor-pointer"
                >
                  Clear Puzzle Board
                </button>
              </div>

              <button
                onClick={() =>
                  setDestructiveDialog({
                    title: `Full Reset for ${detail.team.name}?`,
                    description:
                      'Resets all rounds, tasks, fragments, and puzzle placements for this single team back to the beginning. A recoverable snapshot is automatically saved first.',
                    confirmLabel: 'Reset Single Team',
                    variant: 'danger',
                    requireMatch: detail.team.teamCode,
                    onRun: async () => {
                      setDestructiveDialog(null);
                      await runAction(
                        `/api/admin/recovery/${detail.team.id}/full-reset`,
                        { confirmTeamCode: detail.team.teamCode, reason },
                        'Single-team reset complete'
                      );
                    },
                  })
                }
                className="w-full py-2.5 rounded-lg bg-[#D94B55] hover:bg-[#c23c46] text-white text-xs font-semibold cursor-pointer"
              >
                Full Single-Team Reset
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Intervention Audit History */}
      {detail && (
        <div className="saas-card p-5 space-y-3">
          <div className="flex items-center gap-2 text-sm font-semibold text-[#172033]">
            <Wrench className="w-4 h-4 text-[#4263EB]" /> Intervention History &amp; Rollback
          </div>
          {detail.interventions.length === 0 ? (
            <div className="text-xs text-[#687386] py-3">No administrative interventions recorded for this team.</div>
          ) : (
            <div className="space-y-2 max-h-60 overflow-y-auto">
              {detail.interventions.map((iv) => (
                <div
                  key={iv.id}
                  className="p-3 rounded-lg bg-[#F7F8FA] border border-[#E5E9F0] flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                >
                  <div>
                    <div className="font-semibold text-[#172033]">
                      {iv.action} <span className="font-normal text-[#687386]">by {iv.actor_name}</span>
                    </div>
                    <div className="text-[11px] text-[#687386]">
                      {iv.reason || 'No reason specified'} &bull; {formatLocalDateTime(iv.created_at)}
                    </div>
                  </div>
                  {iv.rolled_back_at ? (
                    <StatusBadge value="ROLLED BACK" tone="warning" />
                  ) : iv.rollback_data ? (
                    <button
                      onClick={() =>
                        void runAction(`/api/admin/recovery/audit/${iv.id}/rollback`, {}, 'Intervention rolled back')
                      }
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-white border border-[#E5E9F0] text-[#4263EB] font-semibold cursor-pointer self-start sm:self-auto"
                    >
                      <Undo2 className="w-3.5 h-3.5" /> Rollback
                    </button>
                  ) : null}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      <ConfirmDialog
        open={Boolean(destructiveDialog)}
        title={destructiveDialog?.title || ''}
        description={destructiveDialog?.description || ''}
        confirmLabel={destructiveDialog?.confirmLabel || 'Confirm'}
        variant={destructiveDialog?.variant || 'warning'}
        requireTextMatch={destructiveDialog?.requireMatch}
        onConfirm={() => destructiveDialog?.onRun()}
        onCancel={() => setDestructiveDialog(null)}
      />
    </div>
  );
}
