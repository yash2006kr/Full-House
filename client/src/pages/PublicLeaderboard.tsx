import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Activity, Clock, Crown, Maximize2, Minimize2, Trophy } from 'lucide-react';
import type { LeaderboardPayload } from '../types';
import { apiRequest } from '../lib/api';
import { formatDurationMs, formatLocalTime } from '../lib/time';
import { useRealtime } from '../lib/useRealtime';
import { ConnectivityBadge } from '../components/ConnectivityBadge';
import { StatusBadge } from '../components/ui/StatusBadge';
import { SkeletonCard } from '../components/ui/Skeleton';

type LbFilter = 'ALL' | 'ACTIVE' | 'QUALIFIED' | 'WAITING' | 'ELIMINATED' | 'FINAL_PUZZLE';

export function PublicLeaderboard() {
  const [data, setData] = useState<LeaderboardPayload | null>(null);
  const [filter, setFilter] = useState<LbFilter>('ALL');
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [remainingMs, setRemainingMs] = useState(0);

  const loadLeaderboard = useCallback(async () => {
    try {
      const lb = await apiRequest<LeaderboardPayload>('/api/leaderboard');
      setData(lb);
      setRemainingMs(lb.event.remainingMs);
    } catch {}
  }, []);

  useEffect(() => {
    void loadLeaderboard();
  }, [loadLeaderboard]);

  const connState = useRealtime(
    null,
    useCallback(
      (type, payload) => {
        if (type === 'leaderboard:update') {
          const lb = payload as LeaderboardPayload;
          setData(lb);
          setRemainingMs(lb.event.remainingMs);
        } else if (type === 'winner:declared') {
          void loadLeaderboard();
        }
      },
      [loadLeaderboard]
    ),
    loadLeaderboard
  );

  useEffect(() => {
    if (data?.event.status !== 'RUNNING') return;
    const t = window.setInterval(() => setRemainingMs((p) => Math.max(0, p - 1000)), 1000);
    return () => clearInterval(t);
  }, [data?.event.status]);

  function toggleFullscreen() {
    if (!document.fullscreenElement) {
      document.documentElement
        .requestFullscreen?.()
        .then(() => setIsFullscreen(true))
        .catch(() => {});
    } else {
      document
        .exitFullscreen?.()
        .then(() => setIsFullscreen(false))
        .catch(() => {});
    }
  }

  if (!data) {
    return (
      <div className="min-h-screen bg-[#F7F8FA] p-4 sm:p-8 max-w-6xl mx-auto space-y-4">
        <SkeletonCard rows={2} />
        <SkeletonCard rows={5} />
      </div>
    );
  }

  const filteredTeams = data.teams.filter((t) => {
    if (filter === 'ACTIVE') return ['UNLOCK_ACTIVE', 'BINGO_SEQUENTIAL', 'BINGO_OPEN', 'REVEAL_ACTIVE'].includes(t.state);
    if (filter === 'QUALIFIED') return t.qualificationStatus === 'QUALIFIED';
    if (filter === 'WAITING') return t.state === 'CHECKPOINT_WAIT';
    if (filter === 'ELIMINATED') return t.state === 'ELIMINATED';
    if (filter === 'FINAL_PUZZLE') return t.state === 'REVEAL_ACTIVE' || t.state === 'FINISHED';
    return true;
  });

  const top3 = data.teams.slice(0, 3);

  return (
    <div className="min-h-screen bg-[#F7F8FA] text-[#172033] flex flex-col">
      {/* Header */}
      <header className="sticky top-0 z-30 bg-white/95 backdrop-blur border-b border-[#E5E9F0]">
        <div className="max-w-7xl mx-auto px-3 sm:px-6 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-[#4263EB] truncate">
              Live Tournament Standings &bull; {data.event.branding.association}
            </div>
            <h1 className="text-lg sm:text-2xl font-bold text-[#172033] truncate">
              {data.event.branding.title}
            </h1>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <div className="px-3 py-1.5 rounded-lg bg-[#F7F8FA] border border-[#E5E9F0] text-xs sm:text-sm font-bold text-[#172033] tabular-nums inline-flex items-center gap-1.5">
              <Clock className="w-4 h-4 text-[#4263EB]" />
              <span>{formatDurationMs(remainingMs)}</span>
            </div>
            <StatusBadge value={data.event.status} />
            <ConnectivityBadge state={connState} />
            <button
              onClick={toggleFullscreen}
              className="hidden sm:inline-flex p-2 rounded-lg border border-[#E5E9F0] bg-white text-[#687386] hover:text-[#172033] cursor-pointer"
              title="Toggle fullscreen presentation"
              aria-label="Toggle fullscreen presentation"
            >
              {isFullscreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
            </button>
            {!isFullscreen && (
              <Link
                to="/"
                className="px-3 py-1.5 rounded-lg border border-[#E5E9F0] bg-white text-xs font-medium text-[#687386] hover:text-[#172033]"
              >
                Portal
              </Link>
            )}
          </div>
        </div>
      </header>

      <main className="max-w-7xl w-full mx-auto px-3 sm:px-6 py-5 sm:py-6 space-y-6 flex-grow">
        {/* Winner Banner */}
        {data.winner && (
          <div className="saas-card p-6 sm:p-8 border-[#15966B]/40 bg-[#ECFDF5] text-center space-y-2">
            <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#15966B] text-white text-xs font-semibold">
              <Trophy className="w-3.5 h-3.5" /> Official Competition Winner
            </div>
            <h2 className="text-2xl sm:text-4xl font-bold text-[#172033]">{data.winner.teamName}</h2>
            <p className="text-sm text-[#15966B] font-medium tabular-nums">
              Completed all 25 tasks &amp; reconstructed the poster in {formatDurationMs(data.winner.elapsedMs)} (Confirmed{' '}
              {formatLocalTime(data.winner.wonAt)})
            </p>
          </div>
        )}

        {!data.visible ? (
          <div className="saas-card p-12 text-center text-sm font-medium text-[#687386]">
            The live leaderboard is currently hidden by the organizers.
          </div>
        ) : (
          <>
            {/* Top 3 Podium Cards */}
            {top3.length > 0 && (
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                {top3.map((t, idx) => (
                  <div
                    key={t.teamId}
                    className={`saas-card p-5 flex items-center justify-between gap-4 ${
                      idx === 0 ? 'border-[#4263EB]/50 bg-[#EEF2FF]/35' : ''
                    }`}
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#4263EB]">
                        {idx === 0 ? <Crown className="w-4 h-4 text-[#D99124]" /> : <Trophy className="w-3.5 h-3.5" />}
                        <span className="tabular-nums">Rank #{t.rank}</span>
                      </div>
                      <div className="text-lg font-bold text-[#172033] truncate">{t.teamName}</div>
                      <div className="text-xs text-[#687386] truncate">
                        {t.currentRound} &bull; {t.tasksCompleted}/25 tasks
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <div className="text-2xl font-bold text-[#172033] tabular-nums">{t.progressPct}%</div>
                      {data.event.scoringMode === 'POINTS_BASED' && (
                        <div className="text-xs font-semibold text-[#4263EB] tabular-nums">{t.points} pts</div>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}

            {/* Main Board + Live Feed */}
            <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
              <div className="xl:col-span-9 space-y-4">
                {/* Filter Bar */}
                <div className="saas-card p-3 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap gap-1.5">
                    {(
                      [
                        ['ALL', 'All'],
                        ['ACTIVE', 'Active'],
                        ['QUALIFIED', 'Qualified'],
                        ['WAITING', 'Checkpoint'],
                        ['FINAL_PUZZLE', 'Reveal'],
                        ['ELIMINATED', 'Eliminated'],
                      ] as Array<[LbFilter, string]>
                    ).map(([key, label]) => (
                      <button
                        key={key}
                        onClick={() => setFilter(key)}
                        className={`px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer ${
                          filter === key
                            ? 'bg-[#4263EB] text-white'
                            : 'bg-[#F7F8FA] text-[#687386] border border-[#E5E9F0] hover:text-[#172033]'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                  <div className="text-[11px] text-[#687386] tabular-nums">
                    Updated {formatLocalTime(data.serverTime)}
                  </div>
                </div>

                {filteredTeams.length === 0 ? (
                  <div className="saas-card p-10 text-center text-sm text-[#687386]">
                    No teams match the selected filter.
                  </div>
                ) : (
                  <>
                    {/* Mobile Ranked Team Cards (< md) */}
                    <div className="md:hidden space-y-2.5">
                      {filteredTeams.map((t) => (
                        <div
                          key={t.teamId}
                          className={`saas-card p-4 space-y-3 ${
                            t.isWinner
                              ? 'border-[#15966B] bg-[#ECFDF5]/40'
                              : t.state === 'ELIMINATED'
                                ? 'opacity-65'
                                : ''
                          }`}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="flex items-center gap-2.5 min-w-0">
                              <span className="w-7 h-7 rounded-lg bg-[#F7F8FA] border border-[#E5E9F0] flex items-center justify-center text-xs font-bold text-[#172033] tabular-nums shrink-0">
                                {t.rank}
                              </span>
                              <div className="min-w-0">
                                <div className="text-sm font-bold text-[#172033] truncate">{t.teamName}</div>
                                <div className="text-xs text-[#687386] truncate">{t.currentRound}</div>
                              </div>
                            </div>
                            <StatusBadge value={t.isWinner ? 'WINNER' : t.state} tone={t.isWinner ? 'success' : undefined} />
                          </div>

                          <div className="space-y-1">
                            <div className="flex justify-between text-xs text-[#687386] tabular-nums">
                              <span>{t.tasksCompleted}/25 tasks</span>
                              <span>
                                {data.event.scoringMode === 'POINTS_BASED' ? `${t.points} pts • ` : ''}
                                {t.progressPct}%
                              </span>
                            </div>
                            <div className="w-full h-2 rounded-full bg-[#F1F3F7] overflow-hidden">
                              <div
                                className={`h-full rounded-full ${t.state === 'ELIMINATED' ? 'bg-[#D94B55]' : 'bg-[#4263EB]'}`}
                                style={{ width: `${t.progressPct}%` }}
                              />
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>

                    {/* Desktop Standings Table (>= md) */}
                    <div className="hidden md:block saas-card p-5 overflow-x-auto">
                      <table className="w-full text-left">
                        <thead className="text-xs text-[#687386] border-b border-[#E5E9F0]">
                          <tr>
                            <th className="py-2.5 pr-3 font-medium">Rank</th>
                            <th className="py-2.5 pr-3 font-medium">Team</th>
                            <th className="py-2.5 pr-3 font-medium">Round</th>
                            <th className="py-2.5 pr-3 font-medium">Tasks</th>
                            <th className="py-2.5 pr-3 font-medium w-44">Progress</th>
                            {data.event.scoringMode === 'POINTS_BASED' && <th className="py-2.5 pr-3 font-medium">Points</th>}
                            <th className="py-2.5 pr-3 font-medium">CP Time</th>
                            <th className="py-2.5 font-medium">Status</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#E5E9F0] text-sm">
                          {filteredTeams.map((t) => (
                            <tr
                              key={t.teamId}
                              className={
                                t.isWinner
                                  ? 'bg-[#ECFDF5]/60'
                                  : t.state === 'ELIMINATED'
                                    ? 'opacity-60'
                                    : 'hover:bg-[#F7F8FA]/70'
                              }
                            >
                              <td className="py-3.5 pr-3 font-bold tabular-nums text-[#172033]">#{t.rank}</td>
                              <td className="py-3.5 pr-3">
                                <div className="font-semibold text-[#172033] flex items-center gap-2">
                                  <span>{t.teamName}</span>
                                  {t.isWinner && <StatusBadge value="WINNER" tone="success" />}
                                </div>
                              </td>
                              <td className="py-3.5 pr-3 text-xs text-[#687386]">{t.currentRound}</td>
                              <td className="py-3.5 pr-3 text-xs font-semibold tabular-nums">
                                {t.tasksCompleted}
                                <span className="text-[#687386] font-normal">/25</span>
                              </td>
                              <td className="py-3.5 pr-3">
                                <div className="flex items-center gap-2">
                                  <div className="flex-1 h-2 rounded-full bg-[#F1F3F7] overflow-hidden">
                                    <div
                                      className={`h-full rounded-full transition-all duration-300 ${
                                        t.state === 'ELIMINATED' ? 'bg-[#D94B55]' : 'bg-[#4263EB]'
                                      }`}
                                      style={{ width: `${t.progressPct}%` }}
                                    />
                                  </div>
                                  <span className="text-xs text-[#687386] tabular-nums w-9 text-right">{t.progressPct}%</span>
                                </div>
                              </td>
                              {data.event.scoringMode === 'POINTS_BASED' && (
                                <td className="py-3.5 pr-3 font-bold text-[#4263EB] tabular-nums">{t.points}</td>
                              )}
                              <td className="py-3.5 pr-3 text-xs text-[#687386] tabular-nums">
                                {t.checkpointElapsedMs !== null ? formatDurationMs(t.checkpointElapsedMs) : '—'}
                              </td>
                              <td className="py-3.5">
                                <StatusBadge value={t.state} />
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </>
                )}
              </div>

              {/* Live Feed Sidebar */}
              <div className="xl:col-span-3 saas-card p-4 sm:p-5 space-y-3">
                <div className="flex items-center gap-2 text-sm font-semibold text-[#172033]">
                  <Activity className="w-4 h-4 text-[#4263EB]" /> Live Feed
                </div>
                <div className="space-y-2 max-h-[480px] overflow-y-auto text-xs">
                  {data.recentActivity.length === 0 ? (
                    <div className="text-[#687386] py-4">Waiting for live updates...</div>
                  ) : (
                    data.recentActivity.map((ev) => (
                      <div key={ev.id} className="p-3 rounded-lg bg-[#F7F8FA] border border-[#E5E9F0] space-y-1">
                        <div className="flex justify-between text-[10px] text-[#687386]">
                          <span className="font-semibold text-[#4263EB]">{ev.eventType.replace(/_/g, ' ')}</span>
                          <span className="tabular-nums">{formatLocalTime(ev.createdAt)}</span>
                        </div>
                        <div className="text-[#172033] leading-snug">{ev.summary}</div>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>
          </>
        )}
      </main>
    </div>
  );
}
