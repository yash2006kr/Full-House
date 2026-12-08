import { useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  GripVertical,
  Loader2,
  Move,
  RotateCw,
  Send,
  Sparkles,
  Trash2,
  Trophy,
} from 'lucide-react';
import type { PuzzlePlacement, TeamFullState } from '../../types';
import { ApiError, apiRequest, newIdempotencyKey } from '../../lib/api';
import { formatLocalTime } from '../../lib/time';
import { normalizeBranding } from '../../lib/normalize';
import { useToast } from '../ui/ToastProvider';
import { FragmentImage } from '../FragmentImage';

interface DragSession {
  opaqueId: string;
  sourceSlot: number | null; // null if dragged from tray
  pointerX: number;
  pointerY: number;
  active: boolean; // becomes true immediately for mouse/pen move >5px, or after 150ms hold for touch
}

const CONFETTI_COLORS = ['#D9AE39', '#004B59', '#FFF4DF', '#2E6F5E', '#E8C55A'];

export function Round3Reveal({
  state,
  onRefresh,
}: {
  state: TeamFullState;
  onRefresh: () => Promise<void>;
}) {
  const { pushToast } = useToast();
  const safePlacements = Array.isArray(state.round3?.placements) ? state.round3.placements : [];
  const safeFragments = Array.isArray(state.round3?.fragments) ? state.round3.fragments : [];
  const [placements, setPlacements] = useState<PuzzlePlacement[]>(safePlacements);
  const [saving, setSaving] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [lastCheckHint, setLastCheckHint] = useState<number | null>(null);
  const [showCelebrationOverlay, setShowCelebrationOverlay] = useState(false);

  // Unified Pointer Events drag state
  const [drag, setDrag] = useState<DragSession | null>(null);
  const [hoverSlot, setHoverSlot] = useState<number | null>(null);
  const [hoverTray, setHoverTray] = useState(false);

  const dragTimerRef = useRef<number | null>(null);
  const startCoordsRef = useRef<{ x: number; y: number; pointerId: number; pointerType: string } | null>(null);
  const dragRef = useRef<DragSession | null>(null);
  dragRef.current = drag;

  const isFinished = state.team.state === 'FINISHED';
  const allowRotation = state.event.gameplay.allowFragmentRotation;
  const isRunning = state.event.status === 'RUNNING';
  const canEdit = isRunning && !isFinished && state.round3.unlocked;

  // Sync placements from server unless currently dragging
  useEffect(() => {
    if (!dragRef.current?.active) {
      setPlacements(Array.isArray(state.round3?.placements) ? state.round3.placements : []);
    }
  }, [state.round3?.placements]);

  const placementBySlot = useMemo(() => {
    const map = new Map<number, PuzzlePlacement>();
    for (const p of placements) map.set(p.slotIndex, p);
    return map;
  }, [placements]);

  const placedOpaqueSet = useMemo(() => new Set(placements.map((p) => p.opaqueId)), [placements]);
  const trayFragments = useMemo(
    () => safeFragments.filter((f) => !placedOpaqueSet.has(f.opaqueId)),
    [safeFragments, placedOpaqueSet]
  );

  async function persistPlacements(next: PuzzlePlacement[]) {
    setPlacements(next);
    setSaving(true);
    try {
      await apiRequest('/api/reveal/placements', {
        method: 'PUT',
        authKind: 'team',
        body: { placements: next },
      });
    } catch (err) {
      pushToast('error', err instanceof ApiError ? err.message : 'Failed to save board state');
    } finally {
      setSaving(false);
    }
  }

  function applyDrop(opaqueId: string, sourceSlot: number | null, targetSlot: number | null) {
    if (!canEdit) return;
    if (targetSlot === null) {
      // Dropped onto tray -> remove from board if it came from a slot
      if (sourceSlot === null) return;
      const next = placements.filter((p) => p.opaqueId !== opaqueId);
      void persistPlacements(next);
      return;
    }

    if (sourceSlot === targetSlot) return;

    const existingTarget = placementBySlot.get(targetSlot);
    const existingSource = placements.find((p) => p.opaqueId === opaqueId);

    const filtered = placements.filter(
      (p) => p.opaqueId !== opaqueId && p.slotIndex !== targetSlot && (sourceSlot === null || p.slotIndex !== sourceSlot)
    );

    filtered.push({
      slotIndex: targetSlot,
      opaqueId,
      rotationDeg: existingSource?.rotationDeg ?? 0,
      mirrorH: existingSource?.mirrorH ?? false,
      mirrorV: existingSource?.mirrorV ?? false,
    });

    // If dropped on occupied slot and came from another board slot -> swap seamlessly!
    if (existingTarget && sourceSlot !== null) {
      filtered.push({
        slotIndex: sourceSlot,
        opaqueId: existingTarget.opaqueId,
        rotationDeg: existingTarget.rotationDeg,
        mirrorH: existingTarget.mirrorH,
        mirrorV: existingTarget.mirrorV,
      });
    }

    void persistPlacements(filtered);
  }

  function resolveDropTarget(clientX: number, clientY: number): { slot: number | null; tray: boolean } {
    const els = document.elementsFromPoint(clientX, clientY);
    for (const el of els) {
      const slotAttr = (el as HTMLElement).getAttribute?.('data-drop-slot');
      if (slotAttr !== null && slotAttr !== undefined) {
        const parsed = Number(slotAttr);
        if (!Number.isNaN(parsed)) return { slot: parsed, tray: false };
      }
      if ((el as HTMLElement).getAttribute?.('data-drop-tray') === 'true') {
        return { slot: null, tray: true };
      }
    }
    return { slot: null, tray: false };
  }

  function startPointerCandidate(
    e: React.PointerEvent,
    opaqueId: string,
    sourceSlot: number | null
  ) {
    if (!canEdit || e.button > 0) return;
    // Ignore button clicks inside slot tiles (like rotate/remove buttons)
    if ((e.target as HTMLElement).closest('button[data-tile-action="true"]')) return;

    if (dragTimerRef.current) clearTimeout(dragTimerRef.current);

    startCoordsRef.current = {
      x: e.clientX,
      y: e.clientY,
      pointerId: e.pointerId,
      pointerType: e.pointerType,
    };

    const initial: DragSession = {
      opaqueId,
      sourceSlot,
      pointerX: e.clientX,
      pointerY: e.clientY,
      active: false,
    };

    if (e.pointerType === 'touch') {
      // Short touch hold (~150ms) distinguishes intentional drag from page scroll on phones
      dragTimerRef.current = window.setTimeout(() => {
        setDrag({ ...initial, active: true });
        if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
          try {
            navigator.vibrate(18);
          } catch {
            // ignore
          }
        }
      }, 150);
      setDrag(initial);
    } else {
      setDrag(initial);
    }
  }

  useEffect(() => {
    if (!drag) return;

    const handleMove = (e: PointerEvent) => {
      if (startCoordsRef.current && e.pointerId !== startCoordsRef.current.pointerId) return;
      const current = dragRef.current;
      if (!current) return;

      const start = startCoordsRef.current;
      if (!current.active && start) {
        const dist = Math.hypot(e.clientX - start.x, e.clientY - start.y);
        if (start.pointerType === 'touch') {
          // If user scrolled noticeably before 150ms hold completed, cancel drag cleanly
          if (dist > 14) {
            if (dragTimerRef.current) clearTimeout(dragTimerRef.current);
            setDrag(null);
            setHoverSlot(null);
            setHoverTray(false);
            return;
          }
        } else if (dist > 5) {
          setDrag({ ...current, active: true, pointerX: e.clientX, pointerY: e.clientY });
          return;
        }
      }

      if (current.active) {
        e.preventDefault();
        setDrag({ ...current, pointerX: e.clientX, pointerY: e.clientY });
        const hit = resolveDropTarget(e.clientX, e.clientY);
        setHoverSlot(hit.slot);
        setHoverTray(hit.tray);
      }
    };

    const handleUp = (e: PointerEvent) => {
      if (dragTimerRef.current) clearTimeout(dragTimerRef.current);
      const current = dragRef.current;
      if (current?.active) {
        const hit = resolveDropTarget(e.clientX, e.clientY);
        if (hit.slot !== null) {
          applyDrop(current.opaqueId, current.sourceSlot, hit.slot);
        } else if (hit.tray) {
          applyDrop(current.opaqueId, current.sourceSlot, null);
        }
      }
      setDrag(null);
      setHoverSlot(null);
      setHoverTray(false);
      startCoordsRef.current = null;
    };

    window.addEventListener('pointermove', handleMove, { passive: false });
    window.addEventListener('pointerup', handleUp);
    window.addEventListener('pointercancel', handleUp);

    return () => {
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', handleUp);
      window.removeEventListener('pointercancel', handleUp);
    };
  }, [drag !== null]);

  function rotateSlot(slotIndex: number) {
    if (!canEdit || !allowRotation) return;
    const next = placements.map((p) =>
      p.slotIndex === slotIndex ? { ...p, rotationDeg: (p.rotationDeg + 90) % 360 } : p
    );
    void persistPlacements(next);
  }

  function removeFromSlot(slotIndex: number) {
    if (!canEdit) return;
    const next = placements.filter((p) => p.slotIndex !== slotIndex);
    void persistPlacements(next);
  }

  function quickPlaceFirstAvailable(opaqueId: string) {
    // Accessible fallback action for keyboard users only
    if (!canEdit) return;
    for (let s = 0; s < 16; s++) {
      if (!placementBySlot.has(s)) {
        applyDrop(opaqueId, null, s);
        return;
      }
    }
  }

  async function handleSubmitPuzzle() {
    if (placements.length < 16) {
      pushToast('error', `Place all 16 fragments (${placements.length}/16 placed) before submitting.`);
      return;
    }
    setSubmitting(true);
    try {
      const res = await apiRequest<{
        correct: boolean;
        isWinner?: boolean;
        message?: string;
        correctSlotsCount?: number;
      }>('/api/reveal/submit', {
        method: 'POST',
        authKind: 'team',
        body: { placements, idempotencyKey: newIdempotencyKey() },
      });
      if (res.correct) {
        setLastCheckHint(16);
        setShowCelebrationOverlay(true);
        pushToast('success', 'YOU DID IT! THE MYSTERY POSTER IS RECONSTRUCTED! SHOUT — BINGO!');
      } else {
        if (typeof res.correctSlotsCount === 'number') setLastCheckHint(res.correctSlotsCount);
        pushToast('error', res.message || 'Not quite aligned yet! Rearrange the fragments and try again.');
      }
      await onRefresh();
    } catch (err) {
      pushToast('error', err instanceof ApiError ? err.message : 'Submission error');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="space-y-4 sm:space-y-5 relative select-none">
      {/* Winner Celebration Banner / Confetti */}
      {(isFinished || showCelebrationOverlay) && (
        <div className="relative overflow-hidden rounded-2xl border-2 border-[#D9AE39] bg-gradient-to-br from-[#004B59] via-[#003A48] to-[#002D38] p-5 sm:p-7 text-[#FFF4DF] shadow-xl">
          {/* Confetti Particles */}
          <div className="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden="true">
            {Array.from({ length: 24 }).map((_, i) => (
              <span
                key={i}
                className="absolute top-0 w-2.5 h-3.5 rounded-xs"
                style={{
                  left: `${(i * 4.2) % 100}%`,
                  backgroundColor: CONFETTI_COLORS[i % CONFETTI_COLORS.length],
                  animation: `fh-confetti-fall ${2.4 + (i % 5) * 0.45}s linear ${(i % 6) * 0.25}s infinite`,
                }}
              />
            ))}
          </div>

          <div className="relative z-10 flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div className="space-y-2">
              <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-[#D9AE39] text-[#002D38] text-xs font-extrabold uppercase tracking-wider">
                <Trophy className="w-4 h-4" /> FULL HOUSE RECONSTRUCTED
              </div>
              <h2 className="text-xl sm:text-2xl font-extrabold tracking-tight text-white">
                YOU DID IT! THE MYSTERY POSTER IS RECONSTRUCTED! SHOUT — BINGO!
              </h2>
              <p className="text-sm sm:text-base font-bold text-[#D9AE39]">
                Call out BINGO! to the event organizers now.
              </p>
              <p className="text-xs text-[#FFF4DF]/80">
                Completed at {formatLocalTime(state.team.finishedAt, normalizeBranding(state.event?.branding).timezone)}
                {state.event.winner?.teamId === state.team.id
                  ? state.event.winner.confirmedByHost
                    ? ' • Official Winner Confirmed by Host!'
                    : ' • First valid reconstruction — awaiting host announcement!'
                  : ''}
              </p>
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
              Round 3 — THE REVEAL (4×4 Poster Reconstruction)
            </span>
            <h2 className="text-base sm:text-lg font-bold text-[#17364C] mt-0.5">
              Drag and drop all 16 pieces directly onto the 4×4 board
            </h2>
            <p className="text-xs text-[#4E6272] mt-0.5">
              {canEdit
                ? 'Desktop: click & drag pieces. Mobile: press-and-hold briefly, then drag to any slot (drop on occupied slots to swap).'
                : 'Poster board locked.'}
            </p>
          </div>
          <div className="flex items-center gap-2.5 shrink-0">
            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#5A6E7E]">
              {saving ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-[#004B59]" /> Saving...
                </>
              ) : (
                <>
                  <CheckCircle2 className="w-3.5 h-3.5 text-[#2E6F5E]" /> Auto-saved
                </>
              )}
            </span>
            <span className="font-mono text-xs font-extrabold px-3 py-1.5 rounded-lg bg-[#FFF6DB] border border-[#D9AE39]/50 text-[#8F6510]">
              {placements.length}/16 Placed
            </span>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* 4×4 RECONSTRUCTION BOARD */}
        <div className="lg:col-span-7 fh-card p-3 sm:p-5 bg-white space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-bold uppercase tracking-wider text-[#17364C] inline-flex items-center gap-1.5">
              <Move className="w-3.5 h-3.5 text-[#004B59]" /> Reconstruction Canvas (4×4)
            </span>
            {lastCheckHint !== null && !isFinished && (
              <span className="px-2.5 py-1 rounded-lg bg-[#FFF9EE] border border-[#D9AE39]/45 text-xs font-bold text-[#8F6510]">
                Last Check: {lastCheckHint}/16 aligned
              </span>
            )}
          </div>

          <div
            className={`grid grid-cols-4 mx-auto w-full max-w-[480px] rounded-xl overflow-hidden border-2 transition-all ${
              isFinished
                ? 'gap-0 border-[#D9AE39] shadow-xl'
                : 'gap-1 sm:gap-2 p-1.5 sm:p-2 bg-[#FFF9EE] border-[#E3DCCB]'
            }`}
          >
            {Array.from({ length: 16 }).map((_, slotIdx) => {
              const placed = placementBySlot.get(slotIdx);
              const isDropHighlight = hoverSlot === slotIdx && drag?.active;
              const isBeingDragged = drag?.active && drag.opaqueId === placed?.opaqueId;

              return (
                <div
                  key={slotIdx}
                  data-drop-slot={slotIdx}
                  className={`relative aspect-square overflow-hidden transition-all ${
                    isFinished
                      ? 'rounded-none border-0'
                      : `rounded-lg border-2 ${
                          isDropHighlight
                            ? 'border-[#D9AE39] bg-[#FFF6DB] ring-2 ring-[#D9AE39]/50 scale-[1.02]'
                            : placed
                              ? 'border-[#004B59]/45 bg-white'
                              : 'border-dashed border-[#D3C49E] bg-white/80'
                        }`
                  }`}
                >
                  {placed ? (
                    <div
                      onPointerDown={(e) => startPointerCandidate(e, placed.opaqueId, slotIdx)}
                      style={{ touchAction: canEdit ? 'none' : 'auto' }}
                      className={`w-full h-full relative ${canEdit ? 'cursor-grab active:cursor-grabbing' : ''} ${
                        isBeingDragged ? 'opacity-30' : 'opacity-100'
                      }`}
                    >
                      <FragmentImage
                        opaqueId={placed.opaqueId}
                        className="w-full h-full object-cover pointer-events-none"
                        style={{
                          transform: `rotate(${placed.rotationDeg}deg) scaleX(${placed.mirrorH ? -1 : 1}) scaleY(${placed.mirrorV ? -1 : 1})`,
                        }}
                      />

                      {canEdit && (
                        <div className="absolute top-0.5 right-0.5 sm:top-1 sm:right-1 flex items-center gap-0.5 sm:gap-1">
                          {allowRotation && (
                            <button
                              type="button"
                              data-tile-action="true"
                              onClick={() => rotateSlot(slotIdx)}
                              title="Rotate 90°"
                              aria-label={`Rotate piece in slot ${slotIdx + 1}`}
                              className="w-5 h-5 sm:w-6 sm:h-6 rounded-md bg-white/90 hover:bg-white text-[#003A48] shadow border border-[#E3DCCB] flex items-center justify-center cursor-pointer"
                            >
                              <RotateCw className="w-2.5 h-2.5 sm:w-3 sm:h-3" />
                            </button>
                          )}
                          <button
                            type="button"
                            data-tile-action="true"
                            onClick={() => removeFromSlot(slotIdx)}
                            title="Return to tray"
                            aria-label={`Remove piece from slot ${slotIdx + 1}`}
                            className="w-5 h-5 sm:w-6 sm:h-6 rounded-md bg-white/90 hover:bg-[#FEECEC] text-[#B4232C] shadow border border-[#E3DCCB] flex items-center justify-center cursor-pointer"
                          >
                            <Trash2 className="w-2.5 h-2.5 sm:w-3 sm:h-3" />
                          </button>
                        </div>
                      )}
                    </div>
                  ) : (
                    <div className="w-full h-full flex items-center justify-center pointer-events-none">
                      <span className="font-mono text-[11px] font-bold text-[#9BA8B4]">
                        {slotIdx + 1}
                      </span>
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {!isFinished && (
            <div className="flex flex-col sm:flex-row items-center justify-between gap-3 pt-2 border-t border-[#EFE7D6]">
              <p className="text-xs text-[#5A6E7E]">
                Place all 16 poster fragments in their exact grid positions, then submit.
              </p>
              <button
                type="button"
                disabled={!canEdit || submitting || placements.length < 16}
                onClick={handleSubmitPuzzle}
                className="w-full sm:w-auto px-6 py-3 rounded-xl bg-[#004B59] hover:bg-[#003A48] text-[#FFF4DF] text-sm font-extrabold uppercase tracking-wider inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-45 transition-colors shadow-sm"
              >
                <Send className="w-4 h-4 text-[#D9AE39]" />
                {submitting ? 'Verifying Poster...' : 'Submit Reconstruction'}
              </button>
            </div>
          )}
        </div>

        {/* FRAGMENT TRAY */}
        <div
          data-drop-tray="true"
          className={`lg:col-span-5 fh-card p-4 sm:p-5 space-y-3 transition-colors ${
            hoverTray && drag?.active ? 'bg-[#FFF6DB] border-2 border-[#D9AE39]' : 'bg-white'
          }`}
        >
          <div className="flex items-center justify-between border-b border-[#EFE7D6] pb-3">
            <div>
              <h3 className="text-sm font-bold text-[#17364C]">Fragment Tray ({trayFragments.length} remaining)</h3>
              <p className="text-xs text-[#5A6E7E]">Drag any fragment onto the board, or drag back here to unplace.</p>
            </div>
          </div>

          {trayFragments.length === 0 ? (
            <div className="rounded-xl bg-[#E8F5EF] border border-[#2E6F5E]/30 p-6 text-center text-xs font-semibold text-[#1D5B4B]">
              All 16 pieces are placed on the board! Drag pieces on the board to swap slots, or click Submit Reconstruction.
            </div>
          ) : (
            <div className="grid grid-cols-4 gap-2.5">
              {trayFragments.map((frag, idx) => {
                const isDraggingThis = drag?.active && drag.opaqueId === frag.opaqueId;
                return (
                  <div
                    key={frag.opaqueId}
                    onPointerDown={(e) => startPointerCandidate(e, frag.opaqueId, null)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        quickPlaceFirstAvailable(frag.opaqueId);
                      }
                    }}
                    tabIndex={canEdit ? 0 : -1}
                    role="button"
                    aria-label={`Draggable fragment ${idx + 1}. Press Space or drag onto a board slot.`}
                    style={{ touchAction: 'none' }}
                    className={`group relative aspect-square rounded-xl border-2 border-[#004B59]/40 bg-[#FFFDF8] overflow-hidden shadow-xs transition-transform ${
                      canEdit ? 'cursor-grab active:cursor-grabbing hover:border-[#D9AE39] hover:scale-[1.03]' : 'opacity-60'
                    } ${isDraggingThis ? 'opacity-30 scale-95' : ''}`}
                  >
                    <FragmentImage opaqueId={frag.opaqueId} className="w-full h-full object-cover pointer-events-none" />
                    <div className="absolute bottom-1 right-1 w-5 h-5 rounded bg-[#003A48]/75 text-[#FFF4DF] flex items-center justify-center opacity-75 group-hover:opacity-100 pointer-events-none">
                      <GripVertical className="w-3 h-3" />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Floating Ghost Piece following Finger / Mouse */}
      {drag?.active && (
        <div
          className="fixed z-[80] pointer-events-none w-20 h-20 sm:w-24 sm:h-24 -translate-x-1/2 -translate-y-1/2 rounded-xl overflow-hidden border-2 border-[#D9AE39] shadow-2xl ring-4 ring-[#004B59]/25 scale-105"
          style={{ left: drag.pointerX, top: drag.pointerY }}
        >
          <FragmentImage opaqueId={drag.opaqueId} className="w-full h-full object-cover" />
        </div>
      )}
    </div>
  );
}
