import { useEffect, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, ChevronLeft, ChevronRight, History, KeyRound, Lock, RefreshCw, Send, Sparkles } from 'lucide-react';
import type { TeamFullState } from '../../types';
import { ApiError, apiRequest, newIdempotencyKey } from '../../lib/api';
import { recordDiagnostic } from '../../lib/diagnostics';
import { formatLocalTime } from '../../lib/time';
import { normalizeBranding } from '../../lib/normalize';
import { useToast } from '../ui/ToastProvider';

export function Round1Unlock({
  state,
  onRefresh,
}: {
  state: TeamFullState;
  onRefresh: () => Promise<void>;
}) {
  const { pushToast } = useToast();
  const dossiers = Array.isArray(state.round1?.dossiers) ? state.round1.dossiers : [];
  const allSolved = Boolean(state.round1?.allSolved);
  const currentQuestionOrder = Number(state.round1?.currentQuestionOrder || 1);
  const tz = normalizeBranding(state.event?.branding).timezone;

  const clampOrder = (order: number) => {
    if (dossiers.length === 0) return 1;
    return Math.min(Math.max(1, order), dossiers.length);
  };

  const [selectedOrder, setSelectedOrder] = useState<number>(() => clampOrder(currentQuestionOrder));
  const [answerText, setAnswerText] = useState('');
  const [unlockCode, setUnlockCode] = useState('');
  const [busyAnswer, setBusyAnswer] = useState(false);
  const [busyCode, setBusyCode] = useState(false);
  const [inlineError, setInlineError] = useState<string | null>(null);
  const submitLockRef = useRef(false);

  // Follow the active question automatically when a question is solved
  useEffect(() => {
    if (dossiers.length === 0) return;
    setSelectedOrder(clampOrder(currentQuestionOrder));
    setAnswerText('');
  }, [currentQuestionOrder, dossiers.length]);

  const isRunning = state.event?.status === 'RUNNING';
  const activeDossier = dossiers.find((d) => d.order === selectedOrder) || dossiers[0] || null;
  const activeAttempts = Array.isArray(activeDossier?.attempts) ? activeDossier.attempts : [];

  function handleSelectQuestion(targetOrder: number) {
    const safeOrder = clampOrder(targetOrder);
    const target = dossiers.find((d) => d.order === safeOrder);
    if (!target) return;
    if (!target.unlocked) {
      pushToast('info', `Solve Question ${Math.max(1, safeOrder - 1)} first to unlock Question ${safeOrder}.`);
      return;
    }
    recordDiagnostic({
      category: 'ROUND1_QUESTION',
      action: `SelectQuestion:${safeOrder}`,
      message: `Switched view to Q${safeOrder}`,
      entityId: state.team?.id,
    });
    setInlineError(null);
    setSelectedOrder(safeOrder);
  }

  async function handleSubmitQuestion(e: React.FormEvent) {
    e.preventDefault();
    if (submitLockRef.current || busyAnswer) return;
    if (!activeDossier || activeDossier.solved || !activeDossier.unlocked) return;
    if (!answerText.trim()) {
      pushToast('error', 'Enter an answer before submitting.');
      return;
    }
    submitLockRef.current = true;
    setBusyAnswer(true);
    setInlineError(null);
    try {
      const res = await apiRequest<{
        ok: boolean;
        correct: boolean;
        revealedChar?: string;
        nextQuestionOrder?: number;
        allSolved?: boolean;
        isRetryPenalty?: boolean;
        penaltyApplied?: number;
        newScore?: number;
        message: string;
      }>('/api/unlock/answer', {
        method: 'POST',
        authKind: 'team',
        body: {
          questionId: activeDossier.id,
          answer: answerText.trim(),
          idempotencyKey: newIdempotencyKey(),
        },
      });
      pushToast(
        res.correct ? 'success' : 'error',
        res.message ||
          (res.correct
            ? `Correct! Revealed character: ${res.revealedChar || ''}`
            : res.isRetryPenalty && res.penaltyApplied
              ? `Incorrect answer — -${res.penaltyApplied} pt retry penalty applied (Score: ${res.newScore ?? ''}).`
              : 'Incorrect answer. Try again!')
      );
      if (res.correct) {
        setAnswerText('');
        if (typeof res.nextQuestionOrder === 'number') {
          setSelectedOrder(clampOrder(res.nextQuestionOrder));
        }
      }
      await onRefresh();
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : 'Failed to submit answer. Your progress is safe — please retry.';
      setInlineError(msg);
      pushToast('error', msg);
      recordDiagnostic({
        category: 'ROUND1_QUESTION',
        action: `SubmitQ${activeDossier.order}`,
        message: msg,
        entityId: state.team?.id,
        error: err,
      });
    } finally {
      submitLockRef.current = false;
      setBusyAnswer(false);
    }
  }

  async function handleVerifyCode(e: React.FormEvent) {
    e.preventDefault();
    if (!unlockCode.trim() || busyCode) return;
    setBusyCode(true);
    setInlineError(null);
    try {
      const res = await apiRequest<{ unlocked: boolean; message?: string }>('/api/unlock/code', {
        method: 'POST',
        authKind: 'team',
        body: { code: unlockCode.trim().toUpperCase(), idempotencyKey: newIdempotencyKey() },
      });
      if (!res.unlocked) {
        const msg = res.message || 'Passcode does not match your solved dossier sequence.';
        setInlineError(msg);
        pushToast('error', msg);
      } else {
        pushToast('success', res.message || 'Round 2 — BINGO MAYHEM unlocked!');
      }
      await onRefresh();
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : 'Invalid unlock code';
      setInlineError(msg);
      pushToast('error', msg);
      recordDiagnostic({
        category: 'ROUND1_QUESTION',
        action: 'VerifyUnlockCode',
        message: msg,
        entityId: state.team?.id,
        error: err,
      });
    } finally {
      setBusyCode(false);
    }
  }

  const solvedCount = dossiers.filter((d) => d.solved).length;
  const nextDossier = activeDossier ? dossiers.find((d) => d.order === activeDossier.order + 1) : null;
  const prevDossier = activeDossier ? dossiers.find((d) => d.order === activeDossier.order - 1) : null;

  if (dossiers.length === 0) {
    return (
      <div className="fh-card p-6 sm:p-8 bg-white text-center space-y-3">
        <KeyRound className="w-8 h-8 text-[#D9AE39] mx-auto" />
        <h3 className="text-base font-extrabold text-[#17364C]">Round 1 Questions Loading</h3>
        <p className="text-xs sm:text-sm text-[#4E6272]">
          No Round 1 questions are available for this session yet. Tap below to resynchronize cleanly.
        </p>
        <button
          type="button"
          onClick={() => void onRefresh()}
          className="px-4 py-2 rounded-xl bg-[#004B59] text-[#FFF4DF] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
        >
          <RefreshCw className="w-3.5 h-3.5" /> Refresh Questions
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-4 sm:space-y-5">
      {/* Header & Revealed Key Slots */}
      <div className="fh-card p-4 sm:p-6 bg-white">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="space-y-1">
            <span className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-[0.14em] text-[#004B59]">
              <KeyRound className="w-3.5 h-3.5 text-[#D9AE39]" /> Round 1 — UNLOCK (Sequential 1 to 5)
            </span>
            <h2 className="text-lg sm:text-xl font-bold text-[#17364C]">
              Solve each clue in order to collect your 5-character key
            </h2>
            <p className="text-xs sm:text-sm text-[#4E6272]">
              Progress: <span className="font-bold text-[#004B59]">{solvedCount}/{dossiers.length} solved</span>. Solved questions lock permanently with full attempt history preserved.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 sm:gap-2 self-start md:self-auto" aria-label="Collected code characters">
            {dossiers.map((d) => (
              <button
                key={d.id}
                type="button"
                disabled={!d.unlocked}
                onClick={() => handleSelectQuestion(d.order)}
                title={d.unlocked ? `View Question ${d.order}` : `Question ${d.order} locked`}
                className={`w-10 h-11 sm:w-11 sm:h-12 rounded-xl border-2 flex flex-col items-center justify-center transition-all ${
                  d.solved
                    ? 'bg-[#004B59] border-[#D9AE39] text-[#FFF4DF] shadow-sm cursor-pointer'
                    : d.isCurrent
                      ? 'bg-[#FFF4DF] border-[#004B59] text-[#004B59] ring-2 ring-[#D9AE39]/40 cursor-pointer'
                      : 'bg-[#F6F2E8] border-[#E3DCCB] text-[#9BA8B4] cursor-not-allowed'
                } ${activeDossier?.order === d.order ? 'scale-105' : ''}`}
              >
                <span className="text-[9px] font-semibold uppercase leading-none opacity-80">Q{d.order}</span>
                <span className="font-mono text-base font-extrabold leading-tight mt-0.5">
                  {d.solved ? d.revealedChar : d.unlocked ? '?' : '•'}
                </span>
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* All 5 Solved Celebration + Master Unlock Code */}
      {allSolved && (
        <div className="rounded-2xl border-2 border-[#D9AE39] bg-gradient-to-br from-[#004B59] to-[#003A48] p-5 sm:p-6 text-[#FFF4DF] shadow-lg">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div className="space-y-1.5">
              <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-[#D9AE39] text-[#002D38] text-[11px] font-extrabold uppercase tracking-wider">
                <Sparkles className="w-3.5 h-3.5" /> Ready for Round 2
              </div>
              <h3 className="text-base sm:text-lg font-extrabold tracking-tight text-white">
                ALL FIVE QUESTIONS SOLVED! YOUR FIVE-CHARACTER CODE IS READY.
              </h3>
              <p className="text-xs sm:text-sm text-[#FFF4DF]/80">
                Combine your five earned characters in question order (Q1 through Q5) and enter the 5-character code to unlock your 5×5 Bingo Mayhem card.
              </p>
            </div>
            <form onSubmit={handleVerifyCode} className="flex flex-col sm:flex-row gap-2.5 shrink-0">
              <input
                type="text"
                maxLength={5}
                value={unlockCode}
                onChange={(e) => setUnlockCode(e.target.value.toUpperCase())}
                placeholder="5-CHAR KEY"
                disabled={!isRunning || busyCode}
                aria-label="Five-character unlock code"
                className="w-full sm:w-44 px-4 py-3 rounded-xl bg-white text-[#17364C] border-2 border-[#D9AE39] font-mono text-base font-bold uppercase tracking-[0.22em] text-center focus:outline-none disabled:opacity-60"
              />
              <button
                type="submit"
                disabled={!isRunning || busyCode || unlockCode.trim().length < 5}
                className="px-5 py-3 rounded-xl bg-[#D9AE39] hover:bg-[#e5be4f] text-[#002D38] text-sm font-extrabold uppercase tracking-wider cursor-pointer disabled:opacity-45 transition-colors"
              >
                {busyCode ? 'Unlocking...' : 'Unlock Round 2'}
              </button>
            </form>
          </div>
        </div>
      )}

      {inlineError && (
        <div className="rounded-xl bg-[#FEECEC] border border-[#B4232C]/35 p-3.5 flex items-center justify-between gap-3 text-xs font-semibold text-[#B4232C]">
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>{inlineError}</span>
          </div>
          <button
            type="button"
            onClick={() => {
              setInlineError(null);
              void onRefresh();
            }}
            className="px-3 py-1 rounded-lg bg-white border border-[#B4232C]/35 text-[#B4232C] cursor-pointer shrink-0"
          >
            Retry Sync
          </button>
        </div>
      )}

      {/* Active / Selected Sequential Question Card */}
      {activeDossier && (
        <div className="fh-card p-5 sm:p-6 bg-white space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#EFE7D6] pb-3.5">
            <div className="flex items-center gap-2.5">
              <span className="px-2.5 py-1 rounded-lg bg-[#004B59] text-[#FFF4DF] font-mono text-xs font-bold">
                Question {activeDossier.order} of {dossiers.length}
              </span>
              <span className="text-xs font-semibold text-[#6A7B89] uppercase tracking-wider">
                {activeDossier.dossierTag}
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
              {prevDossier && (
                <button
                  type="button"
                  onClick={() => handleSelectQuestion(prevDossier.order)}
                  className="px-2.5 py-1 rounded-lg border border-[#D7C9AA] bg-[#FFFDF8] hover:border-[#004B59] text-[11px] font-bold text-[#17364C] inline-flex items-center gap-1 cursor-pointer"
                >
                  <ChevronLeft className="w-3.5 h-3.5" /> Prev
                </button>
              )}
              {nextDossier && (
                <button
                  type="button"
                  disabled={!nextDossier.unlocked}
                  onClick={() => handleSelectQuestion(nextDossier.order)}
                  title={nextDossier.unlocked ? `Next Question (Q${nextDossier.order})` : 'Solve current question to unlock next'}
                  className="px-2.5 py-1 rounded-lg border border-[#D7C9AA] bg-[#FFFDF8] hover:border-[#004B59] text-[11px] font-bold text-[#17364C] inline-flex items-center gap-1 cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
                >
                  Next Question <ChevronRight className="w-3.5 h-3.5" />
                </button>
              )}
              {activeDossier.solved ? (
                <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#E8F5EF] border border-[#2E6F5E]/30 text-[#1D5B4B] text-xs font-bold">
                  <CheckCircle2 className="w-3.5 h-3.5" /> Locked &amp; Solved — Key: <span className="font-mono">{activeDossier.revealedChar}</span>
                </span>
              ) : (
                <span className="text-xs font-semibold text-[#8F6510] bg-[#FFF6DB] px-2.5 py-1 rounded-full border border-[#D9AE39]/45">
                  Attempts: {activeDossier.attemptsUsed}/{activeDossier.maxRetries}
                </span>
              )}
            </div>
          </div>

          <div className="space-y-2.5 min-w-0">
            <h3 className="text-[clamp(1.05rem,2.5vw,1.25rem)] font-bold text-[#17364C] break-words">{activeDossier.title}</h3>
            <p className="text-base text-[#344B5E] leading-relaxed whitespace-pre-wrap break-words">
              {activeDossier.prompt}
            </p>
            {activeDossier.hint && (
              <div className="rounded-xl bg-[#FFF9EE] border border-[#D9AE39]/45 px-3.5 py-2.5 text-sm text-[#8F6510] font-medium break-words">
                <strong className="font-bold">Hint:</strong> {activeDossier.hint}
              </div>
            )}
          </div>

          {!activeDossier.solved ? (
            <form onSubmit={handleSubmitQuestion} className="space-y-3">
              <div className="flex flex-col sm:flex-row gap-2.5">
                <input
                  type="text"
                  value={answerText}
                  onChange={(e) => setAnswerText(e.target.value)}
                  placeholder="Type your answer..."
                  disabled={!isRunning || busyAnswer || activeDossier.attemptsUsed >= activeDossier.maxRetries}
                  aria-label={`Answer for Question ${activeDossier.order}`}
                  className="w-full flex-1 px-4 py-3 rounded-xl bg-[#FFFDF8] border border-[#D7C9AA] text-base sm:text-sm text-[#17364C] focus:border-[#004B59] focus:bg-white focus:outline-none disabled:opacity-50"
                />
                <button
                  type="submit"
                  disabled={!isRunning || busyAnswer || !answerText.trim() || activeDossier.attemptsUsed >= activeDossier.maxRetries}
                  className="w-full sm:w-auto px-5 py-3 rounded-xl bg-[#004B59] hover:bg-[#003A48] text-[#FFF4DF] text-sm font-bold inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-45 transition-colors shrink-0"
                >
                  <Send className="w-4 h-4" />
                  {busyAnswer ? 'Checking...' : 'Submit Answer'}
                </button>
              </div>
              {activeDossier.attemptsUsed >= activeDossier.maxRetries && (
                <p className="text-xs font-semibold text-[#B4232C]">
                  Maximum attempts reached for this question. Ask an event administrator if you need assistance.
                </p>
              )}
            </form>
          ) : (
            <div className="rounded-xl bg-[#F4EFE4] border border-[#E3DCCB] p-3.5 flex items-center gap-2.5 text-xs text-[#344B5E]">
              <Lock className="w-4 h-4 text-[#2E6F5E] shrink-0" />
              <span>
                This question is complete and locked. Revealed key character:{' '}
                <strong className="font-mono text-[#004B59]">{activeDossier.revealedChar}</strong>.
              </span>
            </div>
          )}

          {/* Read-only Submission History */}
          {activeAttempts.length > 0 && (
            <div className="pt-2 border-t border-[#EFE7D6] space-y-2">
              <div className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-[#5A6E7E]">
                <History className="w-3.5 h-3.5" /> Submission History ({activeAttempts.length})
              </div>
              <div className="space-y-1.5">
                {activeAttempts.map((att, idx) => (
                  <div
                    key={att.id}
                    className={`flex items-center justify-between gap-3 px-3 py-2 rounded-lg border text-xs ${
                      att.isCorrect
                        ? 'bg-[#E8F5EF] border-[#2E6F5E]/30 text-[#1D5B4B]'
                        : 'bg-[#FFF9EE] border-[#E8DCC0] text-[#4E6272]'
                    }`}
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="font-mono text-[11px] opacity-70">#{idx + 1}</span>
                      <span className="font-mono font-semibold truncate">{att.submittedAnswer}</span>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <span className="font-semibold">{att.isCorrect ? 'Accepted' : 'Incorrect'}</span>
                      <span className="text-[11px] opacity-70 tabular-nums">{formatLocalTime(att.createdAt, tz)}</span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Locked Next Questions Preview Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-5 gap-2">
        {dossiers.map((d) => (
          <button
            key={d.id}
            type="button"
            disabled={!d.unlocked}
            onClick={() => handleSelectQuestion(d.order)}
            className={`text-left p-3 rounded-xl border transition-all ${
              activeDossier?.order === d.order
                ? 'bg-white border-[#004B59] ring-2 ring-[#004B59]/15'
                : d.solved
                  ? 'bg-[#E8F5EF]/60 border-[#2E6F5E]/25 hover:border-[#2E6F5E]'
                  : d.unlocked
                    ? 'bg-[#FFF9EE] border-[#D9AE39]'
                    : 'bg-[#F4EFE4]/70 border-[#E3DCCB] opacity-65 cursor-not-allowed'
            }`}
          >
            <div className="flex items-center justify-between text-[11px] font-bold">
              <span className="text-[#004B59]">Q{d.order}</span>
              {d.solved ? (
                <CheckCircle2 className="w-3.5 h-3.5 text-[#2E6F5E]" />
              ) : !d.unlocked ? (
                <Lock className="w-3.5 h-3.5 text-[#8E9CA8]" />
              ) : (
                <span className="text-[#B88B1E]">Active</span>
              )}
            </div>
            <div className="text-xs font-semibold text-[#17364C] truncate mt-1">
              {d.unlocked ? d.title : 'Locked until previous solved'}
            </div>
          </button>
        ))}
      </div>
    </div>
  );
}
