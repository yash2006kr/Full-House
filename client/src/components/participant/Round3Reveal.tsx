import { useEffect, useState } from 'react';
import { AlertCircle, CheckCircle2, Eraser, Sparkles, Trophy, Undo2 } from 'lucide-react';
import type { PuzzlePlacement, TeamFullState } from '../../types';
import { apiRequest, ApiError } from '../../lib/api';
import { FragmentImage } from '../FragmentImage';
import { ConfirmDialog } from '../ui/ConfirmDialog';
import { useToast } from '../ui/ToastProvider';
import { StatusBadge } from '../ui/StatusBadge';

interface Round3Props {
  data: TeamFullState;
  onStateUpdate: (next: TeamFullState) => void;
}

export function Round3Reveal({ data, onStateUpdate }: Round3Props) {
  const { pushToast } = useToast();
  const [board, setBoard] = useState<(PuzzlePlacement | null)[]>(() => new Array(16).fill(null));
  const [selection, setSelection] = useState<{ type: 'tray'; opaqueId: string } | { type: 'slot'; slotIndex: number } | null>(null);
  const [saving, setSaving] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{ ok: boolean; msg: string } | null>(null);
  const [dragPayload, setDragPayload] = useState<{ type: 'tray'; opaqueId: string } | { type: 'slot'; slotIndex: number } | null>(null);
  const [confirmClearOpen, setConfirmClearOpen] = useState(false);

  useEffect(() => {
    const next = new Array<PuzzlePlacement | null>(16).fill(null);
    for (const p of data.round3.placements) {
      if (p.slotIndex >= 0 && p.slotIndex < 16) {
        next[p.slotIndex] = p;
      }
    }
    setBoard(next);
  }, [data.round3.placements]);

  const placedIds = new Set(board.filter(Boolean).map((p) => p!.opaqueId));
  const trayFragments = data.round3.fragments.filter((f) => !placedIds.has(f.opaqueId));
  const occupiedCount = board.filter(Boolean).length;
  const allowRotation = data.event.gameplay.allowFragmentRotation;
  const isFinished = data.team.state === 'FINISHED';
  const blockedByWinner =
    Boolean(data.event.winner) &&
    data.event.winner?.teamId !== data.team.id &&
    data.event.gameplay.stopSubmissionsAfterWinner;

  async function persistPlacements(nextBoard: (PuzzlePlacement | null)[]) {
    setBoard(nextBoard);
    setSaving(true);
    const payload: PuzzlePlacement[] = [];
    nextBoard.forEach((p, idx) => {
      if (p) payload.push({ ...p, slotIndex: idx });
    });
    try {
      const res = await apiRequest<{ ok: boolean; state: TeamFullState }>('/api/reveal/placements', {
        method: 'PUT',
        authKind: 'team',
        body: { placements: payload },
      });
      onStateUpdate(res.state);
    } catch (err) {
      setFeedback({
        ok: false,
        msg: err instanceof ApiError ? err.message : 'Failed to save placement to server.',
      });
    } finally {
      setSaving(false);
    }
  }

  function applyMove(source: { type: 'tray'; opaqueId: string } | { type: 'slot'; slotIndex: number }, targetSlot: number) {
    if (isFinished || blockedByWinner) return;
    const next = [...board];
    if (source.type === 'tray') {
      next[targetSlot] = {
        slotIndex: targetSlot,
        opaqueId: source.opaqueId,
        rotationDeg: 0,
        mirrorH: false,
        mirrorV: false,
      };
      setSelection({ type: 'slot', slotIndex: targetSlot });
    } else {
      if (source.slotIndex === targetSlot) {
        setSelection(null);
        return;
      }
      const temp = next[targetSlot];
      next[targetSlot] = next[source.slotIndex] ? { ...next[source.slotIndex]!, slotIndex: targetSlot } : null;
      next[source.slotIndex] = temp ? { ...temp, slotIndex: source.slotIndex } : null;
      setSelection({ type: 'slot', slotIndex: targetSlot });
    }
    void persistPlacements(next);
  }

  function handleSlotClick(slotIndex: number) {
    if (!selection) {
      if (board[slotIndex]) setSelection({ type: 'slot', slotIndex });
      return;
    }
    applyMove(selection, slotIndex);
  }

  function returnSelectedToTray() {
    if (!selection || selection.type !== 'slot') return;
    const next = [...board];
    next[selection.slotIndex] = null;
    setSelection(null);
    void persistPlacements(next);
  }

  function transformSelected(op: 'rot' | 'mirrorH' | 'mirrorV') {
    if (!allowRotation || !selection || selection.type !== 'slot') return;
    const piece = board[selection.slotIndex];
    if (!piece) return;
    const next = [...board];
    next[selection.slotIndex] = {
      ...piece,
      rotationDeg: op === 'rot' ? (piece.rotationDeg + 90) % 360 : piece.rotationDeg,
      mirrorH: op === 'mirrorH' ? !piece.mirrorH : piece.mirrorH,
      mirrorV: op === 'mirrorV' ? !piece.mirrorV : piece.mirrorV,
    };
    void persistPlacements(next);
  }

  async function submitBingo() {
    if (occupiedCount !== 16) return;
    setSubmitting(true);
    setFeedback(null);
    const placements: PuzzlePlacement[] = board.map((p, idx) => ({
      ...p!,
      slotIndex: idx,
    }));
    try {
      const res = await apiRequest<{
        correct: boolean;
        isWinner?: boolean;
        message?: string;
        correctSlotsCount?: number;
        state?: TeamFullState;
      }>('/api/reveal/submit', {
        method: 'POST',
        authKind: 'team',
        body: { placements },
      });
      if (res.state) onStateUpdate(res.state);
      if (res.correct) {
        const msg = res.isWinner
          ? 'BINGO confirmed! Your team is the official winner of Full House!'
          : 'Poster verified! Another team claimed first place earlier.';
        setFeedback({ ok: true, msg });
        pushToast('success', msg);
      } else {
        const hintStr =
          typeof res.correctSlotsCount === 'number'
            ? ` (${res.correctSlotsCount}/16 fragments currently in correct positions)`
            : '';
        setFeedback({
          ok: false,
          msg: `${res.message || 'Incorrect arrangement.'}${hintStr}`,
        });
      }
    } catch (err) {
      setFeedback({
        ok: false,
        msg: err instanceof ApiError ? err.message : 'Network error submitting BINGO. Please retry.',
      });
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="saas-card p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <span className="text-xs font-semibold uppercase tracking-wider text-[#4263EB]">Round 3 of 3</span>
            <StatusBadge value={isFinished ? 'FINISHED' : 'REVEAL_ACTIVE'} />
          </div>
          <h1 className="text-xl sm:text-2xl font-bold text-[#172033]">The Reveal — Final Reconstruction</h1>
          <p className="text-sm text-[#687386]">
            All 25 tasks verified and Fragment #16 unsealed. Reassemble all 16 fragments in the 4×4 board and submit first to win.
          </p>
        </div>
        <div className="text-xs font-semibold text-[#172033] tabular-nums bg-[#F7F8FA] border border-[#E5E9F0] px-3.5 py-2 rounded-lg shrink-0">
          Placed: {occupiedCount} / 16
        </div>
      </div>

      {/* Main Workspace */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Tray (4 cols) */}
        <div className="lg:col-span-4 saas-card p-4 sm:p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-[#172033]">Fragment Tray</h2>
            <span className="text-xs font-medium text-[#687386] tabular-nums">{trayFragments.length} remaining</span>
          </div>

          <div className="grid grid-cols-4 lg:grid-cols-3 gap-2 min-h-[120px] p-2.5 rounded-xl bg-[#F7F8FA] border border-[#E5E9F0]">
            {trayFragments.length === 0 ? (
              <div className="col-span-full flex items-center justify-center text-xs font-medium text-[#15966B] py-6">
                All 16 fragments placed on the board
              </div>
            ) : (
              trayFragments.map((frag) => {
                const isSel = selection?.type === 'tray' && selection.opaqueId === frag.opaqueId;
                return (
                  <button
                    key={frag.opaqueId}
                    draggable={!isFinished && !blockedByWinner}
                    onDragStart={() => setDragPayload({ type: 'tray', opaqueId: frag.opaqueId })}
                    onClick={() => setSelection({ type: 'tray', opaqueId: frag.opaqueId })}
                    className={`relative aspect-[4/5] rounded-lg overflow-hidden border transition-all cursor-pointer bg-white ${
                      isSel
                        ? 'ring-2 ring-[#4263EB] border-[#4263EB]'
                        : 'border-[#E5E9F0] hover:border-[#4263EB]/60'
                    }`}
                  >
                    <FragmentImage opaqueId={frag.opaqueId} className="w-full h-full object-cover" />
                    {frag.isFinalSealed && (
                      <span className="absolute bottom-1 right-1 px-1 py-0.5 rounded bg-[#D99124] text-white text-[8px] font-bold">
                        FINAL
                      </span>
                    )}
                  </button>
                );
              })
            )}
          </div>

          <p className="text-xs text-[#687386] leading-relaxed">
            Tap or drag any fragment into a board slot. Tap two board slots to swap their pieces. Placements save automatically.
          </p>
        </div>

        {/* 4x4 Reconstruction Board (8 cols) */}
        <div className="lg:col-span-8 space-y-4">
          {/* Action Toolbar */}
          <div className="saas-card p-3 flex flex-wrap items-center justify-between gap-2">
            <div className="text-xs font-medium text-[#687386]">
              {saving ? (
                <span className="text-[#4263EB]">Saving board state...</span>
              ) : selection?.type === 'slot' ? (
                <span className="text-[#172033]">Selected Slot #{selection.slotIndex + 1}</span>
              ) : selection?.type === 'tray' ? (
                <span className="text-[#4263EB]">Tap a slot below to place selected fragment</span>
              ) : (
                <span>Tap a fragment to select, then tap a slot</span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {allowRotation && (
                <>
                  <button
                    onClick={() => transformSelected('rot')}
                    disabled={selection?.type !== 'slot'}
                    className="px-2.5 py-1.5 rounded-lg bg-white border border-[#E5E9F0] text-xs font-medium text-[#172033] disabled:opacity-40 cursor-pointer"
                  >
                    Rotate 90°
                  </button>
                  <button
                    onClick={() => transformSelected('mirrorH')}
                    disabled={selection?.type !== 'slot'}
                    className="px-2.5 py-1.5 rounded-lg bg-white border border-[#E5E9F0] text-xs font-medium text-[#172033] disabled:opacity-40 cursor-pointer"
                  >
                    Flip H
                  </button>
                </>
              )}
              <button
                onClick={returnSelectedToTray}
                disabled={selection?.type !== 'slot' || isFinished || blockedByWinner}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-white border border-[#E5E9F0] text-xs font-medium text-[#172033] hover:bg-[#F7F8FA] disabled:opacity-40 cursor-pointer"
              >
                <Undo2 className="w-3.5 h-3.5" /> Return to Tray
              </button>
              <button
                onClick={() => setConfirmClearOpen(true)}
                disabled={occupiedCount === 0 || isFinished || blockedByWinner}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-white border border-[#E5E9F0] text-xs font-medium text-[#D94B55] hover:bg-[#FEF2F2] disabled:opacity-40 cursor-pointer"
              >
                <Eraser className="w-3.5 h-3.5" /> Clear Board
              </button>
            </div>
          </div>

          {/* 4x4 Grid */}
          <div className="saas-card p-3 sm:p-5">
            <div className="w-full max-w-[440px] mx-auto aspect-[4/5] bg-[#F7F8FA] rounded-xl border border-[#E5E9F0] p-2">
              <div className="grid grid-cols-4 grid-rows-4 gap-1.5 w-full h-full">
                {board.map((piece, slotIdx) => {
                  const isSel = selection?.type === 'slot' && selection.slotIndex === slotIdx;
                  return (
                    <div
                      key={slotIdx}
                      onDragOver={(e) => e.preventDefault()}
                      onDrop={(e) => {
                        e.preventDefault();
                        if (dragPayload) {
                          applyMove(dragPayload, slotIdx);
                          setDragPayload(null);
                        }
                      }}
                      onClick={() => handleSlotClick(slotIdx)}
                      className={`relative w-full h-full rounded-lg border flex items-center justify-center overflow-hidden cursor-pointer transition-all ${
                        isSel
                          ? 'ring-2 ring-[#4263EB] border-[#4263EB]'
                          : piece
                            ? 'border-[#CBD3E1] bg-white'
                            : 'border-dashed border-[#CBD3E1] bg-white hover:border-[#4263EB]'
                      }`}
                    >
                      {piece ? (
                        <div
                          draggable={!isFinished && !blockedByWinner}
                          onDragStart={() => setDragPayload({ type: 'slot', slotIndex: slotIdx })}
                          className="w-full h-full"
                        >
                          <FragmentImage
                            opaqueId={piece.opaqueId}
                            className="w-full h-full object-cover"
                            style={{
                              transform: `rotate(${piece.rotationDeg}deg) scale(${piece.mirrorH ? -1 : 1}, ${
                                piece.mirrorV ? -1 : 1
                              })`,
                            }}
                          />
                        </div>
                      ) : (
                        <span className="text-xs font-medium text-[#CBD3E1] select-none">{slotIdx + 1}</span>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          </div>

          {feedback && (
            <div
              className={`p-4 rounded-xl border flex items-center gap-2.5 text-sm font-medium ${
                feedback.ok
                  ? 'bg-[#ECFDF5] border-[#15966B]/30 text-[#15966B]'
                  : 'bg-[#FEF2F2] border-[#D94B55]/30 text-[#D94B55]'
              }`}
            >
              {feedback.ok ? <CheckCircle2 className="w-5 h-5 shrink-0" /> : <AlertCircle className="w-5 h-5 shrink-0" />}
              <span>{feedback.msg}</span>
            </div>
          )}

          {isFinished ? (
            <div className="p-4 rounded-xl bg-[#ECFDF5] border border-[#15966B]/30 flex items-center justify-center gap-2 text-sm font-semibold text-[#15966B]">
              <Trophy className="w-5 h-5" />
              <span>
                {data.event.winner?.teamId === data.team.id
                  ? 'Official Winner — Poster Reconstructed!'
                  : 'Poster Reconstruction Verified'}
              </span>
            </div>
          ) : (
            <button
              onClick={() => void submitBingo()}
              disabled={occupiedCount !== 16 || submitting || blockedByWinner || data.event.status !== 'RUNNING'}
              className="w-full py-3.5 rounded-xl bg-[#4263EB] hover:bg-[#3651C9] text-white text-sm font-semibold disabled:opacity-40 cursor-pointer flex items-center justify-center gap-2 shadow-sm"
            >
              <Sparkles className="w-4 h-4" />
              {submitting
                ? 'Validating Arrangement...'
                : occupiedCount === 16
                  ? 'Call BINGO! — Submit Final Poster'
                  : `Place all 16 fragments to submit (${occupiedCount}/16)`}
            </button>
          )}
        </div>
      </div>

      <ConfirmDialog
        open={confirmClearOpen}
        title="Clear Reconstruction Board?"
        description="All placed fragments will be returned to your fragment tray. You can rearrange them again immediately."
        confirmLabel="Clear Board"
        variant="warning"
        onConfirm={async () => {
          setConfirmClearOpen(false);
          setSelection(null);
          await persistPlacements(new Array(16).fill(null));
        }}
        onCancel={() => setConfirmClearOpen(false)}
      />
    </div>
  );
}
