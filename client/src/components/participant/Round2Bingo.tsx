import { useEffect, useMemo, useRef, useState } from 'react';
import QRCode from 'qrcode';
import {
  CheckCircle2,
  Clock,
  Cpu,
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
import type { GridTaskState, PublicEventCurrent, TeamWorkspace } from '../../types';
import { callCommand, FunctionCallError } from '../../lib/firebase';
import { computeRunElapsedMs } from '../../lib/normalize';
import { formatDurationMs, formatLocalTime } from '../../lib/time';
import { useToast } from '../ui/ToastProvider';
import { FragmentImage } from '../FragmentImage';

interface GeneratedQrState {
  taskId: string;
  taskTitle: string;
  station: string | null;
  token: string;
  qrSvg: string;
  until: number;
}

export function Round2Bingo({
  team,
  event,
  nowTick,
}: {
  team: TeamWorkspace;
  event: PublicEventCurrent;
  nowTick: number;
}) {
  const { pushToast } = useToast();
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null);
  const [answerInput, setAnswerInput] = useState('');
  const [busy, setBusy] = useState(false);

  const [qrState, setQrState] = useState<GeneratedQrState | null>(null);
  const [qrBusy, setQrBusy] = useState(false);
  const [enlargeQr, setEnlargeQr] = useState(false);

  const [revealedTileId, setRevealedTileId] = useState<string | null>(null);
  const [cardFlipped, setCardFlipped] = useState(false);
  const prevFragsRef = useRef<Set<string>>(new Set(team.fragments));

  const tasks = Array.isArray(team.grid) ? team.grid : [];
  const selectedTask = useMemo(() => tasks.find((t) => t.id === selectedTaskId) || null, [tasks, selectedTaskId]);

  const isRunning = event.status === 'RUNNING';
  const isWaitingCp1 = team.stage === 'CP1_WAIT';
  const isCp2Complete = team.stage === 'CHECKPOINT_2_COMPLETE';
  const all25Complete = team.completed.length >= 25;

  useEffect(() => {
    const prev = prevFragsRef.current;
    const newlyAdded = team.fragments.find((fid) => !prev.has(fid));
    if (newlyAdded) {
      setCardFlipped(false);
      setRevealedTileId(newlyAdded);
      setQrState(null);
      setEnlargeQr(false);
      window.setTimeout(() => setCardFlipped(true), 120);
    }
    prevFragsRef.current = new Set(team.fragments);
  }, [team.fragments]);

  const cp2TimerMs = useMemo(() => {
    if (event.cp2Started === null) return null;
    if (team.cp2Elapsed !== null) return team.cp2Elapsed;
    const totalRunElapsed = computeRunElapsedMs(event, nowTick);
    return Math.max(0, totalRunElapsed - event.cp2Started);
  }, [event, team.cp2Elapsed, nowTick]);

  const qrRemainingMs = qrState ? Math.max(0, qrState.until - nowTick) : 0;

  function openTask(task: GridTaskState) {
    setSelectedTaskId(task.id);
    setAnswerInput('');
    setQrState(null);
    setEnlargeQr(false);
  }

  async function handleRequestQr(task: GridTaskState) {
    setQrBusy(true);
    try {
      const res = await callCommand<{
        token: string;
        until: number;
        task: string;
        taskTitle?: string;
        station?: string | null;
      }>({
        action: 'qr',
        runId: team.runId,
        team: team.id,
        task: task.id,
      });

      const qrSvg = await QRCode.toString(res.token, {
        type: 'svg',
        errorCorrectionLevel: 'Q',
        margin: 4,
        color: { dark: '#000000', light: '#FFFFFF' },
      });

      setQrState({
        taskId: task.id,
        taskTitle: res.taskTitle || task.title,
        station: res.station || task.station,
        token: res.token,
        qrSvg,
        until: res.until,
      });
    } catch (err) {
      pushToast('error', err instanceof FunctionCallError ? err.message : 'Unable to generate verification QR');
    } finally {
      setQrBusy(false);
    }
  }

  async function handleSubmitTask(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedTask || busy) return;
    const cleaned = selectedTask.multiline ? answerInput.replace(/\r\n/g, '\n').trim() : answerInput.trim();
    if (!cleaned) {
      pushToast('error', 'Enter an answer before submitting.');
      return;
    }
    setBusy(true);
    try {
      const res = await callCommand<{ correct: boolean }>({
        action: 'answer',
        runId: team.runId,
        team: team.id,
        task: selectedTask.id,
        answer: cleaned,
      });
      if (res.correct) {
        pushToast('success', `Task ${selectedTask.id} completed!`);
        setAnswerInput('');
        setSelectedTaskId(null);
      } else {
        pushToast('error', `Incorrect answer for ${selectedTask.id}. Review carefully and try again.`);
      }
    } catch (err) {
      pushToast('error', err instanceof FunctionCallError ? err.message : 'Task submission failed');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4 sm:space-y-5">
      {/* Stage & Progress Header + Per-Team Independent CP2 Timer */}
      <div className="fh-card p-4 sm:p-5 bg-white">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="space-y-1 min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[11px] font-bold uppercase tracking-[0.14em] text-[#004B59]">
                Round 2 — BINGO MAYHEM (5×5 Grid)
              </span>
              {team.stage === 'SEQUENTIAL' && (
                <span className="px-2.5 py-0.5 rounded-full bg-[#FFF6DB] border border-[#D9AE39]/50 text-[#8F6510] text-[11px] font-bold">
                  Phase 1: Sequential T01–T10
                </span>
              )}
              {team.stage === 'OPEN' && (
                <span className="px-2.5 py-0.5 rounded-full bg-[#E8F5EF] border border-[#2E6F5E]/30 text-[#1D5B4B] text-[11px] font-bold">
                  Phase 2: All 15 Open Tasks
                </span>
              )}
            </div>
            <h2 className="text-base sm:text-lg font-bold text-[#17364C]">
              {team.stage === 'SEQUENTIAL'
                ? 'Complete T01 to T10 in order to reach Checkpoint 1'
                : isWaitingCp1
                  ? 'Checkpoint 1 reached — waiting for organizer qualification decision'
                  : isCp2Complete
                    ? 'Checkpoint 2 Complete — Awaiting Round 3 clearance from organizer'
                    : 'Complete remaining technical & QR-verified fun tasks (any order)'}
            </h2>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            {cp2TimerMs !== null && (
              <div
                data-testid="team-cp2-timer"
                className={`px-3 py-2 rounded-xl border text-center ${
                  isCp2Complete
                    ? 'bg-[#E8F5EF] border-[#2E6F5E] text-[#1D5B4B]'
                    : 'bg-[#FFF6DB] border-[#D9AE39] text-[#8F6510]'
                }`}
              >
                <div className="text-[10px] font-bold uppercase">
                  {isCp2Complete ? 'Your CP2 Stopped Time' : 'Your CP2 Timer'}
                </div>
                <div className="font-mono text-base font-extrabold tabular-nums">
                  {formatDurationMs(cp2TimerMs)}
                </div>
              </div>
            )}
            <div className="px-3 py-2 rounded-xl bg-[#FFF9EE] border border-[#E8DCC0] text-center">
              <div className="text-[10px] font-bold uppercase text-[#5A6E7E]">Tasks</div>
              <div className="font-mono text-base font-extrabold text-[#004B59] tabular-nums">
                {team.completed.length}/25
              </div>
            </div>
            <div className="px-3 py-2 rounded-xl bg-[#FFF9EE] border border-[#E8DCC0] text-center">
              <div className="text-[10px] font-bold uppercase text-[#5A6E7E]">Fragments</div>
              <div className="font-mono text-base font-extrabold text-[#8F6510] tabular-nums">
                {team.fragments.length}/16
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Checkpoint 1 Waiting Room */}
      {isWaitingCp1 && (
        <div
          data-testid="checkpoint1-wait-banner"
          className="rounded-2xl border-2 border-[#D9AE39] bg-[#FFF9EE] p-4 sm:p-5 flex items-start gap-3"
        >
          <div className="w-10 h-10 rounded-xl bg-[#FFF6DB] border border-[#D9AE39]/50 text-[#8F6510] flex items-center justify-center shrink-0">
            <Flag className="w-5 h-5" />
          </div>
          <div>
            <h3 className="text-base font-bold text-[#17364C]">Checkpoint 1 Reached!</h3>
            <p className="text-xs sm:text-sm text-[#4E6272] mt-0.5 leading-relaxed">
              Your T10 completion time is recorded ({formatDurationMs(team.cp1Elapsed)}). The remaining 15 tasks unlock automatically when the organizer confirms Checkpoint 1.
            </p>
          </div>
        </div>
      )}

      {/* Checkpoint 1 Qualified Banner */}
      {event.cp1 && team.stage === 'OPEN' && !all25Complete && (
        <div
          data-testid="checkpoint1-qualified-banner"
          className="rounded-2xl border-2 border-[#2E6F5E] bg-[#E8F5EF] p-4 sm:p-5 flex items-start gap-3"
        >
          <div className="w-10 h-10 rounded-xl bg-white border border-[#2E6F5E]/40 text-[#1D5B4B] flex items-center justify-center shrink-0">
            <CheckCircle2 className="w-5 h-5" />
          </div>
          <div>
            <h3 className="text-base font-extrabold text-[#1D5B4B]">Checkpoint 1 Qualified — Phase 2 Open!</h3>
            <p className="text-xs sm:text-sm text-[#24594B] mt-0.5 leading-relaxed">
              Technical tasks T11–T13 are open in any order. Complete your 6 physical stations consecutively in your assigned team route:
            </p>
            {Array.isArray(team.stationOrder) && team.stationOrder.length > 0 && (
              <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[11px] font-bold">
                {team.stationOrder.map((st, idx) => {
                  const isCurrent = team.activeStation === st;
                  return (
                    <span key={st} className="inline-flex items-center gap-1">
                      <span
                        className={`px-2 py-0.5 rounded-full border ${
                          isCurrent
                            ? 'bg-[#D9AE39] text-[#002D38] border-[#B88B1E]'
                            : 'bg-white/90 text-[#1D5B4B] border-[#2E6F5E]/30'
                        }`}
                      >
                        {idx + 1}. {st}
                      </span>
                      {idx < team.stationOrder!.length - 1 && <span className="text-[#2E6F5E]">→</span>}
                    </span>
                  );
                })}
              </div>
            )}
            <p className="text-[11px] text-[#24594B] mt-1.5">
              {team.activeStation
                ? `Next physical station: ${team.activeStation}`
                : 'All 6 physical stations completed!'}
              {event.cp2Started === null
                ? ' • Note: Final 25th task completion unlocks once Admin starts Checkpoint 2.'
                : ' • Checkpoint 2 timer is active — finishing your 25th task freezes your team timer independently!'}
            </p>
          </div>
        </div>
      )}

      {/* Checkpoint 2 Complete (Team timer frozen independently!) */}
      {isCp2Complete && (
        <div
          data-testid="checkpoint2-complete-banner"
          className="rounded-2xl border-2 border-[#2E6F5E] bg-[#E8F5EF] p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
        >
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-xl bg-white border border-[#2E6F5E]/40 text-[#1D5B4B] flex items-center justify-center shrink-0">
              <Sparkles className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base font-extrabold text-[#1D5B4B]">
                ROUND 2 COMPLETED — CHECKPOINT 2 RESULTS PENDING
              </h3>
              <p className="text-xs sm:text-sm text-[#24594B] mt-0.5 leading-relaxed">
                All 16 mystery poster fragments are collected and your independent Checkpoint 2 timer is locked at{' '}
                <strong className="font-mono">{formatDurationMs(team.cp2Elapsed)}</strong>. Round 3 qualification updates automatically once Admin confirms Checkpoint 2.
              </p>
            </div>
          </div>
        </div>
      )}

      {/* 5×5 BINGO GRID */}
      <div className="fh-card p-2.5 sm:p-5 bg-white">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
          <span className="text-xs font-bold uppercase tracking-wider text-[#17364C]">5×5 Competition Grid</span>
          <div className="flex flex-wrap items-center gap-2.5 text-[11px] font-medium text-[#4E6272]">
            <span className="inline-flex items-center gap-1"><span className="w-2.5 h-2.5 rounded-sm bg-[#004B59]" /> Open</span>
            <span className="inline-flex items-center gap-1"><span className="w-2.5 h-2.5 rounded-sm bg-[#D9AE39]" /> QR Task</span>
            <span className="inline-flex items-center gap-1"><span className="w-2.5 h-2.5 rounded-sm bg-[#2E6F5E]" /> Done</span>
            <span className="inline-flex items-center gap-1"><span className="w-2.5 h-2.5 rounded-sm bg-[#E5DEC9]" /> Locked</span>
          </div>
        </div>

        <div className="grid grid-cols-5 gap-1 sm:gap-2.5">
          {tasks.map((task) => {
            const isCompleted = task.status === 'COMPLETED';
            const isAvailable = task.status === 'AVAILABLE';
            const isLocked = task.status === 'LOCKED';
            const isFun = task.category === 'FUN';

            let cardClasses = 'bg-[#F5F0E3] border-[#E3DCCB] text-[#8E9CA8]';
            if (isCompleted) {
              cardClasses = 'bg-[#E8F5EF] border-[#2E6F5E]/40 text-[#1D5B4B] hover:border-[#2E6F5E]';
            } else if (isAvailable && isFun) {
              cardClasses = 'bg-[#FFF9EE] border-2 border-[#D9AE39] text-[#7D570B] hover:bg-[#FFF3D1] shadow-xs';
            } else if (isAvailable) {
              cardClasses = 'bg-white border-2 border-[#004B59] text-[#17364C] hover:bg-[#FFF9EE] shadow-sm';
            }

            return (
              <button
                key={task.id}
                type="button"
                onClick={() => openTask(task)}
                className={`relative rounded-lg sm:rounded-xl border p-1.5 sm:p-3 text-left transition-all cursor-pointer flex flex-col justify-between min-h-[66px] sm:min-h-[94px] min-w-0 overflow-hidden ${cardClasses}`}
                aria-label={`Task ${task.id}: ${task.title}, status ${task.status}`}
              >
                <div className="flex items-center justify-between gap-0.5 min-w-0">
                  <span className="font-mono text-[9px] sm:text-xs font-extrabold truncate">{task.id}</span>
                  {isCompleted ? (
                    <CheckCircle2 className="w-3 h-3 sm:w-4 sm:h-4 text-[#2E6F5E] shrink-0" />
                  ) : isLocked ? (
                    <Lock className="w-2.5 h-2.5 sm:w-3.5 sm:h-3.5 text-[#9AA8B5] shrink-0" />
                  ) : isFun ? (
                    <QrCode className="w-3 h-3 sm:w-3.5 sm:h-3.5 text-[#B88B1E] shrink-0" />
                  ) : (
                    <Cpu className="w-3 h-3 sm:w-3.5 sm:h-3.5 text-[#004B59] shrink-0" />
                  )}
                </div>

                <div className="mt-0.5 sm:mt-1 min-w-0">
                  <div className="text-[9px] sm:text-xs font-semibold leading-tight line-clamp-2 break-words">
                    {isLocked ? (task.sequentialOrder ? `#${task.sequentialOrder}` : 'Locked') : task.title}
                  </div>
                </div>

                <div className="mt-0.5 sm:mt-1 flex items-center justify-between text-[8px] sm:text-[9px] font-bold uppercase tracking-tight">
                  <span>{isCompleted ? 'Done' : isAvailable ? (isFun ? 'QR' : 'Open') : 'Lock'}</span>
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Task Detail & QR Modal */}
      {selectedTask && (
        <div className="fixed inset-0 z-50 bg-[#002D38]/60 backdrop-blur-[2px] flex items-end sm:items-center justify-center p-0 sm:p-4">
          <div
            role="dialog"
            aria-modal="true"
            className="bg-white w-full sm:max-w-lg rounded-t-2xl sm:rounded-2xl border border-[#D9AE39]/45 shadow-2xl p-4 sm:p-6 space-y-4 max-h-[90dvh] overflow-y-auto"
          >
            <div className="flex items-start justify-between gap-3 border-b border-[#EFE7D6] pb-3">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-xs font-extrabold px-2.5 py-0.5 rounded-md bg-[#004B59] text-[#FFF4DF]">
                    {selectedTask.id}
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
                <h3 className="text-lg font-bold text-[#17364C] mt-1.5 break-words">{selectedTask.title}</h3>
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
                    : isWaitingCp1
                      ? 'Waiting at Checkpoint 1 until the organizer confirms qualification.'
                      : 'Unlocked after Checkpoint 1 qualifies your team.'}
                </span>
              </div>
            ) : (
              <>
                {selectedTask.prompt && (
                  <p className="text-base sm:text-sm text-[#17364C] leading-relaxed whitespace-pre-wrap break-words">
                    {selectedTask.prompt}
                  </p>
                )}

                {selectedTask.code && (
                  <pre className="max-w-full p-3.5 rounded-xl bg-[#002D38] text-[#FFF4DF] text-xs font-mono overflow-x-auto border border-[#004B59]">
                    {selectedTask.code}
                  </pre>
                )}

                {selectedTask.station && (
                  <div className="rounded-xl bg-[#FFF9EE] border border-[#E8DCC0] px-3.5 py-2.5 text-xs text-[#344B5E] flex items-center gap-2">
                    <UserCheck className="w-4 h-4 text-[#004B59] shrink-0" />
                    <span>
                      Assigned Station: <strong className="text-[#17364C]">{selectedTask.station}</strong>
                    </span>
                  </div>
                )}

                {selectedTask.status === 'COMPLETED' ? (
                  <div className="rounded-xl bg-[#E8F5EF] border border-[#2E6F5E]/35 p-4 flex items-center gap-3 text-sm text-[#1D5B4B] font-semibold">
                    <CheckCircle2 className="w-5 h-5 shrink-0" />
                    <span>
                      Completed
                      {selectedTask.completedAt ? ` at ${formatLocalTime(new Date(selectedTask.completedAt).toISOString())}` : ''}.
                    </span>
                  </div>
                ) : selectedTask.validationType === 'PHYSICAL' ? (
                  <div className="space-y-4">
                    <div className="rounded-xl bg-[#FFF9EE] border border-[#D9AE39]/45 p-4 space-y-3">
                      <p className="text-xs text-[#4E6272] leading-relaxed">
                        Complete the fun activity at station <strong>{selectedTask.station}</strong>, then tap{' '}
                        <strong className="text-[#17364C]">Request Verification QR</strong> and show it to the volunteer.
                      </p>

                      {!qrState || qrState.taskId !== selectedTask.id ? (
                        <button
                          type="button"
                          disabled={!isRunning || qrBusy}
                          onClick={() => void handleRequestQr(selectedTask)}
                          className="w-full py-3 rounded-xl bg-[#004B59] hover:bg-[#003A48] text-[#FFF4DF] text-sm font-bold inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-45 transition-colors"
                        >
                          <QrCode className="w-4 h-4 text-[#D9AE39]" />
                          {qrBusy ? 'Generating Verification QR...' : 'Request Verification QR'}
                        </button>
                      ) : (
                        <div className="bg-white rounded-2xl border-2 border-[#004B59] p-4 flex flex-col items-center text-center space-y-3">
                          <div className="text-xs sm:text-sm font-extrabold text-[#003A48]">
                            Show this QR code to the volunteer.
                          </div>
                          <div
                            data-testid="participant-qr-svg"
                            className="w-[min(320px,76vw)] aspect-square bg-white rounded-xl border border-[#E8DCC0] p-2 mx-auto [&>svg]:w-full [&>svg]:h-full [&>svg]:block"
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
                              onClick={() => void handleRequestQr(selectedTask)}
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
                    {selectedTask.multiline ? (
                      <textarea
                        rows={4}
                        value={answerInput}
                        onChange={(e) => setAnswerInput(e.target.value)}
                        placeholder="Enter exact multiline output..."
                        disabled={!isRunning || busy}
                        className="w-full px-4 py-3 rounded-xl bg-[#FFFDF8] border border-[#D7C9AA] font-mono text-sm text-[#17364C] focus:border-[#004B59] focus:bg-white focus:outline-none"
                      />
                    ) : (
                      <input
                        type="text"
                        value={answerInput}
                        onChange={(e) => setAnswerInput(e.target.value)}
                        placeholder="Enter your answer..."
                        disabled={!isRunning || busy}
                        className="w-full px-4 py-3 rounded-xl bg-[#FFFDF8] border border-[#D7C9AA] text-base sm:text-sm text-[#17364C] focus:border-[#004B59] focus:bg-white focus:outline-none"
                      />
                    )}
                    <button
                      type="submit"
                      disabled={!isRunning || busy || !answerInput.trim()}
                      className="w-full py-3 rounded-xl bg-[#004B59] hover:bg-[#003A48] text-[#FFF4DF] text-sm font-bold inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-45 transition-colors"
                    >
                      <Send className="w-4 h-4" />
                      {busy ? 'Verifying...' : 'Submit Answer'}
                    </button>
                  </form>
                )}
              </>
            )}
          </div>
        </div>
      )}

      {/* Enlarged Fullscreen Pure White QR Modal */}
      {enlargeQr && qrState && (
        <div
          data-testid="enlarged-qr-modal"
          className="fixed inset-0 z-[70] bg-white flex flex-col items-center justify-center p-4 sm:p-6 text-center space-y-4 overflow-y-auto"
        >
          <div className="max-w-md w-full space-y-3">
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-[#004B59] text-[#FFF4DF] text-xs font-extrabold uppercase tracking-wider">
              {qrState.taskId} &bull; {team.name}
            </div>
            <h3 className="text-lg font-extrabold text-[#17364C]">{qrState.taskTitle}</h3>
            {qrState.station && <p className="text-xs font-semibold text-[#5A6E7E]">Station: {qrState.station}</p>}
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
                <span className="text-[#B4232C]">QR Expired — generate a fresh QR</span>
              )}
            </div>
            <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
              {selectedTask && (
                <button
                  type="button"
                  disabled={!isRunning || qrBusy}
                  onClick={() => void handleRequestQr(selectedTask)}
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

      {/* 3D Flip-Card Fragment Unlocked Modal */}
      {revealedTileId && team.posterVersion && (
        <div className="fixed inset-0 z-[60] bg-[#002D38]/75 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-sm text-center space-y-4">
            <div className="inline-flex items-center gap-2 px-3.5 py-1 rounded-full bg-[#D9AE39] text-[#002D38] text-xs font-extrabold uppercase tracking-wider shadow">
              <Sparkles className="w-3.5 h-3.5" /> Poster Fragment Unlocked! ({team.fragments.length}/16)
            </div>

            <div className={`flip-card w-60 h-60 mx-auto ${cardFlipped ? 'flipped' : ''}`}>
              <div className="flip-card-inner rounded-2xl">
                <div className="flip-card-face rounded-2xl bg-gradient-to-br from-[#004B59] to-[#002D38] border-4 border-[#D9AE39] flex flex-col items-center justify-center p-6 text-[#FFF4DF] shadow-2xl">
                  <Puzzle className="w-14 h-14 text-[#D9AE39] mb-2" />
                  <div className="text-xs font-extrabold uppercase tracking-[0.18em]">FULL HOUSE</div>
                </div>
                <div className="flip-card-face flip-card-back rounded-2xl bg-white border-4 border-[#D9AE39] p-2 shadow-2xl flex flex-col">
                  <div className="flex-1 rounded-xl overflow-hidden border border-[#E8DCC0]">
                    <FragmentImage
                      version={team.posterVersion}
                      tileId={revealedTileId}
                      runId={team.runId}
                      teamId={team.id}
                      className="w-full h-full object-cover"
                    />
                  </div>
                </div>
              </div>
            </div>

            <button
              type="button"
              onClick={() => setRevealedTileId(null)}
              className="px-6 py-2.5 rounded-xl bg-[#FFF4DF] hover:bg-white text-[#003A48] text-sm font-extrabold cursor-pointer shadow-lg transition-colors"
            >
              Continue
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
