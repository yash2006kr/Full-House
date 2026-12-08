import { useEffect, useMemo, useRef, useState } from 'react';
import QRCode from 'qrcode';
import {
  CheckCircle2,
  Clock,
  Cpu,
  ExternalLink,
  Flag,
  Lock,
  Maximize2,
  Puzzle,
  QrCode,
  RefreshCw,
  Send,
  Sparkles,
  UserCheck,
  X,
} from 'lucide-react';
import type { GridTaskItem, TeamFullState } from '../../types';
import { ApiError, apiRequest, newIdempotencyKey } from '../../lib/api';
import { formatDurationMs, formatLocalTime } from '../../lib/time';
import { normalizeBranding } from '../../lib/normalize';
import { useToast } from '../ui/ToastProvider';
import { FragmentImage } from '../FragmentImage';

interface GeneratedQrState {
  taskId: string;
  taskCode: string;
  taskTitle: string;
  qrToken: string;
  qrSvg: string;
  expiresAtMs: number;
  station: { code: string; name: string; location: string } | null;
}

export function Round2Bingo({
  state,
  onRefresh,
  onEnterReveal,
}: {
  state: TeamFullState;
  onRefresh: () => Promise<void>;
  onEnterReveal?: () => void;
}) {
  const { pushToast } = useToast();
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null);
  const [answerInput, setAnswerInput] = useState('');
  const [busy, setBusy] = useState(false);

  // Physical QR modal state
  const [qrState, setQrState] = useState<GeneratedQrState | null>(null);
  const [qrBusy, setQrBusy] = useState(false);
  const [enlargeQr, setEnlargeQr] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());

  // 3D Flip-card fragment reveal modal state
  const [revealedFragment, setRevealedFragment] = useState<{ opaqueId: string; taskCode?: string | null; isFinal?: boolean } | null>(null);
  const [cardFlipped, setCardFlipped] = useState(false);
  const initialFragments = Array.isArray(state.round3?.fragments) ? state.round3.fragments : [];
  const prevFragIdsRef = useRef<Set<string>>(new Set(initialFragments.map((f) => f.opaqueId)));

  const tasks = Array.isArray(state.round2?.tasks) ? state.round2.tasks : [];
  const selectedTask = useMemo(() => tasks.find((t) => t.id === selectedTaskId) || null, [tasks, selectedTaskId]);

  const isRunning = state.event.status === 'RUNNING';
  const isWaitingCp = state.team.state === 'CHECKPOINT_WAIT' || state.team.state === 'CHECKPOINT_2_WAIT';
  const all25Complete = state.team.completedTasksCount >= 25;

  // Detect newly unlocked fragments (including from volunteer QR scan over WebSocket!)
  useEffect(() => {
    const prev = prevFragIdsRef.current;
    const current = Array.isArray(state.round3?.fragments) ? state.round3.fragments : [];
    if (current.length > prev.size) {
      const newlyAdded = current.find((f) => !prev.has(f.opaqueId)) || current[current.length - 1];
      if (newlyAdded) {
        triggerFragmentFlipModal(newlyAdded.opaqueId, newlyAdded.taskCode, newlyAdded.isFinalSealed);
        setQrState(null); // dismiss QR modal if volunteer just scanned it!
        setEnlargeQr(false);
      }
    }
    prevFragIdsRef.current = new Set(current.map((f) => f.opaqueId));
  }, [state.round3.fragments]);

  // Countdown tick for active QR modal
  useEffect(() => {
    if (!qrState) return;
    const id = window.setInterval(() => setNowMs(Date.now()), 500);
    return () => clearInterval(id);
  }, [qrState]);

  function triggerFragmentFlipModal(opaqueId: string, taskCode?: string | null, isFinal?: boolean) {
    setCardFlipped(false);
    setRevealedFragment({ opaqueId, taskCode, isFinal });
    window.setTimeout(() => setCardFlipped(true), 120);
  }

  function openTask(task: GridTaskItem) {
    setSelectedTaskId(task.id);
    setAnswerInput('');
    setQrState(null);
    setEnlargeQr(false);
  }

  async function handleRequestQr(task: GridTaskItem) {
    setQrBusy(true);
    try {
      const res = await apiRequest<{
        qrToken: string;
        expiresAt: string;
        ttlSeconds: number;
        taskCode: string;
        taskTitle: string;
        station: { code: string; name: string; location: string } | null;
      }>(`/api/tasks/${task.id}/qr-token`, {
        method: 'POST',
        authKind: 'team',
      });

      const qrSvg = await QRCode.toString(res.qrToken, {
        type: 'svg',
        errorCorrectionLevel: 'Q',
        margin: 4,
        color: { dark: '#000000', light: '#FFFFFF' },
      });

      setNowMs(Date.now());
      setQrState({
        taskId: task.id,
        taskCode: res.taskCode,
        taskTitle: res.taskTitle,
        qrToken: res.qrToken,
        qrSvg,
        expiresAtMs: new Date(res.expiresAt).getTime(),
        station: res.station,
      });
    } catch (err) {
      pushToast('error', err instanceof ApiError ? err.message : 'Unable to generate verification QR');
    } finally {
      setQrBusy(false);
    }
  }

  async function handleSubmitTask(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedTask) return;
    if (!answerInput.trim()) {
      pushToast('error', 'Select or enter an answer first.');
      return;
    }
    setBusy(true);
    try {
      const res = await apiRequest<{
        correct: boolean;
        attemptsUsed?: number;
        maxRetries?: number;
        isRetryPenalty?: boolean;
        penaltyApplied?: number;
        newScore?: number;
        message?: string;
        sideEffects?: { releasedFragmentOpaqueId?: string | null };
      }>(`/api/tasks/${selectedTask.id}/answer`, {
        method: 'POST',
        authKind: 'team',
        body: { answer: answerInput.trim(), idempotencyKey: newIdempotencyKey() },
      });
      pushToast(
        res.correct ? 'success' : 'error',
        res.correct
          ? `Task ${selectedTask.code} completed!${res.sideEffects?.releasedFragmentOpaqueId ? ' Poster fragment unlocked!' : ''}`
          : res.message ||
              (res.isRetryPenalty && res.penaltyApplied
                ? `Incorrect answer for ${selectedTask.code} — -${res.penaltyApplied} pt retry penalty (Score: ${res.newScore ?? ''}).`
                : `Incorrect answer for ${selectedTask.code}. Attempts used: ${res.attemptsUsed ?? ''}/${res.maxRetries ?? ''}`)
      );
      setAnswerInput('');
      if (res.correct) {
        if (res.sideEffects?.releasedFragmentOpaqueId) {
          triggerFragmentFlipModal(res.sideEffects.releasedFragmentOpaqueId, selectedTask.code, false);
        }
        setSelectedTaskId(null);
      }
      await onRefresh();
    } catch (err) {
      pushToast('error', err instanceof ApiError ? err.message : 'Task submission failed');
    } finally {
      setBusy(false);
    }
  }

  const checkpointRankDisplay = state.team.checkpointRank ?? state.team.provisionalRank;
  const qrRemainingMs = qrState ? Math.max(0, qrState.expiresAtMs - nowMs) : 0;

  return (
    <div className="space-y-4 sm:space-y-5">
      {/* 25/25 Celebration Banner */}
      {all25Complete && (
        <div className="rounded-2xl border-2 border-[#D9AE39] bg-gradient-to-r from-[#004B59] via-[#003A48] to-[#004B59] p-5 text-[#FFF4DF] shadow-lg">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="space-y-1">
              <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-[#D9AE39] text-[#002D38] text-[11px] font-extrabold uppercase tracking-wider">
                <Sparkles className="w-3.5 h-3.5" /> 25 / 25 Grid Milestone
              </div>
              <h3 className="text-base sm:text-lg font-extrabold text-white">
                ALL 25 BOXES COMPLETE! THE FINAL PIECE HAS BEEN UNLOCKED.
              </h3>
              <p className="text-xs sm:text-sm text-[#FFF4DF]/80">
                All 16 mystery poster fragments are now in your collection.
              </p>
            </div>
            {state.round3.unlocked && onEnterReveal && (
              <button
                type="button"
                onClick={onEnterReveal}
                className="px-5 py-3 rounded-xl bg-[#D9AE39] hover:bg-[#e8be4c] text-[#002D38] text-sm font-extrabold uppercase tracking-wider cursor-pointer shrink-0 transition-colors"
              >
                Open Round 3 Reveal
              </button>
            )}
          </div>
        </div>
      )}

      {/* Stage Banner: Sequential / Checkpoint 1 / Checkpoint 2 / Open Grid */}
      <div className="fh-card p-4 sm:p-5 bg-white">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[11px] font-bold uppercase tracking-[0.14em] text-[#004B59]">
                Round 2 — BINGO MAYHEM (5×5 Grid)
              </span>
              {state.team.state === 'BINGO_SEQUENTIAL' && (
                <span className="px-2.5 py-0.5 rounded-full bg-[#FFF6DB] border border-[#D9AE39]/50 text-[#8F6510] text-[11px] font-bold">
                  Phase 1: Sequential 10 Technical
                </span>
              )}
              {state.team.state === 'BINGO_OPEN' && (
                <span className="px-2.5 py-0.5 rounded-full bg-[#E8F5EF] border border-[#2E6F5E]/30 text-[#1D5B4B] text-[11px] font-bold">
                  Phase 2: All Remaining 15 Tasks Open
                </span>
              )}
            </div>
            <h2 className="text-base sm:text-lg font-bold text-[#17364C]">
              {state.team.state === 'BINGO_SEQUENTIAL'
                ? 'Complete T01 to T10 in order to reach Checkpoint 1'
                : state.team.state === 'CHECKPOINT_WAIT'
                  ? 'Checkpoint 1 reached — waiting for organizer qualification decision'
                  : state.team.state === 'CHECKPOINT_2_WAIT'
                    ? 'Checkpoint 2 reached — waiting for Round 3 clearance'
                    : 'Complete the remaining tasks & collect all 16 mystery poster pieces'}
            </h2>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <div className="px-3 py-2 rounded-xl bg-[#FFF9EE] border border-[#E8DCC0] text-center">
              <div className="text-[10px] font-bold uppercase text-[#5A6E7E]">Completed</div>
              <div className="font-mono text-base font-extrabold text-[#004B59] tabular-nums">
                {state.team.completedTasksCount}/25
              </div>
            </div>
            <div className="px-3 py-2 rounded-xl bg-[#FFF9EE] border border-[#E8DCC0] text-center">
              <div className="text-[10px] font-bold uppercase text-[#5A6E7E]">Fragments</div>
              <div className="font-mono text-base font-extrabold text-[#8F6510] tabular-nums">
                {state.team.fragmentsCount}/16
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Checkpoint 1 Waiting Room Card */}
      {state.team.state === 'CHECKPOINT_WAIT' && (
        <div className="rounded-2xl border-2 border-[#D9AE39] bg-[#FFF9EE] p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-xl bg-[#FFF6DB] border border-[#D9AE39]/50 text-[#8F6510] flex items-center justify-center shrink-0">
              <Flag className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base font-bold text-[#17364C]">
                Checkpoint 1 Reached!
              </h3>
              <p className="text-xs sm:text-sm text-[#4E6272] mt-0.5 leading-relaxed">
                All 10 sequential technical tasks are complete. The remaining 15 grid boxes unlock automatically as soon as the organizer finalizes Checkpoint 1.
              </p>
            </div>
          </div>
          <div className="px-4 py-2.5 rounded-xl bg-white border border-[#D9AE39]/40 text-center shrink-0">
            <div className="text-[10px] font-bold uppercase text-[#5A6E7E]">Provisional Rank</div>
            <div className="font-mono text-xl font-extrabold text-[#004B59]">
              #{checkpointRankDisplay ?? '—'}
            </div>
          </div>
        </div>
      )}

      {/* Checkpoint 1 Qualified Celebration Banner */}
      {state.team.state === 'BINGO_OPEN' && state.team.qualificationStatus === 'QUALIFIED' && !all25Complete && (
        <div
          data-testid="checkpoint1-qualified-banner"
          className="rounded-2xl border-2 border-[#2E6F5E] bg-[#E8F5EF] p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
        >
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-xl bg-white border border-[#2E6F5E]/40 text-[#1D5B4B] flex items-center justify-center shrink-0">
              <CheckCircle2 className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base font-extrabold text-[#1D5B4B]">
                Checkpoint 1 Qualified — Phase 2 Open!
              </h3>
              <p className="text-xs sm:text-sm text-[#24594B] mt-0.5 leading-relaxed">
                Your team cleared Checkpoint 1. All remaining 15 technical &amp; volunteer-verified station tasks on the 5×5 board are now unlocked!
              </p>
            </div>
          </div>
          {checkpointRankDisplay !== null && (
            <div className="px-4 py-2 rounded-xl bg-white border border-[#2E6F5E]/35 text-center shrink-0">
              <div className="text-[10px] font-bold uppercase text-[#4E6272]">CP1 Rank</div>
              <div className="font-mono text-lg font-extrabold text-[#1D5B4B]">#{checkpointRankDisplay}</div>
            </div>
          )}
        </div>
      )}

      {/* Checkpoint 2 Waiting Room Card */}
      {state.team.state === 'CHECKPOINT_2_WAIT' && (
        <div className="rounded-2xl border-2 border-[#D9AE39] bg-[#FFF9EE] p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-xl bg-[#FFF6DB] border border-[#D9AE39]/50 text-[#8F6510] flex items-center justify-center shrink-0">
              <Flag className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base font-bold text-[#17364C]">
                Checkpoint 2 — Waiting Room
              </h3>
              <p className="text-xs sm:text-sm text-[#4E6272] mt-0.5 leading-relaxed">
                You completed all 25 tasks! Round 3 Poster Reconstruction will unlock automatically as soon as the organizer finalizes Checkpoint 2.
              </p>
            </div>
          </div>
          <div className="px-4 py-2.5 rounded-xl bg-white border border-[#D9AE39]/40 text-center shrink-0">
            <div className="text-[10px] font-bold uppercase text-[#5A6E7E]">Checkpoint 2 Rank</div>
            <div className="font-mono text-xl font-extrabold text-[#004B59]">
              #{state.team.checkpoint2Rank ?? state.team.provisionalCp2Rank ?? '—'}
            </div>
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 sm:gap-5 items-start">
        {/* 5×5 BINGO GRID */}
        <div className="xl:col-span-8 fh-card p-2.5 sm:p-5 bg-white">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
            <span className="text-xs font-bold uppercase tracking-wider text-[#17364C]">
              5×5 Competition Grid
            </span>
            <div className="flex flex-wrap items-center gap-2.5 sm:gap-3 text-[11px] font-medium text-[#4E6272]">
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-sm bg-[#004B59]" /> Available
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-sm bg-[#D9AE39]" /> QR / Verification
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-sm bg-[#2E6F5E]" /> Completed
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-sm bg-[#E5DEC9]" /> Locked
              </span>
            </div>
          </div>

          <div className="grid grid-cols-5 gap-1 sm:gap-2.5">
            {tasks.map((task) => {
              const isCompleted = task.status === 'COMPLETED';
              const isPendingVol = task.status === 'PENDING_VERIFICATION';
              const isAvailable = task.status === 'AVAILABLE';
              const isLocked = task.status === 'LOCKED';
              const isFun = task.category === 'FUN';

              let cardClasses = 'bg-[#F5F0E3] border-[#E3DCCB] text-[#8E9CA8]';
              if (isCompleted) {
                cardClasses = 'bg-[#E8F5EF] border-[#2E6F5E]/40 text-[#1D5B4B] hover:border-[#2E6F5E]';
              } else if (isPendingVol) {
                cardClasses = 'bg-[#FFF6DB] border-[#D9AE39] text-[#7D570B] hover:bg-[#FFF0C2] shadow-xs';
              } else if (isAvailable) {
                cardClasses = 'bg-white border-2 border-[#004B59] text-[#17364C] hover:bg-[#FFF9EE] shadow-sm';
              }

              return (
                <button
                  key={task.id}
                  type="button"
                  onClick={() => openTask(task)}
                  className={`relative rounded-lg sm:rounded-xl border p-1.5 sm:p-3 text-left transition-all cursor-pointer flex flex-col justify-between min-h-[66px] sm:min-h-[96px] min-w-0 overflow-hidden ${cardClasses}`}
                  aria-label={`Task ${task.code}: ${task.title}, status ${task.status}`}
                >
                  <div className="flex items-center justify-between gap-0.5 sm:gap-1 min-w-0">
                    <span className="font-mono text-[9px] sm:text-xs font-extrabold truncate">{task.code}</span>
                    {isCompleted ? (
                      <CheckCircle2 className="w-3 h-3 sm:w-4 sm:h-4 text-[#2E6F5E] shrink-0" />
                    ) : isPendingVol ? (
                      <QrCode className="w-3 h-3 sm:w-4 sm:h-4 text-[#B88B1E] shrink-0" />
                    ) : isLocked ? (
                      <Lock className="w-2.5 h-2.5 sm:w-3.5 sm:h-3.5 text-[#9AA8B5] shrink-0" />
                    ) : isFun ? (
                      <Sparkles className="w-3 h-3 sm:w-3.5 sm:h-3.5 text-[#D9AE39] shrink-0" />
                    ) : (
                      <Cpu className="w-3 h-3 sm:w-3.5 sm:h-3.5 text-[#004B59] shrink-0" />
                    )}
                  </div>

                  <div className="mt-0.5 sm:mt-1 min-w-0">
                    <div className="text-[9px] sm:text-xs font-semibold leading-tight line-clamp-2 break-words">
                      {isLocked ? (task.sequentialOrder ? `#${task.sequentialOrder}` : 'Locked') : task.title}
                    </div>
                  </div>

                  <div className="mt-0.5 sm:mt-1 flex items-center justify-between gap-0.5 text-[8px] sm:text-[9px] font-bold uppercase tracking-tight">
                    <span className="truncate">
                      {isCompleted
                        ? 'Done'
                        : isPendingVol
                          ? 'QR'
                          : isAvailable
                            ? task.inProgress
                              ? 'Prog'
                              : 'Open'
                            : 'Lock'}
                    </span>
                    {task.hasFragment && (
                      <Puzzle
                        className={`w-2.5 h-2.5 sm:w-3 sm:h-3 shrink-0 ${
                          task.fragmentState === 'UNLOCKED'
                            ? 'text-[#2E6F5E]'
                            : task.fragmentState === 'SEALED'
                              ? 'text-[#B88B1E]'
                              : 'text-[#9AA8B5]'
                        }`}
                      />
                    )}
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* Collected Fragments Strip */}
        <div className="xl:col-span-4 fh-card p-4 sm:p-5 bg-white space-y-3">
          <div className="flex items-center justify-between border-b border-[#EFE7D6] pb-3">
            <div>
              <h3 className="text-sm font-bold text-[#17364C]">Poster Fragments</h3>
              <p className="text-xs text-[#5A6E7E]">Tap any piece to inspect with 3D reveal</p>
            </div>
            <span className="font-mono text-xs font-extrabold px-2.5 py-1 rounded-lg bg-[#FFF6DB] border border-[#D9AE39]/45 text-[#8F6510]">
              {state.team.fragmentsCount} / 16
            </span>
          </div>

          <div className="grid grid-cols-4 gap-2">
            {Array.from({ length: 16 }).map((_, idx) => {
              const frag = state.round3.fragments[idx];
              if (!frag) {
                return (
                  <div
                    key={idx}
                    className="aspect-square rounded-lg border border-dashed border-[#D8CEB6] bg-[#FFFDF8] flex items-center justify-center text-[10px] font-mono text-[#9BA8B4]"
                  >
                    #{idx + 1}
                  </div>
                );
              }
              return (
                <button
                  key={frag.opaqueId}
                  type="button"
                  onClick={() => triggerFragmentFlipModal(frag.opaqueId, frag.taskCode, frag.isFinalSealed)}
                  className="aspect-square rounded-lg border-2 border-[#D9AE39]/60 overflow-hidden bg-white hover:scale-105 transition-transform cursor-pointer relative shadow-xs"
                  title={`Inspect fragment unlocked by ${frag.taskCode || 'grid'}`}
                >
                  <FragmentImage opaqueId={frag.opaqueId} className="w-full h-full object-cover" />
                </button>
              );
            })}
          </div>

          <div className="rounded-xl bg-[#FFF9EE] border border-[#E8DCC0] p-3 text-xs text-[#4E6272] leading-relaxed">
            15 fragments unlock directly from tasks. The 16th final sealed piece unlocks automatically upon reaching{' '}
            <strong className="text-[#004B59]">25/25</strong> completed tasks!
          </div>
        </div>
      </div>

      {/* Task Detail Modal */}
      {selectedTask && (
        <div className="fixed inset-0 z-50 bg-[#002D38]/60 backdrop-blur-[2px] flex items-end sm:items-center justify-center p-0 sm:p-4">
          <div
            role="dialog"
            aria-modal="true"
            className="bg-white w-full sm:max-w-lg rounded-t-2xl sm:rounded-2xl border border-[#D9AE39]/45 shadow-2xl p-4 sm:p-6 space-y-4 max-h-[90dvh] overflow-y-auto"
          >
            <div className="flex items-start justify-between gap-3 border-b border-[#EFE7D6] pb-3">
              <div>
                <div className="flex items-center gap-2">
                  <span className="font-mono text-xs font-extrabold px-2.5 py-0.5 rounded-md bg-[#004B59] text-[#FFF4DF]">
                    {selectedTask.code}
                  </span>
                  <span className="text-xs font-bold uppercase tracking-wider text-[#8F6510]">
                    {selectedTask.category}
                  </span>
                  {selectedTask.validationType === 'PHYSICAL' && (
                    <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-[#FFF6DB] border border-[#D9AE39]/45 text-[#8F6510]">
                      Volunteer QR Required
                    </span>
                  )}
                </div>
                <h3 className="text-lg font-bold text-[#17364C] mt-1.5">{selectedTask.title}</h3>
              </div>
              <button
                type="button"
                onClick={() => {
                  setSelectedTaskId(null);
                  setQrState(null);
                }}
                className="text-[#5A6E7E] hover:text-[#17364C] p-1 cursor-pointer"
                aria-label="Close task details"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {selectedTask.status === 'LOCKED' ? (
              <div className="rounded-xl bg-[#FFF9EE] border border-[#E8DCC0] p-4 flex items-center gap-3 text-sm text-[#4E6272]">
                <Lock className="w-5 h-5 text-[#8F6510] shrink-0" />
                <span>
                  {selectedTask.sequentialOrder
                    ? `This task is Sequential #${selectedTask.sequentialOrder}. Complete earlier sequential tasks first.`
                    : isWaitingCp
                      ? 'Currently paused at Checkpoint waiting room until organizer releases next stage.'
                      : 'Complete Checkpoint 1 (all 10 sequential technical tasks) to unlock open grid boxes.'}
                </span>
              </div>
            ) : (
              <>
                {selectedTask.prompt && (
                  <p className="text-base sm:text-sm text-[#344B5E] leading-relaxed whitespace-pre-wrap break-words">{selectedTask.prompt}</p>
                )}

                {selectedTask.codeSnippet && (
                  <pre className="max-w-full p-3.5 rounded-xl bg-[#002D38] text-[#FFF4DF] text-xs font-mono overflow-x-auto border border-[#004B59]">
                    {selectedTask.codeSnippet}
                  </pre>
                )}

                {selectedTask.imageUrl && (
                  <a
                    href={selectedTask.imageUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#004B59] underline"
                  >
                    <ExternalLink className="w-3.5 h-3.5" /> Open Task Reference
                  </a>
                )}

                {selectedTask.station && (
                  <div className="rounded-xl bg-[#FFF9EE] border border-[#E8DCC0] px-3.5 py-2.5 text-xs text-[#344B5E] flex items-center gap-2">
                    <UserCheck className="w-4 h-4 text-[#004B59] shrink-0" />
                    <span>
                      Station: <strong className="text-[#17364C]">{selectedTask.station.name}</strong> ({selectedTask.station.location})
                    </span>
                  </div>
                )}

                {selectedTask.status === 'COMPLETED' ? (
                  <div className="rounded-xl bg-[#E8F5EF] border border-[#2E6F5E]/35 p-4 flex items-center gap-3 text-sm text-[#1D5B4B] font-semibold">
                    <CheckCircle2 className="w-5 h-5 shrink-0" />
                    <div>
                      Completed at {formatLocalTime(selectedTask.completedAt, normalizeBranding(state.event?.branding).timezone)}
                      {selectedTask.fragmentOpaqueId && ' — Poster fragment unlocked!'}
                    </div>
                  </div>
                ) : selectedTask.validationType === 'PHYSICAL' ? (
                  <div className="space-y-4">
                    <div className="rounded-xl bg-[#FFF9EE] border border-[#D9AE39]/45 p-4 space-y-3">
                      <p className="text-xs text-[#4E6272] leading-relaxed">
                        Complete this physical/fun challenge at the assigned station, then click{' '}
                        <strong className="text-[#17364C]">Request Verification QR</strong> and let a station volunteer scan your screen.
                      </p>

                      {!qrState || qrState.taskId !== selectedTask.id ? (
                        <button
                          type="button"
                          disabled={!isRunning || qrBusy}
                          onClick={() => handleRequestQr(selectedTask)}
                          className="w-full py-3 rounded-xl bg-[#004B59] hover:bg-[#003A48] text-[#FFF4DF] text-sm font-bold inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-45 transition-colors"
                        >
                          <QrCode className="w-4 h-4 text-[#D9AE39]" />
                          {qrBusy ? 'Generating Secure QR...' : 'Request Verification QR'}
                        </button>
                      ) : (
                        <div className="bg-white rounded-2xl border-2 border-[#004B59] p-4 sm:p-5 flex flex-col items-center text-center space-y-3">
                          <div className="text-xs sm:text-sm font-extrabold text-[#003A48]">
                            Show this QR code to the volunteer.
                          </div>
                          <div
                            data-testid="participant-qr-svg"
                            aria-label={`Verification QR for ${qrState.taskCode}`}
                            className="w-[min(300px,74vw)] aspect-square bg-white rounded-xl border border-[#E8DCC0] p-2 mx-auto [&>svg]:w-full [&>svg]:h-full [&>svg]:block"
                            dangerouslySetInnerHTML={{ __html: qrState.qrSvg }}
                          />
                          <div className="flex items-center gap-2 text-xs font-mono font-bold">
                            <Clock className={`w-3.5 h-3.5 ${qrRemainingMs > 0 ? 'text-[#2E6F5E]' : 'text-[#B4232C]'}`} />
                            {qrRemainingMs > 0 ? (
                              <span className="text-[#004B59]">Expires in {formatDurationMs(qrRemainingMs)}</span>
                            ) : (
                              <span className="text-[#B4232C]">QR Expired — generate a fresh code</span>
                            )}
                          </div>
                          <p className="text-[11px] text-[#5A6E7E]">
                            Single-use verification QR bound to <strong>{state.team.name}</strong> &bull; Task{' '}
                            <strong>{qrState.taskCode}</strong>.
                          </p>
                          <div className="flex flex-wrap items-center justify-center gap-2 w-full">
                            <button
                              type="button"
                              onClick={() => setEnlargeQr(true)}
                              className="px-4 py-2.5 rounded-xl bg-[#004B59] hover:bg-[#003A48] text-[#FFF4DF] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                            >
                              <Maximize2 className="w-3.5 h-3.5 text-[#D9AE39]" /> Enlarge QR
                            </button>
                            <button
                              type="button"
                              onClick={() => handleRequestQr(selectedTask)}
                              disabled={!isRunning || qrBusy}
                              className="px-4 py-2.5 rounded-xl bg-[#FFF4DF] hover:bg-[#f6e5c3] border border-[#D9AE39]/50 text-[#003A48] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                            >
                              <RefreshCw className={`w-3.5 h-3.5 ${qrBusy ? 'animate-spin' : ''}`} />
                              {qrRemainingMs <= 0 ? 'Generate New QR' : 'Refresh QR Code'}
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                ) : (
                  <form onSubmit={handleSubmitTask} className="space-y-3">
                    {selectedTask.validationType === 'MCQ' && selectedTask.options.length > 0 ? (
                      <div className="space-y-2">
                        {selectedTask.options.map((opt) => (
                          <label
                            key={opt}
                            className={`flex items-center gap-3 p-3 rounded-xl border cursor-pointer transition-colors ${
                              answerInput === opt
                                ? 'bg-[#FFF9EE] border-[#004B59] text-[#17364C] font-semibold'
                                : 'bg-white border-[#E3DCCB] hover:border-[#D9AE39] text-[#344B5E]'
                            }`}
                          >
                            <input
                              type="radio"
                              name="task_mcq"
                              value={opt}
                              checked={answerInput === opt}
                              onChange={(e) => setAnswerInput(e.target.value)}
                              className="accent-[#004B59]"
                            />
                            <span className="text-sm">{opt}</span>
                          </label>
                        ))}
                      </div>
                    ) : (
                      <input
                        type="text"
                        value={answerInput}
                        onChange={(e) => setAnswerInput(e.target.value)}
                        placeholder={selectedTask.validationType === 'NUMERIC' ? 'Enter numeric answer...' : 'Enter exact answer...'}
                        disabled={!isRunning || busy || selectedTask.attemptsUsed >= selectedTask.maxRetries}
                        className="w-full px-4 py-3 rounded-xl bg-[#FFFDF8] border border-[#D7C9AA] text-base sm:text-sm text-[#17364C] focus:border-[#004B59] focus:bg-white focus:outline-none"
                      />
                    )}

                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 pt-1">
                      <span className="text-xs text-[#5A6E7E] font-medium">
                        Attempts: {selectedTask.attemptsUsed}/{selectedTask.maxRetries}
                      </span>
                      <button
                        type="submit"
                        disabled={!isRunning || busy || !answerInput.trim() || selectedTask.attemptsUsed >= selectedTask.maxRetries}
                        className="w-full sm:w-auto px-5 py-3 sm:py-2.5 rounded-xl bg-[#004B59] hover:bg-[#003A48] text-[#FFF4DF] text-sm font-bold inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-45 transition-colors"
                      >
                        <Send className="w-4 h-4" />
                        {busy ? 'Submitting...' : 'Submit Answer'}
                      </button>
                    </div>
                  </form>
                )}
              </>
            )}
          </div>
        </div>
      )}

      {/* Enlarged Distraction-Free White QR Modal for Easy Scanning */}
      {enlargeQr && qrState && (
        <div
          data-testid="enlarged-qr-modal"
          className="fixed inset-0 z-[70] bg-white flex flex-col items-center justify-center p-4 sm:p-6 text-center space-y-4 overflow-y-auto"
        >
          <div className="max-w-md w-full space-y-3">
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-[#004B59] text-[#FFF4DF] text-xs font-extrabold uppercase tracking-wider">
              {qrState.taskCode} &bull; {state.team.name}
            </div>
            <h3 className="text-lg font-extrabold text-[#17364C]">{qrState.taskTitle}</h3>
            {qrState.station && (
              <p className="text-xs font-semibold text-[#5A6E7E]">
                Station: {qrState.station.name} ({qrState.station.location})
              </p>
            )}
            <p className="text-sm font-bold text-[#003A48]">Show this QR code to the volunteer.</p>
            <div
              className="w-[min(360px,88vw)] aspect-square bg-white rounded-2xl border-2 border-[#17364C]/15 p-3 mx-auto [&>svg]:w-full [&>svg]:h-full [&>svg]:block shadow-sm"
              dangerouslySetInnerHTML={{ __html: qrState.qrSvg }}
            />
            <div className="flex items-center justify-center gap-2 text-sm font-mono font-bold">
              <Clock className={`w-4 h-4 ${qrRemainingMs > 0 ? 'text-[#2E6F5E]' : 'text-[#B4232C]'}`} />
              {qrRemainingMs > 0 ? (
                <span className="text-[#004B59]">Expires in {formatDurationMs(qrRemainingMs)}</span>
              ) : (
                <span className="text-[#B4232C]">QR Expired — generate a new QR</span>
              )}
            </div>
            <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
              {selectedTask && (
                <button
                  type="button"
                  disabled={!isRunning || qrBusy}
                  onClick={() => handleRequestQr(selectedTask)}
                  className="px-4 py-2.5 rounded-xl bg-[#FFF4DF] border border-[#D9AE39] text-[#003A48] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${qrBusy ? 'animate-spin' : ''}`} /> Refresh QR
                </button>
              )}
              <button
                type="button"
                onClick={() => setEnlargeQr(false)}
                className="px-6 py-2.5 rounded-xl bg-[#004B59] hover:bg-[#003A48] text-[#FFF4DF] text-sm font-bold cursor-pointer"
              >
                Close Fullscreen QR
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 3D Flip-Card Fragment Reveal Modal */}
      {revealedFragment && (
        <div className="fixed inset-0 z-[60] bg-[#002D38]/75 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-sm text-center space-y-4">
            <div className="inline-flex items-center gap-2 px-3.5 py-1 rounded-full bg-[#D9AE39] text-[#002D38] text-xs font-extrabold uppercase tracking-wider shadow">
              <Sparkles className="w-3.5 h-3.5" />
              {revealedFragment.isFinal ? 'Final Sealed Piece Unlocked!' : 'Poster Fragment Unlocked!'}
            </div>

            <div className={`flip-card w-64 h-64 mx-auto ${cardFlipped ? 'flipped' : ''}`}>
              <div className="flip-card-inner rounded-2xl">
                {/* Front Face (Sealed Gold Envelope/Card Back) */}
                <div className="flip-card-face rounded-2xl bg-gradient-to-br from-[#004B59] to-[#002D38] border-4 border-[#D9AE39] flex flex-col items-center justify-center p-6 text-[#FFF4DF] shadow-2xl">
                  <Puzzle className="w-14 h-14 text-[#D9AE39] mb-2" />
                  <div className="text-xs font-extrabold uppercase tracking-[0.18em]">FULL HOUSE</div>
                  <div className="text-[11px] text-[#FFF4DF]/75 mt-1">Revealing Piece...</div>
                </div>

                {/* Back Face (Revealed Poster Piece) */}
                <div className="flip-card-face flip-card-back rounded-2xl bg-white border-4 border-[#D9AE39] p-2 shadow-2xl flex flex-col">
                  <div className="flex-1 rounded-xl overflow-hidden border border-[#E8DCC0]">
                    <FragmentImage opaqueId={revealedFragment.opaqueId} className="w-full h-full object-cover" />
                  </div>
                  <div className="pt-2 pb-1 text-xs font-bold text-[#004B59]">
                    {revealedFragment.isFinal
                      ? 'Final 16th Piece Unsealed!'
                      : `Unlocked${revealedFragment.taskCode ? ` from ${revealedFragment.taskCode}` : ''}`}
                  </div>
                </div>
              </div>
            </div>

            <button
              type="button"
              onClick={() => setRevealedFragment(null)}
              className="px-6 py-2.5 rounded-xl bg-[#FFF4DF] hover:bg-white text-[#003A48] text-sm font-extrabold cursor-pointer shadow-lg transition-colors"
            >
              Add to Collection
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
