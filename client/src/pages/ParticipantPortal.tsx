import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  Award,
  BarChart3,
  Calendar,
  CheckCircle2,
  Clock,
  Grid,
  KeyRound,
  LogOut,
  MapPin,
  Puzzle,
  ShieldAlert,
  Sparkles,
  Trophy,
  Users,
  X,
} from 'lucide-react';
import type { TeamFullState } from '../types';
import {
  ApiError,
  apiRequest,
  clearEntitySessionToken,
  getStoredToken,
  newIdempotencyKey,
  prepareApiFetch,
  setEntitySessionToken,
} from '../lib/api';
import {
  normalizeBranding,
  resolveEventBranding,
  validatePublicInfo,
  validateTeamFullState,
  type PublicInfo,
} from '../lib/normalize';
import { computeAuthoritativeClock, formatCountdownBreakdown, formatDurationMs } from '../lib/time';
import { useRealtime } from '../lib/useRealtime';
import { ConnectivityBadge } from '../components/ConnectivityBadge';
import { ErrorBoundary } from '../components/ui/ErrorBoundary';
import { StatusBadge } from '../components/ui/StatusBadge';
import { useToast } from '../components/ui/ToastProvider';
import { recordDiagnostic } from '../lib/diagnostics';
import { Round1Unlock } from '../components/participant/Round1Unlock';
import { Round2Bingo } from '../components/participant/Round2Bingo';
import { Round3Reveal } from '../components/participant/Round3Reveal';
import {
  CandyCaneStripe,
  GoldRibbonBanner,
  GoldStarAccent,
  HeroSnowfall,
  InstitutionalLogos,
  PuzzleTileCluster,
  ReindeerSilhouette,
  SnowflakeIcon,
  TreeSilhouette,
  WinterBoundaryScene,
} from '../components/FestiveArt';

export function ParticipantPortal() {
  const { pushToast } = useToast();
  const [teamToken, setTeamToken] = useState<string | null>(() => getStoredToken('team'));
  const [publicInfo, setPublicInfo] = useState<PublicInfo | null>(null);
  const [publicLoadError, setPublicLoadError] = useState<string | null>(null);
  const [teamState, setTeamState] = useState<TeamFullState | null>(null);
  const [loading, setLoading] = useState(true);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [nowTick, setNowTick] = useState(() => Date.now());
  const [serverOffsetMs, setServerOffsetMs] = useState(0);
  const teamStateRef = useRef<TeamFullState | null>(null);
  const prevTeamStageRef = useRef<string | null>(null);
  teamStateRef.current = teamState;

  // Team login modal state (Team Leader Email + Common 4-Digit Team Access Code)
  const [showLoginModal, setShowLoginModal] = useState(false);
  const [leaderEmail, setLeaderEmail] = useState('');
  const [accessCode, setAccessCode] = useState('');
  const [loginBusy, setLoginBusy] = useState(false);
  const [loginError, setLoginError] = useState<string | null>(null);

  // Anti-cheating warning modal & debounce ref
  const [tabWarningModal, setTabWarningModal] = useState<{
    warningNumber: number;
    maxWarnings: number;
    eliminated: boolean;
    penaltyApplied: number;
    previousScore: number;
    newScore: number;
  } | null>(null);
  const lastWarnPostRef = useRef(0);

  // Active workspace & readiness toggle
  const [viewTab, setViewTab] = useState<'ROUND1' | 'ROUND2' | 'ROUND3'>('ROUND1');
  const [readyBusy, setReadyBusy] = useState(false);

  // Feedback form modal state
  const [showFeedbackModal, setShowFeedbackModal] = useState(false);
  const [feedbackAnswers, setFeedbackAnswers] = useState<Record<string, string | number>>({});
  const [feedbackBusy, setFeedbackBusy] = useState(false);

  const loadPublic = useCallback(async () => {
    try {
      const raw = await apiRequest<unknown>('/api/event/public-info');
      const info = validatePublicInfo(raw);
      if (!info) {
        throw new Error('Incomplete event metadata returned by server.');
      }
      setPublicInfo(info);
      setPublicLoadError(null);
      if (info.serverTime) {
        setServerOffsetMs(Date.now() - new Date(info.serverTime).getTime());
      }
    } catch (err) {
      setPublicLoadError(err instanceof Error ? err.message : 'Unable to reach event server.');
    }
  }, []);

  const loadTeamState = useCallback(async () => {
    if (!getStoredToken('team')) {
      setTeamState(null);
      prevTeamStageRef.current = null;
      setSyncError(null);
      setLoading(false);
      return;
    }
    try {
      const raw = await apiRequest<unknown>('/api/team/state', { authKind: 'team' });
      const data = validateTeamFullState(raw);
      if (!data) {
        throw new Error('Incomplete workspace payload received from server.');
      }
      const prevStage = prevTeamStageRef.current;
      prevTeamStageRef.current = data.team.state;
      setSyncError(null);
      setTeamState(data);
      if (data.serverTime) {
        setServerOffsetMs(Date.now() - new Date(data.serverTime).getTime());
      }
      if (prevStage === 'CHECKPOINT_WAIT' && data.team.state === 'BINGO_OPEN') {
        pushToast('success', 'Checkpoint 1 Passed — You Qualified! All remaining 15 tasks are now open.');
      } else if (prevStage && prevStage !== 'ELIMINATED' && data.team.state === 'ELIMINATED') {
        pushToast('error', 'Team eliminated at checkpoint.');
      }
      if (data.team.state === 'UNLOCK_ACTIVE' || data.team.state === 'REGISTERED') setViewTab('ROUND1');
      else if (data.team.state === 'REVEAL_ACTIVE' || data.team.state === 'FINISHED') setViewTab('ROUND3');
      else setViewTab('ROUND2');
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        clearEntitySessionToken('team');
        setTeamToken(null);
        setTeamState(null);
        prevTeamStageRef.current = null;
        setSyncError(null);
      } else {
        const msg = err instanceof Error ? err.message : 'Unable to sync team state.';
        setSyncError(msg);
        recordDiagnostic({
          category: 'SUPABASE_API',
          action: 'ParticipantPortal:loadTeamState',
          message: msg,
          error: err,
        });
      }
    } finally {
      setLoading(false);
    }
  }, [pushToast]);

  useEffect(() => {
    void loadPublic();
    void loadTeamState();
  }, [loadPublic, loadTeamState]);

  useEffect(() => {
    const id = window.setInterval(() => setNowTick(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  // Adaptive backup sync while awaiting organizer checkpoint decision on unreliable mobile networks
  const waitingAtCheckpoint =
    teamState?.team?.state === 'CHECKPOINT_WAIT' || teamState?.team?.state === 'CHECKPOINT_2_WAIT';
  useEffect(() => {
    if (!teamToken || !waitingAtCheckpoint) return;
    const id = window.setInterval(() => {
      void loadTeamState();
    }, 2500);
    return () => clearInterval(id);
  }, [teamToken, waitingAtCheckpoint, loadTeamState]);

  const connState = useRealtime(
    teamToken,
    (type, payload) => {
      if (type === 'team:state' && payload && typeof payload === 'object') {
        const currentTeamId = teamStateRef.current?.team?.id;
        const validated = validateTeamFullState(payload);
        // Supabase Edge broadcasts lightweight { teamId } triggers; local WS sends full TeamFullState
        if (!validated) {
          const trigger = payload as { teamId?: string };
          if (!trigger.teamId || !currentTeamId || trigger.teamId === currentTeamId) {
            void loadTeamState();
          }
          return;
        }
        if (currentTeamId && validated.team.id !== currentTeamId) {
          return;
        }
        const prevStage = prevTeamStageRef.current;
        prevTeamStageRef.current = validated.team.state;
        setSyncError(null);
        setTeamState(validated);
        if (validated.serverTime) {
          setServerOffsetMs(Date.now() - new Date(validated.serverTime).getTime());
        }
        if (prevStage === 'CHECKPOINT_WAIT' && validated.team.state === 'BINGO_OPEN') {
          pushToast('success', 'Checkpoint 1 Passed — You Qualified! All remaining 15 tasks are now open.');
        }
        if (validated.team.state === 'UNLOCK_ACTIVE' || validated.team.state === 'REGISTERED') setViewTab('ROUND1');
        else if (validated.team.state === 'REVEAL_ACTIVE' || validated.team.state === 'FINISHED') setViewTab('ROUND3');
        else setViewTab('ROUND2');
      } else if (type === 'session:revoked') {
        const rev = (payload || {}) as { teamId?: string };
        const currentTeamId = teamStateRef.current?.team?.id;
        if (rev.teamId && currentTeamId && rev.teamId !== currentTeamId) return;
        clearEntitySessionToken('team');
        setTeamToken(null);
        setTeamState(null);
        prevTeamStageRef.current = null;
        pushToast('info', 'This team session was signed out.');
      } else if (
        type === 'checkpoint:finalized' ||
        type === 'leaderboard:update' ||
        type === 'event:status' ||
        type === 'winner:declared'
      ) {
        void loadPublic();
        if (getStoredToken('team')) void loadTeamState();
      }
    },
    () => {
      void loadPublic();
      if (getStoredToken('team')) void loadTeamState();
    }
  );

  async function handleToggleReadiness(ready: boolean) {
    setReadyBusy(true);
    try {
      const res = await apiRequest<{ ok: boolean; ready: boolean; state: unknown }>('/api/team/readiness', {
        method: 'POST',
        authKind: 'team',
        body: { ready },
      });
      const valid = validateTeamFullState(res.state);
      if (valid) {
        setTeamState(valid);
      } else {
        await loadTeamState();
      }
      pushToast('success', ready ? 'Marked READY FOR ROUND 1!' : 'Readiness status reverted to Not Ready.');
    } catch (err) {
      pushToast('error', err instanceof ApiError ? err.message : 'Unable to update readiness status');
    } finally {
      setReadyBusy(false);
    }
  }

  // Single authoritative Tab-Switch Anti-Cheating Monitor (active ONLY during RUNNING competitive play)
  useEffect(() => {
    if (!teamToken || !teamState) return;
    const evStatus = teamState.event.status;
    const tState = teamState.team.state;
    const monitoringOn = teamState.event.gameplay.penalties?.tabMonitoringEnabled !== false;
    const activePlayStates = new Set(['UNLOCK_ACTIVE', 'BINGO_SEQUENTIAL', 'BINGO_OPEN', 'REVEAL_ACTIVE']);
    if (evStatus !== 'RUNNING' || !monitoringOn || !activePlayStates.has(tState)) {
      return;
    }

    const activeRoundLabel =
      tState === 'UNLOCK_ACTIVE'
        ? 'Round 1: Unlock'
        : tState === 'REVEAL_ACTIVE'
          ? 'Round 3: Reveal'
          : 'Round 2: Bingo';

    let isUnloading = false;
    let pendingWarnTimer: number | null = null;

    const clearPendingWarn = () => {
      isUnloading = true;
      if (pendingWarnTimer !== null) {
        window.clearTimeout(pendingWarnTimer);
        pendingWarnTimer = null;
      }
    };
    const onPageShow = () => {
      isUnloading = false;
    };

    const onVisibilityChange = () => {
      if (document.visibilityState !== 'hidden' || isUnloading) {
        if (document.visibilityState === 'visible' && pendingWarnTimer !== null) {
          window.clearTimeout(pendingWarnTimer);
          pendingWarnTimer = null;
        }
        return;
      }
      if (pendingWarnTimer !== null) return;

      // Delay briefly (120ms) so browser reload/navigation teardown (pagehide/beforeunload) cancels cleanly without false positives
      pendingWarnTimer = window.setTimeout(() => {
        pendingWarnTimer = null;
        if (isUnloading || document.visibilityState !== 'hidden') return;
        const now = Date.now();
        if (now - lastWarnPostRef.current < 1600) return;
        lastWarnPostRef.current = now;

        const key = newIdempotencyKey();
        const reqInit = prepareApiFetch('/api/team/tab-warning', {
          authKind: 'team',
          tokenOverride: teamToken,
          headers: { 'Content-Type': 'application/json' },
        });
        fetch(reqInit.url, {
          method: 'POST',
          headers: reqInit.headers,
          body: JSON.stringify({
            relevantRound: activeRoundLabel,
            idempotencyKey: key,
          }),
          keepalive: true,
        })
          .then(async (res) => {
            if (!res.ok) return null;
            return (await res.json()) as {
              recorded?: boolean;
              warningNumber?: number;
              maxWarnings?: number;
              eliminated?: boolean;
              penaltyApplied?: number;
              previousScore?: number;
              newScore?: number;
              state?: TeamFullState;
            };
          })
          .then((data) => {
            if (!data) return;
            if (data.state) {
              setTeamState(data.state);
            }
            if (data.recorded && data.warningNumber) {
              setTabWarningModal({
                warningNumber: data.warningNumber,
                maxWarnings: data.maxWarnings || 3,
                eliminated: Boolean(data.eliminated),
                penaltyApplied: data.penaltyApplied || 0,
                previousScore: data.previousScore ?? 0,
                newScore: data.newScore ?? 0,
              });
            }
          })
          .catch(() => {});
      }, 120);
    };

    window.addEventListener('beforeunload', clearPendingWarn);
    window.addEventListener('pagehide', clearPendingWarn);
    window.addEventListener('pageshow', onPageShow);
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      if (pendingWarnTimer !== null) window.clearTimeout(pendingWarnTimer);
      window.removeEventListener('beforeunload', clearPendingWarn);
      window.removeEventListener('pagehide', clearPendingWarn);
      window.removeEventListener('pageshow', onPageShow);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [teamToken, teamState?.event.status, teamState?.event.gameplay.penalties?.tabMonitoringEnabled, teamState?.team.state]);

  // Heartbeat every 25s
  useEffect(() => {
    if (!teamToken) return;
    const id = window.setInterval(() => {
      apiRequest('/api/auth/team/heartbeat', { method: 'POST', authKind: 'team' }).catch(() => {});
    }, 25_000);
    return () => clearInterval(id);
  }, [teamToken]);

  async function handleTeamLogin(e: React.FormEvent) {
    e.preventDefault();
    setLoginError(null);
    const cleanedEmail = leaderEmail.trim().toLowerCase();
    const cleanedCode = accessCode.trim();
    if (!cleanedEmail || !/^\d{4}$/.test(cleanedCode)) {
      setLoginError('Enter your registered Team Leader Email and the 4-digit Common Event Access Code.');
      return;
    }

    setLoginBusy(true);
    try {
      const res = await apiRequest<{ token: string; team: { id: string; name: string } }>('/api/auth/team', {
        method: 'POST',
        body: {
          leaderEmail: cleanedEmail,
          accessCode: cleanedCode,
          deviceInfo: navigator.userAgent.slice(0, 100),
        },
      });
      setEntitySessionToken('team', res.team.id, res.token);
      setTeamToken(res.token);
      setShowLoginModal(false);
      setAccessCode('');
      pushToast('success', `Welcome, ${res.team.name}!`);
      await loadTeamState();
    } catch (err) {
      setLoginError(err instanceof ApiError ? err.message : 'Unable to sign in');
    } finally {
      setLoginBusy(false);
    }
  }

  async function handleLogout() {
    const tokenToRevoke = teamToken;
    clearEntitySessionToken('team');
    setTeamToken(null);
    setTeamState(null);
    setLeaderEmail('');
    setAccessCode('');
    setShowFeedbackModal(false);
    setViewTab('ROUND1');
    if (tokenToRevoke) {
      apiRequest('/api/auth/logout', { method: 'POST', tokenOverride: tokenToRevoke, authKind: 'team' }).catch(() => {});
    }
    pushToast('info', 'Signed out of team portal');
  }

  async function handleSubmitFeedback(e: React.FormEvent) {
    e.preventDefault();
    setFeedbackBusy(true);
    try {
      await apiRequest('/api/feedback', {
        method: 'POST',
        authKind: 'team',
        body: { responses: feedbackAnswers },
      });
      pushToast('success', 'Thank you! Event feedback recorded.');
      setShowFeedbackModal(false);
      await loadTeamState();
    } catch (err) {
      pushToast('error', err instanceof ApiError ? err.message : 'Failed to submit feedback');
    } finally {
      setFeedbackBusy(false);
    }
  }

  // Authoritative competition clock & informational Landing Page countdown (10:00 AM IST scheduled only)
  const evMeta = teamState?.event ?? publicInfo?.event;
  const authClock = useMemo(() => {
    if (!evMeta) return { hasStarted: false, elapsedMs: 0, remainingMs: 0 };
    return computeAuthoritativeClock({
      status: evMeta.status,
      startedAt: evMeta.startedAt,
      pausedAt: evMeta.pausedAt,
      totalPausedMs: evMeta.totalPausedMs,
      totalDurationMinutes: evMeta.timers?.totalDurationMinutes,
      elapsedMsFallback: evMeta.elapsedMs,
      remainingMsFallback: evMeta.remainingMs,
      serverOffsetMs,
    });
  }, [evMeta, nowTick, serverOffsetMs]);

  const liveRemainingMs = authClock.remainingMs;

  const scheduledCountdownMs = useMemo(() => {
    const sched = evMeta?.timers?.scheduledStartAt || '2026-12-10T04:30:00.000Z';
    const adjustedNow = nowTick - serverOffsetMs;
    return Math.max(0, new Date(sched).getTime() - adjustedNow);
  }, [evMeta, nowTick, serverOffsetMs]);

  const scheduledParts = formatCountdownBreakdown(scheduledCountdownMs);

  const b = resolveEventBranding(teamState, publicInfo);
  const eventStatus = teamState?.event?.status ?? publicInfo?.event?.status ?? 'READY';
  const eventDisplayStatus =
    teamState?.event?.displayStatus ??
    publicInfo?.event?.displayStatus ??
    (eventStatus === 'RUNNING'
      ? 'RUNNING'
      : eventStatus === 'PAUSED'
        ? 'PAUSED'
        : eventStatus === 'ENDED'
          ? 'COMPLETED'
          : scheduledCountdownMs > 0
            ? 'UPCOMING'
            : 'READY TO START');

  // If authenticated but workspace failed to hydrate, show controlled recovery screen instead of partial/undefined rendering
  if (teamToken && !teamState) {
    return (
      <div className="min-h-screen bg-[#FFF4DF] text-[#17364C] flex items-center justify-center p-4">
        <div className="fh-card bg-white p-6 sm:p-8 max-w-md w-full text-center space-y-4">
          <div className="text-xs font-extrabold uppercase tracking-[0.14em] text-[#004B59]">
            {b.title}
          </div>
          <h1 className="text-xl font-extrabold text-[#17364C]">
            {loading ? 'Restoring Your Team Workspace...' : 'Unable to Sync Team State'}
          </h1>
          <p className="text-xs sm:text-sm text-[#4E6272]">
            {syncError
              ? `${syncError} Your saved progress on the server is safe.`
              : 'Connecting to the live event backend and verifying session state.'}
          </p>
          <div className="flex flex-col sm:flex-row gap-2.5 justify-center pt-1">
            <button
              type="button"
              onClick={() => {
                setLoading(true);
                void loadTeamState();
              }}
              className="px-5 py-2.5 rounded-xl bg-[#004B59] hover:bg-[#003A48] text-[#FFF4DF] text-xs font-extrabold uppercase tracking-wider cursor-pointer"
            >
              Retry Connection
            </button>
            <button
              type="button"
              onClick={() => void handleLogout()}
              className="px-4 py-2.5 rounded-xl border border-[#D7C9AA] bg-[#FFF9EE] text-[#17364C] text-xs font-bold cursor-pointer"
            >
              Sign Out
            </button>
          </div>
        </div>
      </div>
    );
  }

  // ==================== PUBLIC MOBILE-FIRST LANDING PAGE ====================
  if (!teamToken || !teamState) {
    const schedule = b?.schedule?.length
      ? b.schedule
      : [
          { time: '9:30 AM – 9:45 AM', activity: 'Welcome & Game Rules Briefing', notes: 'Opening welcome inside Seminar Hall A-001' },
          { time: '9:45 AM – 10:15 AM', activity: 'Round 1: UNLOCK — Puzzle Entry', notes: '5 sequential clues revealing the 5-character master code' },
          { time: '10:15 AM – 12:30 PM', activity: 'Round 2: BINGO MAYHEM (Grid + Stations)', notes: 'T01–T10 sequential, Checkpoint 1 elimination, remaining 15 grid challenges' },
          { time: '12:30 PM – 1:15 PM', activity: 'Round 3: REVEAL (4×4 Mystery Poster)', notes: '16 fragments unlocked — drag & drop reconstruction to shout BINGO!' },
          { time: '1:15 PM – 2:00 PM', activity: 'Results & Prize Distribution', notes: 'Final winners announced & closing celebration' },
        ];

    return (
      <div className="min-h-screen bg-[#FFF4DF] text-[#17364C] flex flex-col">
        {/* Clean Public Top Bar — ZERO FH monogram and ZERO admin/volunteer links */}
        <header className="sticky top-0 z-30 bg-[#003A48]/95 backdrop-blur-md border-b border-[#D9AE39]/35">
          <div className="max-w-5xl mx-auto px-4 py-2 min-h-14 flex items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="text-sm sm:text-base font-extrabold tracking-[0.08em] uppercase text-[#FFF4DF] truncate leading-tight">
                {b?.title || 'FULL HOUSE'}
              </div>
              <div className="text-[10px] sm:text-[11px] text-[#D9AE39] font-extrabold tracking-[0.12em] uppercase truncate">
                {b?.tagline || 'FILL EVERY BOX TO CLAIM THE HOUSE!'}
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <Link
                to="/leaderboard"
                className="px-3 py-1.5 rounded-lg border border-[#FFF4DF]/25 bg-[#004B59] hover:bg-[#005969] text-[#FFF4DF] text-xs font-semibold inline-flex items-center gap-1.5 transition-colors"
              >
                <BarChart3 className="w-3.5 h-3.5 text-[#D9AE39]" />
                <span className="hidden xs:inline">Leaderboard</span>
              </Link>
              <button
                type="button"
                onClick={() => {
                  setLoginError(null);
                  setShowLoginModal(true);
                }}
                className="px-3.5 py-1.5 rounded-lg bg-[#D9AE39] hover:bg-[#e5be4f] text-[#002D38] text-xs font-extrabold uppercase tracking-wide cursor-pointer transition-colors"
              >
                Team Login
              </button>
            </div>
          </div>
        </header>

        {/* Recoverable Public Metadata Banner if initial public-info fetch had a network issue */}
        {publicLoadError && !publicInfo && (
          <div className="bg-[#FFF6DB] border-b border-[#D9AE39] px-4 py-2.5 text-xs text-[#8F6510] flex flex-wrap items-center justify-center gap-2">
            <span>Unable to refresh live event status ({publicLoadError}).</span>
            <button
              type="button"
              onClick={() => void loadPublic()}
              className="px-2.5 py-1 rounded bg-[#004B59] text-[#FFF4DF] font-bold cursor-pointer"
            >
              Retry
            </button>
          </div>
        )}

        {/* Festive Deep Teal Mobile-First Hero */}
        <section className="fh-teal-hero relative overflow-hidden text-[#FFF4DF]">
          {/* Slow Natural Falling Snow Layer (Strictly behind hero content) */}
          <HeroSnowfall />

          {/* Proportioned Translucent Reindeer Illustration & Subtle Gold Star Flourishes */}
          <ReindeerSilhouette className="w-40 h-28 sm:w-64 sm:h-44 md:w-72 md:h-52 text-[#7AC0CE]/20 absolute bottom-20 sm:bottom-24 right-2 sm:right-8 pointer-events-none z-0" />
          <GoldStarAccent className="w-4 h-4 text-[#D9AE39]/45 absolute top-8 right-12 pointer-events-none z-0 hidden sm:block animate-fh-snow" />
          <GoldStarAccent className="w-3.5 h-3.5 text-[#D9AE39]/35 absolute top-24 left-8 pointer-events-none z-0 hidden md:block" />

          <div className="max-w-5xl mx-auto px-4 pt-7 pb-6 sm:pt-11 sm:pb-8 relative z-10 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <InstitutionalLogos variant="light" />
              <GoldRibbonBanner>FILL EVERY BOX TO CLAIM THE HOUSE!</GoldRibbonBanner>
            </div>

            <div className="flex flex-col md:flex-row md:items-center justify-between gap-6 pt-1">
              <div className="space-y-3 max-w-2xl">
                <p className="text-[11px] sm:text-xs font-bold uppercase tracking-[0.16em] text-[#D9AE39]">
                  {b?.institution || 'Don Bosco Institute of Technology'} &bull;{' '}
                  {b?.department || 'Department of Computer Science and Engineering'}
                </p>
                <h1 className="text-4xl sm:text-5xl md:text-6xl font-extrabold tracking-tight text-white leading-none">
                  {b?.title || 'FULL HOUSE'}
                </h1>
                <p className="text-sm sm:text-base font-extrabold tracking-[0.12em] uppercase text-[#D9AE39]">
                  {b?.tagline || 'FILL EVERY BOX TO CLAIM THE HOUSE!'}
                </p>
                <p className="text-sm sm:text-base font-medium text-[#FFF4DF]/90">
                  {b?.supportingTagline || 'Three rounds. One mystery poster.'}
                </p>

                {/* Primary Above-the-Fold Mobile CTA */}
                <div className="flex flex-wrap items-center gap-3 pt-2">
                  <button
                    type="button"
                    onClick={() => {
                      setLoginError(null);
                      setShowLoginModal(true);
                    }}
                    className="w-full sm:w-auto px-7 py-3.5 rounded-xl bg-[#D9AE39] hover:bg-[#e5be4f] text-[#002D38] text-sm sm:text-base font-extrabold uppercase tracking-wider shadow-lg inline-flex items-center justify-center gap-2 cursor-pointer transition-transform active:scale-[0.99]"
                  >
                    <KeyRound className="w-4 h-4" /> Team Login
                  </button>
                  <Link
                    to="/leaderboard"
                    className="w-full sm:w-auto px-5 py-3.5 rounded-xl bg-[#004B59]/90 hover:bg-[#005969] border border-[#FFF4DF]/30 text-[#FFF4DF] text-sm font-bold inline-flex items-center justify-center gap-2 transition-colors"
                  >
                    <Trophy className="w-4 h-4 text-[#D9AE39]" /> Live Leaderboard
                  </Link>
                </div>
              </div>

              <div className="flex items-center gap-4 self-start md:self-center">
                <div
                  data-testid="landing-scheduled-countdown"
                  className="rounded-2xl bg-[#002D38]/90 border border-[#D9AE39]/55 p-4 space-y-2.5 backdrop-blur-xs min-w-[260px]"
                >
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-bold uppercase tracking-wider text-[#D9AE39]">Scheduled Event Kickoff</span>
                    <StatusBadge
                      value={scheduledCountdownMs > 0 ? 'UPCOMING' : eventDisplayStatus}
                      tone={scheduledCountdownMs > 0 ? 'warning' : undefined}
                    />
                  </div>
                  {scheduledCountdownMs > 0 ? (
                    <div className="grid grid-cols-4 gap-1.5 text-center font-mono">
                      {[
                        [scheduledParts.padDays, 'Days'],
                        [scheduledParts.padHours, 'Hrs'],
                        [scheduledParts.padMinutes, 'Min'],
                        [scheduledParts.padSeconds, 'Sec'],
                      ].map(([num, lbl]) => (
                        <div key={lbl} className="rounded-lg bg-[#004B59]/75 border border-[#D9AE39]/35 py-1.5 px-1">
                          <div className="text-lg sm:text-xl font-extrabold text-white tabular-nums leading-tight">{num}</div>
                          <div className="text-[9px] uppercase tracking-wider text-[#D9AE39] font-bold">{lbl}</div>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="py-1.5 px-2.5 rounded-lg bg-[#004B59]/75 border border-[#D9AE39]/40 text-center font-mono text-xs sm:text-sm font-extrabold uppercase tracking-wider text-[#D9AE39]">
                      {eventStatus === 'ENDED'
                        ? 'EVENT CONCLUDED'
                        : eventStatus === 'RUNNING' || eventStatus === 'PAUSED'
                          ? 'EVENT IN PROGRESS — LOG IN TO JOIN'
                          : 'AWAITING ORGANIZER START'}
                    </div>
                  )}
                  <div className="text-[11px] text-[#FFF4DF]/80">
                    10 December 2026 &bull; 10:00 AM IST &bull; Informational only
                  </div>
                </div>
                <PuzzleTileCluster className="hidden lg:grid animate-fh-float" />
              </div>
            </div>

            {/* Key Event Metadata Pills */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-2">
              <div className="rounded-xl bg-[#002D38]/75 border border-[#FFF4DF]/15 px-3.5 py-2.5 flex items-center gap-2.5 text-xs">
                <Calendar className="w-4 h-4 text-[#D9AE39] shrink-0" />
                <div>
                  <div className="text-[10px] uppercase tracking-wider text-[#FFF4DF]/65 font-semibold">Date &amp; Time</div>
                  <div className="font-bold text-white">
                    {b?.eventDate || 'Thursday, 10 December 2026'} &bull; {b?.scheduleSummary || '9:30 AM – 2:00 PM'}
                  </div>
                </div>
              </div>
              <div className="rounded-xl bg-[#002D38]/75 border border-[#FFF4DF]/15 px-3.5 py-2.5 flex items-center gap-2.5 text-xs">
                <MapPin className="w-4 h-4 text-[#D9AE39] shrink-0" />
                <div>
                  <div className="text-[10px] uppercase tracking-wider text-[#FFF4DF]/65 font-semibold">Venue</div>
                  <div className="font-bold text-white">{b?.venue || 'Seminar Hall A-001'}</div>
                </div>
              </div>
              <div className="rounded-xl bg-[#002D38]/75 border border-[#FFF4DF]/15 px-3.5 py-2.5 flex items-center gap-2.5 text-xs">
                <Users className="w-4 h-4 text-[#D9AE39] shrink-0" />
                <div>
                  <div className="text-[10px] uppercase tracking-wider text-[#FFF4DF]/65 font-semibold">Hosted By</div>
                  <div className="font-bold text-white">{b?.association || 'AWS Student Builder Group'}</div>
                </div>
              </div>
            </div>
          </div>

          {/* Snowy Winter Boundary with Snowman & Evergreen Scene on the Right */}
          <WinterBoundaryScene />
        </section>

        {/* Main Content Sections */}
        <main className="max-w-5xl mx-auto px-4 py-7 sm:py-10 space-y-8 flex-1 w-full">
          {/* Three Rounds Cards */}
          <section className="space-y-4">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h2 className="text-lg sm:text-xl font-extrabold text-[#17364C] tracking-tight">
                  How FULL HOUSE Works
                </h2>
                <p className="text-xs sm:text-sm text-[#4E6272]">
                  {b?.supportingTagline || 'Three rounds. One mystery poster.'}
                </p>
              </div>
              <div className="flex items-center gap-2.5 shrink-0 hidden sm:flex">
                <SnowflakeIcon className="w-5 h-5 text-[#004B59]/45" />
                <TreeSilhouette className="w-7 h-9 text-[#2E6F5E]" />
                <GoldStarAccent className="w-4 h-4 text-[#D9AE39]" />
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div className="fh-cream-card p-5 space-y-2.5 relative overflow-hidden">
                <div className="flex items-center justify-between">
                  <span className="px-2.5 py-0.5 rounded-full bg-[#004B59] text-[#FFF4DF] text-[11px] font-bold uppercase tracking-wider">
                    Round 1
                  </span>
                  <KeyRound className="w-5 h-5 text-[#D9AE39]" />
                </div>
                <h3 className="text-base font-extrabold text-[#17364C]">UNLOCK</h3>
                <p className="text-xs sm:text-sm text-[#4E6272] leading-relaxed">
                  Solve 5 sequential questions one at a time. Each solved clue reveals 1 character of your 5-character master entry code.
                </p>
              </div>

              <div className="fh-cream-card p-5 space-y-2.5 relative overflow-hidden">
                <div className="flex items-center justify-between">
                  <span className="px-2.5 py-0.5 rounded-full bg-[#004B59] text-[#FFF4DF] text-[11px] font-bold uppercase tracking-wider">
                    Round 2
                  </span>
                  <Grid className="w-5 h-5 text-[#D9AE39]" />
                </div>
                <h3 className="text-base font-extrabold text-[#17364C]">BINGO MAYHEM</h3>
                <p className="text-xs sm:text-sm text-[#4E6272] leading-relaxed">
                  Complete 10 sequential tech boxes to pass Checkpoint 1, then tackle the remaining 15 tech &amp; QR-verified fun boxes to collect all 16 fragments!
                </p>
              </div>

              <div className="fh-cream-card p-5 space-y-2.5 relative overflow-hidden">
                <div className="flex items-center justify-between">
                  <span className="px-2.5 py-0.5 rounded-full bg-[#004B59] text-[#FFF4DF] text-[11px] font-bold uppercase tracking-wider">
                    Round 3
                  </span>
                  <Puzzle className="w-5 h-5 text-[#D9AE39]" />
                </div>
                <h3 className="text-base font-extrabold text-[#17364C]">THE REVEAL</h3>
                <p className="text-xs sm:text-sm text-[#4E6272] leading-relaxed">
                  Drag and drop all 16 unlocked fragments onto the 4×4 board to reconstruct the mystery poster and shout BINGO!
                </p>
              </div>
            </div>
          </section>

          <CandyCaneStripe className="h-1 w-full opacity-75" />

          {/* Official Schedule & Rules */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            <div className="lg:col-span-7 fh-card p-5 bg-white space-y-3">
              <div className="flex items-center justify-between border-b border-[#EFE7D6] pb-2.5">
                <h2 className="text-base font-extrabold text-[#17364C] inline-flex items-center gap-2">
                  <Clock className="w-4 h-4 text-[#004B59]" /> Official Event Schedule
                </h2>
                <span className="text-xs font-bold text-[#8F6510]">{b?.scheduleSummary || '9:30 AM – 2:00 PM'}</span>
              </div>
              <div className="divide-y divide-[#F4EFE4]">
                {schedule.map((slot, idx) => (
                  <div key={idx} className="py-2.5 flex flex-col sm:flex-row sm:items-baseline gap-1 sm:gap-4">
                    <span className="font-mono text-xs font-bold text-[#004B59] sm:w-40 shrink-0">{slot.time}</span>
                    <div>
                      <div className="text-sm font-bold text-[#17364C]">{slot.activity}</div>
                      {slot.notes && <div className="text-xs text-[#5A6E7E]">{slot.notes}</div>}
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className="lg:col-span-5 fh-card p-5 bg-white space-y-3">
              <h2 className="text-base font-extrabold text-[#17364C] border-b border-[#EFE7D6] pb-2.5">
                Competition Rules
              </h2>
              <ul className="space-y-2 text-xs sm:text-sm text-[#344B5E]">
                {(b?.rulesSummary?.length
                  ? b.rulesSummary
                  : [
                      'Sign in using your registered Team Leader Email and the Common Team Access Code.',
                      'Round 1 unlocks 5 questions one at a time.',
                      'Pass Checkpoint 1 after T01–T10; bottom teams are eliminated.',
                      'Physical challenges require a live team QR code scanned by a volunteer.',
                      'Reconstruct all 16 pieces in Round 3 and shout BINGO!',
                    ]
                ).map((rule, idx) => (
                  <li key={idx} className="flex items-start gap-2">
                    <CheckCircle2 className="w-4 h-4 text-[#2E6F5E] shrink-0 mt-0.5" />
                    <span>{rule}</span>
                  </li>
                ))}
              </ul>
              {b?.workingVenueNote && (
                <div className="rounded-xl bg-[#FFF9EE] border border-[#E8DCC0] p-3 text-[11px] text-[#5A6E7E]">
                  <strong className="text-[#17364C]">Venue Note:</strong> {b.workingVenueNote}
                </div>
              )}
            </div>
          </div>
        </main>

        {/* Minimal Institutional Footer — STRICTLY ZERO admin or volunteer links */}
        <footer className="bg-[#003A48] text-[#FFF4DF]/80 border-t border-[#D9AE39]/30 py-6">
          <div className="max-w-5xl mx-auto px-4 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs">
            <div>
              <strong className="text-white">{b?.title || 'FULL HOUSE'}</strong> &bull;{' '}
              {b?.institution || 'Don Bosco Institute of Technology'} &bull;{' '}
              {b?.association || 'AWS Student Builder Group'}
            </div>
            <Link to="/leaderboard" className="text-[#D9AE39] hover:underline font-semibold">
              Open Public Live Leaderboard
            </Link>
          </div>
        </footer>

        {/* TEAM LOGIN MODAL (Team Leader Email + Common Team Access Code ONLY) */}
        {showLoginModal && (
          <div className="fixed inset-0 z-50 bg-[#002D38]/70 backdrop-blur-[2px] flex items-end sm:items-center justify-center p-0 sm:p-4">
            <div
              role="dialog"
              aria-modal="true"
              className="bg-white w-full sm:max-w-md rounded-t-2xl sm:rounded-2xl border-2 border-[#D9AE39]/60 shadow-2xl p-5 sm:p-6 space-y-4"
            >
              <div className="flex items-start justify-between gap-3 border-b border-[#EFE7D6] pb-3">
                <div>
                  <span className="text-[11px] font-bold uppercase tracking-wider text-[#8F6510]">
                    Participant Portal Sign-In
                  </span>
                  <h2 className="text-lg font-extrabold text-[#17364C]">Team Login — FULL HOUSE</h2>
                </div>
                <button
                  type="button"
                  onClick={() => setShowLoginModal(false)}
                  className="text-[#5A6E7E] hover:text-[#17364C] p-1 cursor-pointer"
                  aria-label="Close login modal"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              {loginError && (
                <div className="rounded-xl bg-[#FEECEC] border border-[#B4232C]/30 p-3 text-xs font-semibold text-[#B4232C] flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{loginError}</span>
                </div>
              )}

              <form onSubmit={handleTeamLogin} className="space-y-4">
                <div className="space-y-1.5">
                  <label htmlFor="fh-leader-email" className="block text-xs font-bold text-[#17364C]">
                    Team Leader Email
                  </label>
                  <input
                    id="fh-leader-email"
                    type="email"
                    required
                    autoComplete="email"
                    value={leaderEmail}
                    onChange={(e) => setLeaderEmail(e.target.value)}
                    placeholder="leader@dbit.edu"
                    className="w-full px-3.5 py-2.5 rounded-xl bg-[#FFFDF8] border border-[#D7C9AA] text-sm text-[#17364C] focus:border-[#004B59] focus:bg-white focus:outline-none"
                  />
                </div>

                <div className="space-y-1.5">
                  <label htmlFor="fh-team-pin" className="block text-xs font-bold text-[#17364C]">
                    4-Digit Common Event Access Code
                  </label>
                  <input
                    id="fh-team-pin"
                    type="password"
                    inputMode="numeric"
                    maxLength={4}
                    pattern="\d{4}"
                    autoComplete="off"
                    required
                    value={accessCode}
                    onChange={(e) => setAccessCode(e.target.value.replace(/\D/g, '').slice(0, 4))}
                    placeholder="Enter 4-digit access code"
                    className="w-full px-3.5 py-2.5 rounded-xl bg-[#FFFDF8] border border-[#D7C9AA] font-mono text-base font-extrabold tracking-[0.28em] text-[#17364C] focus:border-[#004B59] focus:bg-white focus:outline-none"
                  />
                  <p className="text-[11px] text-[#5A6E7E]">
                    Enter your registered leader email and the single 4-digit event access code announced by organizers.
                  </p>
                </div>

                <button
                  type="submit"
                  disabled={loginBusy}
                  className="w-full py-3 rounded-xl bg-[#004B59] hover:bg-[#003A48] text-[#FFF4DF] text-sm font-extrabold uppercase tracking-wider cursor-pointer disabled:opacity-50 transition-colors"
                >
                  {loginBusy ? 'Signing In...' : 'Enter Competition Portal'}
                </button>
              </form>
            </div>
          </div>
        )}
      </div>
    );
  }

  // ==================== AUTHENTICATED PARTICIPANT PORTAL ====================
  const t = teamState.team;
  const ev = teamState.event;
  const showPoints = ev.scoringMode === 'POINTS_BASED';
  const warnCount = t.tabWarningCount || 0;
  const maxWarns = t.maxTabWarnings || 3;
  const penaltiesDeducted = t.penaltiesDeducted || 0;
  const penaltyCfg = ev.gameplay.penalties;

  return (
    <div className="min-h-screen bg-[#FFF4DF] text-[#17364C] flex flex-col">
      {/* Sticky Competition Header — ZERO FH monogram */}
      <header className="sticky top-0 z-30 bg-[#003A48] text-[#FFF4DF] border-b-2 border-[#D9AE39]">
        <div className="max-w-6xl mx-auto px-3 sm:px-4 py-2 min-h-14 flex items-center justify-between gap-2">
          <div className="min-w-0">
            <div className="text-xs sm:text-sm font-extrabold text-white truncate flex items-center gap-2">
              <span>{t.name}</span>
            </div>
            <div className="text-[10px] font-mono text-[#D9AE39] truncate">
              FULL HOUSE &bull; {t.teamCode}
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <div
              data-testid="participant-tab-warnings-pill"
              className={`hidden sm:inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border text-[11px] font-extrabold tabular-nums ${
                warnCount >= 3
                  ? 'bg-[#B4232C] border-[#FEECEC] text-white'
                  : warnCount >= 1
                    ? 'bg-[#FFF6DB] border-[#D9AE39] text-[#8F6510]'
                    : 'bg-[#002D38] border-[#D9AE39]/35 text-[#FFF4DF]'
              }`}
            >
              TAB WARNINGS: {warnCount} / {maxWarns}
            </div>
            <div className="px-2.5 py-1 rounded-lg bg-[#002D38] border border-[#D9AE39]/40 font-mono text-xs sm:text-sm font-extrabold text-[#FFF4DF] tabular-nums">
              {authClock.hasStarted ? formatDurationMs(liveRemainingMs) : 'LOBBY'}
            </div>
            <ConnectivityBadge state={connState} />
            <Link
              to="/leaderboard"
              className="hidden sm:inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#004B59] hover:bg-[#005969] border border-[#FFF4DF]/20 text-xs font-semibold text-[#FFF4DF]"
            >
              <BarChart3 className="w-3.5 h-3.5 text-[#D9AE39]" /> Board
            </Link>
            <button
              type="button"
              onClick={handleLogout}
              title="Sign out"
              aria-label="Sign out"
              className="p-1.5 rounded-lg bg-[#004B59] hover:bg-[#005969] text-[#FFF4DF] cursor-pointer"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </div>
      </header>

      <main className="max-w-6xl mx-auto px-3 sm:px-4 py-5 space-y-5 flex-1 w-full">
        {/* Status Bar + Stage Switcher */}
        <div className="fh-card p-3.5 sm:p-4 bg-white flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <StatusBadge value={ev.status} />
            <StatusBadge value={t.state} />
            <StatusBadge
              value={`TAB WARNINGS: ${warnCount} / ${maxWarns}`}
              tone={warnCount >= 3 ? 'error' : warnCount >= 1 ? 'warning' : 'success'}
            />
            {(showPoints || penaltiesDeducted > 0) && (
              <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-md bg-[#FFF6DB] border border-[#D9AE39]/45 text-xs font-bold text-[#8F6510] tabular-nums">
                <Award className="w-3.5 h-3.5" /> {t.points} pts
                {penaltiesDeducted > 0 && (
                  <span className="text-[#B4232C] font-mono">(-{penaltiesDeducted} penalty)</span>
                )}
              </span>
            )}
            <span className="text-xs font-semibold text-[#4E6272]">
              Tasks: <strong className="text-[#004B59]">{t.completedTasksCount}/25</strong> &bull; Pieces:{' '}
              <strong className="text-[#8F6510]">{t.fragmentsCount}/16</strong>
            </span>
          </div>

          <div className="flex items-center gap-1.5 bg-[#FFF9EE] p-1 rounded-xl border border-[#E8DCC0] self-start md:self-auto">
            <button
              type="button"
              onClick={() => setViewTab('ROUND1')}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer transition-colors ${
                viewTab === 'ROUND1' ? 'bg-[#004B59] text-[#FFF4DF]' : 'text-[#4E6272] hover:text-[#17364C]'
              }`}
            >
              1. Unlock
            </button>
            <button
              type="button"
              disabled={!teamState.round2.unlocked}
              onClick={() => setViewTab('ROUND2')}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-colors ${
                viewTab === 'ROUND2'
                  ? 'bg-[#004B59] text-[#FFF4DF] cursor-pointer'
                  : teamState.round2.unlocked
                    ? 'text-[#4E6272] hover:text-[#17364C] cursor-pointer'
                    : 'text-[#A0ACB6] cursor-not-allowed'
              }`}
            >
              2. Bingo
            </button>
            <button
              type="button"
              disabled={!teamState.round3.unlocked}
              onClick={() => setViewTab('ROUND3')}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-colors ${
                viewTab === 'ROUND3'
                  ? 'bg-[#004B59] text-[#FFF4DF] cursor-pointer'
                  : teamState.round3.unlocked
                    ? 'text-[#4E6272] hover:text-[#17364C] cursor-pointer'
                    : 'text-[#A0ACB6] cursor-not-allowed'
              }`}
            >
              3. Reveal
            </button>
          </div>
        </div>

        {/* Offline / Reconnecting Alert (preserves confirmed state, prevents unsafe claims) */}
        {connState !== 'CONNECTED' && (
          <div className="rounded-xl bg-[#FEECEC] border border-[#B4232C]/35 p-3.5 flex items-center gap-2.5 text-xs font-semibold text-[#B4232C]">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>
              {connState === 'OFFLINE'
                ? 'Connection lost — confirmed progress is preserved safely. Reconnect to submit answers or update readiness.'
                : 'Reconnecting to live event server — synchronizing authoritative state...'}
            </span>
          </div>
        )}

        {/* Event Pause / Winner / Eliminated Notices */}
        {ev.status === 'PAUSED' && (
          <div className="rounded-xl bg-[#FFF6DB] border border-[#D9AE39] p-3.5 flex items-center gap-2.5 text-xs sm:text-sm font-semibold text-[#8F6510]">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>The competition is temporarily paused by organizers. All submissions resume once restarted.</span>
          </div>
        )}

        {ev.winner && ev.winner.teamId !== t.id && (
          <div className="rounded-xl bg-[#004B59] border border-[#D9AE39] p-4 text-[#FFF4DF] flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 text-xs sm:text-sm">
              <Trophy className="w-5 h-5 text-[#D9AE39] shrink-0" />
              <span>
                <strong className="text-white">{ev.winner.teamName}</strong> reconstructed the mystery poster and claimed{' '}
                <strong className="text-[#D9AE39]">FULL HOUSE!</strong>
              </span>
            </div>
          </div>
        )}

        {t.state === 'ELIMINATED' && (
          <div
            data-testid="participant-eliminated-screen"
            className="rounded-2xl bg-[#FEECEC] border-2 border-[#B4232C]/50 p-5 sm:p-6 text-center space-y-4"
          >
            <ShieldAlert className="w-11 h-11 text-[#B4232C] mx-auto" />
            <h2 className="text-xl font-extrabold text-[#B4232C]">
              {t.eliminationReason === 'TAB_SWITCH_LIMIT_REACHED'
                ? 'WARNING 3 OF 3 — TEAM ELIMINATED (TAB-SWITCH LIMIT REACHED)'
                : 'Team Eliminated at Checkpoint'}
            </h2>
            <p className="text-sm text-[#4E6272] max-w-lg mx-auto">
              {t.eliminationReason === 'TAB_SWITCH_LIMIT_REACHED'
                ? `Your team exceeded the maximum 3 allowed tab/window switches during active competition (Warnings: ${warnCount}/${maxWarns}, Total Penalty: -${penaltiesDeducted} pts). Further submissions are blocked unless reinstated by the Event Administrator.`
                : 'Your team did not qualify for the next stage at Checkpoint cutoff. All completed tasks, scores, warnings, and event history remain preserved below.'}
            </p>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 max-w-xl mx-auto text-left">
              <div className="rounded-xl bg-white/90 border border-[#E8DCC0] p-3">
                <div className="text-[10px] font-bold uppercase text-[#5A6E7E]">Tasks Completed</div>
                <div className="font-mono text-base font-extrabold text-[#004B59]">{t.completedTasksCount}/25</div>
              </div>
              <div className="rounded-xl bg-white/90 border border-[#E8DCC0] p-3">
                <div className="text-[10px] font-bold uppercase text-[#5A6E7E]">Final Score</div>
                <div className="font-mono text-base font-extrabold text-[#8F6510]">{t.points} pts</div>
              </div>
              <div className="rounded-xl bg-white/90 border border-[#E8DCC0] p-3">
                <div className="text-[10px] font-bold uppercase text-[#5A6E7E]">Fragments</div>
                <div className="font-mono text-base font-extrabold text-[#17364C]">{t.fragmentsCount}/16</div>
              </div>
              <div className="rounded-xl bg-white/90 border border-[#E8DCC0] p-3">
                <div className="text-[10px] font-bold uppercase text-[#5A6E7E]">Tab Warnings</div>
                <div className="font-mono text-base font-extrabold text-[#B4232C]">{warnCount}/{maxWarns}</div>
              </div>
            </div>
            <Link
              to="/leaderboard"
              className="inline-flex items-center gap-1.5 mt-2 px-4 py-2.5 rounded-xl bg-[#004B59] text-[#FFF4DF] text-xs font-bold"
            >
              <BarChart3 className="w-3.5 h-3.5 text-[#D9AE39]" /> View Live Leaderboard
            </Link>
          </div>
        )}

        {t.state === 'REGISTERED' && (
          <div className="fh-card bg-white p-5 sm:p-8 space-y-6 border-2 border-[#D9AE39]/60">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-[#EFE7D6] pb-5">
              <div className="space-y-1.5">
                <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#FFF6DB] border border-[#D9AE39]/45 text-[11px] font-extrabold uppercase tracking-wider text-[#8F6510]">
                  <Sparkles className="w-3.5 h-3.5" /> Event Waiting Lobby
                </span>
                <h2 className="text-2xl sm:text-3xl font-extrabold text-[#17364C] tracking-tight">
                  WELCOME TO FULL HOUSE!
                </h2>
                <p className="text-sm sm:text-base font-semibold text-[#004B59]">
                  Your team is registered. Get ready to begin!
                </p>
              </div>

              <div className="rounded-2xl bg-[#003A48] text-[#FFF4DF] p-4 min-w-[235px] space-y-1.5 border border-[#D9AE39]/45">
                <div className="flex items-center justify-between gap-2 text-[11px]">
                  <span className="font-bold uppercase text-[#D9AE39]">Event Status</span>
                  <StatusBadge value={scheduledCountdownMs > 0 ? 'UPCOMING' : eventDisplayStatus} />
                </div>
                <div className="font-mono text-lg sm:text-xl font-extrabold text-white tabular-nums">
                  {scheduledCountdownMs > 0
                    ? `${scheduledParts.padDays}d ${scheduledParts.padHours}h ${scheduledParts.padMinutes}m ${scheduledParts.padSeconds}s`
                    : 'AWAITING ORGANIZER START'}
                </div>
                <div className="text-[11px] text-[#FFF4DF]/75">
                  {scheduledCountdownMs > 0 ? 'Scheduled 10:00 AM IST Kickoff' : 'Competition starts when host launches'}
                </div>
              </div>
            </div>

            {/* Prominent WE ARE READY! Confirmation Panel */}
            <div
              className={`rounded-2xl p-5 border-2 flex flex-col sm:flex-row sm:items-center justify-between gap-4 transition-colors ${
                t.round1Ready
                  ? 'bg-[#E8F5EF] border-[#2E6F5E]'
                  : 'bg-[#FFF9EE] border-[#D9AE39]'
              }`}
            >
              <div className="space-y-1">
                <div className="text-xs font-extrabold uppercase tracking-wider text-[#17364C] flex items-center gap-2">
                  {t.round1Ready ? (
                    <>
                      <CheckCircle2 className="w-4 h-4 text-[#2E6F5E]" />
                      <span className="text-[#1D5B4B]">READY FOR ROUND 1</span>
                    </>
                  ) : (
                    <span>Round 1 Readiness Check-In</span>
                  )}
                </div>
                <p className="text-xs sm:text-sm text-[#344B5E]">
                  {t.round1Ready
                    ? `Confirmed for ${t.name}! Stay connected — Round 1 will open automatically when the administrator launches the event.`
                    : `When your team members are seated inside ${b.venue} and ready, press the button below so organizers know you are set.`}
                </p>
              </div>

              <div className="shrink-0">
                {t.round1Ready ? (
                  <button
                    type="button"
                    disabled={readyBusy || connState === 'OFFLINE'}
                    onClick={() => void handleToggleReadiness(false)}
                    className="w-full sm:w-auto px-4 py-2.5 rounded-xl bg-white hover:bg-[#FFF9EE] border border-[#2E6F5E]/40 text-[#1D5B4B] text-xs font-bold cursor-pointer disabled:opacity-50"
                  >
                    {readyBusy ? 'Updating...' : 'Not Ready Yet (Cancel)'}
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={readyBusy || connState === 'OFFLINE'}
                    onClick={() => void handleToggleReadiness(true)}
                    className="w-full sm:w-auto px-7 py-3.5 rounded-xl bg-[#004B59] hover:bg-[#003A48] text-[#FFF4DF] text-sm font-extrabold uppercase tracking-wider shadow-md cursor-pointer disabled:opacity-50 transition-colors"
                  >
                    {readyBusy ? 'Confirming...' : 'WE ARE READY!'}
                  </button>
                )}
              </div>
            </div>

            {/* Instructions, Penalty Rules & Official Schedule */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
              <div className="rounded-xl bg-[#FFFDF8] border border-[#E3DCCB] p-4 space-y-2">
                <div className="font-extrabold text-[#17364C] uppercase tracking-wider">Lobby Instructions</div>
                <ul className="space-y-1.5 text-[#344B5E]">
                  <li>&bull; Team: <strong className="text-[#004B59]">{t.name}</strong> ({t.teamCode}) &bull; Riddle Set #{t.unlockSetNumber || 1}</li>
                  <li>&bull; Connection: <strong>{connState}</strong></li>
                  <li>&bull; Venue: <strong>{b.venue}</strong></li>
                </ul>
              </div>
              <div className="rounded-xl bg-[#FFF6DB]/75 border border-[#D9AE39]/60 p-4 space-y-2">
                <div className="font-extrabold text-[#8F6510] uppercase tracking-wider flex items-center gap-1.5">
                  <ShieldAlert className="w-3.5 h-3.5" /> Anti-Cheating &amp; Penalty Policy
                </div>
                <ul className="space-y-1.5 text-[#344B5E]">
                  <li>
                    &bull; Leaving/switching tabs during live play: <strong>-{penaltyCfg?.tabSwitchPenaltyPoints ?? 2} pts</strong> per switch
                  </li>
                  <li>
                    &bull; <strong>3 Tab-Switch Warnings = Automatic Elimination</strong>
                  </li>
                  <li>
                    &bull; 1st wrong answer is <strong>0 penalty</strong>; retries deduct{' '}
                    <strong>-{penaltyCfg?.questionRetryPenaltyPoints ?? 1} pt</strong> each
                  </li>
                </ul>
              </div>
              <div className="rounded-xl bg-[#FFFDF8] border border-[#E3DCCB] p-4 space-y-2">
                <div className="font-extrabold text-[#17364C] uppercase tracking-wider">Official Schedule ({b.scheduleSummary})</div>
                <div className="space-y-1 max-h-32 overflow-y-auto text-[#344B5E]">
                  {(b.schedule || []).slice(0, 5).map((slot, i) => (
                    <div key={i} className="flex justify-between gap-2">
                      <span className="font-mono font-bold text-[#004B59] shrink-0">{slot.time}</span>
                      <span className="truncate">{slot.activity}</span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Recoverable Sync Error Banner (preserves confirmed workspace) */}
        {syncError && (
          <div className="rounded-xl bg-[#FEECEC] border border-[#B4232C]/35 p-3.5 flex items-center justify-between gap-3 text-xs font-semibold text-[#B4232C]">
            <div className="flex items-center gap-2 min-w-0">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span className="truncate">Sync warning: {syncError} (Confirmed progress preserved)</span>
            </div>
            <button
              type="button"
              onClick={() => void loadTeamState()}
              className="px-3 py-1 rounded-lg bg-white border border-[#B4232C]/40 text-[#B4232C] hover:bg-[#FFFDF8] shrink-0 cursor-pointer"
            >
              Retry Sync
            </button>
          </div>
        )}

        {/* Active Round View */}
        {loading ? (
          <div className="fh-card p-10 text-center text-sm text-[#5A6E7E]">Loading team workspace...</div>
        ) : (
          t.state !== 'REGISTERED' &&
          t.state !== 'ELIMINATED' && (
            <>
              {viewTab === 'ROUND1' && (
                <ErrorBoundary sectionName="Round 1 Unlock" compact onResetSection={() => void loadTeamState()}>
                  <Round1Unlock state={teamState} onRefresh={loadTeamState} />
                </ErrorBoundary>
              )}
              {viewTab === 'ROUND2' && teamState.round2?.unlocked && (
                <ErrorBoundary sectionName="Round 2 Bingo Grid" compact onResetSection={() => void loadTeamState()}>
                  <Round2Bingo state={teamState} onRefresh={loadTeamState} onEnterReveal={() => setViewTab('ROUND3')} />
                </ErrorBoundary>
              )}
              {viewTab === 'ROUND3' && teamState.round3?.unlocked && (
                <ErrorBoundary sectionName="Round 3 Poster Reveal" compact onResetSection={() => void loadTeamState()}>
                  <Round3Reveal state={teamState} onRefresh={loadTeamState} />
                </ErrorBoundary>
              )}
            </>
          )
        )}

        {/* Feedback CTA when finished */}
        {ev.feedbackConfig.enabled && t.state === 'FINISHED' && !t.feedbackSubmitted && (
          <div className="fh-card p-4 bg-white flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-[#D9AE39]">
            <div>
              <h3 className="text-sm font-bold text-[#17364C]">{ev.feedbackConfig.title}</h3>
              <p className="text-xs text-[#5A6E7E]">Share quick event feedback with the AWS Student Builder Group team.</p>
            </div>
            <button
              type="button"
              onClick={() => setShowFeedbackModal(true)}
              className="px-4 py-2 rounded-xl bg-[#D9AE39] hover:bg-[#e5be4f] text-[#002D38] text-xs font-extrabold cursor-pointer shrink-0"
            >
              Submit Feedback
            </button>
          </div>
        )}
      </main>

      {/* Tab-Switch Warning / Elimination Modal */}
      {tabWarningModal && (
        <div
          data-testid="tab-warning-modal"
          className="fixed inset-0 z-50 bg-[#002D38]/75 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <div className="bg-white w-full max-w-md rounded-2xl border-2 border-[#B4232C] p-6 space-y-4 shadow-2xl">
            <div className="flex items-start gap-3">
              <div className="w-11 h-11 rounded-2xl bg-[#FEECEC] border border-[#B4232C]/30 flex items-center justify-center text-[#B4232C] shrink-0">
                <ShieldAlert className="w-6 h-6" />
              </div>
              <div className="space-y-1">
                <div className="text-[11px] font-extrabold uppercase tracking-wider text-[#B4232C]">
                  Anti-Cheating System Alert
                </div>
                <h3 className="text-lg font-extrabold text-[#17364C]">
                  {tabWarningModal.eliminated
                    ? `WARNING ${tabWarningModal.warningNumber} OF ${tabWarningModal.maxWarnings} — TEAM ELIMINATED`
                    : tabWarningModal.warningNumber === 2
                      ? `WARNING 2 OF ${tabWarningModal.maxWarnings} — FINAL WARNING`
                      : `WARNING ${tabWarningModal.warningNumber} OF ${tabWarningModal.maxWarnings}`}
                </h3>
              </div>
            </div>

            <div className="rounded-xl bg-[#FFF9EE] border border-[#E3DCCB] p-3.5 text-xs text-[#344B5E] space-y-1.5">
              <p>
                {tabWarningModal.eliminated
                  ? 'Your browser tab/window left the competition view for the 3rd time. Your team has been automatically eliminated from FULL HOUSE.'
                  : tabWarningModal.warningNumber === 2
                    ? 'You switched away from the competition tab again. One more tab switch will automatically eliminate your team.'
                    : 'Switching away from the competition window/tab is strictly prohibited during active rounds.'}
              </p>
              <p className="font-mono font-bold text-[#B4232C]">
                Penalty Applied: -{tabWarningModal.penaltyApplied} pts (Score: {tabWarningModal.previousScore} &rarr;{' '}
                {tabWarningModal.newScore})
              </p>
            </div>

            <button
              type="button"
              onClick={() => setTabWarningModal(null)}
              className="w-full py-2.5 rounded-xl bg-[#B4232C] hover:bg-[#991b22] text-white text-xs font-extrabold uppercase tracking-wider cursor-pointer"
            >
              Acknowledge &amp; {tabWarningModal.eliminated ? 'View Status' : 'Return to Competition'}
            </button>
          </div>
        </div>
      )}

      {/* Feedback Modal */}
      {showFeedbackModal && (
        <div className="fixed inset-0 z-50 bg-[#002D38]/70 backdrop-blur-[2px] flex items-center justify-center p-4">
          <div className="bg-white w-full max-w-md rounded-2xl border border-[#D9AE39]/60 p-5 sm:p-6 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between border-b border-[#EFE7D6] pb-3">
              <h3 className="text-base font-extrabold text-[#17364C]">{ev.feedbackConfig.title}</h3>
              <button type="button" onClick={() => setShowFeedbackModal(false)} className="text-[#5A6E7E] cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleSubmitFeedback} className="space-y-4">
              {ev.feedbackConfig.questions.map((q) => (
                <div key={q.id} className="space-y-1.5">
                  <label className="block text-xs font-bold text-[#17364C]">{q.label}</label>
                  {q.type === 'rating' ? (
                    <div className="flex gap-2">
                      {[1, 2, 3, 4, 5].map((n) => (
                        <button
                          key={n}
                          type="button"
                          onClick={() => setFeedbackAnswers((p) => ({ ...p, [q.id]: n }))}
                          className={`w-10 h-10 rounded-lg border font-mono text-sm font-bold cursor-pointer ${
                            feedbackAnswers[q.id] === n
                              ? 'bg-[#004B59] border-[#004B59] text-[#FFF4DF]'
                              : 'bg-[#FFFDF8] border-[#D7C9AA] text-[#17364C]'
                          }`}
                        >
                          {n}
                        </button>
                      ))}
                    </div>
                  ) : (
                    <textarea
                      rows={3}
                      value={(feedbackAnswers[q.id] as string) || ''}
                      onChange={(e) => setFeedbackAnswers((p) => ({ ...p, [q.id]: e.target.value }))}
                      className="w-full px-3 py-2 rounded-xl bg-[#FFFDF8] border border-[#D7C9AA] text-sm text-[#17364C] focus:border-[#004B59] focus:outline-none"
                    />
                  )}
                </div>
              ))}
              <button
                type="submit"
                disabled={feedbackBusy}
                className="w-full py-2.5 rounded-xl bg-[#004B59] text-[#FFF4DF] text-sm font-bold cursor-pointer"
              >
                {feedbackBusy ? 'Submitting...' : 'Submit Feedback'}
              </button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
