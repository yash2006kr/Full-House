import { useState } from 'react';
import {
  ArrowRight,
  CheckCircle2,
  Clock,
  Lock,
  MapPin,
  Puzzle,
  QrCode,
  Sparkles,
  X,
} from 'lucide-react';
import type { GridTaskItem, TeamFullState } from '../../types';
import { apiRequest, ApiError, newIdempotencyKey } from '../../lib/api';
import { formatDurationMs, formatLocalTime } from '../../lib/time';
import { FragmentImage } from '../FragmentImage';
import { TeamQrBadge } from '../TeamQrBadge';
import { useToast } from '../ui/ToastProvider';
import { StatusBadge } from '../ui/StatusBadge';

interface Round2Props {
  data: TeamFullState;
  onStateUpdate: (next: TeamFullState) => void;
  onGoRound3: () => void;
}

type TaskFilter = 'ALL' | 'TECHNICAL' | 'FUN' | 'AVAILABLE' | 'COMPLETED';

export function Round2Bingo({ data, onStateUpdate, onGoRound3 }: Round2Props) {
  const { pushToast } = useToast();
  const [filter, setFilter] = useState<TaskFilter>('ALL');
  const [selectedTask, setSelectedTask] = useState<GridTaskItem | null>(null);
  const [answerInput, setAnswerInput] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submitFeedback, setSubmitFeedback] = useState<{ ok: boolean; msg: string } | null>(null);
  const [showQrModal, setShowQrModal] = useState(false);

  // Checkpoint Feedback Form State
  const [fbResponses, setFbResponses] = useState<Record<string, string | number>>({});
  const [fbSubmitting, setFbSubmitting] = useState(false);
  const [fbMsg, setFbMsg] = useState<string | null>(null);

  const tasks = data.round2.tasks;
  const completedCount = data.team.completedTasksCount;
  const techCount = data.team.completedTechCount;
  const funCount = data.team.completedFunCount;
  const fragmentsCount = data.team.fragmentsCount;
  const pct = Math.round((completedCount / 25) * 100);

  const filteredTasks = tasks.map((t) => {
    let dim = false;
    if (filter === 'TECHNICAL' && t.category !== 'TECHNICAL') dim = true;
    if (filter === 'FUN' && t.category !== 'FUN') dim = true;
    if (filter === 'AVAILABLE' && t.status !== 'AVAILABLE' && t.status !== 'PENDING_VERIFICATION') dim = true;
    if (filter === 'COMPLETED' && t.status !== 'COMPLETED') dim = true;
    return { ...t, dim };
  });

  function openTask(task: GridTaskItem) {
    setSelectedTask(task);
    setAnswerInput('');
    setSubmitFeedback(null);
  }

  async function handleSubmitTaskAnswer(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedTask || !answerInput.trim()) return;
    setSubmitting(true);
    setSubmitFeedback(null);
    try {
      const res = await apiRequest<{
        correct: boolean;
        alreadyCompleted?: boolean;
        attemptsUsed?: number;
        maxRetries?: number;
        state: TeamFullState;
      }>(`/api/tasks/${selectedTask.id}/answer`, {
        method: 'POST',
        authKind: 'team',
        body: { answer: answerInput.trim(), idempotencyKey: newIdempotencyKey() },
      });
      onStateUpdate(res.state);
      if (res.correct) {
        const refreshed = res.state.round2.tasks.find((t) => t.id === selectedTask.id) || null;
        setSelectedTask(refreshed);
        setSubmitFeedback({ ok: true, msg: 'Answer verified! Progress saved.' });
        pushToast('success', `${selectedTask.code} completed!`);
      } else {
        setSubmitFeedback({
          ok: false,
          msg: `Incorrect answer (${res.attemptsUsed}/${res.maxRetries} attempts). Please try again.`,
        });
      }
    } catch (err) {
      setSubmitFeedback({
        ok: false,
        msg: err instanceof ApiError ? err.message : 'Network error submitting answer. Please retry.',
      });
    } finally {
      setSubmitting(false);
    }
  }

  async function handleSubmitFeedback(e: React.FormEvent) {
    e.preventDefault();
    setFbSubmitting(true);
    setFbMsg(null);
    try {
      const res = await apiRequest<{ ok: boolean; state: TeamFullState }>('/api/feedback', {
        method: 'POST',
        authKind: 'team',
        body: { responses: fbResponses },
      });
      onStateUpdate(res.state);
      setFbMsg('Feedback recorded. Thank you!');
      pushToast('success', 'Checkpoint feedback submitted.');
    } catch (err) {
      setFbMsg(err instanceof ApiError ? err.message : 'Failed to submit feedback.');
    } finally {
      setFbSubmitting(false);
    }
  }

  const liveSelectedTask = selectedTask ? tasks.find((t) => t.id === selectedTask.id) || selectedTask : null;

  return (
    <div className="space-y-5">
      {/* Round Header */}
      <div className="saas-card p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-semibold uppercase tracking-wider text-[#4263EB]">Round 2 of 3</span>
            <StatusBadge value={data.team.state} />
          </div>
          <h1 className="text-xl sm:text-2xl font-bold text-[#172033]">Bingo Mayhem</h1>
          <p className="text-sm text-[#687386]">
            Complete T01–T10 in order, pass Checkpoint 1, then complete all remaining 15 tasks (all 25 are mandatory).
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            onClick={() => setShowQrModal(true)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-[#E5E9F0] bg-white hover:bg-[#F7F8FA] text-xs font-semibold text-[#172033] cursor-pointer"
          >
            <QrCode className="w-4 h-4 text-[#4263EB]" /> Team QR
          </button>
          {data.round3.unlocked && (
            <button
              onClick={onGoRound3}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#15966B] hover:opacity-95 text-white text-xs font-semibold cursor-pointer"
            >
              Open Round 3 <ArrowRight className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>

      {/* CHECKPOINT WAIT CARD */}
      {data.team.state === 'CHECKPOINT_WAIT' && (
        <div className="saas-card p-5 sm:p-6 border-[#D99124]/40 bg-[#FFFBEB]/60 space-y-5">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div className="space-y-1.5">
              <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[#FFFBEB] border border-[#D99124]/30 text-[#B47214] text-xs font-semibold">
                <Clock className="w-3.5 h-3.5" /> Checkpoint 1 Reached — Waiting for Finalization
              </div>
              <h2 className="text-lg sm:text-xl font-bold text-[#172033]">
                First 10 Technical Tasks Completed
              </h2>
              <p className="text-sm text-[#687386]">
                Checkpoint recorded at{' '}
                <strong className="text-[#172033] tabular-nums">
                  {formatLocalTime(data.team.checkpointReachedAt, data.event.branding.timezone)}
                </strong>
                . The remaining 15 tasks unlock automatically once organizers finalize Checkpoint 1.
              </p>
            </div>
            <div className="bg-white border border-[#E5E9F0] rounded-xl p-4 text-center min-w-[150px] shrink-0">
              <div className="text-xs font-medium text-[#687386]">Provisional Rank</div>
              <div className="text-3xl font-bold text-[#172033] tabular-nums mt-0.5">
                #{data.team.provisionalRank ?? '—'}
              </div>
              <div className="text-[11px] text-[#687386] mt-1">
                Bottom {data.event.gameplay.eliminationCount} eliminated
              </div>
            </div>
          </div>

          {data.event.feedbackConfig.enabled && (
            <div className="border-t border-[#E5E9F0] pt-4">
              <h3 className="text-sm font-semibold text-[#172033] mb-3">
                {data.event.feedbackConfig.title}
                <span className="text-xs font-normal text-[#687386] ml-2">
                  {data.event.feedbackConfig.mandatory ? '(Required)' : '(Optional — does not affect ranking)'}
                </span>
              </h3>
              {data.team.feedbackSubmitted ? (
                <div className="p-3 rounded-lg bg-[#ECFDF5] border border-[#15966B]/25 text-xs font-medium text-[#15966B]">
                  Feedback received. Your screen will update automatically when Checkpoint 1 is finalized.
                </div>
              ) : (
                <form onSubmit={handleSubmitFeedback} className="space-y-4">
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    {data.event.feedbackConfig.questions.map((q) => (
                      <div key={q.id} className="space-y-1.5">
                        <label className="block text-xs font-medium text-[#172033]">{q.label}</label>
                        {q.type === 'rating' ? (
                          <div className="flex gap-2">
                            {[1, 2, 3, 4, 5].map((num) => (
                              <button
                                type="button"
                                key={num}
                                onClick={() => setFbResponses((p) => ({ ...p, [q.id]: num }))}
                                className={`w-10 h-10 rounded-lg text-sm font-semibold border cursor-pointer ${
                                  fbResponses[q.id] === num
                                    ? 'bg-[#4263EB] text-white border-[#4263EB]'
                                    : 'bg-white text-[#687386] border-[#E5E9F0] hover:border-[#CBD3E1]'
                                }`}
                              >
                                {num}
                              </button>
                            ))}
                          </div>
                        ) : (
                          <input
                            type="text"
                            value={String(fbResponses[q.id] || '')}
                            onChange={(e) => setFbResponses((p) => ({ ...p, [q.id]: e.target.value }))}
                            placeholder="Share your feedback..."
                            className="w-full px-3 py-2.5 rounded-lg bg-white border border-[#E5E9F0] text-sm text-[#172033] focus:border-[#4263EB] focus:outline-none"
                          />
                        )}
                      </div>
                    ))}
                  </div>
                  <div className="flex items-center gap-3">
                    <button
                      type="submit"
                      disabled={fbSubmitting}
                      className="px-4 py-2.5 rounded-lg bg-[#4263EB] hover:bg-[#3651C9] text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
                    >
                      {fbSubmitting ? 'Submitting...' : 'Submit Feedback'}
                    </button>
                    {fbMsg && <span className="text-xs font-medium text-[#15966B]">{fbMsg}</span>}
                  </div>
                </form>
              )}
            </div>
          )}
        </div>
      )}

      {/* Qualified Banner */}
      {data.team.qualificationStatus === 'QUALIFIED' && data.team.state === 'BINGO_OPEN' && (
        <div className="p-4 rounded-xl bg-[#ECFDF5] border border-[#15966B]/25 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-sm font-semibold text-[#15966B]">
            <Sparkles className="w-4 h-4 shrink-0" />
            <span>
              Qualified at Checkpoint 1 (Rank #{data.team.checkpointRank ?? data.team.provisionalRank}) — All 15 remaining tasks unlocked
            </span>
          </div>
          <span className="text-xs text-[#687386]">Complete all 25 tasks to unlock Fragment #16</span>
        </div>
      )}

      {/* Main Content: 5x5 Grid (8 cols) + Progress & Fragments (4 cols) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        <div className="lg:col-span-8 space-y-3">
          {/* Filters */}
          <div className="saas-card p-3 flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap gap-1.5">
              {(
                [
                  ['ALL', 'All (25)'],
                  ['AVAILABLE', 'Available'],
                  ['TECHNICAL', 'Technical'],
                  ['FUN', 'Physical'],
                  ['COMPLETED', 'Completed'],
                ] as Array<[TaskFilter, string]>
              ).map(([key, label]) => (
                <button
                  key={key}
                  onClick={() => setFilter(key)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                    filter === key
                      ? 'bg-[#4263EB] text-white'
                      : 'bg-[#F7F8FA] text-[#687386] hover:text-[#172033] border border-[#E5E9F0]'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
            <div className="flex items-center gap-3 text-xs text-[#687386]">
              <span className="inline-flex items-center gap-1">
                <span className="w-2 h-2 rounded-full bg-[#4263EB]" /> Tech
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="w-2 h-2 rounded-full bg-[#D99124]" /> Physical
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="w-2 h-2 rounded-full bg-[#15966B]" /> Done
              </span>
            </div>
          </div>

          {/* 5x5 Bingo Grid */}
          <div className="saas-card p-2 sm:p-4">
            <div className="grid grid-cols-5 gap-1.5 sm:gap-2.5">
              {filteredTasks.map((task) => {
                const isCompleted = task.status === 'COMPLETED';
                const isLocked = task.status === 'LOCKED';
                const isPendingVol = task.status === 'PENDING_VERIFICATION';
                const isAvailable = task.status === 'AVAILABLE';

                const cardCls = isCompleted
                  ? 'border-[#15966B]/40 bg-[#ECFDF5] text-[#172033]'
                  : isLocked
                    ? 'border-[#E5E9F0] bg-[#F7F8FA] text-[#687386] opacity-75'
                    : isPendingVol
                      ? 'border-[#D99124]/50 bg-[#FFFBEB] text-[#172033]'
                      : 'border-[#4263EB] bg-white text-[#172033] ring-2 ring-[#4263EB]/15 shadow-sm';

                return (
                  <button
                    key={task.id}
                    onClick={() => openTask(task)}
                    aria-label={`${task.code} ${task.title} — ${task.status}`}
                    className={`relative min-h-[66px] sm:min-h-[88px] rounded-lg border p-1.5 sm:p-2.5 text-left flex flex-col justify-between transition-all cursor-pointer ${cardCls} ${
                      task.dim ? 'opacity-25' : ''
                    }`}
                  >
                    <div className="flex items-center justify-between w-full gap-1">
                      <span
                        className={`font-mono text-[10px] sm:text-xs font-semibold ${
                          isCompleted
                            ? 'text-[#15966B]'
                            : isAvailable
                              ? 'text-[#4263EB]'
                              : isPendingVol
                                ? 'text-[#B47214]'
                                : 'text-[#687386]'
                        }`}
                      >
                        {task.code}
                      </span>
                      {isLocked ? (
                        <Lock className="w-3 h-3 text-[#9AA5B8] shrink-0" />
                      ) : isCompleted ? (
                        <CheckCircle2 className="w-3.5 h-3.5 text-[#15966B] shrink-0" />
                      ) : isPendingVol ? (
                        <MapPin className="w-3.5 h-3.5 text-[#D99124] shrink-0" />
                      ) : (
                        <ArrowRight className="w-3.5 h-3.5 text-[#4263EB] shrink-0" />
                      )}
                    </div>

                    <div className="text-[10px] sm:text-xs font-medium leading-tight line-clamp-2 my-0.5">
                      {isLocked ? 'Locked' : task.title}
                    </div>

                    <div className="flex items-center justify-between w-full gap-1">
                      <span className="text-[9px] sm:text-[10px] text-[#687386] truncate">
                        {isCompleted
                          ? 'Done'
                          : isLocked
                            ? task.sequentialOrder
                              ? `Step ${task.sequentialOrder}`
                              : 'Locked'
                            : isPendingVol
                              ? 'Verify'
                              : 'Open'}
                      </span>
                      {task.hasFragment && (
                        <span
                          title={
                            task.fragmentState === 'UNLOCKED'
                              ? 'Fragment collected'
                              : task.fragmentState === 'SEALED'
                                ? 'Final fragment sealed until 25/25'
                                : 'Holds poster fragment'
                          }
                          className={`inline-flex items-center p-0.5 rounded ${
                            task.fragmentState === 'UNLOCKED'
                              ? 'text-[#15966B] bg-[#15966B]/10'
                              : task.fragmentState === 'SEALED'
                                ? 'text-[#B47214] bg-[#D99124]/15'
                                : 'text-[#687386]'
                          }`}
                        >
                          <Puzzle className="w-2.5 h-2.5 sm:w-3 sm:h-3" />
                        </span>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* Progress & Fragment Tray Panel (4 cols) */}
        <div className="lg:col-span-4 space-y-4">
          <div className="saas-card p-5 space-y-4">
            <h2 className="text-sm font-semibold text-[#172033]">Mission Progress</h2>

            <div className="grid grid-cols-2 gap-3">
              <div className="p-3 rounded-lg bg-[#F7F8FA] border border-[#E5E9F0]">
                <div className="text-[11px] font-medium text-[#687386]">Tasks Done</div>
                <div className="text-xl font-bold text-[#172033] tabular-nums mt-0.5">
                  {completedCount} <span className="text-sm font-normal text-[#687386]">/ 25</span>
                </div>
              </div>
              <div className="p-3 rounded-lg bg-[#F7F8FA] border border-[#E5E9F0]">
                <div className="text-[11px] font-medium text-[#687386]">Time Left</div>
                <div className="text-xl font-bold text-[#172033] tabular-nums mt-0.5">
                  {formatDurationMs(data.event.remainingMs)}
                </div>
              </div>
            </div>

            <div className="space-y-1.5">
              <div className="flex justify-between text-xs">
                <span className="text-[#687386]">Completion</span>
                <span className="font-semibold text-[#4263EB] tabular-nums">{pct}%</span>
              </div>
              <div className="w-full h-2 rounded-full bg-[#F1F3F7] overflow-hidden">
                <div
                  className="h-full bg-[#4263EB] rounded-full transition-all duration-300"
                  style={{ width: `${pct}%` }}
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2 text-xs">
              <div className="p-2.5 rounded-lg bg-[#F7F8FA] border border-[#E5E9F0] flex justify-between">
                <span className="text-[#687386]">Technical</span>
                <span className="font-semibold text-[#172033] tabular-nums">{techCount}/13</span>
              </div>
              <div className="p-2.5 rounded-lg bg-[#F7F8FA] border border-[#E5E9F0] flex justify-between">
                <span className="text-[#687386]">Physical</span>
                <span className="font-semibold text-[#172033] tabular-nums">{funCount}/12</span>
              </div>
            </div>

            {data.event.scoringMode === 'POINTS_BASED' && (
              <div className="p-3 rounded-lg bg-[#EEF2FF] border border-[#4263EB]/20 flex items-center justify-between text-xs">
                <span className="font-medium text-[#4263EB]">Total Score</span>
                <span className="text-base font-bold text-[#4263EB] tabular-nums">{data.team.points} pts</span>
              </div>
            )}
          </div>

          {/* Fragment Collection Panel */}
          <div className="saas-card p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-[#172033]">Poster Fragments</h3>
              <span className="text-xs font-semibold text-[#4263EB] tabular-nums">{fragmentsCount} / 16</span>
            </div>
            <p className="text-xs text-[#687386]">
              16 fragments are hidden across tasks. The final fragment remains sealed until all 25 tasks are completed.
            </p>
            <div className="grid grid-cols-4 gap-2">
              {Array.from({ length: 16 }).map((_, idx) => {
                const frag = data.round3.fragments[idx];
                return (
                  <div
                    key={idx}
                    className={`aspect-[4/5] rounded-lg border overflow-hidden flex items-center justify-center ${
                      frag ? 'border-[#4263EB]/40 bg-white' : 'border-[#E5E9F0] bg-[#F7F8FA]'
                    }`}
                  >
                    {frag ? (
                      <FragmentImage opaqueId={frag.opaqueId} className="w-full h-full object-cover" />
                    ) : (
                      <Lock className="w-3.5 h-3.5 text-[#CBD3E1]" />
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </div>

      {/* TASK DETAIL BOTTOM SHEET (MOBILE) / MODAL (DESKTOP) */}
      {liveSelectedTask && (
        <div className="fixed inset-0 z-50 bg-[#172033]/40 backdrop-blur-[2px] flex items-end sm:items-center justify-center p-0 sm:p-4">
          <div
            role="dialog"
            aria-modal="true"
            className="bg-white w-full sm:max-w-xl rounded-t-2xl sm:rounded-xl border border-[#E5E9F0] shadow-2xl p-5 sm:p-6 space-y-5 max-h-[90vh] overflow-y-auto relative"
          >
            <div className="w-10 h-1 rounded-full bg-[#E5E9F0] mx-auto sm:hidden" />

            <div className="flex items-start justify-between gap-3">
              <div className="space-y-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-xs font-semibold px-2 py-0.5 rounded bg-[#F1F3F7] text-[#172033]">
                    {liveSelectedTask.code}
                  </span>
                  <StatusBadge value={liveSelectedTask.status} />
                  <span className="text-xs text-[#687386]">
                    {liveSelectedTask.category === 'TECHNICAL' ? 'Technical' : 'Physical Challenge'}
                  </span>
                </div>
                <h3 className="text-lg font-bold text-[#172033]">{liveSelectedTask.title}</h3>
              </div>
              <button
                onClick={() => setSelectedTask(null)}
                className="p-1.5 rounded-lg text-[#687386] hover:text-[#172033] hover:bg-[#F7F8FA] cursor-pointer"
                aria-label="Close task modal"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {liveSelectedTask.status === 'LOCKED' ? (
              <div className="p-6 rounded-xl bg-[#F7F8FA] border border-[#E5E9F0] text-center space-y-2">
                <Lock className="w-7 h-7 text-[#687386] mx-auto" />
                <p className="text-sm font-semibold text-[#172033]">This task is currently locked</p>
                <p className="text-xs text-[#687386] max-w-sm mx-auto">
                  {liveSelectedTask.sequentialOrder
                    ? `Complete sequential technical step #${liveSelectedTask.sequentialOrder - 1} first to unlock this task.`
                    : 'Complete the first 10 sequential technical tasks and pass Checkpoint 1 to unlock this task.'}
                </p>
              </div>
            ) : (
              <>
                <div className="p-4 rounded-xl bg-[#F7F8FA] border border-[#E5E9F0] space-y-3">
                  <p className="text-sm text-[#172033] leading-relaxed">{liveSelectedTask.prompt}</p>
                  {liveSelectedTask.codeSnippet && (
                    <pre className="p-3.5 rounded-lg bg-[#172033] text-[#F7F8FA] font-mono text-xs overflow-x-auto whitespace-pre-wrap">
                      {liveSelectedTask.codeSnippet}
                    </pre>
                  )}
                </div>

                {liveSelectedTask.status === 'COMPLETED' ? (
                  <div className="p-4 rounded-xl bg-[#ECFDF5] border border-[#15966B]/25 space-y-3">
                    <div className="flex items-center gap-2 text-sm font-semibold text-[#15966B]">
                      <CheckCircle2 className="w-5 h-5" /> Task Completed ({(liveSelectedTask.completedByType || 'VERIFIED').replace(/_/g, ' ')})
                    </div>
                    {liveSelectedTask.fragmentState === 'UNLOCKED' && liveSelectedTask.fragmentOpaqueId && (
                      <div className="flex items-center gap-3 pt-1">
                        <FragmentImage
                          opaqueId={liveSelectedTask.fragmentOpaqueId}
                          className="w-14 h-18 rounded-lg border border-[#15966B]/40 object-cover"
                        />
                        <div className="text-xs font-medium text-[#15966B]">
                          Poster fragment unlocked and added to your collection tray.
                        </div>
                      </div>
                    )}
                    {liveSelectedTask.fragmentState === 'SEALED' && (
                      <div className="text-xs font-medium text-[#B47214]">
                        Final fragment sealed: Complete all 25 tasks to release the 16th fragment.
                      </div>
                    )}
                  </div>
                ) : liveSelectedTask.validationType === 'PHYSICAL' ? (
                  <div className="p-4 rounded-xl bg-[#FFFBEB] border border-[#D99124]/30 space-y-3">
                    <div className="flex items-center gap-2 text-xs font-semibold text-[#B47214]">
                      <MapPin className="w-4 h-4" /> Station Volunteer Verification Required
                    </div>
                    <p className="text-xs text-[#172033] leading-relaxed">
                      Visit{' '}
                      <strong>
                        {liveSelectedTask.station?.name || 'Assigned Station'} ({liveSelectedTask.station?.location || 'Venue'})
                      </strong>{' '}
                      and show your Team QR code to the station volunteer after completing the challenge. Your Bingo card updates automatically once verified.
                    </p>
                    <TeamQrBadge teamCode={data.team.teamCode} teamName={data.team.name} />
                  </div>
                ) : (
                  <form onSubmit={handleSubmitTaskAnswer} className="space-y-4">
                    {liveSelectedTask.validationType === 'MCQ' && liveSelectedTask.options.length > 0 ? (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        {liveSelectedTask.options.map((opt) => (
                          <button
                            type="button"
                            key={opt}
                            onClick={() => setAnswerInput(opt)}
                            className={`p-3 rounded-lg border text-sm font-medium text-left cursor-pointer ${
                              answerInput === opt
                                ? 'bg-[#EEF2FF] border-[#4263EB] text-[#4263EB]'
                                : 'bg-white border-[#E5E9F0] text-[#172033] hover:bg-[#F7F8FA]'
                            }`}
                          >
                            {opt}
                          </button>
                        ))}
                      </div>
                    ) : (
                      <input
                        type="text"
                        value={answerInput}
                        onChange={(e) => setAnswerInput(e.target.value)}
                        placeholder={
                          liveSelectedTask.validationType === 'NUMERIC' ? 'Enter numeric answer...' : 'Enter your answer...'
                        }
                        className="w-full px-4 py-3 rounded-lg bg-[#F7F8FA] border border-[#E5E9F0] text-sm text-[#172033] focus:bg-white focus:border-[#4263EB] focus:outline-none"
                        disabled={submitting || data.event.status !== 'RUNNING'}
                      />
                    )}

                    {submitFeedback && (
                      <p className={`text-xs font-medium ${submitFeedback.ok ? 'text-[#15966B]' : 'text-[#D94B55]'}`}>
                        {submitFeedback.msg}
                      </p>
                    )}

                    <div className="flex flex-col-reverse sm:flex-row sm:items-center justify-between gap-3">
                      <span className="text-xs text-[#687386] tabular-nums">
                        Attempts: {liveSelectedTask.attemptsUsed} / {liveSelectedTask.maxRetries}
                      </span>
                      <button
                        type="submit"
                        disabled={submitting || !answerInput.trim() || data.event.status !== 'RUNNING'}
                        className="w-full sm:w-auto px-6 py-2.5 rounded-lg bg-[#4263EB] hover:bg-[#3651C9] text-white text-sm font-semibold disabled:opacity-40 cursor-pointer"
                      >
                        {submitting ? 'Submitting...' : 'Submit Answer'}
                      </button>
                    </div>
                  </form>
                )}
              </>
            )}
          </div>
        </div>
      )}

      {/* TEAM QR MODAL */}
      {showQrModal && (
        <div className="fixed inset-0 z-50 bg-[#172033]/40 backdrop-blur-[2px] flex items-end sm:items-center justify-center p-0 sm:p-4">
          <div className="bg-white w-full sm:max-w-sm rounded-t-2xl sm:rounded-xl border border-[#E5E9F0] p-6 space-y-4 relative shadow-xl">
            <button
              onClick={() => setShowQrModal(false)}
              className="absolute top-4 right-4 p-1.5 text-[#687386] hover:text-[#172033] cursor-pointer"
              aria-label="Close QR badge"
            >
              <X className="w-5 h-5" />
            </button>
            <h3 className="text-base font-semibold text-[#172033] text-center">Team Verification Badge</h3>
            <TeamQrBadge teamCode={data.team.teamCode} teamName={data.team.name} />
          </div>
        </div>
      )}
    </div>
  );
}
