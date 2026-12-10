import { useEffect, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, ChevronLeft, ChevronRight, KeyRound, Lock, Send, Sparkles } from 'lucide-react';
import type { PublicEventCurrent, TeamWorkspace } from '../../types';
import { callCommand, FunctionCallError } from '../../lib/firebase';
import { useToast } from '../ui/ToastProvider';

export function Round1Unlock({
  team,
  event,
}: {
  team: TeamWorkspace;
  event: PublicEventCurrent;
}) {
  const { pushToast } = useToast();
  const dossiers = Array.isArray(team.round1Dossiers) ? team.round1Dossiers : [];
  const allSolved = team.solved.length >= 5;
  const activeOrderFromServer = Math.min(5, team.solved.length + 1);

  const [selectedOrder, setSelectedOrder] = useState<number>(activeOrderFromServer);
  const [answerText, setAnswerText] = useState('');
  const [unlockCode, setUnlockCode] = useState('');
  const [busyAnswer, setBusyAnswer] = useState(false);
  const [busyCode, setBusyCode] = useState(false);
  const [inlineError, setInlineError] = useState<string | null>(null);
  const submitLockRef = useRef(false);

  useEffect(() => {
    setSelectedOrder(Math.min(Math.max(1, team.solved.length + 1), Math.max(1, dossiers.length)));
    setAnswerText('');
    if (team.solved.length === 0) setUnlockCode('');
    setInlineError(null);
  }, [team.solved.length, dossiers.length]);

  const isRunning = event.status === 'RUNNING';
  const activeDossier = dossiers.find((d) => d.order === selectedOrder) || dossiers[0] || null;
  const nextDossier = activeDossier ? dossiers.find((d) => d.order === activeDossier.order + 1) : null;
  const prevDossier = activeDossier ? dossiers.find((d) => d.order === activeDossier.order - 1) : null;

  function handleSelectQuestion(order: number) {
    const target = dossiers.find((d) => d.order === order);
    if (!target) return;
    if (!target.unlocked) {
      pushToast('info', `Solve Question ${Math.max(1, order - 1)} first to unlock Question ${order}.`);
      return;
    }
    setInlineError(null);
    setSelectedOrder(order);
  }

  async function handleSubmitQuestion(e: React.FormEvent) {
    e.preventDefault();
    if (submitLockRef.current || busyAnswer || !activeDossier || activeDossier.solved || !activeDossier.unlocked) return;
    const cleaned = answerText.trim();
    if (!cleaned) {
      pushToast('error', 'Enter an answer before submitting.');
      return;
    }
    submitLockRef.current = true;
    setBusyAnswer(true);
    setInlineError(null);
    try {
      const res = await callCommand<{ correct: boolean; revealedChar?: string | null }>({
        action: 'answer',
        runId: team.runId,
        team: team.id,
        task: activeDossier.id,
        answer: cleaned,
      });
      if (res.correct) {
        setAnswerText('');
        pushToast('success', `Correct! Revealed character: ${res.revealedChar || ''}`);
      } else {
        const penalty = event.policySummary?.tabSwitchPenaltyPoints ?? 0;
        const msg = penalty > 0 ? 'Incorrect answer — try again!' : 'Incorrect answer — try again!';
        setInlineError(msg);
        pushToast('error', msg);
      }
    } catch (err) {
      const msg = err instanceof FunctionCallError ? err.message : 'Unable to submit answer';
      setInlineError(msg);
      pushToast('error', msg);
    } finally {
      submitLockRef.current = false;
      setBusyAnswer(false);
    }
  }

  async function handleVerifyCode(e: React.FormEvent) {
    e.preventDefault();
    if (busyCode || !allSolved) return;
    const cleaned = unlockCode.trim().toUpperCase();
    if (cleaned.length < 5) {
      pushToast('error', 'Enter all 5 characters in question order (Q1–Q5).');
      return;
    }
    setBusyCode(true);
    setInlineError(null);
    try {
      const res = await callCommand<{ correct: boolean }>({
        action: 'unlock',
        runId: team.runId,
        team: team.id,
        answer: cleaned,
      });
      if (res.correct) {
        pushToast('success', 'Round 2 — BINGO MAYHEM unlocked!');
      } else {
        const msg = 'Passcode does not match your solved dossier sequence.';
        setInlineError(msg);
        pushToast('error', msg);
      }
    } catch (err) {
      const msg = err instanceof FunctionCallError ? err.message : 'Unlock failed';
      setInlineError(msg);
      pushToast('error', msg);
    } finally {
      setBusyCode(false);
    }
  }

  if (event.status === 'PREPARED') {
    return (
      <div className="fh-card p-6 sm:p-8 bg-white text-center space-y-2 border-2 border-[#D9AE39]/60">
        <KeyRound className="w-8 h-8 text-[#D9AE39] mx-auto" />
        <h3 className="text-base font-extrabold text-[#17364C]">Round 1 Locked Until Event Starts</h3>
        <p className="text-xs sm:text-sm text-[#4E6272]">
          Questions remain hidden until the organizer clicks Start Event. Confirm readiness in the waiting lobby above.
        </p>
      </div>
    );
  }

  if (dossiers.length === 0) {
    return (
      <div className="fh-card p-6 sm:p-8 bg-white text-center space-y-2">
        <KeyRound className="w-8 h-8 text-[#D9AE39] mx-auto" />
        <h3 className="text-base font-extrabold text-[#17364C]">Round 1 Questions Preparing</h3>
        <p className="text-xs sm:text-sm text-[#4E6272]">Waiting for active run dossier payload...</p>
      </div>
    );
  }

  return (
    <div className="space-y-4 sm:space-y-5">
      <div className="fh-card p-4 sm:p-6 bg-white">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="space-y-1 min-w-0">
            <span className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-[0.14em] text-[#004B59]">
              <KeyRound className="w-3.5 h-3.5 text-[#D9AE39]" /> Round 1 — UNLOCK (Set #{team.set})
            </span>
            <h2 className="text-lg sm:text-xl font-bold text-[#17364C]">
              Solve each clue sequentially to reveal your 5-character key
            </h2>
            <p className="text-xs sm:text-sm text-[#4E6272]">
              Progress: <strong className="text-[#004B59]">{team.solved.length}/5 solved</strong>. Correct answers lock permanently.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 sm:gap-2 self-start md:self-auto" aria-label="Collected code characters">
            {dossiers.map((d) => (
              <button
                key={d.id}
                type="button"
                disabled={!d.unlocked}
                onClick={() => handleSelectQuestion(d.order)}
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
                  {d.solved ? d.char : d.unlocked ? '?' : '•'}
                </span>
              </button>
            ))}
          </div>
        </div>
      </div>

      {allSolved && (
        <div className="rounded-2xl border-2 border-[#D9AE39] bg-gradient-to-br from-[#004B59] to-[#003A48] p-5 sm:p-6 text-[#FFF4DF] shadow-lg">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div className="space-y-1.5">
              <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-[#D9AE39] text-[#002D38] text-[11px] font-extrabold uppercase tracking-wider">
                <Sparkles className="w-3.5 h-3.5" /> Ready for Round 2
              </div>
              <h3 className="text-base sm:text-lg font-extrabold tracking-tight text-white">
                ALL FIVE QUESTIONS SOLVED! ENTER YOUR 5-CHARACTER CODE BELOW.
              </h3>
              <p className="text-xs sm:text-sm text-[#FFF4DF]/80">
                Combine your 5 revealed characters in order (Q1 through Q5) to unlock your 5×5 Bingo grid.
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
                className="w-full sm:w-auto px-5 py-3 rounded-xl bg-[#D9AE39] hover:bg-[#e5be4f] text-[#002D38] text-sm font-extrabold uppercase tracking-wider cursor-pointer disabled:opacity-45 transition-colors"
              >
                {busyCode ? 'Unlocking...' : 'Unlock Round 2'}
              </button>
            </form>
          </div>
        </div>
      )}

      {inlineError && (
        <div className="rounded-xl bg-[#FEECEC] border border-[#B4232C]/35 p-3.5 flex items-center gap-2 text-xs font-semibold text-[#B4232C]">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>{inlineError}</span>
        </div>
      )}

      {activeDossier && (
        <div className="fh-card p-4 sm:p-6 bg-white space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#EFE7D6] pb-3.5">
            <div className="flex items-center gap-2.5">
              <span className="px-2.5 py-1 rounded-lg bg-[#004B59] text-[#FFF4DF] font-mono text-xs font-bold">
                Question {activeDossier.order} of {dossiers.length}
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
                  className="px-2.5 py-1 rounded-lg border border-[#D7C9AA] bg-[#FFFDF8] hover:border-[#004B59] text-[11px] font-bold text-[#17364C] inline-flex items-center gap-1 cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
                >
                  Next Question <ChevronRight className="w-3.5 h-3.5" />
                </button>
              )}
              {activeDossier.solved && (
                <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#E8F5EF] border border-[#2E6F5E]/30 text-[#1D5B4B] text-xs font-bold">
                  <CheckCircle2 className="w-3.5 h-3.5" /> Key: <span className="font-mono">{activeDossier.char}</span>
                </span>
              )}
            </div>
          </div>

          <div className="space-y-2.5 min-w-0">
            <p className="text-base text-[#17364C] font-medium leading-relaxed whitespace-pre-wrap break-words">
              {activeDossier.prompt}
            </p>
            {activeDossier.hint && (
              <p className="text-xs sm:text-sm italic text-[#5A6E7E] bg-[#FFFDF8] border border-[#E8DCC0] rounded-xl px-3.5 py-2">
                Hint: {activeDossier.hint}
              </p>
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
                  disabled={!isRunning || busyAnswer}
                  aria-label={`Answer for Question ${activeDossier.order}`}
                  className="w-full flex-1 px-4 py-3 rounded-xl bg-[#FFFDF8] border border-[#D7C9AA] text-base sm:text-sm text-[#17364C] focus:border-[#004B59] focus:bg-white focus:outline-none disabled:opacity-50"
                />
                <button
                  type="submit"
                  disabled={!isRunning || busyAnswer || !answerText.trim()}
                  className="w-full sm:w-auto px-5 py-3 rounded-xl bg-[#004B59] hover:bg-[#003A48] text-[#FFF4DF] text-sm font-bold inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-45 transition-colors shrink-0"
                >
                  <Send className="w-4 h-4" />
                  {busyAnswer ? 'Checking...' : 'Submit Answer'}
                </button>
              </div>
              {!isRunning && (
                <p className="text-xs font-semibold text-[#8F6510]">
                  Competition timer must be running to submit answers.
                </p>
              )}
            </form>
          ) : (
            <div className="rounded-xl bg-[#F4EFE4] border border-[#E3DCCB] p-3.5 flex items-center gap-2.5 text-xs text-[#344B5E]">
              <Lock className="w-4 h-4 text-[#2E6F5E] shrink-0" />
              <span>
                Question solved and locked. Revealed key character:{' '}
                <strong className="font-mono text-[#004B59]">{activeDossier.char}</strong>.
              </span>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
