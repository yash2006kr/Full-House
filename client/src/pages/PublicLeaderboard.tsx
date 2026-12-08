import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Activity,
  Award,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  EyeOff,
  Home,
  MapPin,
  Medal,
  Puzzle,
  QrCode,
  Trophy,
  Users,
} from 'lucide-react';
import type { LeaderboardPayload } from '../types';
import { apiRequest } from '../lib/api';
import { computeAuthoritativeClock, formatDurationMs, formatIstTime, formatLocalTime } from '../lib/time';
import { useRealtime } from '../lib/useRealtime';
import { normalizeBranding, validateLeaderboardPayload } from '../lib/normalize';
import { ConnectivityBadge } from '../components/ConnectivityBadge';
import { StatusBadge } from '../components/ui/StatusBadge';
import { CandyCaneStripe, InstitutionalLogos, SnowflakeIcon } from '../components/FestiveArt';

export function PublicLeaderboard() {
  const [data, setData] = useState<LeaderboardPayload | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [nowTick, setNowTick] = useState(() => Date.now());
  const [serverOffsetMs, setServerOffsetMs] = useState(0);
  const [expandedTeamIds, setExpandedTeamIds] = useState<Record<string, boolean>>({});

  const loadLeaderboard = useCallback(async () => {
    try {
      const res = await apiRequest<unknown>('/api/leaderboard');
      const valid = validateLeaderboardPayload(res);
      if (!valid) {
        throw new Error('Incomplete leaderboard response received from server.');
      }
      setData(valid);
      setLoadError(null);
      if (valid.serverTime) {
        setServerOffsetMs(Date.now() - new Date(valid.serverTime).getTime());
      }
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Unable to load leaderboard.');
    }
  }, []);

  useEffect(() => {
    void loadLeaderboard();
  }, [loadLeaderboard]);

  useEffect(() => {
    const id = window.setInterval(() => setNowTick(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  const connState = useRealtime(
    null,
    useCallback((type, payload) => {
      if (type === 'leaderboard:update' && payload) {
        const valid = validateLeaderboardPayload(payload);
        if (valid) {
          setData(valid);
          setLoadError(null);
          if (valid.serverTime) {
            setServerOffsetMs(Date.now() - new Date(valid.serverTime).getTime());
          }
          return;
        }
        void loadLeaderboard();
      } else if (type === 'event:status' || type === 'checkpoint:finalized' || type === 'team:state' || type === 'winner:declared') {
        void loadLeaderboard();
      }
    }, [loadLeaderboard]),
    loadLeaderboard
  );

  const authClock = useMemo(() => {
    if (!data) return { hasStarted: false, elapsedMs: 0, remainingMs: 0 };
    return computeAuthoritativeClock({
      status: data.event.status,
      startedAt: data.event.startedAt,
      pausedAt: data.event.pausedAt,
      totalPausedMs: data.event.totalPausedMs,
      totalDurationMinutes: data.event.totalDurationMinutes,
      elapsedMsFallback: data.event.elapsedMs,
      remainingMsFallback: data.event.remainingMs,
      serverOffsetMs,
    });
  }, [data, nowTick, serverOffsetMs]);

  function toggleExpand(teamId: string) {
    setExpandedTeamIds((prev) => ({ ...prev, [teamId]: !prev[teamId] }));
  }

  if (!data) {
    return (
      <div className="min-h-screen bg-[#FFF4DF] flex items-center justify-center p-6">
        <div className="fh-card p-6 bg-white text-center space-y-3 max-w-sm w-full">
          <div className="text-sm font-semibold text-[#004B59]">
            {loadError ? 'Unable to load Live Leaderboard' : 'Loading FULL HOUSE Live Leaderboard...'}
          </div>
          {loadError && (
            <>
              <p className="text-xs text-[#5A6E7E]">{loadError}</p>
              <button
                type="button"
                onClick={() => void loadLeaderboard()}
                className="px-4 py-2 rounded-xl bg-[#004B59] text-[#FFF4DF] text-xs font-bold cursor-pointer"
              >
                Retry Connection
              </button>
            </>
          )}
        </div>
      </div>
    );
  }

  const branding = normalizeBranding(data.event?.branding);
  const showPoints = data.event.scoringMode === 'POINTS_BASED';
  const revealFinalists = data.teams.filter((t) => t.state === 'REVEAL_ACTIVE').length;
  const activeCount = data.teams.filter((t) => !['ELIMINATED', 'EXPIRED', 'REGISTERED'].includes(t.state)).length;

  return (
    <div className="min-h-screen bg-[#FFF4DF] text-[#17364C] flex flex-col">
      {/* Projector & Mobile Friendly Header — ZERO Admin/Volunteer links */}
      <header className="bg-[#003A48] text-[#FFF4DF] border-b-2 border-[#D9AE39] relative overflow-hidden">
        <SnowflakeIcon className="w-6 h-6 text-[#D9AE39]/25 absolute top-3 right-6 pointer-events-none" />
        <div className="max-w-7xl mx-auto px-3 sm:px-4 py-3 sm:py-4 flex flex-col md:flex-row md:items-center justify-between gap-3 sm:gap-4">
          <div className="flex flex-wrap items-center gap-3 sm:gap-4 min-w-0">
            <InstitutionalLogos variant="light" />
            <div className="min-w-0">
              <div className="text-[11px] font-bold uppercase tracking-[0.14em] text-[#D9AE39] break-words">
                {branding.department} &bull; {branding.association}
              </div>
              <h1 className="text-lg sm:text-2xl font-extrabold tracking-tight text-white flex items-center gap-2 break-words">
                {branding.title} — Live Standings
              </h1>
              <div className="text-xs text-[#FFF4DF]/80 inline-flex items-center gap-1.5 mt-0.5 break-words">
                <MapPin className="w-3.5 h-3.5 text-[#D9AE39] shrink-0" /> {branding.venue}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0 max-w-full">
            {authClock.hasStarted ? (
              <div
                data-testid="leaderboard-authoritative-clock"
                className="px-3 py-1.5 sm:px-3.5 sm:py-2 rounded-xl bg-[#002D38] border border-[#D9AE39]/50 text-xs sm:text-sm text-white tabular-nums flex flex-wrap items-center gap-2 sm:gap-3 max-w-full"
              >
                <span className="inline-flex items-center gap-1.5 font-mono font-extrabold text-base sm:text-lg">
                  <Clock className="w-4 h-4 text-[#D9AE39]" />
                  {formatDurationMs(authClock.remainingMs)}
                </span>
                <span className="text-[11px] text-[#FFF4DF]/80 font-mono">
                  Elapsed {formatDurationMs(authClock.elapsedMs)} &bull; Started {formatIstTime(data.event.startedAt)}
                </span>
              </div>
            ) : (
              <div
                data-testid="leaderboard-not-started"
                className="px-4 py-2 rounded-xl bg-[#002D38] border border-[#D9AE39]/60 text-xs sm:text-sm font-extrabold uppercase tracking-wider text-[#D9AE39] inline-flex items-center gap-2"
              >
                <Clock className="w-4 h-4" /> EVENT NOT STARTED
              </div>
            )}
            <StatusBadge value={authClock.hasStarted ? data.event.status : 'EVENT NOT STARTED'} tone={!authClock.hasStarted ? 'warning' : undefined} />
            <ConnectivityBadge state={connState} />
            <Link
              to="/"
              className="px-3.5 py-2 rounded-xl bg-[#D9AE39] hover:bg-[#e5be4f] text-[#002D38] text-xs font-extrabold uppercase tracking-wide inline-flex items-center gap-1.5 transition-colors"
            >
              <Home className="w-3.5 h-3.5" /> Portal
            </Link>
          </div>
        </div>
        <CandyCaneStripe className="h-1 w-full rounded-none" />
      </header>

      <main className="max-w-7xl mx-auto w-full px-3 sm:px-6 py-6 space-y-6 flex-1">
        {/* Official Winner Spotlight */}
        {data.winner && (
          <div className="rounded-2xl border-2 border-[#D9AE39] bg-gradient-to-r from-[#004B59] via-[#003A48] to-[#004B59] p-5 sm:p-6 text-[#FFF4DF] shadow-xl flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-center gap-4">
              <div className="w-12 h-12 rounded-2xl bg-[#D9AE39] text-[#002D38] flex items-center justify-center shrink-0 shadow-md">
                <Trophy className="w-7 h-7" />
              </div>
              <div>
                <div className="text-xs font-extrabold uppercase tracking-[0.16em] text-[#D9AE39]">
                  {data.winner.confirmedByHost ? 'OFFICIAL FULL HOUSE CHAMPION' : 'FIRST VALID POSTER RECONSTRUCTION — CALL BINGO!'}
                </div>
                <div className="text-2xl sm:text-3xl font-extrabold text-white">{data.winner.teamName}</div>
              </div>
            </div>
            <div className="text-left sm:text-right font-mono text-xs text-[#FFF4DF]/85">
              <div>Elapsed: {formatDurationMs(data.winner.elapsedMs)}</div>
              <div>Won at {formatLocalTime(data.winner.wonAt)}</div>
            </div>
          </div>
        )}

        {/* KPI Bar */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <div className="fh-card p-4 bg-white">
            <div className="text-[11px] font-bold uppercase tracking-wider text-[#5A6E7E]">Competing Teams</div>
            <div className="text-2xl font-extrabold text-[#004B59] tabular-nums mt-0.5 flex items-center gap-2">
              <Users className="w-5 h-5 text-[#D9AE39]" /> {activeCount} / {data.teams.length}
            </div>
          </div>
          <div className="fh-card p-4 bg-white">
            <div className="text-[11px] font-bold uppercase tracking-wider text-[#5A6E7E]">Checkpoint 1</div>
            <div className="mt-1.5">
              <StatusBadge value={data.event.checkpointStatus} />
            </div>
          </div>
          <div className="fh-card p-4 bg-white">
            <div className="text-[11px] font-bold uppercase tracking-wider text-[#5A6E7E]">In Final Reveal</div>
            <div className="text-2xl font-extrabold text-[#004B59] tabular-nums mt-0.5 flex items-center gap-2">
              <Puzzle className="w-5 h-5 text-[#2E6F5E]" /> {revealFinalists}
            </div>
          </div>
          <div className="fh-card p-4 bg-white">
            <div className="text-[11px] font-bold uppercase tracking-wider text-[#5A6E7E]">QR Scans Verified</div>
            <div className="text-2xl font-extrabold text-[#004B59] tabular-nums mt-0.5 flex items-center gap-2">
              <QrCode className="w-5 h-5 text-[#D9AE39]" /> {data.recentQrScans.length}
            </div>
          </div>
        </div>

        {!data.visible ? (
          <div className="fh-card p-10 bg-white text-center space-y-2">
            <EyeOff className="w-8 h-8 text-[#8F6510] mx-auto" />
            <h2 className="text-lg font-bold text-[#17364C]">Leaderboard Paused for Final Reveal Suspense</h2>
            <p className="text-xs text-[#5A6E7E]">
              Organizers have temporarily hidden live standings during finale judging.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
            {/* STANDINGS TABLE (Desktop) + CARDS (Mobile) */}
            <div className="xl:col-span-8 space-y-3">
              {/* Mobile Cards */}
              <div className="md:hidden space-y-3">
                {data.teams.map((t) => {
                  const isExpanded = Boolean(expandedTeamIds[t.teamId]);
                  return (
                    <div
                      key={t.teamId}
                      className={`fh-card p-4 space-y-3 ${
                        t.isWinner
                          ? 'bg-[#FFF9EE] border-2 border-[#D9AE39]'
                          : t.state === 'ELIMINATED'
                            ? 'bg-[#FFF5F5] opacity-75'
                            : 'bg-white'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <span className="w-8 h-8 rounded-lg bg-[#004B59] text-[#FFF4DF] font-mono text-xs font-extrabold flex items-center justify-center shrink-0">
                            #{t.rank}
                          </span>
                          <div className="min-w-0">
                            <div className="font-extrabold text-sm text-[#17364C] truncate">{t.teamName}</div>
                            <div className="text-[11px] font-semibold text-[#5A6E7E]">{t.currentRound}</div>
                          </div>
                        </div>
                        <StatusBadge value={t.state} />
                      </div>

                      <div className="grid grid-cols-4 gap-2 text-center bg-[#FFF9EE] rounded-xl p-2 border border-[#E8DCC0] text-[11px]">
                        <div>
                          <div className="text-[#5A6E7E]">Tech</div>
                          <div className="font-mono font-bold text-[#004B59]">{t.techCompleted}/13</div>
                        </div>
                        <div>
                          <div className="text-[#5A6E7E]">Fun</div>
                          <div className="font-mono font-bold text-[#8F6510]">{t.funCompleted}/12</div>
                        </div>
                        <div>
                          <div className="text-[#5A6E7E]">Pieces</div>
                          <div className="font-mono font-bold text-[#2E6F5E]">{t.fragmentsCount}/16</div>
                        </div>
                        <div>
                          <div className="text-[#5A6E7E]">Puzzle</div>
                          <div className="font-bold text-[#17364C]">{t.puzzleStatus}</div>
                        </div>
                      </div>

                      <div className="flex items-center justify-between text-xs">
                        <div className="flex flex-wrap items-center gap-2">
                          <StatusBadge value={`CP1: ${t.qualificationStatus}`} tone={t.qualificationStatus === 'ELIMINATED' ? 'error' : t.qualificationStatus === 'QUALIFIED' ? 'success' : 'neutral'} />
                          {t.eliminationReason === 'TAB_SWITCH_LIMIT_REACHED' && (
                            <StatusBadge value="TAB LIMIT" tone="error" />
                          )}
                          {data.event.publicShowWarningCount && typeof t.tabWarningCount === 'number' && (
                            <StatusBadge
                              value={`WARN ${t.tabWarningCount}/3`}
                              tone={t.tabWarningCount >= 3 ? 'error' : t.tabWarningCount >= 1 ? 'warning' : 'neutral'}
                            />
                          )}
                          {showPoints && (
                            <span className="font-mono font-bold text-[#8F6510] inline-flex items-center gap-1">
                              <Award className="w-3.5 h-3.5" /> {t.points}
                            </span>
                          )}
                        </div>
                        {t.approvalHistory.length > 0 && (
                          <button
                            type="button"
                            onClick={() => toggleExpand(t.teamId)}
                            className="text-xs font-bold text-[#004B59] inline-flex items-center gap-1 cursor-pointer"
                          >
                            {t.approvalHistory.length} Approvals {isExpanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                          </button>
                        )}
                      </div>

                      {isExpanded && t.approvalHistory.length > 0 && (
                        <div className="border-t border-[#EFE7D6] pt-2 space-y-1 text-[11px]">
                          {t.approvalHistory.map((h, i) => (
                            <div key={i} className="flex justify-between gap-2 text-[#4E6272]">
                              <span>
                                <strong className="text-[#004B59]">{h.taskCode}</strong> {h.taskTitle}
                                {h.stationName ? ` @ ${h.stationName}` : ''}
                              </span>
                              <span className="tabular-nums shrink-0">{formatLocalTime(h.approvedAt)}</span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              {/* Desktop Standings Table */}
              <div className="hidden md:block fh-card bg-white overflow-hidden">
                <div className="px-5 py-3.5 bg-[#004B59] text-[#FFF4DF] flex items-center justify-between">
                  <span className="text-xs font-extrabold uppercase tracking-[0.14em]">
                    Live Competition Standings ({data.teams.length} Teams)
                  </span>
                  <span className="text-[11px] text-[#D9AE39] font-semibold">
                    Tap any team with QR approvals to expand verification log
                  </span>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-[#FFF9EE] text-[#5A6E7E] border-b border-[#E3DCCB]">
                      <tr>
                        <th className="py-2.5 px-3 font-bold">Rank</th>
                        <th className="py-2.5 px-3 font-bold">Team</th>
                        <th className="py-2.5 px-3 font-bold">Round / Stage</th>
                        <th className="py-2.5 px-3 font-bold">Tech</th>
                        <th className="py-2.5 px-3 font-bold">Fun</th>
                        <th className="py-2.5 px-3 font-bold">Fragments</th>
                        <th className="py-2.5 px-3 font-bold">Checkpoints</th>
                        <th className="py-2.5 px-3 font-bold">Puzzle</th>
                        {data.event.publicShowWarningCount && <th className="py-2.5 px-3 font-bold">Warnings</th>}
                        {showPoints && <th className="py-2.5 px-3 font-bold">Pts</th>}
                        <th className="py-2.5 px-3 font-bold">Log</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#EFE7D6]">
                      {data.teams.map((t) => {
                        const isExpanded = Boolean(expandedTeamIds[t.teamId]);
                        const colSpanTotal = 9 + (showPoints ? 1 : 0) + (data.event.publicShowWarningCount ? 1 : 0);
                        return (
                          <>
                            <tr
                              key={t.teamId}
                              className={`${
                                t.isWinner
                                  ? 'bg-[#FFF6DB]/75'
                                  : t.state === 'ELIMINATED'
                                    ? 'bg-[#FEECEC]/40 opacity-75'
                                    : 'hover:bg-[#FFFDF8]'
                              }`}
                            >
                              <td className="py-3 px-3 font-mono font-extrabold text-sm text-[#004B59] tabular-nums">
                                <span className="inline-flex items-center gap-1">
                                  {t.rank === 1 && <Medal className="w-4 h-4 text-[#D9AE39]" />}#{t.rank}
                                </span>
                              </td>
                              <td className="py-3 px-3">
                                <div className="font-extrabold text-[#17364C]">{t.teamName}</div>
                                <div className="w-28 h-1.5 rounded-full bg-[#EFE7D6] mt-1 overflow-hidden">
                                  <div className="h-full bg-[#004B59]" style={{ width: `${t.progressPct}%` }} />
                                </div>
                              </td>
                              <td className="py-3 px-3 space-y-1">
                                <StatusBadge value={t.state} />
                                {t.eliminationReason === 'TAB_SWITCH_LIMIT_REACHED' && (
                                  <div className="text-[10px] font-bold text-[#B4232C]">Tab-Switch Eliminated</div>
                                )}
                              </td>
                              <td className="py-3 px-3 font-mono font-bold tabular-nums text-[#004B59]">{t.techCompleted}/13</td>
                              <td className="py-3 px-3 font-mono font-bold tabular-nums text-[#8F6510]">{t.funCompleted}/12</td>
                              <td className="py-3 px-3 font-mono font-bold tabular-nums text-[#2E6F5E]">{t.fragmentsCount}/16</td>
                              <td className="py-3 px-3 space-y-1">
                                <div className="text-[11px] font-semibold">
                                  CP1: <span className={t.qualificationStatus === 'ELIMINATED' ? 'text-[#B4232C]' : 'text-[#1D5B4B]'}>{t.qualificationStatus}</span>
                                  {t.checkpointElapsedMs !== null && (
                                    <span className="ml-1 font-mono text-[#5A6E7E]">({formatDurationMs(t.checkpointElapsedMs)})</span>
                                  )}
                                </div>
                                {data.event.checkpoint2Enabled && (
                                  <div className="text-[11px] text-[#5A6E7E]">CP2: {t.checkpoint2Status}</div>
                                )}
                              </td>
                              <td className="py-3 px-3">
                                <StatusBadge value={t.puzzleStatus} />
                              </td>
                              {data.event.publicShowWarningCount && (
                                <td className="py-3 px-3 tabular-nums">
                                  <StatusBadge
                                    value={`${t.tabWarningCount ?? 0}/3`}
                                    tone={
                                      (t.tabWarningCount ?? 0) >= 3
                                        ? 'error'
                                        : (t.tabWarningCount ?? 0) >= 1
                                          ? 'warning'
                                          : 'neutral'
                                    }
                                  />
                                </td>
                              )}
                              {showPoints && (
                                <td className="py-3 px-3 font-mono font-bold text-[#8F6510] tabular-nums">{t.points}</td>
                              )}
                              <td className="py-3 px-3">
                                {t.approvalHistory.length > 0 ? (
                                  <button
                                    type="button"
                                    onClick={() => toggleExpand(t.teamId)}
                                    className="px-2 py-1 rounded bg-[#FFF9EE] border border-[#D7C9AA] text-[11px] font-bold text-[#004B59] inline-flex items-center gap-1 cursor-pointer"
                                  >
                                    {t.approvalHistory.length} {isExpanded ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
                                  </button>
                                ) : (
                                  <span className="text-[#9BA8B4]">—</span>
                                )}
                              </td>
                            </tr>
                            {isExpanded && t.approvalHistory.length > 0 && (
                              <tr key={`${t.teamId}-hist`} className="bg-[#FFF9EE]/80">
                                <td colSpan={colSpanTotal} className="px-4 py-3">
                                  <div className="text-[11px] font-bold uppercase tracking-wider text-[#004B59] mb-1.5">
                                    Verified Physical Task Approvals ({t.teamName})
                                  </div>
                                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                                    {t.approvalHistory.map((h, i) => (
                                      <div key={i} className="px-2.5 py-1.5 rounded-lg bg-white border border-[#E3DCCB] flex items-center justify-between gap-2 text-[11px]">
                                        <span className="truncate">
                                          <CheckCircle2 className="w-3 h-3 text-[#2E6F5E] inline mr-1" />
                                          <strong>{h.taskCode}</strong> {h.taskTitle}
                                        </span>
                                        <span className="font-mono text-[#5A6E7E] shrink-0">{formatLocalTime(h.approvedAt)}</span>
                                      </div>
                                    ))}
                                  </div>
                                </td>
                              </tr>
                            )}
                          </>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>

            {/* RIGHT SIDEBAR: QR Verification Activity Feed + Milestone Ticker */}
            <div className="xl:col-span-4 space-y-5">
              {/* Real-Time QR Verification Feed */}
              <div className="fh-card p-5 bg-white space-y-3">
                <div className="flex items-center justify-between border-b border-[#EFE7D6] pb-2.5">
                  <h2 className="text-sm font-extrabold text-[#17364C] inline-flex items-center gap-2">
                    <QrCode className="w-4 h-4 text-[#004B59]" /> Live QR Verification Feed
                  </h2>
                  <span className="text-[11px] font-bold text-[#2E6F5E]">Auto-Live</span>
                </div>
                {data.recentQrScans.length === 0 ? (
                  <p className="text-xs text-[#5A6E7E] py-4 text-center">
                    No QR-verified fun tasks completed yet.
                  </p>
                ) : (
                  <div className="space-y-2 max-h-72 overflow-y-auto">
                    {data.recentQrScans.map((scan) => (
                      <div key={scan.id} className="p-2.5 rounded-xl bg-[#FFF9EE] border border-[#E8DCC0] text-xs flex items-start justify-between gap-2">
                        <div>
                          <div className="font-bold text-[#17364C]">{scan.teamName}</div>
                          <div className="text-[#4E6272]">
                            Completed <strong className="text-[#004B59]">{scan.taskCode}</strong> ({scan.taskTitle})
                            {scan.stationName ? ` @ ${scan.stationName}` : ''}
                          </div>
                        </div>
                        <span className="font-mono text-[10px] text-[#5A6E7E] shrink-0">{formatLocalTime(scan.scannedAt)}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Event Milestone Ticker */}
              <div className="fh-card p-5 bg-white space-y-3">
                <h2 className="text-sm font-extrabold text-[#17364C] inline-flex items-center gap-2 border-b border-[#EFE7D6] pb-2.5 w-full">
                  <Activity className="w-4 h-4 text-[#D9AE39]" /> Competition Milestones
                </h2>
                <div className="space-y-2 max-h-72 overflow-y-auto">
                  {data.recentActivity.map((act) => (
                    <div key={act.id} className="p-2.5 rounded-xl bg-[#FFFDF8] border border-[#EFE7D6] text-xs space-y-0.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono text-[10px] font-bold text-[#004B59]">{act.eventType}</span>
                        <span className="text-[10px] text-[#5A6E7E] tabular-nums">{formatLocalTime(act.createdAt)}</span>
                      </div>
                      <div className="text-[#344B5E]">{act.summary}</div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
