import { useState } from 'react';
import { CheckCircle2, KeyRound, Lock, ArrowRight, AlertCircle } from 'lucide-react';
import type { TeamFullState } from '../../types';
import { apiRequest, ApiError, newIdempotencyKey } from '../../lib/api';
import { useToast } from '../ui/ToastProvider';
import { StatusBadge } from '../ui/StatusBadge';

interface Round1Props {
  data: TeamFullState;
  onStateUpdate: (next: TeamFullState) => void;
  onGoRound2: () => void;
}

export function Round1Unlock({ data, onStateUpdate, onGoRound2 }: Round1Props) {
  const { pushToast } = useToast();
  const [inputs, setInputs] = useState<Record<string, string>>({});
  const [submittingId, setSubmittingId] = useState<string | null>(null);
  const [feedbackByQ, setFeedbackByQ] = useState<Record<string, { ok: boolean; msg: string }>>({});
  const [unlockCode, setUnlockCode] = useState('');
  const [codeBusy, setCodeBusy] = useState(false);
  const [codeError, setCodeError] = useState<string | null>(null);

  const solvedCount = data.round1.dossiers.filter((d) => d.solved).length;
  const totalCount = data.round1.dossiers.length;
  const alreadyUnlocked = !['REGISTERED', 'UNLOCK_ACTIVE'].includes(data.team.state);
  const disabledPlay = data.event.status !== 'RUNNING' || alreadyUnlocked;
  const pct = totalCount > 0 ? Math.round((solvedCount / totalCount) * 100) : 0;

  async function submitDossier(questionId: string) {
    const val = (inputs[questionId] || '').trim();
    if (!val) return;
    setSubmittingId(questionId);
    setFeedbackByQ((prev) => ({ ...prev, [questionId]: { ok: true, msg: 'Checking answer...' } }));

    try {
      const res = await apiRequest<{
        correct: boolean;
        revealedChar: string | null;
        attemptsUsed: number;
        maxRetries: number;
        state: TeamFullState;
      }>('/api/unlock/answer', {
        method: 'POST',
        authKind: 'team',
        body: { questionId, answer: val, idempotencyKey: newIdempotencyKey() },
      });
      onStateUpdate(res.state);
      if (res.correct) {
        setFeedbackByQ((prev) => ({
          ...prev,
          [questionId]: { ok: true, msg: `Correct — revealed character "${res.revealedChar}"` },
        }));
        pushToast('success', `Dossier solved! Character "${res.revealedChar}" unlocked.`);
      } else {
        setFeedbackByQ((prev) => ({
          ...prev,
          [questionId]: {
            ok: false,
            msg: `Incorrect answer (${res.attemptsUsed}/${res.maxRetries} attempts used).`,
          },
        }));
      }
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : 'Network error. Please retry.';
      setFeedbackByQ((prev) => ({ ...prev, [questionId]: { ok: false, msg } }));
    } finally {
      setSubmittingId(null);
    }
  }

  async function submitFinalCode(e: React.FormEvent) {
    e.preventDefault();
    if (!unlockCode.trim()) return;
    setCodeBusy(true);
    setCodeError(null);
    try {
      const res = await apiRequest<{ unlocked: boolean; state: TeamFullState }>('/api/unlock/code', {
        method: 'POST',
        authKind: 'team',
        body: { code: unlockCode.trim() },
      });
      onStateUpdate(res.state);
      pushToast('success', 'Round 2 (Bingo Mayhem) unlocked!');
      onGoRound2();
    } catch (err) {
      setCodeError(err instanceof ApiError ? err.message : 'Failed to validate unlock code. Please retry.');
    } finally {
      setCodeBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      {/* Stage Summary Header */}
      <div className="saas-card p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <span className="text-xs font-semibold uppercase tracking-wider text-[#4263EB]">Round 1 of 3</span>
            <StatusBadge value={alreadyUnlocked ? 'COMPLETED' : 'ACTIVE'} tone={alreadyUnlocked ? 'success' : 'accent'} />
          </div>
          <h1 className="text-xl sm:text-2xl font-bold text-[#172033]">The Unlock</h1>
          <p className="text-sm text-[#687386]">
            Solve all 5 investigation dossiers. Each solved dossier reveals one character of your 5-character Round 2 access code.
          </p>
        </div>

        <div className="sm:w-56 space-y-1.5 shrink-0">
          <div className="flex justify-between text-xs font-medium">
            <span className="text-[#687386]">Dossiers Solved</span>
            <span className="text-[#172033] font-semibold tabular-nums">
              {solvedCount} / {totalCount}
            </span>
          </div>
          <div className="w-full h-2 rounded-full bg-[#F1F3F7] overflow-hidden">
            <div
              className="h-full bg-[#4263EB] rounded-full transition-all duration-300"
              style={{ width: `${pct}%` }}
            />
          </div>
        </div>
      </div>

      {/* 5 Dossier Cards */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {data.round1.dossiers.map((d) => {
          const fb = feedbackByQ[d.id];
          const isBusy = submittingId === d.id;
          return (
            <div
              key={d.id}
              className={`saas-card p-5 flex flex-col justify-between gap-4 ${
                d.solved ? 'border-[#15966B]/35 bg-[#ECFDF5]/35' : ''
              }`}
            >
              <div className="space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-[#687386]">Dossier {d.order}</span>
                  {d.solved ? (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[#ECFDF5] border border-[#15966B]/25 text-[#15966B] text-xs font-semibold">
                      <CheckCircle2 className="w-3.5 h-3.5" /> Key: {d.revealedChar}
                    </span>
                  ) : (
                    <span className="text-xs text-[#687386] tabular-nums">
                      {d.attemptsUsed}/{d.maxRetries} tries
                    </span>
                  )}
                </div>

                <h2 className="text-base font-semibold text-[#172033]">{d.title}</h2>
                <p className="text-sm text-[#687386] leading-relaxed">{d.prompt}</p>
              </div>

              {d.solved ? (
                <div className="px-3.5 py-2.5 rounded-lg bg-white border border-[#15966B]/25 flex items-center justify-between">
                  <span className="text-xs font-medium text-[#15966B]">Verified</span>
                  <span className="font-mono text-base font-bold text-[#172033]">{d.revealedChar}</span>
                </div>
              ) : (
                <div className="space-y-2 pt-1">
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={inputs[d.id] || ''}
                      onChange={(e) => setInputs((prev) => ({ ...prev, [d.id]: e.target.value }))}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') void submitDossier(d.id);
                      }}
                      disabled={disabledPlay || isBusy}
                      placeholder="Type your answer..."
                      className="flex-1 min-w-0 px-3 py-2.5 rounded-lg bg-[#F7F8FA] border border-[#E5E9F0] text-sm text-[#172033] focus:bg-white focus:border-[#4263EB] focus:outline-none disabled:opacity-50"
                    />
                    <button
                      type="button"
                      onClick={() => void submitDossier(d.id)}
                      disabled={disabledPlay || isBusy || !(inputs[d.id] || '').trim()}
                      className="px-4 py-2.5 rounded-lg bg-[#4263EB] hover:bg-[#3651C9] text-white text-sm font-semibold disabled:opacity-40 cursor-pointer shrink-0"
                    >
                      {isBusy ? '...' : 'Verify'}
                    </button>
                  </div>
                  {fb && (
                    <p className={`text-xs font-medium ${fb.ok ? 'text-[#15966B]' : 'text-[#D94B55]'}`}>
                      {fb.msg}
                    </p>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Final 5-Character Unlock Code Box */}
      <div className="saas-card p-5 sm:p-6 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#4263EB]">
              <KeyRound className="w-4 h-4" /> Final Unlock Code
            </div>
            <h3 className="text-lg font-semibold text-[#172033]">Enter 5-Character Team Code</h3>
            <p className="text-sm text-[#687386]">
              Combine the recovered characters from Dossiers 1–5 in order to open Round 2.
            </p>
          </div>

          <div className="flex items-center gap-2">
            {data.round1.dossiers.map((d) => (
              <div
                key={d.id}
                className={`w-10 h-11 rounded-lg border flex items-center justify-center font-mono text-base font-bold ${
                  d.solved
                    ? 'bg-[#EEF2FF] border-[#4263EB]/40 text-[#4263EB]'
                    : 'bg-[#F7F8FA] border-[#E5E9F0] text-[#687386]'
                }`}
              >
                {d.solved ? d.revealedChar : '•'}
              </div>
            ))}
          </div>
        </div>

        {alreadyUnlocked ? (
          <div className="p-4 rounded-xl bg-[#ECFDF5] border border-[#15966B]/25 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="text-sm font-semibold text-[#15966B]">
              Round 1 complete — Bingo Mayhem is unlocked.
            </div>
            <button
              onClick={onGoRound2}
              className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-lg bg-[#15966B] text-white text-sm font-semibold hover:opacity-95 cursor-pointer"
            >
              Continue to Round 2 <ArrowRight className="w-4 h-4" />
            </button>
          </div>
        ) : (
          <form onSubmit={submitFinalCode} className="flex flex-col sm:flex-row gap-3">
            <input
              type="text"
              maxLength={5}
              value={unlockCode}
              onChange={(e) => setUnlockCode(e.target.value.toUpperCase())}
              disabled={!data.round1.allSolved || codeBusy || data.event.status !== 'RUNNING'}
              placeholder={data.round1.allSolved ? 'Enter 5-character code' : 'Solve all 5 dossiers first'}
              className="flex-1 px-4 py-3 rounded-lg bg-[#F7F8FA] border border-[#E5E9F0] font-mono text-center text-base tracking-[0.35em] text-[#172033] uppercase focus:bg-white focus:border-[#4263EB] focus:outline-none disabled:opacity-50"
            />
            <button
              type="submit"
              disabled={!data.round1.allSolved || codeBusy || unlockCode.trim().length < 5 || data.event.status !== 'RUNNING'}
              className="w-full sm:w-auto px-6 py-3 rounded-lg bg-[#4263EB] hover:bg-[#3651C9] text-white text-sm font-semibold disabled:opacity-40 cursor-pointer inline-flex items-center justify-center gap-2"
            >
              {!data.round1.allSolved && <Lock className="w-4 h-4" />}
              {codeBusy ? 'Unlocking...' : 'Unlock Round 2'}
            </button>
          </form>
        )}

        {codeError && (
          <div className="flex items-center gap-2 text-xs font-medium text-[#D94B55]">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{codeError}</span>
          </div>
        )}
      </div>
    </div>
  );
}
