import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowRight,
  Clock,
  KeyRound,
  Lock,
  LogOut,
  PauseCircle,
  Shield,
  Trophy,
  X,
} from 'lucide-react';
import type { BrandingConfig, EventStatus, TeamFullState } from '../types';
import { apiRequest, ApiError, getStoredToken, setStoredToken } from '../lib/api';
import { useRealtime } from '../lib/useRealtime';
import { formatDurationMs, formatLocalTime } from '../lib/time';
import { ConnectivityBadge } from '../components/ConnectivityBadge';
import { StatusBadge } from '../components/ui/StatusBadge';
import { SkeletonCard } from '../components/ui/Skeleton';
import { useToast } from '../components/ui/ToastProvider';
import { Round1Unlock } from '../components/participant/Round1Unlock';
import { Round2Bingo } from '../components/participant/Round2Bingo';
import { Round3Reveal } from '../components/participant/Round3Reveal';

interface PublicEventInfo {
  serverTime: string;
  event: {
    id: string;
    name: string;
    status: EventStatus;
    checkpointStatus: 'OPEN' | 'FINALIZED';
    startedAt: string | null;
    remainingMs: number;
    winnerTeamId: string | null;
    teamCount: number;
    branding: BrandingConfig;
    timers: {
      totalDurationMinutes: number;
      checkpointDeadlineMinutes: number;
      round1LabelDurationMin: number;
      round2LabelDurationMin: number;
      round3LabelDurationMin: number;
      scheduledStartAt: string | null;
    };
    techWarzEnabled: boolean;
    leaderboardVisible: boolean;
  };
}

type ActiveTab = 'landing' | 'round1' | 'round2' | 'round3';

export function ParticipantPortal() {
  const { pushToast } = useToast();
  const [teamToken, setTeamToken] = useState<string | null>(() => getStoredToken('team'));
  const [publicInfo, setPublicInfo] = useState<PublicEventInfo | null>(null);
  const [teamState, setTeamState] = useState<TeamFullState | null>(null);
  const [activeTab, setActiveTab] = useState<ActiveTab>('landing');
  const [loading, setLoading] = useState(true);

  // Sign-In Modal
  const [showJoinModal, setShowJoinModal] = useState(false);
  const [loginCode, setLoginCode] = useState('');
  const [loginPin, setLoginPin] = useState('');
  const [loginBusy, setLoginBusy] = useState(false);
  const [loginError, setLoginError] = useState<string | null>(null);
  const [liveRemainingMs, setLiveRemainingMs] = useState<number>(0);

  const fetchPublicInfo = useCallback(async () => {
    try {
      const info = await apiRequest<PublicEventInfo>('/api/event/public-info');
      setPublicInfo(info);
      if (!getStoredToken('team')) {
        setLiveRemainingMs(info.event.remainingMs);
      }
    } catch {
      // ignore transient error
    } finally {
      setLoading(false);
    }
  }, []);

  const fetchTeamState = useCallback(async () => {
    const tok = getStoredToken('team');
    if (!tok) return;
    try {
      const st = await apiRequest<TeamFullState>('/api/team/state', { authKind: 'team' });
      setTeamState(st);
      setLiveRemainingMs(st.event.remainingMs);
      setActiveTab((prev) => {
        if (prev !== 'landing') return prev;
        if (st.team.state === 'REVEAL_ACTIVE' || st.team.state === 'FINISHED') return 'round3';
        if (['BINGO_SEQUENTIAL', 'CHECKPOINT_WAIT', 'BINGO_OPEN'].includes(st.team.state)) return 'round2';
        if (st.team.state === 'UNLOCK_ACTIVE') return 'round1';
        return 'landing';
      });
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        setStoredToken('team', null);
        setTeamToken(null);
        setTeamState(null);
        pushToast('error', err.message);
      }
    }
  }, [pushToast]);

  useEffect(() => {
    void fetchPublicInfo();
    if (teamToken) void fetchTeamState();
  }, [teamToken, fetchPublicInfo, fetchTeamState]);

  const connState = useRealtime(
    teamToken,
    useCallback(
      (type, payload) => {
        if (type === 'team:state') {
          const st = payload as TeamFullState;
          setTeamState(st);
          setLiveRemainingMs(st.event.remainingMs);
        } else if (type === 'session:revoked') {
          setStoredToken('team', null);
          setTeamToken(null);
          setTeamState(null);
          setActiveTab('landing');
          pushToast('error', (payload as { reason?: string })?.reason || 'Session signed out by administrator.');
        } else if (type === 'winner:declared' || type === 'leaderboard:update') {
          void fetchPublicInfo();
          if (getStoredToken('team')) void fetchTeamState();
        }
      },
      [fetchPublicInfo, fetchTeamState, pushToast]
    ),
    useCallback(() => {
      void fetchPublicInfo();
      if (getStoredToken('team')) void fetchTeamState();
    }, [fetchPublicInfo, fetchTeamState])
  );

  useEffect(() => {
    const status = teamState?.event.status || publicInfo?.event.status;
    if (status !== 'RUNNING') return;
    const id = window.setInterval(() => {
      setLiveRemainingMs((prev) => Math.max(0, prev - 1000));
    }, 1000);
    return () => clearInterval(id);
  }, [teamState?.event.status, publicInfo?.event.status]);

  function navigateRound(target: ActiveTab) {
    if (target === 'landing') {
      setActiveTab('landing');
      return;
    }
    if (!teamState) {
      setShowJoinModal(true);
      return;
    }
    if (target === 'round2' && !teamState.round2.unlocked) {
      pushToast('info', 'Round 2 unlocks after solving all 5 Round 1 dossiers and entering the 5-character code.');
      return;
    }
    if (target === 'round3' && !teamState.round3.unlocked) {
      pushToast('info', 'Round 3 unlocks after your team completes all 25 Bingo Mayhem tasks.');
      return;
    }
    setActiveTab(target);
  }

  async function handleTeamLogin(e: React.FormEvent) {
    e.preventDefault();
    setLoginBusy(true);
    setLoginError(null);
    try {
      const res = await apiRequest<{ token: string }>('/api/auth/team', {
        method: 'POST',
        body: { teamCode: loginCode.trim().toUpperCase(), pin: loginPin.trim(), deviceInfo: navigator.userAgent.slice(0, 80) },
      });
      setStoredToken('team', res.token);
      setTeamToken(res.token);
      setShowJoinModal(false);
      setLoginPin('');
      const st = await apiRequest<TeamFullState>('/api/team/state', { authKind: 'team' });
      setTeamState(st);
      setLiveRemainingMs(st.event.remainingMs);
      pushToast('success', `Signed in as ${st.team.name}`);
      if (st.team.state === 'REVEAL_ACTIVE' || st.team.state === 'FINISHED') setActiveTab('round3');
      else if (['BINGO_SEQUENTIAL', 'CHECKPOINT_WAIT', 'BINGO_OPEN'].includes(st.team.state)) setActiveTab('round2');
      else if (st.team.state === 'UNLOCK_ACTIVE') setActiveTab('round1');
    } catch (err) {
      setLoginError(err instanceof ApiError ? err.message : 'Unable to reach server. Please retry.');
    } finally {
      setLoginBusy(false);
    }
  }

  async function handleLogout() {
    try {
      await apiRequest('/api/auth/logout', { method: 'POST', authKind: 'team' });
    } catch {}
    setStoredToken('team', null);
    setTeamToken(null);
    setTeamState(null);
    setActiveTab('landing');
    pushToast('info', 'Signed out of team session.');
  }

  const branding = teamState?.event.branding || publicInfo?.event.branding;
  const eventStatus = teamState?.event.status || publicInfo?.event.status || 'READY';
  const timers = teamState?.event.timers || publicInfo?.event.timers;

  return (
    <div className="min-h-screen flex flex-col bg-[#F7F8FA] text-[#172033]">
      {/* Clean Sticky Header */}
      <header className="sticky top-0 z-40 bg-white/95 backdrop-blur border-b border-[#E5E9F0]">
        <div className="max-w-6xl mx-auto px-3 sm:px-6 h-14 flex items-center justify-between gap-2">
          <button
            onClick={() => setActiveTab('landing')}
            className="flex items-center gap-2.5 text-left cursor-pointer min-w-0"
          >
            <div className="w-8 h-8 rounded-lg bg-[#4263EB] text-white flex items-center justify-center font-bold text-xs shrink-0">
              FH
            </div>
            <div className="min-w-0">
              <div className="text-sm font-bold text-[#172033] truncate">
                {branding?.title || 'Full House'}
              </div>
              <div className="text-[11px] text-[#687386] truncate hidden sm:block">
                {teamState ? `${teamState.team.name} (${teamState.team.teamCode})` : branding?.department || 'Event Portal'}
              </div>
            </div>
          </button>

          {/* Desktop Round Tabs */}
          <nav className="hidden md:flex items-center gap-1 bg-[#F7F8FA] p-1 rounded-lg border border-[#E5E9F0]" aria-label="Competition Rounds">
            <button
              onClick={() => navigateRound('round1')}
              className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                activeTab === 'round1' ? 'bg-white text-[#4263EB] shadow-xs' : 'text-[#687386] hover:text-[#172033]'
              }`}
            >
              1. Unlock
            </button>
            <button
              onClick={() => navigateRound('round2')}
              className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-colors cursor-pointer inline-flex items-center gap-1 ${
                activeTab === 'round2'
                  ? 'bg-white text-[#4263EB] shadow-xs'
                  : !teamState?.round2.unlocked
                    ? 'text-[#9AA5B8]'
                    : 'text-[#687386] hover:text-[#172033]'
              }`}
            >
              {!teamState?.round2.unlocked && <Lock className="w-3 h-3" />}
              2. Bingo
            </button>
            <button
              onClick={() => navigateRound('round3')}
              className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-colors cursor-pointer inline-flex items-center gap-1 ${
                activeTab === 'round3'
                  ? 'bg-white text-[#4263EB] shadow-xs'
                  : !teamState?.round3.unlocked
                    ? 'text-[#9AA5B8]'
                    : 'text-[#687386] hover:text-[#172033]'
              }`}
            >
              {!teamState?.round3.unlocked && <Lock className="w-3 h-3" />}
              3. Reveal
            </button>
          </nav>

          {/* Right Utilities */}
          <div className="flex items-center gap-2 shrink-0">
            {(eventStatus === 'RUNNING' || eventStatus === 'PAUSED') && (
              <div className="px-2.5 py-1 rounded-lg bg-[#F7F8FA] border border-[#E5E9F0] text-xs font-semibold text-[#172033] tabular-nums inline-flex items-center gap-1">
                <Clock className="w-3.5 h-3.5 text-[#4263EB]" />
                <span>{formatDurationMs(liveRemainingMs)}</span>
              </div>
            )}
            <ConnectivityBadge state={connState} />
            {teamState ? (
              <button
                onClick={() => void handleLogout()}
                className="p-2 rounded-lg border border-[#E5E9F0] bg-white text-[#687386] hover:text-[#D94B55] hover:bg-[#FEF2F2] cursor-pointer"
                title="Sign out"
                aria-label="Sign out"
              >
                <LogOut className="w-4 h-4" />
              </button>
            ) : (
              <button
                onClick={() => setShowJoinModal(true)}
                className="px-3 py-1.5 rounded-lg bg-[#4263EB] hover:bg-[#3651C9] text-white text-xs font-semibold cursor-pointer"
              >
                Sign In
              </button>
            )}
          </div>
        </div>

        {/* Mobile Round Bar + Active Team Info */}
        {teamState && (
          <div className="md:hidden border-t border-[#E5E9F0] px-3 py-2 bg-[#F7F8FA] flex items-center justify-between gap-2">
            <div className="text-xs font-semibold text-[#172033] truncate">{teamState.team.name}</div>
            <div className="flex items-center gap-1 shrink-0">
              {(['round1', 'round2', 'round3'] as const).map((tab, idx) => {
                const locked = (tab === 'round2' && !teamState.round2.unlocked) || (tab === 'round3' && !teamState.round3.unlocked);
                return (
                  <button
                    key={tab}
                    onClick={() => navigateRound(tab)}
                    className={`px-2.5 py-1 rounded-md text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer ${
                      activeTab === tab
                        ? 'bg-[#4263EB] text-white'
                        : locked
                          ? 'bg-white text-[#9AA5B8] border border-[#E5E9F0]'
                          : 'bg-white text-[#172033] border border-[#E5E9F0]'
                    }`}
                  >
                    {locked && <Lock className="w-2.5 h-2.5" />}
                    R{idx + 1}
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </header>

      {/* Main Content */}
      <main className="flex-grow max-w-6xl w-full mx-auto px-3 sm:px-6 py-6 space-y-5">
        {/* Status Banners */}
        {teamState && eventStatus === 'PAUSED' && (
          <div className="p-4 rounded-xl bg-[#FFFBEB] border border-[#D99124]/30 flex items-center gap-3 text-sm font-medium text-[#B47214]">
            <PauseCircle className="w-5 h-5 shrink-0" />
            <span>The event is currently paused by the organizers. Your progress is safely saved.</span>
          </div>
        )}

        {teamState && teamState.event.winner && (
          <div className="saas-card p-4 sm:p-5 border-[#15966B]/40 bg-[#ECFDF5] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-[#15966B] text-white flex items-center justify-center shrink-0">
                <Trophy className="w-5 h-5" />
              </div>
              <div>
                <div className="text-sm font-bold text-[#172033]">
                  {teamState.event.winner.teamId === teamState.team.id
                    ? 'Congratulations! Your team won Full House!'
                    : `Official Winner: ${teamState.event.winner.teamName}`}
                </div>
                <div className="text-xs text-[#15966B]">
                  Confirmed at {formatLocalTime(teamState.event.winner.wonAt, teamState.event.branding.timezone)}
                </div>
              </div>
            </div>
            <Link
              to="/leaderboard"
              className="px-4 py-2 rounded-lg bg-white border border-[#15966B]/30 text-xs font-semibold text-[#15966B] hover:bg-[#F7F8FA] text-center"
            >
              View Live Standings
            </Link>
          </div>
        )}

        {loading ? (
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <SkeletonCard rows={4} />
            <SkeletonCard rows={4} />
            <SkeletonCard rows={4} />
          </div>
        ) : teamState && teamState.team.state === 'ELIMINATED' && activeTab !== 'landing' ? (
          <div className="saas-card p-8 sm:p-10 text-center max-w-xl mx-auto space-y-4">
            <div className="w-12 h-12 rounded-xl bg-[#FEF2F2] text-[#D94B55] flex items-center justify-center mx-auto">
              <AlertTriangle className="w-6 h-6" />
            </div>
            <StatusBadge value="ELIMINATED" />
            <h2 className="text-2xl font-bold text-[#172033]">Eliminated at Checkpoint 1</h2>
            <p className="text-sm text-[#687386]">
              Thank you for participating, <strong>{teamState.team.name}</strong>. Your team placed{' '}
              <strong>#{teamState.team.checkpointRank ?? '—'}</strong> at Checkpoint 1.
            </p>
            <div className="grid grid-cols-3 gap-3 pt-2">
              <div className="p-3 rounded-lg bg-[#F7F8FA] border border-[#E5E9F0]">
                <div className="text-[11px] text-[#687386]">Tech Tasks</div>
                <div className="text-lg font-bold text-[#172033] tabular-nums">{teamState.team.completedTechCount}/13</div>
              </div>
              <div className="p-3 rounded-lg bg-[#F7F8FA] border border-[#E5E9F0]">
                <div className="text-[11px] text-[#687386]">CP Rank</div>
                <div className="text-lg font-bold text-[#D94B55] tabular-nums">#{teamState.team.checkpointRank ?? '—'}</div>
              </div>
              <div className="p-3 rounded-lg bg-[#F7F8FA] border border-[#E5E9F0]">
                <div className="text-[11px] text-[#687386]">Points</div>
                <div className="text-lg font-bold text-[#4263EB] tabular-nums">{teamState.team.points}</div>
              </div>
            </div>
            <Link
              to="/leaderboard"
              className="inline-block px-5 py-2.5 rounded-lg bg-[#4263EB] text-white text-sm font-semibold"
            >
              Watch Live Leaderboard
            </Link>
          </div>
        ) : teamState && (teamState.team.state === 'EXPIRED' || eventStatus === 'ENDED') && teamState.team.state !== 'FINISHED' && activeTab !== 'landing' ? (
          <div className="saas-card p-8 sm:p-10 text-center max-w-xl mx-auto space-y-4">
            <Clock className="w-10 h-10 text-[#D99124] mx-auto" />
            <h2 className="text-2xl font-bold text-[#172033]">Event Time Ended</h2>
            <p className="text-sm text-[#687386]">
              The competition has concluded. Your verified submissions and standings are preserved below.
            </p>
            <div className="grid grid-cols-3 gap-3">
              <div className="p-3 rounded-lg bg-[#F7F8FA] border border-[#E5E9F0]">
                <div className="text-[11px] text-[#687386]">Tasks</div>
                <div className="text-lg font-bold tabular-nums">{teamState.team.completedTasksCount}/25</div>
              </div>
              <div className="p-3 rounded-lg bg-[#F7F8FA] border border-[#E5E9F0]">
                <div className="text-[11px] text-[#687386]">Fragments</div>
                <div className="text-lg font-bold tabular-nums">{teamState.team.fragmentsCount}/16</div>
              </div>
              <div className="p-3 rounded-lg bg-[#F7F8FA] border border-[#E5E9F0]">
                <div className="text-[11px] text-[#687386]">Points</div>
                <div className="text-lg font-bold text-[#4263EB] tabular-nums">{teamState.team.points}</div>
              </div>
            </div>
            <Link to="/leaderboard" className="inline-block px-5 py-2.5 rounded-lg bg-[#4263EB] text-white text-sm font-semibold">
              View Final Results
            </Link>
          </div>
        ) : teamState && eventStatus === 'READY' && activeTab !== 'landing' ? (
          <div className="saas-card p-8 sm:p-10 text-center max-w-lg mx-auto space-y-3">
            <StatusBadge value="READY" tone="accent" />
            <h2 className="text-xl font-bold text-[#172033]">Waiting for Event Start</h2>
            <p className="text-sm text-[#687386]">
              Your team <strong>{teamState.team.name}</strong> ({teamState.team.teamCode}) is signed in and ready. Round 1 opens automatically when the organizer starts the clock.
            </p>
          </div>
        ) : activeTab === 'round1' && teamState ? (
          <Round1Unlock data={teamState} onStateUpdate={setTeamState} onGoRound2={() => setActiveTab('round2')} />
        ) : activeTab === 'round2' && teamState ? (
          <Round2Bingo data={teamState} onStateUpdate={setTeamState} onGoRound3={() => setActiveTab('round3')} />
        ) : activeTab === 'round3' && teamState ? (
          <Round3Reveal data={teamState} onStateUpdate={setTeamState} />
        ) : (
          /* CLEAN SAAS LANDING PAGE */
          <div className="space-y-8 py-2 sm:py-6">
            <div className="saas-card p-6 sm:p-10 flex flex-col lg:flex-row lg:items-center justify-between gap-6">
              <div className="space-y-4 max-w-2xl">
                <div className="flex flex-wrap items-center gap-2">
                  <StatusBadge value={eventStatus} />
                  <span className="text-xs font-medium text-[#687386]">
                    {publicInfo?.event.teamCount ?? 0} teams registered &bull; {timers?.totalDurationMinutes ?? 60} min total clock
                  </span>
                </div>

                <h1 className="text-3xl sm:text-4xl font-bold tracking-tight text-[#172033]">
                  {branding?.title || 'Full House'}
                  <span className="block text-lg sm:text-xl font-medium text-[#687386] mt-1">
                    {branding?.subtitle || 'Three-Round Team Competition'}
                  </span>
                </h1>

                <p className="text-sm sm:text-base text-[#687386] leading-relaxed">
                  {branding?.incidentBriefing}
                </p>

                <div className="flex flex-wrap gap-2.5 pt-1">
                  {teamState ? (
                    <button
                      onClick={() =>
                        navigateRound(
                          teamState.round3.unlocked ? 'round3' : teamState.round2.unlocked ? 'round2' : 'round1'
                        )
                      }
                      className="w-full sm:w-auto px-5 py-3 rounded-lg bg-[#4263EB] hover:bg-[#3651C9] text-white text-sm font-semibold cursor-pointer inline-flex items-center justify-center gap-2"
                    >
                      Resume Mission ({teamState.team.name}) <ArrowRight className="w-4 h-4" />
                    </button>
                  ) : (
                    <button
                      onClick={() => setShowJoinModal(true)}
                      className="w-full sm:w-auto px-5 py-3 rounded-lg bg-[#4263EB] hover:bg-[#3651C9] text-white text-sm font-semibold cursor-pointer inline-flex items-center justify-center gap-2"
                    >
                      <KeyRound className="w-4 h-4" /> Sign In with Team PIN
                    </button>
                  )}

                  <Link
                    to="/leaderboard"
                    className="w-full sm:w-auto px-5 py-3 rounded-lg bg-white border border-[#E5E9F0] hover:bg-[#F7F8FA] text-sm font-semibold text-[#172033] text-center"
                  >
                    Live Leaderboard
                  </Link>

                  <Link
                    to="/admin"
                    className="w-full sm:w-auto px-4 py-3 rounded-lg bg-white border border-[#E5E9F0] hover:bg-[#F7F8FA] text-sm font-medium text-[#687386] inline-flex items-center justify-center gap-1.5"
                  >
                    <Shield className="w-4 h-4" /> Staff &amp; Admin
                  </Link>
                </div>
              </div>

              {/* Event Metadata Summary Card */}
              <div className="lg:w-80 bg-[#F7F8FA] border border-[#E5E9F0] rounded-xl p-5 space-y-3 shrink-0">
                <div className="text-xs font-semibold uppercase tracking-wider text-[#687386]">Event Overview</div>
                <div className="space-y-2 text-sm">
                  <div className="flex justify-between gap-2">
                    <span className="text-[#687386]">Organizer</span>
                    <span className="font-medium text-[#172033] text-right">{branding?.department || 'DBIT CSE'}</span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span className="text-[#687386]">Partner</span>
                    <span className="font-medium text-[#4263EB] text-right">{branding?.association || 'AWS Academy'}</span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span className="text-[#687386]">Checkpoint Cutoff</span>
                    <span className="font-medium text-[#172033] tabular-nums">{timers?.checkpointDeadlineMinutes} min</span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span className="text-[#687386]">Date</span>
                    <span className="font-medium text-[#172033] tabular-nums">{branding?.eventDate}</span>
                  </div>
                </div>
              </div>
            </div>

            {/* 3 Round Stage Cards */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <button
                onClick={() => navigateRound('round1')}
                className="saas-card-interactive p-5 text-left flex flex-col justify-between gap-4 cursor-pointer"
              >
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-[#4263EB]">Round 01</span>
                    <span className="text-xs text-[#687386]">5 Dossiers</span>
                  </div>
                  <h2 className="text-lg font-bold text-[#172033]">The Unlock</h2>
                  <p className="text-sm text-[#687386]">
                    Solve 5 investigative prompts to assemble your 5-character unlock code.
                  </p>
                </div>
                <span className="text-xs font-semibold text-[#4263EB] inline-flex items-center gap-1">
                  Open Round 1 <ArrowRight className="w-3.5 h-3.5" />
                </span>
              </button>

              <button
                onClick={() => navigateRound('round2')}
                className="saas-card-interactive p-5 text-left flex flex-col justify-between gap-4 cursor-pointer"
              >
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-[#4263EB]">Round 02</span>
                    <span className="text-xs text-[#687386]">5×5 Grid (25 Tasks)</span>
                  </div>
                  <h2 className="text-lg font-bold text-[#172033]">Bingo Mayhem</h2>
                  <p className="text-sm text-[#687386]">
                    Solve T01–T10 sequentially, pass Checkpoint 1, then complete all remaining tasks &amp; collect fragments.
                  </p>
                </div>
                <span className="text-xs font-semibold text-[#687386] inline-flex items-center gap-1">
                  {teamState?.round2.unlocked ? (
                    <span className="text-[#4263EB] inline-flex items-center gap-1">Open Bingo Grid <ArrowRight className="w-3.5 h-3.5" /></span>
                  ) : (
                    <>
                      <Lock className="w-3.5 h-3.5" /> Locked until Round 1 complete
                    </>
                  )}
                </span>
              </button>

              <button
                onClick={() => navigateRound('round3')}
                className="saas-card-interactive p-5 text-left flex flex-col justify-between gap-4 cursor-pointer"
              >
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-[#4263EB]">Round 03</span>
                    <span className="text-xs text-[#687386]">16 Fragments (4×4)</span>
                  </div>
                  <h2 className="text-lg font-bold text-[#172033]">The Reveal</h2>
                  <p className="text-sm text-[#687386]">
                    Unseal Fragment #16 after completing all 25 tasks, reconstruct the poster, and call BINGO first.
                  </p>
                </div>
                <span className="text-xs font-semibold text-[#687386] inline-flex items-center gap-1">
                  {teamState?.round3.unlocked ? (
                    <span className="text-[#4263EB] inline-flex items-center gap-1">Open Puzzle Board <ArrowRight className="w-3.5 h-3.5" /></span>
                  ) : (
                    <>
                      <Lock className="w-3.5 h-3.5" /> Locked until 25/25 complete
                    </>
                  )}
                </span>
              </button>
            </div>

            {/* Official Rules Card */}
            <div className="saas-card p-5 sm:p-6 space-y-3">
              <h2 className="text-sm font-semibold text-[#172033]">Competition Rules</h2>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {(branding?.rulesSummary || []).map((rule, idx) => (
                  <div key={idx} className="flex items-start gap-2.5 text-sm text-[#687386]">
                    <span className="w-5 h-5 rounded-full bg-[#EEF2FF] text-[#4263EB] text-xs font-semibold flex items-center justify-center shrink-0 mt-0.5">
                      {idx + 1}
                    </span>
                    <span>{rule}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}
      </main>

      <footer className="border-t border-[#E5E9F0] bg-white py-5 text-center text-xs text-[#687386]">
        <div className="max-w-6xl mx-auto px-4">
          {branding?.department || 'Department of CSE, DBIT'} &bull; {branding?.association || 'AWS Academy'}
          {branding?.coordinator ? ` • Coordinated by ${branding.coordinator}` : ''}
        </div>
      </footer>

      {/* TEAM SIGN-IN MODAL / BOTTOM SHEET */}
      {showJoinModal && (
        <div className="fixed inset-0 z-50 bg-[#172033]/40 backdrop-blur-[2px] flex items-end sm:items-center justify-center p-0 sm:p-4">
          <div
            role="dialog"
            aria-modal="true"
            className="bg-white w-full sm:max-w-md rounded-t-2xl sm:rounded-xl border border-[#E5E9F0] shadow-2xl p-6 space-y-5 relative"
          >
            <button
              onClick={() => setShowJoinModal(false)}
              className="absolute top-4 right-4 p-1.5 text-[#687386] hover:text-[#172033] cursor-pointer"
              aria-label="Close sign-in dialog"
            >
              <X className="w-5 h-5" />
            </button>

            <div className="space-y-1">
              <div className="text-xs font-semibold text-[#4263EB]">Team Authentication</div>
              <h2 className="text-xl font-bold text-[#172033]">Sign In to Your Team</h2>
              <p className="text-xs text-[#687386]">
                Enter the Team ID and private PIN provided by the event organizers.
              </p>
            </div>

            <form onSubmit={handleTeamLogin} className="space-y-4">
              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-[#172033]">Team ID / Code</label>
                <input
                  type="text"
                  required
                  value={loginCode}
                  onChange={(e) => setLoginCode(e.target.value.toUpperCase())}
                  placeholder="FH-XXXX-XXX"
                  className="w-full px-3.5 py-2.5 rounded-lg bg-[#F7F8FA] border border-[#E5E9F0] font-mono text-sm text-[#172033] uppercase focus:bg-white focus:border-[#4263EB] focus:outline-none"
                />
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-[#172033]">Private Access PIN</label>
                <input
                  type="password"
                  required
                  value={loginPin}
                  onChange={(e) => setLoginPin(e.target.value)}
                  placeholder="Enter PIN"
                  className="w-full px-3.5 py-2.5 rounded-lg bg-[#F7F8FA] border border-[#E5E9F0] font-mono text-sm text-[#172033] focus:bg-white focus:border-[#4263EB] focus:outline-none"
                />
              </div>

              {loginError && <div className="text-xs font-medium text-[#D94B55]">{loginError}</div>}

              <button
                type="submit"
                disabled={loginBusy}
                className="w-full py-3 rounded-lg bg-[#4263EB] hover:bg-[#3651C9] text-white text-sm font-semibold disabled:opacity-50 cursor-pointer"
              >
                {loginBusy ? 'Signing In...' : 'Continue'}
              </button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
