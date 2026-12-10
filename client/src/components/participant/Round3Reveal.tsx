import { useEffect, useRef, useState } from 'react';
import { Award, CheckCircle2, Loader2, Move, Send, Sparkles, Trophy } from 'lucide-react';
import type { PublicEventCurrent, TeamWorkspace } from '../../types';
import { callCommand, FunctionCallError } from '../../lib/firebase';
import { useToast } from '../ui/ToastProvider';
import { FragmentImage } from '../FragmentImage';

interface DragSession {
  sourceIdx: number;
  tileId: string;
  pointerX: number;
  pointerY: number;
  active: boolean;
}

const CONFETTI_COLORS = ['#D9AE39', '#004B59', '#2E6F5E', '#B4232C', '#FFF4DF'];

/**
 * Round 3 — Strictly ONE single 4×4 mixed puzzle matrix.
 * Zero separate tray, zero second board. Dragging or tapping any two tiles swaps their positions directly in place.
 */
export function Round3Reveal({
  team,
  event,
}: {
  team: TeamWorkspace;
  event: PublicEventCurrent;
}) {
  const { pushToast } = useToast();
  const [board, setBoard] = useState<string[]>(team.board || []);
  const [revision, setRevision] = useState<number>(team.boardRevision || 0);
  const [saving, setSaving] = useState(false);
  const [syncPendingRetry, setSyncPendingRetry] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [selectedSwapIdx, setSelectedSwapIdx] = useState<number | null>(null);
  const [lastCheckAligned, setLastCheckAligned] = useState<number | null>(null);

  const [drag, setDrag] = useState<DragSession | null>(null);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const dragRef = useRef<DragSession | null>(null);
  dragRef.current = drag;
  const startCoordRef = useRef<{ x: number; y: number; pointerId: number } | null>(null);

  const boardRef = useRef<string[]>(team.board || []);
  const serverRevisionRef = useRef<number>(team.boardRevision || 0);
  const lastAckRevisionRef = useRef<number>(team.boardRevision || 0);
  const dirtyRef = useRef(false);
  const debounceTimerRef = useRef<number | null>(null);
  const inFlightRef = useRef<Promise<void> | null>(null);
  const selectedSwapIdxRef = useRef<number | null>(null);
  selectedSwapIdxRef.current = selectedSwapIdx;

  useEffect(() => {
    const incomingRev = team.boardRevision || 0;
    serverRevisionRef.current = Math.max(serverRevisionRef.current, incomingRev);
    const externalAdminUpdate =
      team.stage !== 'REVEAL' || (!dirtyRef.current && !inFlightRef.current && incomingRev > lastAckRevisionRef.current);
    if (externalAdminUpdate && !drag?.active) {
      const next = team.board || [];
      boardRef.current = next;
      lastAckRevisionRef.current = incomingRev;
      dirtyRef.current = false;
      setBoard(next);
      setRevision(incomingRev);
      setSelectedSwapIdx(null);
      setLastCheckAligned(null);
      setSyncPendingRetry(false);
    }
  }, [team.board, team.boardRevision, team.stage, drag?.active]);

  useEffect(() => {
    return () => {
      if (debounceTimerRef.current !== null) {
        window.clearTimeout(debounceTimerRef.current);
      }
    };
  }, []);

  const isFinished = team.stage === 'FINISHED';
  const canEdit = team.stage === 'REVEAL' && (event.status === 'RUNNING' || event.status === 'COMPLETED') && !submitting;

  async function flushBoardSync(): Promise<void> {
    if (inFlightRef.current) {
      return inFlightRef.current;
    }
    const runLoop = (async () => {
      setSaving(true);
      try {
        while (dirtyRef.current) {
          const snapshot = [...boardRef.current];
          dirtyRef.current = false;
          const res = await callCommand<{ ok: boolean; boardRevision: number }>({
            action: 'board',
            runId: team.runId,
            team: team.id,
            board: snapshot,
            revision: serverRevisionRef.current,
          });
          if (typeof res.boardRevision === 'number') {
            serverRevisionRef.current = Math.max(serverRevisionRef.current, res.boardRevision);
            lastAckRevisionRef.current = Math.max(lastAckRevisionRef.current, res.boardRevision);
            setRevision(res.boardRevision);
          }
          setSyncPendingRetry(false);
        }
      } catch {
        // Keep local swaps intact on transient 5G/network drop; Submit sends the latest board directly.
        dirtyRef.current = true;
        setSyncPendingRetry(true);
      } finally {
        setSaving(false);
        inFlightRef.current = null;
      }
    })();
    inFlightRef.current = runLoop;
    return runLoop;
  }

  function scheduleBoardSync() {
    if (debounceTimerRef.current !== null) {
      window.clearTimeout(debounceTimerRef.current);
    }
    debounceTimerRef.current = window.setTimeout(() => {
      debounceTimerRef.current = null;
      void flushBoardSync();
    }, 180);
  }

  function commitSwap(idxA: number, idxB: number) {
    const cur = boardRef.current;
    if (!canEdit || idxA === idxB || idxA < 0 || idxB < 0 || idxA >= cur.length || idxB >= cur.length) return;
    const nextBoard = [...cur];
    [nextBoard[idxA], nextBoard[idxB]] = [nextBoard[idxB], nextBoard[idxA]];
    boardRef.current = nextBoard;
    dirtyRef.current = true;
    setBoard(nextBoard);
    setSyncPendingRetry(false);
    scheduleBoardSync();
  }

  const commitSwapRef = useRef(commitSwap);
  commitSwapRef.current = commitSwap;

  function findSlotIndex(clientX: number, clientY: number): number | null {
    const els = document.elementsFromPoint(clientX, clientY);
    for (const el of els) {
      const attr = (el as HTMLElement).getAttribute?.('data-matrix-slot');
      if (attr !== null && attr !== undefined) {
        const n = Number(attr);
        if (!Number.isNaN(n)) return n;
      }
    }
    return null;
  }

  function handlePointerDown(e: React.PointerEvent, idx: number, tileId: string) {
    if (!canEdit || e.button > 0) return;
    startCoordRef.current = { x: e.clientX, y: e.clientY, pointerId: e.pointerId };
    setDrag({
      sourceIdx: idx,
      tileId,
      pointerX: e.clientX,
      pointerY: e.clientY,
      active: false,
    });
  }

  useEffect(() => {
    if (!drag) return;

    const handleMove = (e: PointerEvent) => {
      if (startCoordRef.current && e.pointerId !== startCoordRef.current.pointerId) return;
      const cur = dragRef.current;
      const start = startCoordRef.current;
      if (!cur) return;

      if (!cur.active && start) {
        if (Math.hypot(e.clientX - start.x, e.clientY - start.y) > 8) {
          setDrag({ ...cur, active: true, pointerX: e.clientX, pointerY: e.clientY });
          setSelectedSwapIdx(null);
          setHoverIdx(findSlotIndex(e.clientX, e.clientY));
        }
        return;
      }

      setDrag({ ...cur, pointerX: e.clientX, pointerY: e.clientY });
      setHoverIdx(findSlotIndex(e.clientX, e.clientY));
    };

    const handleUp = (e: PointerEvent) => {
      if (startCoordRef.current && e.pointerId !== startCoordRef.current.pointerId) return;
      const cur = dragRef.current;
      setDrag(null);
      setHoverIdx(null);
      startCoordRef.current = null;
      if (!cur) return;

      if (cur.active) {
        const target = findSlotIndex(e.clientX, e.clientY);
        if (target !== null && target !== cur.sourceIdx) {
          commitSwapRef.current(cur.sourceIdx, target);
        }
      } else {
        // Tap / click-to-swap accessible fallback
        const curSel = selectedSwapIdxRef.current;
        if (curSel === null) {
          setSelectedSwapIdx(cur.sourceIdx);
        } else if (curSel === cur.sourceIdx) {
          setSelectedSwapIdx(null);
        } else {
          setSelectedSwapIdx(null);
          commitSwapRef.current(curSel, cur.sourceIdx);
        }
      }
    };

    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', handleUp);
    window.addEventListener('pointercancel', handleUp);
    return () => {
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', handleUp);
      window.removeEventListener('pointercancel', handleUp);
    };
  }, [Boolean(drag)]);

  async function handleSubmitPuzzle() {
    if (!canEdit || boardRef.current.length !== 16) return;
    setSubmitting(true);
    try {
      if (debounceTimerRef.current !== null) {
        window.clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = null;
      }
      if (inFlightRef.current) {
        await inFlightRef.current.catch(() => {});
      }
      const res = await callCommand<{ correct: boolean; alignedCount?: number; place?: number | null; boardRevision?: number }>({
        action: 'submit',
        runId: team.runId,
        team: team.id,
        board: [...boardRef.current],
        revision: serverRevisionRef.current,
      });
      if (typeof res.boardRevision === 'number') {
        serverRevisionRef.current = Math.max(serverRevisionRef.current, res.boardRevision);
        lastAckRevisionRef.current = Math.max(lastAckRevisionRef.current, res.boardRevision);
        dirtyRef.current = false;
        setRevision(res.boardRevision);
        setSyncPendingRetry(false);
      }
      if (res.correct) {
        if (res.place === 1) {
          pushToast('success', 'FULL HOUSE WINNER — 1ST PLACE!');
        } else if (res.place === 2) {
          pushToast('success', 'FULL HOUSE RUNNER-UP — 2ND PLACE!');
        } else {
          pushToast('success', 'Poster validated! Winner and Runner-Up spots have already been awarded.');
        }
      } else {
        setLastCheckAligned(res.alignedCount ?? null);
        pushToast('info', 'Not quite aligned yet — keep swapping fragments and try again!');
      }
    } catch (err) {
      pushToast('error', err instanceof FunctionCallError ? err.message : 'Submission error');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="space-y-4 sm:space-y-5 relative select-none">
      {isFinished && (
        <div className="relative overflow-hidden rounded-2xl border-2 border-[#D9AE39] bg-gradient-to-br from-[#004B59] via-[#003A48] to-[#002D38] p-5 sm:p-7 text-[#FFF4DF] shadow-xl">
          <div className="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden="true">
            {Array.from({ length: 20 }).map((_, i) => (
              <span
                key={i}
                className="absolute top-0 w-2.5 h-3.5 rounded-xs"
                style={{
                  left: `${(i * 4.9) % 100}%`,
                  backgroundColor: CONFETTI_COLORS[i % CONFETTI_COLORS.length],
                }}
              />
            ))}
          </div>

          <div className="relative z-10 flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div className="space-y-2">
              <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-[#D9AE39] text-[#002D38] text-xs font-extrabold uppercase tracking-wider">
                {team.place === 1 ? <Trophy className="w-4 h-4" /> : <Award className="w-4 h-4" />}
                {team.place === 1
                  ? '1ST PLACE — OFFICIAL WINNER!'
                  : team.place === 2
                    ? '2ND PLACE — RUNNER-UP!'
                    : 'POSTER RECONSTRUCTED'}
              </div>
              <h2 className="text-xl sm:text-2xl font-extrabold tracking-tight text-white">
                {team.place === 1
                  ? 'CONGRATULATIONS! YOU ARE THE FULL HOUSE CHAMPION!'
                  : team.place === 2
                    ? 'GREAT FINISH! YOU CLAIMED RUNNER-UP!'
                    : 'YOUR MYSTERY POSTER RECONSTRUCTION IS VALIDATED!'}
              </h2>
            </div>
            <Sparkles className="w-12 h-12 text-[#D9AE39] shrink-0 hidden md:block" />
          </div>
        </div>
      )}

      {/* Header */}
      <div className="fh-card p-4 sm:p-5 bg-white">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <span className="text-[11px] font-bold uppercase tracking-[0.14em] text-[#004B59]">
              Round 3 — THE REVEAL (Single 4×4 Mixed Matrix)
            </span>
            <h2 className="text-base sm:text-lg font-bold text-[#17364C] mt-0.5">
              Swap fragments directly inside the 4×4 matrix until the poster aligns
            </h2>
            <p className="text-xs text-[#4E6272] mt-0.5">
              {canEdit
                ? 'Drag any tile onto another occupied tile to swap them (or tap two tiles to swap).'
                : 'Poster locked cleanly.'}
            </p>
          </div>
          <div className="flex items-center gap-2.5 shrink-0">
            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#5A6E7E]">
              {saving ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-[#004B59]" /> Syncing...
                </>
              ) : syncPendingRetry ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 text-[#8F6510]" /> Saved locally (will sync on submit)
                </>
              ) : (
                <>
                  <CheckCircle2 className="w-3.5 h-3.5 text-[#2E6F5E]" /> Synced (rev {revision})
                </>
              )}
            </span>
          </div>
        </div>
      </div>

      {/* SINGLE 4x4 MIXED MATRIX (NO SEPARATE TRAY, NO DUPLICATE BOARD) */}
      <div className="fh-card p-3 sm:p-5 bg-white space-y-4 max-w-xl mx-auto">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs font-bold uppercase tracking-wider text-[#17364C] inline-flex items-center gap-1.5">
            <Move className="w-3.5 h-3.5 text-[#004B59]" /> 4×4 Mystery Poster Matrix
          </span>
          {lastCheckAligned !== null && !isFinished && (
            <span className="px-2.5 py-1 rounded-lg bg-[#FFF9EE] border border-[#D9AE39]/45 text-xs font-bold text-[#8F6510]">
              Aligned pieces: {lastCheckAligned}/16
            </span>
          )}
        </div>

        <div
          data-testid="round3-single-matrix"
          className={`grid grid-cols-4 mx-auto w-full max-w-[480px] rounded-xl overflow-hidden border-2 transition-all ${
            isFinished ? 'gap-0 border-[#D9AE39] shadow-xl' : 'gap-1 sm:gap-2 p-1.5 sm:p-2 bg-[#FFF9EE] border-[#E3DCCB]'
          }`}
        >
          {board.map((tileId, idx) => {
            const isHover = hoverIdx === idx && drag?.active && drag.sourceIdx !== idx;
            const isDraggingThis = drag?.active && drag.sourceIdx === idx;
            const isSelected = selectedSwapIdx === idx;

            return (
              <div
                key={`${idx}:${tileId}`}
                data-matrix-slot={idx}
                onPointerDown={(e) => handlePointerDown(e, idx, tileId)}
                style={{ touchAction: canEdit ? 'none' : 'auto' }}
                className={`relative aspect-square overflow-hidden transition-all ${
                  isFinished
                    ? 'rounded-none border-0'
                    : `rounded-lg border-2 ${
                        isSelected
                          ? 'border-[#D9AE39] ring-2 ring-[#D9AE39] scale-[1.02]'
                          : isHover
                            ? 'border-[#2E6F5E] ring-2 ring-[#2E6F5E]/60 scale-[1.02]'
                            : 'border-[#004B59]/45 bg-white'
                      }`
                } ${canEdit ? 'cursor-grab active:cursor-grabbing' : ''} ${isDraggingThis ? 'opacity-35' : 'opacity-100'}`}
              >
                <FragmentImage
                  version={team.posterVersion}
                  tileId={tileId}
                  runId={team.runId}
                  teamId={team.id}
                  className="w-full h-full object-cover pointer-events-none"
                />
              </div>
            );
          })}
        </div>

        {!isFinished && (
          <div className="flex flex-col sm:flex-row items-center justify-between gap-3 pt-2 border-t border-[#EFE7D6]">
            <p className="text-xs text-[#5A6E7E]">
              Swap any tiles until all 16 pieces form the complete mystery poster, then submit.
            </p>
            <button
              type="button"
              disabled={!canEdit || board.length !== 16}
              onClick={() => void handleSubmitPuzzle()}
              className="w-full sm:w-auto px-6 py-3 rounded-xl bg-[#004B59] hover:bg-[#003A48] text-[#FFF4DF] text-sm font-extrabold uppercase tracking-wider inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-45 transition-colors shadow-sm"
            >
              <Send className="w-4 h-4 text-[#D9AE39]" />
              {submitting ? 'Validating Poster...' : 'Submit Reconstruction'}
            </button>
          </div>
        )}
      </div>

      {drag?.active && (
        <div
          className="fixed z-[80] pointer-events-none w-20 h-20 sm:w-24 sm:h-24 -translate-x-1/2 -translate-y-1/2 rounded-xl overflow-hidden border-2 border-[#D9AE39] shadow-2xl ring-4 ring-[#004B59]/25 scale-105"
          style={{ left: drag.pointerX, top: drag.pointerY }}
        >
          <FragmentImage
            version={team.posterVersion}
            tileId={drag.tileId}
            runId={team.runId}
            teamId={team.id}
            className="w-full h-full object-cover"
          />
        </div>
      )}
    </div>
  );
}
