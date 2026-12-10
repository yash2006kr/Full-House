import { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Download,
  FileUp,
  Flag,
  Puzzle,
  RefreshCw,
  Save,
  ShieldCheck,
  Users,
} from 'lucide-react';
import * as XLSX from 'xlsx';
import {
  callCommand,
  callGenerateDefaultPoster,
  callImportRosterAndProvision,
  callManageRosterTeam,
  callManageVolunteer,
  callPosterImage,
  callPublishPoster,
  FunctionCallError,
  type PosterManifestTile,
} from '../../lib/firebase';
import { ConfirmDialog } from '../ui/ConfirmDialog';
import { formatDurationMs, formatLocalTime } from '../../lib/time';
import { useToast } from '../ui/ToastProvider';
import { FragmentImage, clearPosterFragmentCache } from '../FragmentImage';
import type {
  BrandConfig,
  EventPolicyConfig,
  PublicEventCurrent,
  RosterTeamRow,
  ScanLogEntry,
  StaffProfile,
  StandingEntry,
} from '../../types';

const TASK_CELL_CODES = [
  'T01', 'T02', 'T03', 'T04', 'T05', 'T06', 'T07', 'T08', 'T09', 'T10', 'T11', 'T12', 'T13',
  'F01', 'F02', 'F03', 'F04', 'F05', 'F06', 'F07', 'F08', 'F09', 'F10', 'F11', 'F12',
];

/* ==================== CHECKPOINT 1 & 2 PANEL ==================== */
export function CheckpointsPanel({
  event,
  standings,
}: {
  event: PublicEventCurrent | null;
  standings?: Map<string, StandingEntry>;
}) {
  const { pushToast } = useToast();
  const [cp1Preview, setCp1Preview] = useState<{
    rows: Array<{ id: string; name: string; at: number | null; elapsed: number | null; count: number; qualified: boolean }>;
    blocked: boolean;
    pendingCount: number;
    tieDetected: boolean;
    elimCount?: number;
    totalActive?: number;
    revision: string;
  } | null>(null);
  const [cp2Preview, setCp2Preview] = useState<typeof cp1Preview>(null);
  const [confirmCp2Open, setConfirmCp2Open] = useState(false);
  const [busy, setBusy] = useState(false);

  const nonElimTeams = standings ? Array.from(standings.values()).filter((s) => s.stage !== 'ELIMINATED') : [];
  const cp1KnownTotal = cp1Preview?.totalActive ?? cp1Preview?.rows.length ?? nonElimTeams.length;
  const cp2KnownTotal = cp2Preview?.totalActive ?? cp2Preview?.rows.length ?? nonElimTeams.length;

  const [cp1ElimInput, setCp1ElimInput] = useState<number>(() => event?.policySummary?.cp1ElimCount ?? 5);
  const [cp2ElimInput, setCp2ElimInput] = useState<number>(() => event?.policySummary?.cp2ElimCount ?? 5);
  const [cp1ElimTouched, setCp1ElimTouched] = useState(false);
  const [cp2ElimTouched, setCp2ElimTouched] = useState(false);
  const [cp1RankPendingLast, setCp1RankPendingLast] = useState(true);
  const [cp2RankPendingLast, setCp2RankPendingLast] = useState(true);
  const [cp1AllowPartial, setCp1AllowPartial] = useState(false);
  const [cp2AllowPartial, setCp2AllowPartial] = useState(false);

  useEffect(() => {
    if (!cp1ElimTouched && event?.policySummary?.cp1ElimCount !== undefined) {
      const def = event.policySummary.cp1ElimCount;
      setCp1ElimInput(cp1KnownTotal > 0 ? Math.min(def, Math.max(0, cp1KnownTotal - 1)) : def);
    }
  }, [event?.policySummary?.cp1ElimCount, cp1KnownTotal, cp1ElimTouched]);

  useEffect(() => {
    if (!cp2ElimTouched && event?.policySummary?.cp2ElimCount !== undefined) {
      const def = event.policySummary.cp2ElimCount;
      setCp2ElimInput(cp2KnownTotal > 0 ? Math.min(def, Math.max(0, cp2KnownTotal - 1)) : def);
    }
  }, [event?.policySummary?.cp2ElimCount, cp2KnownTotal, cp2ElimTouched]);

  async function loadPreview(
    num: 1 | 2,
    overrideOpts?: { elimCount?: number; rankLast?: boolean; allowPartial?: boolean }
  ) {
    if (!event?.runId) return;
    const elim = overrideOpts?.elimCount ?? (num === 1 ? cp1ElimInput : cp2ElimInput);
    const rankLast = overrideOpts?.rankLast ?? (num === 1 ? cp1RankPendingLast : cp2RankPendingLast);
    const allowPartial = overrideOpts?.allowPartial ?? (num === 1 ? cp1AllowPartial : cp2AllowPartial);
    setBusy(true);
    try {
      const res = await callCommand<NonNullable<typeof cp1Preview>>({
        action: 'preview',
        runId: event.runId,
        number: num,
        elimCount: Math.max(0, Math.floor(Number(elim) || 0)),
        incomplete: rankLast ? 'rank-last' : 'hold',
        tie: 'team-id',
        allowPartialAdvance: allowPartial,
      });
      if (num === 1) setCp1Preview(res);
      else setCp2Preview(res);
    } catch (err) {
      pushToast('error', err instanceof FunctionCallError ? err.message : `Unable to preview Checkpoint ${num}`);
    } finally {
      setBusy(false);
    }
  }

  async function confirmCheckpoint(num: 1 | 2) {
    const prev = num === 1 ? cp1Preview : cp2Preview;
    const rev = prev?.revision;
    if (!event?.runId || !rev) {
      pushToast('error', `Run Preview Checkpoint ${num} first.`);
      return;
    }
    const elim = num === 1 ? cp1ElimInput : cp2ElimInput;
    const rankLast = num === 1 ? cp1RankPendingLast : cp2RankPendingLast;
    const allowPartial = num === 1 ? cp1AllowPartial : cp2AllowPartial;
    setBusy(true);
    try {
      await callCommand({
        action: 'confirm',
        runId: event.runId,
        number: num,
        revision: rev,
        elimCount: Math.max(0, Math.floor(Number(elim) || 0)),
        incomplete: rankLast ? 'rank-last' : 'hold',
        tie: 'team-id',
        allowPartialAdvance: allowPartial,
      });
      pushToast('success', `Checkpoint ${num} finalized cleanly!`);
      if (num === 1) setCp1Preview(null);
      else setCp2Preview(null);
    } catch (err) {
      pushToast('error', err instanceof FunctionCallError ? err.message : `Unable to finalize Checkpoint ${num}`);
    } finally {
      setBusy(false);
    }
  }

  const cp1ElimActiveCount = cp1Preview ? cp1Preview.rows.filter((r) => !r.qualified).length : cp1ElimInput;
  const cp2ElimActiveCount = cp2Preview ? cp2Preview.rows.filter((r) => !r.qualified).length : cp2ElimInput;
  const cp2QualActiveCount = cp2Preview ? cp2Preview.rows.filter((r) => r.qualified).length : Math.max(0, cp2KnownTotal - cp2ElimInput);

  return (
    <div className="space-y-6">
      {event?.status === 'PAUSED' && (
        <div className="rounded-xl border border-[#D9AE39] bg-[#FFF8E6] px-4 py-3 text-xs font-semibold text-[#8F6510]">
          Event is currently <strong>PAUSED</strong> — you can safely preview, adjust elimination counts, and finalize Checkpoints while paused. Click <strong>Resume Event</strong> when ready to continue play.
        </div>
      )}
      {/* Checkpoint 1 */}
      <div className="saas-card p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-base font-extrabold text-[#17364C] flex items-center gap-2">
              <Flag className="w-4 h-4 text-[#D9AE39]" /> Checkpoint 1 — Top Qualifiers after T13
            </h3>
            <p className="text-xs text-[#5A6E7E]">
              Ranks {cp1KnownTotal} active team(s) by elapsed time from Start Event until T13 completion. Bottom {cp1ElimActiveCount} will be eliminated.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={busy || !event?.runId || Boolean(event?.cp1)}
              onClick={() => void loadPreview(1)}
              className="px-3.5 py-2 rounded-lg bg-[#FFF9EE] border border-[#D9AE39] text-xs font-bold text-[#8F6510] cursor-pointer disabled:opacity-45"
            >
              Preview CP1 Ranking
            </button>
            {cp1Preview && !event?.cp1 && (
              <button
                type="button"
                disabled={busy || cp1Preview.blocked}
                onClick={() => void confirmCheckpoint(1)}
                className="px-4 py-2 rounded-lg bg-[#004B59] text-[#FFF4DF] text-xs font-extrabold cursor-pointer disabled:opacity-45"
              >
                Confirm &amp; Finalize CP1 (Eliminate Bottom {cp1ElimActiveCount})
              </button>
            )}
          </div>
        </div>

        {!event?.cp1 && (
          <div className="rounded-xl border border-[#E8DCC0] bg-[#FFFDF8] p-3.5 flex flex-wrap items-center gap-3 text-xs">
            <label className="inline-flex items-center gap-2 font-bold text-[#17364C]">
              <span>Eliminate Bottom</span>
              <input
                type="number"
                min={0}
                max={Math.max(0, cp1KnownTotal - 1)}
                value={cp1ElimInput}
                onChange={(e) => {
                  const val = Math.max(0, Math.min(Math.max(0, cp1KnownTotal - 1), Number(e.target.value) || 0));
                  setCp1ElimTouched(true);
                  setCp1ElimInput(val);
                  if (cp1Preview) void loadPreview(1, { elimCount: val });
                }}
                className="w-20 px-2.5 py-1.5 rounded-lg border border-[#D7C9AA] bg-white font-mono text-xs font-extrabold text-[#004B59]"
              />
              <span className="text-[#5A6E7E] font-normal">of {cp1KnownTotal} team(s)</span>
            </label>

            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  setCp1ElimTouched(true);
                  setCp1ElimInput(0);
                  void loadPreview(1, { elimCount: 0 });
                }}
                className="px-2.5 py-1 rounded-lg bg-white border border-[#D7C9AA] hover:border-[#004B59] text-[11px] font-bold cursor-pointer"
              >
                0 (Advance All)
              </button>
              {cp1Preview && cp1Preview.pendingCount > 0 && cp1Preview.pendingCount < cp1KnownTotal && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    const val = cp1Preview.pendingCount;
                    setCp1ElimTouched(true);
                    setCp1ElimInput(val);
                    setCp1RankPendingLast(true);
                    void loadPreview(1, { elimCount: val, rankLast: true });
                  }}
                  className="px-2.5 py-1 rounded-lg bg-[#FFF6DB] border border-[#D9AE39] text-[#8F6510] text-[11px] font-bold cursor-pointer"
                >
                  Eliminate All {cp1Preview.pendingCount} Pending
                </button>
              )}
            </div>

            <label className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-[#17364C] cursor-pointer">
              <input
                type="checkbox"
                checked={cp1RankPendingLast}
                onChange={(e) => {
                  const next = e.target.checked;
                  setCp1RankPendingLast(next);
                  if (cp1Preview) void loadPreview(1, { rankLast: next });
                }}
              />
              Rank pending last
            </label>

            <label className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-[#8F6510] cursor-pointer">
              <input
                type="checkbox"
                checked={cp1AllowPartial}
                onChange={(e) => {
                  const next = e.target.checked;
                  setCp1AllowPartial(next);
                  if (cp1Preview) void loadPreview(1, { allowPartial: next });
                }}
              />
              Allow advancing incomplete teams
            </label>
          </div>
        )}

        {event?.cp1 && (
          <div className="p-3 rounded-lg bg-[#E8F5EF] border border-[#2E6F5E]/35 text-xs font-bold text-[#1D5B4B]">
            Checkpoint 1 has been finalized for this run.
          </div>
        )}

        {cp1Preview && (
          <div className="space-y-2">
            {cp1Preview.blocked && (
              <div className="p-3 rounded-lg bg-[#FEECEC] text-[#B4232C] text-xs font-semibold flex flex-wrap items-center justify-between gap-2">
                <span>
                  {cp1ElimInput >= cp1Preview.rows.length
                    ? `Cannot eliminate ${cp1ElimInput} of ${cp1Preview.rows.length} teams — lower the Eliminate Bottom count above.`
                    : `Finalization blocked: ${cp1Preview.pendingCount} team(s) still pending${cp1Preview.tieDetected ? ' or cutoff tie detected' : ''}. Increase "Eliminate Bottom" to eliminate pending teams or enable "Allow advancing incomplete teams" above.`}
                </span>
                {cp1Preview.pendingCount > 0 && cp1Preview.pendingCount < cp1Preview.rows.length && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      const val = cp1Preview.pendingCount;
                      setCp1ElimTouched(true);
                      setCp1ElimInput(val);
                      setCp1RankPendingLast(true);
                      void loadPreview(1, { elimCount: val, rankLast: true });
                    }}
                    className="px-3 py-1 rounded-lg bg-[#B4232C] text-white text-[11px] font-bold cursor-pointer shrink-0"
                  >
                    Eliminate All {cp1Preview.pendingCount} Pending &amp; Unlock
                  </button>
                )}
              </div>
            )}
            <div className="overflow-x-auto border border-[#EFE7D6] rounded-xl">
              <table className="w-full text-left text-xs">
                <thead className="bg-[#FFF9EE] text-[#17364C] font-bold">
                  <tr>
                    <th className="px-3 py-2">#</th>
                    <th className="px-3 py-2">Team</th>
                    <th className="px-3 py-2">Tasks</th>
                    <th className="px-3 py-2">CP1 Elapsed</th>
                    <th className="px-3 py-2">Projected</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EFE7D6]">
                  {cp1Preview.rows.map((r, idx) => (
                    <tr key={r.id}>
                      <td className="px-3 py-2 font-mono">{idx + 1}</td>
                      <td className="px-3 py-2 font-bold">{r.name}</td>
                      <td className="px-3 py-2 font-mono">{r.count}/25</td>
                      <td className="px-3 py-2 font-mono">{r.elapsed !== null ? formatDurationMs(r.elapsed) : 'Pending'}</td>
                      <td className="px-3 py-2">
                        <span className={`px-2 py-0.5 rounded font-bold text-[10px] ${r.qualified ? 'bg-[#E8F5EF] text-[#1D5B4B]' : 'bg-[#FEECEC] text-[#B4232C]'}`}>
                          {r.qualified ? 'QUALIFY' : 'ELIMINATE'}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>

      {/* Checkpoint 2 */}
      <div className="saas-card p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-base font-extrabold text-[#17364C] flex items-center gap-2">
              <Flag className="w-4 h-4 text-[#2E6F5E]" /> Checkpoint 2 — Final Cut after All 25 Tasks
            </h3>
            <p className="text-xs text-[#5A6E7E]">
              Ranks teams upon completing all 25/25 tasks. Bottom {cp2ElimActiveCount} of {cp2KnownTotal} will be eliminated before Round 3 Reveal.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={busy || !event?.cp1 || Boolean(event?.cp2)}
              onClick={() => void loadPreview(2)}
              className="px-3.5 py-2 rounded-lg bg-[#FFF9EE] border border-[#D9AE39] text-xs font-bold text-[#8F6510] cursor-pointer disabled:opacity-45"
            >
              PREVIEW CHECKPOINT 2 RESULTS
            </button>
            {cp2Preview && !event?.cp2 && (
              <button
                type="button"
                disabled={busy || cp2Preview.blocked}
                onClick={() => setConfirmCp2Open(true)}
                className="px-4 py-2 rounded-lg bg-[#004B59] text-[#FFF4DF] text-xs font-extrabold cursor-pointer disabled:opacity-45"
              >
                CONFIRM CHECKPOINT 2 &amp; ELIMINATE BOTTOM {cp2ElimActiveCount}
              </button>
            )}
          </div>
        </div>

        <div className="text-xs font-semibold text-[#4E6272]">
          Status: <strong>{event?.cp2 ? `FINALIZED (Round 3 Open)` : event?.cp1 ? 'ACTIVE — Preview & Confirm Cutoff After 25/25 Completion' : 'WAITING FOR CHECKPOINT 1'}</strong>
        </div>

        {!event?.cp2 && event?.cp1 && (
          <div className="rounded-xl border border-[#E8DCC0] bg-[#FFFDF8] p-3.5 flex flex-wrap items-center gap-3 text-xs">
            <label className="inline-flex items-center gap-2 font-bold text-[#17364C]">
              <span>Eliminate Bottom</span>
              <input
                type="number"
                min={0}
                max={Math.max(0, cp2KnownTotal - 1)}
                value={cp2ElimInput}
                onChange={(e) => {
                  const val = Math.max(0, Math.min(Math.max(0, cp2KnownTotal - 1), Number(e.target.value) || 0));
                  setCp2ElimTouched(true);
                  setCp2ElimInput(val);
                  if (cp2Preview) void loadPreview(2, { elimCount: val });
                }}
                className="w-20 px-2.5 py-1.5 rounded-lg border border-[#D7C9AA] bg-white font-mono text-xs font-extrabold text-[#004B59]"
              />
              <span className="text-[#5A6E7E] font-normal">of {cp2KnownTotal} team(s)</span>
            </label>

            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  setCp2ElimTouched(true);
                  setCp2ElimInput(0);
                  void loadPreview(2, { elimCount: 0 });
                }}
                className="px-2.5 py-1 rounded-lg bg-white border border-[#D7C9AA] hover:border-[#004B59] text-[11px] font-bold cursor-pointer"
              >
                0 (Advance All)
              </button>
              {cp2Preview && cp2Preview.pendingCount > 0 && cp2Preview.pendingCount < cp2KnownTotal && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    const val = cp2Preview.pendingCount;
                    setCp2ElimTouched(true);
                    setCp2ElimInput(val);
                    setCp2RankPendingLast(true);
                    void loadPreview(2, { elimCount: val, rankLast: true });
                  }}
                  className="px-2.5 py-1 rounded-lg bg-[#FFF6DB] border border-[#D9AE39] text-[#8F6510] text-[11px] font-bold cursor-pointer"
                >
                  Eliminate All {cp2Preview.pendingCount} Pending
                </button>
              )}
            </div>

            <label className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-[#17364C] cursor-pointer">
              <input
                type="checkbox"
                checked={cp2RankPendingLast}
                onChange={(e) => {
                  const next = e.target.checked;
                  setCp2RankPendingLast(next);
                  if (cp2Preview) void loadPreview(2, { rankLast: next });
                }}
              />
              Rank pending last
            </label>

            <label className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-[#8F6510] cursor-pointer">
              <input
                type="checkbox"
                checked={cp2AllowPartial}
                onChange={(e) => {
                  const next = e.target.checked;
                  setCp2AllowPartial(next);
                  if (cp2Preview) void loadPreview(2, { allowPartial: next });
                }}
              />
              Allow advancing incomplete teams
            </label>
          </div>
        )}

        {cp2Preview && (
          <div className="space-y-2">
            <div className="flex flex-wrap gap-3 text-xs font-bold text-[#17364C]">
              <span className="px-2.5 py-1 rounded-full bg-[#E8F5EF] text-[#1D5B4B]">
                Qualifying (Top {cp2QualActiveCount})
              </span>
              <span className="px-2.5 py-1 rounded-full bg-[#FEECEC] text-[#B4232C]">
                Eliminated (Bottom {cp2ElimActiveCount})
              </span>
              <span className="px-2.5 py-1 rounded-full bg-[#FFF9EE] text-[#8F6510]">
                Pending: {cp2Preview.pendingCount}
              </span>
            </div>
            {cp2Preview.blocked && (
              <div className="p-3 rounded-lg bg-[#FEECEC] text-[#B4232C] text-xs font-semibold flex flex-wrap items-center justify-between gap-2">
                <span>
                  {cp2ElimInput >= cp2Preview.rows.length
                    ? `Cannot eliminate ${cp2ElimInput} of ${cp2Preview.rows.length} teams — lower the Eliminate Bottom count above.`
                    : `Finalization blocked: ${cp2Preview.pendingCount} team(s) still working on 25/25${cp2Preview.tieDetected ? ' or cutoff tie detected' : ''}. Eliminate all pending teams or enable "Allow advancing incomplete teams" to unlock Confirm Checkpoint 2.`}
                </span>
                {cp2Preview.pendingCount > 0 && cp2Preview.pendingCount < cp2Preview.rows.length && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      const val = cp2Preview.pendingCount;
                      setCp2ElimTouched(true);
                      setCp2ElimInput(val);
                      setCp2RankPendingLast(true);
                      void loadPreview(2, { elimCount: val, rankLast: true });
                    }}
                    className="px-3 py-1 rounded-lg bg-[#B4232C] text-white text-[11px] font-bold cursor-pointer shrink-0"
                  >
                    Eliminate All {cp2Preview.pendingCount} Pending &amp; Unlock
                  </button>
                )}
              </div>
            )}
            <div className="overflow-x-auto border border-[#EFE7D6] rounded-xl">
              <table className="w-full text-left text-xs">
                <thead className="bg-[#FFF9EE] text-[#17364C] font-bold">
                  <tr>
                    <th className="px-3 py-2">#</th>
                    <th className="px-3 py-2">Team</th>
                    <th className="px-3 py-2">Tasks</th>
                    <th className="px-3 py-2">Completed At</th>
                    <th className="px-3 py-2">CP2 Elapsed</th>
                    <th className="px-3 py-2">Projected</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EFE7D6]">
                  {cp2Preview.rows.map((r, idx) => (
                    <tr key={r.id}>
                      <td className="px-3 py-2 font-mono">{idx + 1}</td>
                      <td className="px-3 py-2 font-bold">{r.name}</td>
                      <td className="px-3 py-2 font-mono">{r.count}/25</td>
                      <td className="px-3 py-2 font-mono text-[11px]">{r.at ? formatLocalTime(new Date(r.at).toISOString()) : '—'}</td>
                      <td className="px-3 py-2 font-mono">{r.elapsed !== null ? formatDurationMs(r.elapsed) : 'Running'}</td>
                      <td className="px-3 py-2">
                        <span className={`px-2 py-0.5 rounded font-bold text-[10px] ${r.qualified ? 'bg-[#E8F5EF] text-[#1D5B4B]' : 'bg-[#FEECEC] text-[#B4232C]'}`}>
                          {r.qualified ? 'QUALIFY (R3)' : 'ELIMINATE'}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>

      <ConfirmDialog
        open={confirmCp2Open}
        title={`Confirm Checkpoint 2 & Eliminate Bottom ${cp2ElimActiveCount}?`}
        description={`This will freeze Checkpoint 2, qualify the top ${cp2QualActiveCount} team(s) for Round 3, eliminate the bottom ${cp2ElimActiveCount} team(s), and update all participant portals in real time.`}
        confirmLabel="Confirm Checkpoint 2"
        variant="danger"
        onCancel={() => setConfirmCp2Open(false)}
        onConfirm={async () => {
          setConfirmCp2Open(false);
          await confirmCheckpoint(2);
        }}
      />
    </div>
  );
}

/* ==================== POSTER & 16 FRAGMENTS PANEL ==================== */
export function PosterManagerPanel({
  activeVersion,
}: {
  activeVersion: string | null | undefined;
}) {
  const { pushToast } = useToast();
  const [selectedVersion, setSelectedVersion] = useState<string>(activeVersion || '');
  const [manifest, setManifest] = useState<{ version: string; width: number; height: number; tiles: PosterManifestTile[] } | null>(null);
  const [assignments, setAssignments] = useState<string[]>(() => TASK_CELL_CODES.slice(0, 15));
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (activeVersion && !selectedVersion) setSelectedVersion(activeVersion);
  }, [activeVersion, selectedVersion]);

  useEffect(() => {
    if (!selectedVersion) return;
    callPosterImage({ version: selectedVersion, tile: 'manifest' })
      .then((res) => {
        if (res.tiles) {
          setManifest({
            version: res.version || selectedVersion,
            width: res.width || 400,
            height: res.height || 400,
            tiles: res.tiles,
          });
        }
      })
      .catch(() => {});
  }, [selectedVersion]);

  async function handleFileUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setBusy(true);
    try {
      const buf = await file.arrayBuffer();
      const bytes = new Uint8Array(buf);
      let bin = '';
      for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
      const base64 = btoa(bin);
      const res = await callPublishPoster({ image: base64, tasks: assignments });
      await callCommand({ action: 'selectPoster', version: res.version });
      clearPosterFragmentCache();
      setSelectedVersion(res.version);
      pushToast('success', `Poster uploaded, sliced into 16 verified unique tiles, and selected (${res.version.slice(0, 8)}).`);
    } catch (err) {
      pushToast('error', err instanceof FunctionCallError ? err.message : 'Poster upload/slicing failed');
    } finally {
      setBusy(false);
    }
  }

  async function handleGenerateDefault() {
    setBusy(true);
    try {
      const res = await callGenerateDefaultPoster(assignments);
      await callCommand({ action: 'selectPoster', version: res.version });
      clearPosterFragmentCache();
      setSelectedVersion(res.version);
      pushToast('success', `Canonical default 4×4 poster generated (${res.version.slice(0, 8)}).`);
    } catch (err) {
      pushToast('error', err instanceof FunctionCallError ? err.message : 'Unable to generate poster');
    } finally {
      setBusy(false);
    }
  }

  const all16Unique = Boolean(manifest && manifest.tiles.length === 16 && new Set(manifest.tiles.map((t) => t.hash)).size === 16);

  return (
    <div className="space-y-5">
      <div className="saas-card p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h3 className="text-base font-extrabold text-[#17364C] flex items-center gap-2">
            <Puzzle className="w-4 h-4 text-[#004B59]" /> Canonical Poster &amp; 16-Fragment Validator
          </h3>
          <p className="text-xs text-[#5A6E7E]">
            Slices one master image into 16 verified unique PNG tiles stored in Cloud Storage and mapped to one active version ID.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <label className="px-4 py-2 rounded-lg bg-[#004B59] text-[#FFF4DF] text-xs font-bold cursor-pointer inline-flex items-center gap-1.5">
            <FileUp className="w-4 h-4 text-[#D9AE39]" /> {busy ? 'Slicing...' : 'Upload Master Poster'}
            <input type="file" accept="image/png,image/jpeg" className="hidden" onChange={handleFileUpload} />
          </label>
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleGenerateDefault()}
            className="px-4 py-2 rounded-lg bg-[#FFF9EE] border border-[#D9AE39] text-[#8F6510] text-xs font-bold cursor-pointer inline-flex items-center gap-1.5"
          >
            <RefreshCw className="w-3.5 h-3.5" /> Generate Canonical Default
          </button>
        </div>
      </div>

      {manifest && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <div className="lg:col-span-5 saas-card p-4 space-y-3">
            <div className="flex items-center justify-between text-xs">
              <span className="font-bold text-[#17364C]">Original Complete Poster</span>
              <span className="font-mono text-[11px] text-[#5A6E7E]">{manifest.width}×{manifest.height}</span>
            </div>
            <div className="rounded-xl overflow-hidden border border-[#E3DCCB] aspect-square bg-[#FFF9EE]">
              <FragmentImage version={manifest.version} tileId="master" className="w-full h-full object-contain" />
            </div>
            <div className={`p-2.5 rounded-lg text-xs font-bold flex items-center gap-1.5 ${all16Unique ? 'bg-[#E8F5EF] text-[#1D5B4B]' : 'bg-[#FEECEC] text-[#B4232C]'}`}>
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              {all16Unique ? '16/16 Unique SHA-256 Fragments Verified Ready' : 'Poster validation incomplete'}
            </div>
          </div>

          <div className="lg:col-span-7 saas-card p-4 space-y-3">
            <div className="text-xs font-bold text-[#17364C]">4×4 Exact Sliced Tiles (Version {manifest.version.slice(0, 8)})</div>
            <div className="grid grid-cols-4 gap-2 bg-[#FFF9EE] p-2 rounded-xl border border-[#E3DCCB]">
              {manifest.tiles.map((t) => (
                <div key={`${manifest.version}:${t.id}`} className="space-y-1">
                  <div className="relative aspect-square rounded-lg overflow-hidden border border-[#004B59]/40 bg-white">
                    <FragmentImage version={manifest.version} tileId={t.id} className="w-full h-full object-cover" />
                    <span className="absolute top-1 left-1 px-1 rounded bg-[#003A48]/85 text-[#FFF4DF] font-mono text-[9px] font-bold">
                      R{t.row + 1}C{t.col + 1}
                    </span>
                  </div>
                  <div className="text-[9px] font-mono text-[#5A6E7E] truncate">
                    {t.task || 'SEALED 16th'} &bull; {(t.hash || '').slice(0, 6)}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Task mapping before next publish */}
      <div className="saas-card p-4 space-y-2">
        <div className="text-xs font-bold text-[#17364C]">15 Task-Linked Fragment Assignments (Applies on Upload / Generate)</div>
        <div className="grid grid-cols-3 sm:grid-cols-5 gap-2 text-xs">
          {assignments.map((code, idx) => (
            <select
              key={idx}
              value={code}
              onChange={(e) => {
                const next = [...assignments];
                next[idx] = e.target.value;
                setAssignments(next);
              }}
              className="px-2 py-1.5 rounded border border-[#D7C9AA] bg-[#FFFDF8] font-mono text-xs"
            >
              {TASK_CELL_CODES.map((c) => (
                <option key={c} value={c}>Tile #{idx + 1}: {c}</option>
              ))}
            </select>
          ))}
        </div>
      </div>
    </div>
  );
}

/* ==================== ROSTER & IMPORT PANEL ==================== */
export function RosterPanel({ roster }: { roster: RosterTeamRow[] }) {
  const { pushToast } = useToast();
  const [pasteCsv, setPasteCsv] = useState('');
  const [busy, setBusy] = useState(false);
  const [previewRows, setPreviewRows] = useState<RosterTeamRow[] | null>(null);
  const [previewErrors, setPreviewErrors] = useState<string[]>([]);
  const [resetPasswords, setResetPasswords] = useState(false);
  const [provisionedCreds, setProvisionedCreds] = useState<
    Array<{ id: string; name: string; email: string; set: string; password: string }> | null
  >(null);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [deleteConfirmIds, setDeleteConfirmIds] = useState<string[] | null>(null);
  const [editTeam, setEditTeam] = useState<{ id: string; name: string; email: string; set: string; membersText: string } | null>(null);

  function validateAndStage(rows: RosterTeamRow[]) {
    const errs: string[] = [];
    const seenIds = new Set<string>();
    const seenNames = new Set<string>();
    const seenEmails = new Set<string>();
    rows.forEach((r, idx) => {
      if (!r.id) errs.push(`Row ${idx + 1}: Missing team_id`);
      if (!r.name) errs.push(`Row ${idx + 1}: Missing team_name`);
      if (!/^\S+@\S+\.\S+$/.test(r.email)) errs.push(`Row ${idx + 1} (${r.name}): Invalid email "${r.email}"`);
      if (seenIds.has(r.id.toLowerCase())) errs.push(`Duplicate team_id: ${r.id}`);
      if (seenNames.has(r.name.toLowerCase())) errs.push(`Duplicate team_name: ${r.name}`);
      if (seenEmails.has(r.email.toLowerCase())) errs.push(`Duplicate login_email: ${r.email}`);
      seenIds.add(r.id.toLowerCase());
      seenNames.add(r.name.toLowerCase());
      seenEmails.add(r.email.toLowerCase());
    });
    setPreviewRows(rows);
    setPreviewErrors(errs);
    setProvisionedCreds(null);
  }

  async function confirmImportProvision() {
    if (!previewRows || previewRows.length === 0 || previewErrors.length > 0) return;
    setBusy(true);
    try {
      const res = await callImportRosterAndProvision({
        teams: previewRows,
        resetPasswords,
      });
      setProvisionedCreds(res.credentials);
      setPreviewRows(null);
      pushToast('success', `Provisioned & saved ${res.count} teams to Firebase Auth + Roster!`);
    } catch (err) {
      pushToast('error', err instanceof FunctionCallError ? err.message : 'Roster import failed');
    } finally {
      setBusy(false);
    }
  }

  function handleFileImport(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    file
      .arrayBuffer()
      .then((buf) => {
        const wb = XLSX.read(buf);
        const sheetName = wb.Sheets['Teams'] ? 'Teams' : wb.SheetNames[0];
        const sheet = wb.Sheets[sheetName];
        const rawRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, { defval: '' });
        const parsed: RosterTeamRow[] = rawRows
          .map((r, i) => {
            const id = String(r.team_id || r.id || `FH${String(i + 1).padStart(3, '0')}`).trim();
            const name = String(r.team_name || r.name || r['Team Name'] || '').trim();
            const email = String(r.login_email || r.email || r.leader_email || r['Leader Email'] || '')
              .trim()
              .toLowerCase();
            const rawSet = String(r.set || r.round1_set || '').trim();
            const set = ['1', '2', '3'].includes(rawSet) ? rawSet : String((i % 3) + 1);
            const members = [r.leader_name, r.member_2_name, r.member_3_name]
              .map((m) => String(m || '').trim())
              .filter(Boolean);
            const details: Record<string, string> = {};
            for (const k of [
              'leader_name',
              'leader_usn',
              'leader_department',
              'leader_phone',
              'member_2_name',
              'member_2_usn',
              'member_2_phone',
              'member_3_name',
              'member_3_usn',
              'member_3_phone',
            ]) {
              if (r[k]) details[k] = String(r[k]).trim();
            }
            return { id, name, email, set, members, details };
          })
          .filter((r) => r.name || r.email);
        validateAndStage(parsed);
      })
      .catch(() => pushToast('error', 'Unable to parse spreadsheet'));
  }

  function handleParseCsv() {
    const lines = pasteCsv.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    const parsed: RosterTeamRow[] = lines.map((line, i) => {
      const [name, email, set] = line.split(',').map((s) => s.trim());
      return {
        id: `FH${String(i + 1).padStart(3, '0')}`,
        name: name || `Team ${i + 1}`,
        email: (email || '').toLowerCase(),
        set: set && ['1', '2', '3'].includes(set) ? set : String((i % 3) + 1),
      };
    });
    validateAndStage(parsed);
  }

  function exportRosterXlsx() {
    const ws = XLSX.utils.json_to_sheet(
      roster.map((r) => ({
        team_id: r.id,
        team_name: r.name,
        login_email: r.email,
        set: r.set,
        members: (r.members || []).join(', '),
      }))
    );
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Teams');
    XLSX.writeFile(wb, 'full-house-roster.xlsx');
  }

  function downloadCredsCsv() {
    if (!provisionedCreds) return;
    const csv = ['team_id,team_name,login_email,set,password']
      .concat(provisionedCreds.map((c) => `${c.id},"${c.name.replace(/"/g, '""')}",${c.email},${c.set},${c.password}`))
      .join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'fullhouse-team-credentials-PRIVATE.csv';
    a.click();
    URL.revokeObjectURL(url);
  }

  async function saveSingleTeam(e: React.FormEvent) {
    e.preventDefault();
    if (!editTeam) return;
    setBusy(true);
    try {
      const members = editTeam.membersText
        .split(',')
        .map((m) => m.trim())
        .filter(Boolean);
      const res = await callManageRosterTeam({
        op: 'upsert',
        team: { id: editTeam.id.trim(), name: editTeam.name.trim(), email: editTeam.email.trim().toLowerCase(), set: editTeam.set, members },
      });
      pushToast(
        'success',
        res.password
          ? `Team ${editTeam.name} created! Temp password: ${res.password}`
          : `Updated team ${editTeam.name}`
      );
      setEditTeam(null);
    } catch (err) {
      pushToast('error', err instanceof FunctionCallError ? err.message : 'Unable to save team');
    } finally {
      setBusy(false);
    }
  }

  async function confirmDeleteTeams() {
    if (!deleteConfirmIds || deleteConfirmIds.length === 0) return;
    setBusy(true);
    try {
      const res = await callManageRosterTeam({
        op: 'delete',
        teamIds: deleteConfirmIds,
        forceActiveRun: true,
      });
      pushToast('success', `Deleted ${res.deletedCount || deleteConfirmIds.length} team(s) from Auth & Roster.`);
      setSelectedIds((prev) => prev.filter((id) => !deleteConfirmIds.includes(id)));
      setDeleteConfirmIds(null);
    } catch (err) {
      pushToast('error', err instanceof FunctionCallError ? err.message : 'Unable to delete team(s)');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-5">
      <div className="saas-card p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-base font-extrabold text-[#17364C] flex items-center gap-2">
              <Users className="w-4 h-4 text-[#004B59]" /> Teams &amp; Roster Import ({roster.length} teams)
            </h3>
            <p className="text-xs text-[#5A6E7E]">
              Upload <span className="font-mono">FULL_HOUSE_30_TEAM_ROSTER_IMPORT_Nexus1_Nexus2.xlsx</span> or add/edit/delete teams.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() =>
                setEditTeam({
                  id: `FH${String(roster.length + 1).padStart(3, '0')}`,
                  name: '',
                  email: '',
                  set: String((roster.length % 3) + 1),
                  membersText: '',
                })
              }
              className="px-3.5 py-2 rounded-lg bg-[#2E6F5E] text-white text-xs font-bold cursor-pointer"
            >
              + Add Team
            </button>
            {selectedIds.length > 0 && (
              <button
                type="button"
                onClick={() => setDeleteConfirmIds(selectedIds)}
                className="px-3.5 py-2 rounded-lg bg-[#B4232C] text-white text-xs font-bold cursor-pointer"
              >
                Delete Selected ({selectedIds.length})
              </button>
            )}
            <label className="px-3.5 py-2 rounded-lg bg-[#004B59] text-[#FFF4DF] text-xs font-bold cursor-pointer inline-flex items-center gap-1.5">
              <FileUp className="w-3.5 h-3.5 text-[#D9AE39]" /> Upload Excel / CSV
              <input type="file" accept=".xlsx,.xls,.csv" className="hidden" onChange={handleFileImport} />
            </label>
            <button
              type="button"
              onClick={exportRosterXlsx}
              className="px-3.5 py-2 rounded-lg bg-[#FFF9EE] border border-[#D9AE39] text-[#8F6510] text-xs font-bold cursor-pointer inline-flex items-center gap-1.5"
            >
              <Download className="w-3.5 h-3.5" /> Export Roster (.xlsx)
            </button>
          </div>
        </div>

        {editTeam && (
          <form onSubmit={saveSingleTeam} className="rounded-xl border-2 border-[#004B59]/40 bg-[#FFFDF8] p-4 space-y-3">
            <div className="text-xs font-extrabold uppercase text-[#004B59]">Add / Edit Team</div>
            <div className="grid grid-cols-1 sm:grid-cols-5 gap-2 text-xs">
              <input
                value={editTeam.id}
                onChange={(e) => setEditTeam({ ...editTeam, id: e.target.value })}
                placeholder="Team ID (e.g. FH031)"
                required
                className="px-2.5 py-2 rounded-lg border border-[#D7C9AA] bg-white font-mono"
              />
              <input
                value={editTeam.name}
                onChange={(e) => setEditTeam({ ...editTeam, name: e.target.value })}
                placeholder="Team Name"
                required
                className="px-2.5 py-2 rounded-lg border border-[#D7C9AA] bg-white"
              />
              <input
                type="email"
                value={editTeam.email}
                onChange={(e) => setEditTeam({ ...editTeam, email: e.target.value })}
                placeholder="Login Email"
                required
                className="px-2.5 py-2 rounded-lg border border-[#D7C9AA] bg-white"
              />
              <select
                value={editTeam.set}
                onChange={(e) => setEditTeam({ ...editTeam, set: e.target.value })}
                className="px-2.5 py-2 rounded-lg border border-[#D7C9AA] bg-white"
              >
                <option value="1">Set 1 (FISH9)</option>
                <option value="2">Set 2 (BEAR2)</option>
                <option value="3">Set 3 (KITE5)</option>
              </select>
              <input
                value={editTeam.membersText}
                onChange={(e) => setEditTeam({ ...editTeam, membersText: e.target.value })}
                placeholder="Members (comma-separated)"
                className="px-2.5 py-2 rounded-lg border border-[#D7C9AA] bg-white"
              />
            </div>
            <div className="flex gap-2">
              <button type="submit" disabled={busy} className="px-3.5 py-1.5 rounded-lg bg-[#004B59] text-[#FFF4DF] text-xs font-bold cursor-pointer">
                {busy ? 'Saving...' : 'Save Team'}
              </button>
              <button type="button" onClick={() => setEditTeam(null)} className="px-3 py-1.5 rounded-lg border border-[#D7C9AA] text-xs font-bold cursor-pointer">
                Cancel
              </button>
            </div>
          </form>
        )}

        {previewRows && (
          <div className="rounded-xl border-2 border-[#D9AE39] bg-[#FFFDF8] p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-sm font-extrabold text-[#17364C]">
                Import Preview ({previewRows.length} teams detected)
              </div>
              <div className="flex items-center gap-3">
                <label className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#4E6272]">
                  <input
                    type="checkbox"
                    checked={resetPasswords}
                    onChange={(e) => setResetPasswords(e.target.checked)}
                  />
                  Regenerate passwords for existing accounts
                </label>
                <button
                  type="button"
                  onClick={() => {
                    setPreviewRows(null);
                    setPreviewErrors([]);
                  }}
                  className="px-2.5 py-1 rounded border border-[#D7C9AA] text-xs font-bold cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={busy || previewErrors.length > 0}
                  onClick={() => void confirmImportProvision()}
                  className="px-3.5 py-1.5 rounded-lg bg-[#2E6F5E] text-white text-xs font-extrabold cursor-pointer disabled:opacity-45"
                >
                  {busy ? 'Provisioning...' : `Confirm & Provision ${previewRows.length} Teams`}
                </button>
              </div>
            </div>
            {previewErrors.length > 0 && (
              <div className="p-3 rounded-lg bg-[#FEECEC] border border-[#B4232C]/35 text-xs text-[#B4232C] space-y-1">
                {previewErrors.map((err, i) => (
                  <div key={i}>• {err}</div>
                ))}
              </div>
            )}
            <div className="overflow-x-auto max-h-64 border border-[#EFE7D6] rounded-lg bg-white">
              <table className="w-full text-left text-xs">
                <thead className="bg-[#FFF9EE] font-bold">
                  <tr>
                    <th className="px-2.5 py-1.5">ID</th>
                    <th className="px-2.5 py-1.5">Team Name</th>
                    <th className="px-2.5 py-1.5">Login Email</th>
                    <th className="px-2.5 py-1.5">Set</th>
                    <th className="px-2.5 py-1.5">Members</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EFE7D6]">
                  {previewRows.map((t) => (
                    <tr key={t.id}>
                      <td className="px-2.5 py-1.5 font-mono">{t.id}</td>
                      <td className="px-2.5 py-1.5 font-bold">{t.name}</td>
                      <td className="px-2.5 py-1.5">{t.email}</td>
                      <td className="px-2.5 py-1.5 font-mono">#{t.set}</td>
                      <td className="px-2.5 py-1.5 text-[#5A6E7E]">{(t.members || []).join(', ')}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {provisionedCreds && (
          <div className="rounded-xl border border-[#2E6F5E] bg-[#E8F5EF] p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="text-xs font-bold text-[#1D5B4B]">
              Provisioned {provisionedCreds.length} team accounts. Download the temporary credentials CSV now (never commit to Git).
            </div>
            <button
              type="button"
              onClick={downloadCredsCsv}
              className="px-3.5 py-2 rounded-lg bg-[#1D5B4B] text-white text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" /> Download Credentials CSV
            </button>
          </div>
        )}

        <div className="space-y-2">
          <textarea
            rows={3}
            value={pasteCsv}
            onChange={(e) => setPasteCsv(e.target.value)}
            placeholder="Team Name, leader@dbit.edu, 1&#10;Nexus1, leader1@dbit.edu, 2"
            className="w-full p-3 rounded-lg bg-[#FFFDF8] border border-[#D7C9AA] font-mono text-xs"
          />
          <button
            type="button"
            disabled={busy || !pasteCsv.trim()}
            onClick={handleParseCsv}
            className="px-4 py-2 rounded-lg bg-[#004B59] text-[#FFF4DF] text-xs font-bold cursor-pointer disabled:opacity-45"
          >
            Preview Pasted CSV
          </button>
        </div>

        <div className="overflow-x-auto max-h-96 border border-[#EFE7D6] rounded-xl">
          <table className="w-full text-left text-xs">
            <thead className="bg-[#FFF9EE] font-bold">
              <tr>
                <th className="px-3 py-2 w-8">
                  <input
                    type="checkbox"
                    aria-label="Select all teams"
                    checked={roster.length > 0 && selectedIds.length === roster.length}
                    onChange={(e) => setSelectedIds(e.target.checked ? roster.map((r) => r.id) : [])}
                  />
                </th>
                <th className="px-3 py-2">ID</th>
                <th className="px-3 py-2">Team Name</th>
                <th className="px-3 py-2">Login Email</th>
                <th className="px-3 py-2">R1 Set</th>
                <th className="px-3 py-2">Members</th>
                <th className="px-3 py-2 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#EFE7D6]">
              {roster.map((t) => (
                <tr key={t.id}>
                  <td className="px-3 py-2">
                    <input
                      type="checkbox"
                      aria-label={`Select ${t.name}`}
                      checked={selectedIds.includes(t.id)}
                      onChange={(e) =>
                        setSelectedIds((prev) =>
                          e.target.checked ? [...prev, t.id] : prev.filter((x) => x !== t.id)
                        )
                      }
                    />
                  </td>
                  <td className="px-3 py-2 font-mono">{t.id}</td>
                  <td className="px-3 py-2 font-bold">{t.name}</td>
                  <td className="px-3 py-2">{t.email}</td>
                  <td className="px-3 py-2 font-mono">Set #{t.set}</td>
                  <td className="px-3 py-2 text-[#5A6E7E]">{(t.members || []).join(', ') || '—'}</td>
                  <td className="px-3 py-2 text-right space-x-1 whitespace-nowrap">
                    <button
                      type="button"
                      onClick={() =>
                        setEditTeam({
                          id: t.id,
                          name: t.name,
                          email: t.email,
                          set: t.set,
                          membersText: (t.members || []).join(', '),
                        })
                      }
                      className="px-2 py-1 rounded border border-[#D7C9AA] text-[11px] font-bold cursor-pointer"
                    >
                      Edit
                    </button>
                    <button
                      type="button"
                      onClick={() => setDeleteConfirmIds([t.id])}
                      className="px-2 py-1 rounded bg-[#FEECEC] text-[#B4232C] text-[11px] font-bold cursor-pointer"
                    >
                      Delete
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <ConfirmDialog
        open={Boolean(deleteConfirmIds && deleteConfirmIds.length > 0)}
        title={`Delete ${deleteConfirmIds?.length || 0} Team(s)?`}
        description="This removes the selected team(s) from the active roster and deletes their Firebase Auth account and active session lease. Historical event runs remain archived."
        confirmLabel="Delete Team(s)"
        variant="danger"
        onCancel={() => setDeleteConfirmIds(null)}
        onConfirm={confirmDeleteTeams}
      />
    </div>
  );
}

/* ==================== VOLUNTEERS & SCAN HISTORY ==================== */
export function VolunteersAndScansPanel({
  runId,
  staffList,
  scans,
}: {
  runId: string | null;
  staffList: StaffProfile[];
  scans: ScanLogEntry[];
}) {
  const { pushToast } = useToast();
  const [newEmail, setNewEmail] = useState('');
  const [newName, setNewName] = useState('');
  const [newStation, setNewStation] = useState('*');
  const [newPassword, setNewPassword] = useState('FullHouseVol#2026');
  const [busyVol, setBusyVol] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<StaffProfile | null>(null);
  const [scanFilter, setScanFilter] = useState<'ALL' | 'APPROVED' | 'FAILED' | 'DUPLICATE' | 'REVOKED'>('ALL');

  const volunteers = staffList.filter((s) => s.role !== 'admin');

  async function handleCreateVolunteer(e: React.FormEvent) {
    e.preventDefault();
    setBusyVol(true);
    try {
      const res = await callManageVolunteer({
        op: 'create',
        email: newEmail.trim().toLowerCase(),
        displayName: newName.trim() || 'Station Volunteer',
        station: newStation,
        password: newPassword.trim() || undefined,
      });
      pushToast('success', `Volunteer account ready (${newEmail.trim()}). Password: ${res.password}`);
      setNewEmail('');
      setNewName('');
    } catch (err) {
      pushToast('error', err instanceof FunctionCallError ? err.message : 'Unable to create volunteer');
    } finally {
      setBusyVol(false);
    }
  }

  async function handleVolunteerAction(
    s: StaffProfile,
    op: 'update' | 'revokeSession' | 'resetPassword' | 'delete',
    extra: Record<string, unknown> = {},
    okMsg = 'Volunteer updated'
  ) {
    setBusyVol(true);
    try {
      const res = await callManageVolunteer({ op, staffUid: s.uid, ...extra });
      pushToast('success', res.password ? `${okMsg}. New password: ${res.password}` : okMsg);
    } catch (err) {
      pushToast('error', err instanceof FunctionCallError ? err.message : 'Volunteer action failed');
    } finally {
      setBusyVol(false);
    }
  }

  async function handleRevokeScan(s: ScanLogEntry) {
    if (!runId || !s.team || !s.task) return;
    try {
      await callCommand({
        action: 'revokeScan',
        runId,
        team: s.team,
        task: s.task,
        scanId: s.id,
        reason: 'Admin revoked QR approval',
      });
      pushToast('success', `Revoked ${s.task} approval for ${s.teamName || s.team}`);
    } catch (err) {
      pushToast('error', err instanceof FunctionCallError ? err.message : 'Unable to revoke approval');
    }
  }

  const filteredScans = scans.filter((s) => {
    if (scanFilter === 'ALL') return true;
    if (scanFilter === 'REVOKED') return Boolean(s.revoked);
    if (scanFilter === 'APPROVED') return s.outcome === 'APPROVED' && !s.revoked;
    if (scanFilter === 'DUPLICATE') return s.outcome === 'ALREADY_APPROVED';
    return s.outcome !== 'APPROVED' && s.outcome !== 'ALREADY_APPROVED';
  });

  return (
    <div className="space-y-5">
      <div className="saas-card p-5 space-y-4">
        <h3 className="text-base font-extrabold text-[#17364C] flex items-center gap-2">
          <ShieldCheck className="w-4 h-4 text-[#004B59]" /> Volunteer Account Manager ({volunteers.length} volunteers)
        </h3>
        <form onSubmit={handleCreateVolunteer} className="grid grid-cols-1 sm:grid-cols-5 gap-2.5 text-xs">
          <input
            type="email"
            value={newEmail}
            onChange={(e) => setNewEmail(e.target.value)}
            placeholder="Volunteer Email"
            required
            className="px-3 py-2 rounded-lg bg-[#FFFDF8] border border-[#D7C9AA]"
          />
          <input
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            placeholder="Volunteer Name"
            required
            className="px-3 py-2 rounded-lg bg-[#FFFDF8] border border-[#D7C9AA]"
          />
          <select value={newStation} onChange={(e) => setNewStation(e.target.value)} className="px-3 py-2 rounded-lg bg-[#FFFDF8] border border-[#D7C9AA]">
            <option value="*">* (Roaming / All Stations)</option>
            {['Library', 'Sports', 'A001', 'SH1', 'A004', 'Cafeteria'].map((c) => (
              <option key={c} value={c}>Station: {c}</option>
            ))}
          </select>
          <input
            type="text"
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
            placeholder="Initial Password (6+ chars)"
            minLength={6}
            className="px-3 py-2 rounded-lg bg-[#FFFDF8] border border-[#D7C9AA] font-mono"
          />
          <button type="submit" disabled={busyVol} className="px-4 py-2 rounded-lg bg-[#004B59] text-[#FFF4DF] font-bold cursor-pointer disabled:opacity-50">
            + Add Volunteer
          </button>
        </form>

        <div className="overflow-x-auto border border-[#EFE7D6] rounded-xl">
          <table className="w-full text-left text-xs">
            <thead className="bg-[#FFF9EE] font-bold">
              <tr>
                <th className="px-3 py-2">Volunteer</th>
                <th className="px-3 py-2">Station Lock</th>
                <th className="px-3 py-2">Status</th>
                <th className="px-3 py-2 text-right">Auth &amp; Session Controls</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#EFE7D6]">
              {volunteers.map((s) => (
                <tr key={s.uid}>
                  <td className="px-3 py-2">
                    <div className="font-bold text-[#17364C]">{s.displayName || 'Volunteer'}</div>
                    <div className="font-mono text-[11px] text-[#5A6E7E]">{s.email || s.uid}</div>
                  </td>
                  <td className="px-3 py-2">
                    <select
                      value={s.station}
                      disabled={busyVol}
                      onChange={(e) =>
                        void handleVolunteerAction(s, 'update', { station: e.target.value, role: s.role, displayName: s.displayName }, `Station updated to ${e.target.value}`)
                      }
                      className="px-2 py-1 rounded border border-[#D7C9AA] bg-[#FFFDF8] font-mono text-xs"
                    >
                      <option value="*">* (All)</option>
                      {['Library', 'Sports', 'A001', 'SH1', 'A004', 'Cafeteria'].map((c) => (
                        <option key={c} value={c}>{c}</option>
                      ))}
                    </select>
                  </td>
                  <td className="px-3 py-2 font-mono font-bold">
                    <span className={s.role === 'disabled' ? 'text-[#B4232C]' : 'text-[#1D5B4B]'}>
                      {s.role.toUpperCase()}
                    </span>
                  </td>
                  <td className="px-3 py-2 text-right space-x-1 whitespace-nowrap">
                    <button
                      type="button"
                      disabled={busyVol}
                      onClick={() =>
                        void handleVolunteerAction(
                          s,
                          'update',
                          { role: s.role === 'disabled' ? 'volunteer' : 'disabled', station: s.station, displayName: s.displayName },
                          s.role === 'disabled' ? 'Volunteer enabled' : 'Volunteer disabled & tokens revoked'
                        )
                      }
                      className="px-2 py-1 rounded border border-[#D7C9AA] text-[11px] font-bold cursor-pointer"
                    >
                      {s.role === 'disabled' ? 'Enable' : 'Disable'}
                    </button>
                    <button
                      type="button"
                      disabled={busyVol}
                      onClick={() => void handleVolunteerAction(s, 'revokeSession', {}, 'Active tokens revoked')}
                      className="px-2 py-1 rounded bg-[#FFF6DB] text-[#8F6510] text-[11px] font-bold cursor-pointer"
                    >
                      Revoke Session
                    </button>
                    <button
                      type="button"
                      disabled={busyVol}
                      onClick={() => void handleVolunteerAction(s, 'resetPassword', {}, 'Password reset')}
                      className="px-2 py-1 rounded border border-[#D7C9AA] text-[11px] font-bold cursor-pointer"
                    >
                      Reset Pw
                    </button>
                    <button
                      type="button"
                      disabled={busyVol}
                      onClick={() => setDeleteTarget(s)}
                      className="px-2 py-1 rounded bg-[#FEECEC] text-[#B4232C] text-[11px] font-bold cursor-pointer"
                    >
                      Delete
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title={`Delete Volunteer ${deleteTarget?.displayName || deleteTarget?.email || ''}?`}
        description="Deletes their Firebase Authentication login and staff profile while preserving historical QR scan and audit logs."
        confirmLabel="Delete Volunteer"
        variant="danger"
        onCancel={() => setDeleteTarget(null)}
        onConfirm={async () => {
          const target = deleteTarget;
          setDeleteTarget(null);
          if (target) await handleVolunteerAction(target, 'delete', {}, 'Volunteer login deleted');
        }}
      />

      <div className="saas-card p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-extrabold text-[#17364C]">Live Volunteer Scan History ({filteredScans.length})</h3>
          <div className="flex flex-wrap gap-1.5">
            {(['ALL', 'APPROVED', 'DUPLICATE', 'FAILED', 'REVOKED'] as const).map((f) => (
              <button
                key={f}
                type="button"
                onClick={() => setScanFilter(f)}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-bold cursor-pointer ${
                  scanFilter === f ? 'bg-[#004B59] text-[#FFF4DF]' : 'bg-[#FFFDF8] border border-[#D7C9AA] text-[#17364C]'
                }`}
              >
                {f}
              </button>
            ))}
          </div>
        </div>
        <div className="overflow-x-auto max-h-96">
          <table className="w-full text-left text-xs">
            <thead className="bg-[#FFF9EE] font-bold">
              <tr>
                <th className="px-3 py-2">Time</th>
                <th className="px-3 py-2">Volunteer</th>
                <th className="px-3 py-2">Team / Task</th>
                <th className="px-3 py-2">Station</th>
                <th className="px-3 py-2">Outcome</th>
                <th className="px-3 py-2 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#EFE7D6]">
              {filteredScans.map((s) => (
                <tr key={s.id}>
                  <td className="px-3 py-2 font-mono">{formatLocalTime(new Date(s.at).toISOString())}</td>
                  <td className="px-3 py-2">{s.volunteerName || s.uid}</td>
                  <td className="px-3 py-2">{s.teamName ? `${s.teamName} (${s.task})` : '—'}</td>
                  <td className="px-3 py-2 font-mono">{s.station || '—'}</td>
                  <td className="px-3 py-2 font-bold">{s.revoked ? 'REVOKED' : s.outcome}</td>
                  <td className="px-3 py-2 text-right">
                    {runId && s.outcome === 'APPROVED' && !s.revoked && s.team && s.task && (
                      <button
                        type="button"
                        onClick={() => void handleRevokeScan(s)}
                        className="px-2 py-1 rounded bg-[#FEECEC] text-[#B4232C] text-[11px] font-bold cursor-pointer"
                      >
                        Revoke
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

/* ==================== SETTINGS & EXPORTS ==================== */
export function PolicyAndAuditPanel({
  policy,
  brand,
  auditLogs,
  onExportCsv,
}: {
  policy: EventPolicyConfig | null;
  brand: BrandConfig | null;
  auditLogs: Array<{ id: string; action: string; uid: string; at: number }>;
  onExportCsv: () => void;
}) {
  const { pushToast } = useToast();
  const [formPolicy, setFormPolicy] = useState<EventPolicyConfig | null>(policy);
  const [formBrand, setFormBrand] = useState<BrandConfig | null>(brand);

  useEffect(() => { if (policy) setFormPolicy(policy); }, [policy]);
  useEffect(() => { if (brand) setFormBrand(brand); }, [brand]);

  async function savePolicy(e: React.FormEvent) {
    e.preventDefault();
    if (!formPolicy) return;
    try {
      await callCommand({ action: 'configure', policy: formPolicy });
      pushToast('success', 'Competition policy saved.');
    } catch (err) {
      pushToast('error', err instanceof FunctionCallError ? err.message : 'Save failed');
    }
  }

  async function saveBrand(e: React.FormEvent) {
    e.preventDefault();
    if (!formBrand) return;
    try {
      await callCommand({ action: 'updateBrand', brand: formBrand });
      pushToast('success', 'Event branding saved.');
    } catch (err) {
      pushToast('error', err instanceof FunctionCallError ? err.message : 'Save failed');
    }
  }

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {formPolicy && (
          <form onSubmit={savePolicy} className="saas-card p-5 space-y-3 text-xs">
            <h3 className="text-sm font-extrabold text-[#17364C]">Run Policy &amp; Cutoff Rules</h3>
            <div className="grid grid-cols-2 gap-2.5">
              <label className="space-y-1">
                <span>CP1 Eliminations</span>
                <input type="number" min={0} max={50} value={formPolicy.cp1ElimCount} onChange={(e) => setFormPolicy({ ...formPolicy, cp1ElimCount: Number(e.target.value) })} className="w-full px-2.5 py-1.5 rounded border border-[#D7C9AA]" />
              </label>
              <label className="space-y-1">
                <span>CP2 Eliminations</span>
                <input type="number" min={0} max={50} value={formPolicy.cp2ElimCount} onChange={(e) => setFormPolicy({ ...formPolicy, cp2ElimCount: Number(e.target.value) })} className="w-full px-2.5 py-1.5 rounded border border-[#D7C9AA]" />
              </label>
              <label className="space-y-1">
                <span>Incomplete Rule</span>
                <select value={formPolicy.incomplete} onChange={(e) => setFormPolicy({ ...formPolicy, incomplete: e.target.value as 'hold' | 'rank-last' })} className="w-full px-2.5 py-1.5 rounded border border-[#D7C9AA]">
                  <option value="hold">hold (Wait)</option>
                  <option value="rank-last">rank-last</option>
                </select>
              </label>
              <label className="space-y-1">
                <span>Tie-Break Rule</span>
                <select value={formPolicy.tie} onChange={(e) => setFormPolicy({ ...formPolicy, tie: e.target.value as 'hold' | 'team-id' })} className="w-full px-2.5 py-1.5 rounded border border-[#D7C9AA]">
                  <option value="hold">hold</option>
                  <option value="team-id">team-id</option>
                </select>
              </label>
              <label className="space-y-1">
                <span>Lease Grace (ms)</span>
                <input type="number" value={formPolicy.graceMs} onChange={(e) => setFormPolicy({ ...formPolicy, graceMs: Number(e.target.value) })} className="w-full px-2.5 py-1.5 rounded border border-[#D7C9AA]" />
              </label>
              <label className="space-y-1">
                <span>QR TTL (ms)</span>
                <input type="number" value={formPolicy.qrMs} onChange={(e) => setFormPolicy({ ...formPolicy, qrMs: Number(e.target.value) })} className="w-full px-2.5 py-1.5 rounded border border-[#D7C9AA]" />
              </label>
              <label className="space-y-1">
                <span>Retry / Attempt Limit</span>
                <input type="number" min={5} max={1000} value={formPolicy.maxAttempts ?? 150} onChange={(e) => setFormPolicy({ ...formPolicy, maxAttempts: Number(e.target.value) })} className="w-full px-2.5 py-1.5 rounded border border-[#D7C9AA]" />
              </label>
              <label className="col-span-2 flex items-center gap-2 rounded-lg border border-[#D7C9AA] bg-[#FFF9EE] px-3 py-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={Boolean(formPolicy.showPublicLeaderboard)}
                  onChange={(e) => setFormPolicy({ ...formPolicy, showPublicLeaderboard: e.target.checked })}
                  className="rounded border-[#D7C9AA]"
                />
                <span className="font-semibold text-[#17364C]">Show Public Live Standings (/leaderboard)</span>
              </label>
            </div>
            <button type="submit" className="px-4 py-2 rounded-lg bg-[#004B59] text-[#FFF4DF] font-bold inline-flex items-center gap-1.5 cursor-pointer">
              <Save className="w-3.5 h-3.5" /> Save Policy
            </button>
          </form>
        )}

        {formBrand && (
          <form onSubmit={saveBrand} className="saas-card p-5 space-y-3 text-xs">
            <h3 className="text-sm font-extrabold text-[#17364C]">Event Website Details</h3>
            <div className="space-y-2">
              <label className="block space-y-1">
                <span>Subtitle / Edition</span>
                <input value={formBrand.subtitle} onChange={(e) => setFormBrand({ ...formBrand, subtitle: e.target.value })} className="w-full px-2.5 py-1.5 rounded border border-[#D7C9AA]" />
              </label>
              <label className="block space-y-1">
                <span>Venue</span>
                <input value={formBrand.venue} onChange={(e) => setFormBrand({ ...formBrand, venue: e.target.value })} className="w-full px-2.5 py-1.5 rounded border border-[#D7C9AA]" />
              </label>
              <label className="block space-y-1">
                <span>Schedule</span>
                <input value={formBrand.schedule} onChange={(e) => setFormBrand({ ...formBrand, schedule: e.target.value })} className="w-full px-2.5 py-1.5 rounded border border-[#D7C9AA]" />
              </label>
              <label className="block space-y-1">
                <span>Host</span>
                <input value={formBrand.host} onChange={(e) => setFormBrand({ ...formBrand, host: e.target.value })} className="w-full px-2.5 py-1.5 rounded border border-[#D7C9AA]" />
              </label>
            </div>
            <button type="submit" className="px-4 py-2 rounded-lg bg-[#004B59] text-[#FFF4DF] font-bold inline-flex items-center gap-1.5 cursor-pointer">
              <Save className="w-3.5 h-3.5" /> Save Branding
            </button>
          </form>
        )}
      </div>

      <div className="saas-card p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-extrabold text-[#17364C]">Audit Logs ({auditLogs.length})</h3>
          <button
            type="button"
            onClick={onExportCsv}
            className="px-3.5 py-1.5 rounded-lg bg-[#FFF9EE] border border-[#D9AE39] text-[#8F6510] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" /> Export Standings CSV
          </button>
        </div>
        <div className="overflow-x-auto max-h-80">
          <table className="w-full text-left text-xs">
            <thead className="bg-[#FFF9EE] font-bold">
              <tr>
                <th className="px-3 py-2">Time</th>
                <th className="px-3 py-2">Action</th>
                <th className="px-3 py-2">Actor UID</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#EFE7D6]">
              {auditLogs.slice(0, 60).map((a) => (
                <tr key={a.id}>
                  <td className="px-3 py-2 font-mono">{formatLocalTime(new Date(a.at).toISOString())}</td>
                  <td className="px-3 py-2 font-bold">{a.action}</td>
                  <td className="px-3 py-2 font-mono text-[11px]">{a.uid}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
