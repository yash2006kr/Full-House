import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { onAuthStateChanged, signInWithCustomToken, signOut } from 'firebase/auth';
import { doc, getDoc, onSnapshot } from 'firebase/firestore';
import {
  AlertTriangle,
  Award,
  BarChart3,
  Calendar,
  CheckCircle2,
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
import type { TeamWorkspace } from '../types';
import {
  callCommand,
  callTeamLogin,
  clearTeamSessionNonce,
  createTeamSessionNonce,
  FunctionCallError,
  getFirebaseAuth,
  getFirestoreDb,
  getTeamSessionNonce,
} from '../lib/firebase';
import {
  computeRunElapsedMs,
  normalizeBrand,
  validateTeamWorkspace,
} from '../lib/normalize';
import { useFirestoreEvent } from '../lib/useFirestoreEvent';
import { formatDurationMs } from '../lib/time';
import { ConnectivityBadge } from '../components/ConnectivityBadge';
import { ErrorBoundary } from '../components/ui/ErrorBoundary';
import { StatusBadge } from '../components/ui/StatusBadge';
import { useToast } from '../components/ui/ToastProvider';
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

const SESSION_KEY = 'fh_active_team_session';

interface StoredTeamSession {
  runId: string;
  teamId: string;
}

function readStoredSession(): StoredTeamSession | null {
  try {
    const raw = sessionStorage.getItem(SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredTeamSession>;
    if (typeof parsed.runId === 'string' && typeof parsed.teamId === 'string') {
      return { runId: parsed.runId, teamId: parsed.teamId };
    }
    return null;
  } catch {
    return null;
  }
}

function writeStoredSession(s: StoredTeamSession | null) {
  try {
    if (!s) sessionStorage.removeItem(SESSION_KEY);
    else sessionStorage.setItem(SESSION_KEY, JSON.stringify(s));
  } catch {
    // ignore storage failures
  }
}

export function ParticipantPortal() {
  const { pushToast } = useToast();
  const { publicEvent, loadingEvent, eventError, connState } = useFirestoreEvent();

  const [authUid, setAuthUid] = useState<string | null>(null);
  const [session, setSession] = useState<StoredTeamSession | null>(() => readStoredSession());
  const [team, setTeam] = useState<TeamWorkspace | null>(null);
  const [workspaceLoading, setWorkspaceLoading] = useState(false);
  const [workspaceError, setWorkspaceError] = useState<string | null>(null);
  const [nowTick, setNowTick] = useState(() => Date.now());

  const [showLoginModal, setShowLoginModal] = useState(false);
  const [leaderEmail, setLeaderEmail] = useState('');
  const [teamPassword, setTeamPassword] = useState('');
  const [loginBusy, setLoginBusy] = useState(false);
  const [loginError, setLoginError] = useState<string | null>(null);

  const [viewTab, setViewTab] = useState<'ROUND1' | 'ROUND2' | 'ROUND3'>('ROUND1');
  const [readyBusy, setReadyBusy] = useState(false);
  const [tabWarningModal, setTabWarningModal] = useState<{
    warningNumber: number;
    maxWarnings: number;
    eliminated: boolean;
    penaltyApplied: number;
    score: number;
  } | null>(null);

  const prevStageRef = useRef<string | null>(null);
  const lastWarnAtRef = useRef(0);

  // Track Firebase Auth user in this browser tab
  useEffect(() => {
    const auth = getFirebaseAuth();
    if (!auth) return;
    return onAuthStateChanged(auth, (user) => {
      setAuthUid(user?.uid ?? null);
    });
  }, []);

  // Tick 1s clock for smooth live timer display
  useEffect(() => {
    const id = window.setInterval(() => setNowTick(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  // Automatically clear stale local session if organizer prepared/activated a new runId
  useEffect(() => {
    if (!publicEvent || !session) return;
    if (publicEvent.runId !== session.runId) {
      writeStoredSession(null);
      setSession(null);
      setTeam(null);
      prevStageRef.current = null;
      setWorkspaceError(null);
      pushToast('info', 'A new event run has been prepared. Please sign in again.');
    }
  }, [publicEvent?.runId, session, pushToast]);

  // Real-time Firestore listener on active team workspace document
  useEffect(() => {
    if (!session || !authUid || !publicEvent || publicEvent.runId !== session.runId) {
      setTeam(null);
      setWorkspaceLoading(false);
      return;
    }
    const db = getFirestoreDb();
    if (!db) return;

    setWorkspaceLoading(true);
    setWorkspaceError(null);

    const teamRef = doc(db, 'runs', session.runId, 'teams', session.teamId);
    const unsub = onSnapshot(
      teamRef,
      (snap) => {
        setWorkspaceLoading(false);
        if (!snap.exists()) {
          setWorkspaceError('Team record not found in active run.');
          return;
        }
        const validated = validateTeamWorkspace(snap.data(), session.runId);
        if (!validated) {
          setWorkspaceError('Synchronizing workspace structure...');
          return;
        }
        const prev = prevStageRef.current;
        prevStageRef.current = validated.stage;
        setTeam(validated);
        setWorkspaceError(null);

        if (prev === 'CP1_WAIT' && validated.stage === 'OPEN') {
          pushToast('success', 'Checkpoint 1 Qualified! All 12 fun tasks are unlocked.');
        } else if (prev && prev !== 'REVEAL' && validated.stage === 'REVEAL') {
          pushToast('success', 'Round 3 Poster Reveal started!');
        } else if (prev && prev !== 'UNLOCK' && validated.stage === 'UNLOCK') {
          pushToast('info', 'Round 1 has been restarted by the organizer.');
        } else if (
          prev &&
          ['CP1_WAIT', 'OPEN', 'CHECKPOINT_2_COMPLETE', 'REVEAL', 'FINISHED', 'ELIMINATED'].includes(prev) &&
          validated.stage === 'SEQUENTIAL'
        ) {
          pushToast('info', 'Round 2 has been restarted by the organizer.');
        } else if (prev && prev !== 'ELIMINATED' && validated.stage === 'ELIMINATED') {
          pushToast('error', validated.eliminationReason || 'Team eliminated at checkpoint.');
        }

        if (validated.stage === 'UNLOCK') setViewTab('ROUND1');
        else if (validated.stage === 'REVEAL' || validated.stage === 'FINISHED') setViewTab('ROUND3');
        else if (['SEQUENTIAL', 'CP1_WAIT', 'OPEN', 'CHECKPOINT_2_COMPLETE'].includes(validated.stage)) {
          setViewTab('ROUND2');
        }
      },
      (err) => {
        setWorkspaceLoading(false);
        const msg = err.message || 'Session lease expired or access denied.';
        setWorkspaceError(msg);
      }
    );

    return () => unsub();
  }, [session, authUid, publicEvent?.runId, pushToast]);

  // Renew lease immediately on refresh/reconnect + every 30s while active tab stays open
  useEffect(() => {
    if (!session || !authUid || !publicEvent || publicEvent.runId !== session.runId) return;
    const ping = () => {
      callCommand({
        action: 'heartbeat',
        runId: session.runId,
        team: session.teamId,
      }).catch((err) => {
        if (err instanceof FunctionCallError && /expired|revoked|another tab/i.test(err.message)) {
          writeStoredSession(null);
          clearTeamSessionNonce();
          setSession(null);
          setTeam(null);
          setWorkspaceError(err.message);
        }
      });
    };
    ping();
    const id = window.setInterval(ping, 30_000);
    return () => clearInterval(id);
  }, [session, authUid, publicEvent?.runId]);

  // Tab-switch monitor during active RUNNING gameplay
  useEffect(() => {
    if (!session || !team || !publicEvent || publicEvent.status !== 'RUNNING') return;
    if (team.stage === 'ELIMINATED' || team.stage === 'FINISHED') return;

    const triggerWarning = async () => {
      const now = Date.now();
      if (now - lastWarnAtRef.current < 4000) return;
      lastWarnAtRef.current = now;
      try {
        const res = await callCommand<{
          warnings: number;
          maxWarnings: number;
          eliminated: boolean;
          penaltyApplied: number;
          score: number;
        }>({
          action: 'warning',
          runId: session.runId,
          team: session.teamId,
        });
        setTabWarningModal({
          warningNumber: res.warnings,
          maxWarnings: res.maxWarnings,
          eliminated: res.eliminated,
          penaltyApplied: res.penaltyApplied,
          score: res.score,
        });
      } catch {
        // ignore transient offline warning calls
      }
    };

    const onVisibility = () => {
      if (document.visibilityState === 'hidden') {
        void triggerWarning();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, [session, team?.stage, publicEvent?.status]);

  async function handleTeamLogin(e: React.FormEvent) {
    e.preventDefault();
    setLoginError(null);
    const cleanedEmail = leaderEmail.trim().toLowerCase();
    const cleanedCode = teamPassword.trim().toUpperCase();
    if (!cleanedEmail || !cleanedCode) {
      setLoginError("Enter your registered team leader's email and the event access code.");
      return;
    }
    const auth = getFirebaseAuth();
    const db = getFirestoreDb();
    if (!auth || !db) {
      setLoginError('Firebase client is not configured.');
      return;
    }

    setLoginBusy(true);
    try {
      let targetRunId = publicEvent?.runId || null;
      if (!targetRunId) {
        const snap = await getDoc(doc(db, 'event', 'current'));
        const data = snap.exists() ? (snap.data() as { runId?: string } | undefined) : undefined;
        targetRunId = typeof data?.runId === 'string' && data.runId ? data.runId : null;
      }
      if (!targetRunId) {
        setLoginError('No active competition run is prepared yet. Wait for the organizer to prepare the event.');
        return;
      }
      const sessionNonce = getTeamSessionNonce() || createTeamSessionNonce();
      const res = await callTeamLogin({
        email: cleanedEmail,
        accessCode: cleanedCode,
        runId: targetRunId,
        sessionNonce,
      });

      if (!res.customToken || !res.teamId || !res.runId) {
        clearTeamSessionNonce();
        setLoginError('Unable to verify team session.');
        return;
      }

      await signInWithCustomToken(auth, res.customToken);
      const nextSess: StoredTeamSession = { runId: res.runId, teamId: res.teamId };
      writeStoredSession(nextSess);
      setSession(nextSess);
      setShowLoginModal(false);
      setTeamPassword('');
      pushToast('success', `Welcome, ${res.teamName || 'Team'}!`);
    } catch (err) {
      clearTeamSessionNonce();
      await signOut(auth).catch(() => {});
      setLoginError(err instanceof FunctionCallError ? err.message : 'Unable to sign in');
    } finally {
      setLoginBusy(false);
    }
  }

  async function handleLogout() {
    const active = session;
    const nonce = getTeamSessionNonce();
    writeStoredSession(null);
    setSession(null);
    setTeam(null);
    prevStageRef.current = null;
    setLeaderEmail('');
    setTeamPassword('');
    setWorkspaceError(null);
    try {
      if (active) {
        await callCommand({
          action: 'release',
          runId: active.runId,
          team: active.teamId,
          ...(nonce ? { sessionNonce: nonce } : {}),
        });
      }
    } catch {
      // ignore offline release failure
    }
    clearTeamSessionNonce();
    const auth = getFirebaseAuth();
    if (auth) {
      await signOut(auth).catch(() => {});
    }
    pushToast('info', 'Signed out and released device session.');
  }

  async function handleToggleReady(nextReady: boolean) {
    if (!session) return;
    setReadyBusy(true);
    try {
      await callCommand({
        action: 'ready',
        runId: session.runId,
        team: session.teamId,
        ready: nextReady,
      });
      pushToast('success', nextReady ? 'Marked READY FOR ROUND 1!' : 'Readiness reverted.');
    } catch (err) {
      pushToast('error', err instanceof FunctionCallError ? err.message : 'Unable to update readiness');
    } finally {
      setReadyBusy(false);
    }
  }

  const brand = useMemo(() => normalizeBrand(publicEvent?.event), [publicEvent?.event]);
  const liveElapsedMs = useMemo(() => computeRunElapsedMs(publicEvent, nowTick), [publicEvent, nowTick]);

  // Recoverable workspace restoration view ONLY while session exists cleanly without team snapshot yet
  if (session && !team) {
    return (
      <div className="min-h-screen bg-[#FFF4DF] text-[#17364C] flex items-center justify-center p-4">
        <div className="fh-card bg-white p-6 sm:p-8 max-w-md w-full text-center space-y-4">
          <div className="text-xs font-extrabold uppercase tracking-[0.14em] text-[#004B59]">{brand.name}</div>
          <h1 className="text-xl font-extrabold text-[#17364C]">
            {workspaceLoading || loadingEvent ? 'Restoring Your Team Workspace...' : 'Session Verification Needed'}
          </h1>
          <p className="text-xs sm:text-sm text-[#4E6272]">
            {workspaceError || 'Connecting to Cloud Firestore and restoring your active session lease...'}
          </p>
          <div className="flex flex-col sm:flex-row gap-2.5 justify-center pt-1">
            <button
              type="button"
              onClick={() => void handleLogout()}
              className="px-5 py-2.5 rounded-xl bg-[#004B59] hover:bg-[#003A48] text-[#FFF4DF] text-xs font-extrabold uppercase tracking-wider cursor-pointer"
            >
              Return to Portal Login
            </button>
          </div>
        </div>
      </div>
    );
  }

  // ==================== PUBLIC LANDING PAGE ====================
  if (!session || !team || !publicEvent) {
    const schedule = [
      { time: '10:00 – 10:30 AM', activity: 'Round 1: UNLOCK', notes: 'Solve 5 sequential clues to assemble your 5-character Grid Code' },
      { time: '10:30 – 11:15 AM', activity: 'Round 2: BINGO MAYHEM (Sequential T01–T13)', notes: 'Complete sequential technical tasks in Seminar Hall A-001' },
      { time: '11:15 – 11:30 AM', activity: 'Checkpoint 1', notes: 'Elimination review & qualification to unlock all 12 fun challenges' },
      { time: '11:30 AM – 12:30 PM', activity: 'Open Fun Grid & Checkpoint 2', notes: 'Complete all 12 QR-verified Fun tasks (F01–F12) in any order' },
      { time: '12:30 – 01:00 PM', activity: 'Round 3: THE REVEAL & Awards', notes: 'Swap fragments inside the 4×4 matrix to claim Winner & Runner-Up' },
    ];

    return (
      <div className="min-h-screen bg-[#FFF4DF] text-[#17364C] flex flex-col">
        <header className="sticky top-0 z-30 bg-[#003A48]/95 backdrop-blur-md border-b border-[#D9AE39]/35">
          <div className="max-w-5xl mx-auto px-3 sm:px-4 py-2 min-h-14 flex items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="text-sm sm:text-base font-extrabold tracking-[0.08em] uppercase text-[#FFF4DF] truncate leading-tight">
                {brand.name}
              </div>
              <div className="text-[10px] sm:text-[11px] text-[#D9AE39] font-extrabold tracking-[0.12em] uppercase truncate">
                {brand.tagline}
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {Boolean(publicEvent?.policySummary?.showPublicLeaderboard) && (
                <Link
                  to="/leaderboard"
                  className="px-3 py-1.5 rounded-lg border border-[#FFF4DF]/25 bg-[#004B59] hover:bg-[#005969] text-[#FFF4DF] text-xs font-semibold inline-flex items-center gap-1.5 transition-colors"
                >
                  <BarChart3 className="w-3.5 h-3.5 text-[#D9AE39]" />
                  <span className="hidden sm:inline">Leaderboard</span>
                </Link>
              )}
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

        {eventError && (
          <div className="bg-[#FFF6DB] border-b border-[#D9AE39] px-4 py-2 text-xs text-[#8F6510] text-center">
            {eventError}
          </div>
        )}

        <section className="fh-teal-hero relative overflow-hidden text-[#FFF4DF]">
          <HeroSnowfall />
          <ReindeerSilhouette className="w-40 h-28 sm:w-64 sm:h-44 md:w-72 md:h-52 text-[#7AC0CE]/20 absolute bottom-20 sm:bottom-24 right-2 sm:right-8 pointer-events-none z-0" />
          <GoldStarAccent className="w-4 h-4 text-[#D9AE39]/45 absolute top-8 right-12 pointer-events-none z-0 hidden sm:block animate-fh-snow" />

          <div className="max-w-5xl mx-auto px-4 pt-7 pb-6 sm:pt-11 sm:pb-8 relative z-10 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <InstitutionalLogos variant="light" />
              <GoldRibbonBanner>{brand.tagline}</GoldRibbonBanner>
            </div>

            <div className="flex flex-col md:flex-row md:items-center justify-between gap-6 pt-1">
              <div className="space-y-3 max-w-2xl">
                <p className="text-[11px] sm:text-xs font-bold uppercase tracking-[0.16em] text-[#D9AE39]">
                  {brand.institution} &bull; {brand.department}
                </p>
                <h1 className="text-4xl sm:text-5xl md:text-6xl font-extrabold tracking-tight text-white leading-none">
                  {brand.name}
                </h1>
                <p className="text-sm sm:text-base font-extrabold tracking-[0.12em] uppercase text-[#D9AE39]">
                  {brand.subtitle}
                </p>
                <p className="text-sm sm:text-base font-medium text-[#FFF4DF]/90">{brand.supportingTagline}</p>

                <div className="flex flex-wrap items-center gap-3 pt-2">
                  <button
                    type="button"
                    onClick={() => {
                      setLoginError(null);
                      setShowLoginModal(true);
                    }}
                    className="w-full sm:w-auto px-7 py-3.5 rounded-xl bg-[#D9AE39] hover:bg-[#e5be4f] text-[#002D38] text-sm sm:text-base font-extrabold uppercase tracking-wider shadow-lg inline-flex items-center justify-center gap-2 cursor-pointer"
                  >
                    Enter Team Competition Portal
                  </button>
                  <StatusBadge value={publicEvent?.status || 'PREPARED'} />
                </div>
              </div>
              <PuzzleTileCluster className="hidden lg:grid animate-fh-float" />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-2">
              <div className="rounded-xl bg-[#002D38]/75 border border-[#FFF4DF]/15 px-3.5 py-2.5 flex items-center gap-2.5 text-xs">
                <Calendar className="w-4 h-4 text-[#D9AE39] shrink-0" />
                <div>
                  <div className="text-[10px] uppercase tracking-wider text-[#FFF4DF]/65 font-semibold">Date &amp; Time</div>
                  <div className="font-bold text-white">{brand.schedule}</div>
                </div>
              </div>
              <div className="rounded-xl bg-[#002D38]/75 border border-[#FFF4DF]/15 px-3.5 py-2.5 flex items-center gap-2.5 text-xs">
                <MapPin className="w-4 h-4 text-[#D9AE39] shrink-0" />
                <div>
                  <div className="text-[10px] uppercase tracking-wider text-[#FFF4DF]/65 font-semibold">Venue</div>
                  <div className="font-bold text-white">{brand.venue}</div>
                </div>
              </div>
              <div className="rounded-xl bg-[#002D38]/75 border border-[#FFF4DF]/15 px-3.5 py-2.5 flex items-center gap-2.5 text-xs">
                <Users className="w-4 h-4 text-[#D9AE39] shrink-0" />
                <div>
                  <div className="text-[10px] uppercase tracking-wider text-[#FFF4DF]/65 font-semibold">Hosted By</div>
                  <div className="font-bold text-white">{brand.host}</div>
                </div>
              </div>
            </div>
          </div>

          <WinterBoundaryScene />
        </section>

        <main className="max-w-5xl mx-auto px-4 py-7 sm:py-10 space-y-8 flex-1 w-full">
          <section className="space-y-4">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h2 className="text-lg sm:text-xl font-extrabold text-[#17364C] tracking-tight">How FULL HOUSE Works</h2>
                <p className="text-xs sm:text-sm text-[#4E6272]">{brand.supportingTagline}</p>
              </div>
              <div className="hidden sm:flex items-center gap-2.5 shrink-0">
                <SnowflakeIcon className="w-5 h-5 text-[#004B59]/45" />
                <TreeSilhouette className="w-7 h-9 text-[#2E6F5E]" />
                <GoldStarAccent className="w-4 h-4 text-[#D9AE39]" />
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div className="fh-cream-card p-5 space-y-2.5">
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

              <div className="fh-cream-card p-5 space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="px-2.5 py-0.5 rounded-full bg-[#004B59] text-[#FFF4DF] text-[11px] font-bold uppercase tracking-wider">
                    Round 2
                  </span>
                  <Grid className="w-5 h-5 text-[#D9AE39]" />
                </div>
                <h3 className="text-base font-extrabold text-[#17364C]">BINGO MAYHEM</h3>
                <p className="text-xs sm:text-sm text-[#4E6272] leading-relaxed">
                  Complete T01–T13 sequentially to reach Checkpoint 1, then complete all 12 QR-verified fun tasks through Checkpoint 2!
                </p>
              </div>

              <div className="fh-cream-card p-5 space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="px-2.5 py-0.5 rounded-full bg-[#004B59] text-[#FFF4DF] text-[11px] font-bold uppercase tracking-wider">
                    Round 3
                  </span>
                  <Puzzle className="w-5 h-5 text-[#D9AE39]" />
                </div>
                <h3 className="text-base font-extrabold text-[#17364C]">THE REVEAL</h3>
                <p className="text-xs sm:text-sm text-[#4E6272] leading-relaxed">
                  Swap tiles inside the 4×4 mixed matrix until the mystery poster is restored cleanly to claim Winner or Runner-Up!
                </p>
              </div>
            </div>
          </section>

          <CandyCaneStripe className="h-1 w-full opacity-75" />

          <section className="fh-card p-5 sm:p-6 bg-white space-y-3">
            <h2 className="text-base font-extrabold text-[#17364C]">Event Schedule — {brand.venue}</h2>
            <div className="divide-y divide-[#EFE7D6] text-xs sm:text-sm">
              {schedule.map((slot, i) => (
                <div key={i} className="py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-1">
                  <span className="font-mono font-bold text-[#004B59]">{slot.time}</span>
                  <span className="font-bold text-[#17364C]">{slot.activity}</span>
                  <span className="text-[#5A6E7E]">{slot.notes}</span>
                </div>
              ))}
            </div>
          </section>
        </main>

        <footer className="bg-[#003A48] text-[#FFF4DF]/80 border-t border-[#D9AE39]/35 py-5 px-4 text-center text-xs space-y-1">
          <div className="font-extrabold text-[#FFF4DF] tracking-wider">
            {brand.institution} &bull; {brand.department}
          </div>
          <div className="text-[#D9AE39] font-bold">
            Hosted by {brand.host} &bull; {brand.venue} &bull; {brand.schedule}
          </div>
        </footer>

        {showLoginModal && (
          <div className="fixed inset-0 z-50 bg-[#002D38]/70 backdrop-blur-[2px] flex items-center justify-center p-4">
            <div className="bg-white w-full max-w-md rounded-2xl border-2 border-[#D9AE39]/60 shadow-2xl p-5 sm:p-6 space-y-4 max-h-[90dvh] overflow-y-auto">
              <div className="flex items-start justify-between gap-3 border-b border-[#EFE7D6] pb-3">
                <div>
                  <span className="text-[10px] font-bold uppercase tracking-[0.14em] text-[#004B59]">
                    {brand.name} — {brand.venue}
                  </span>
                  <h2 className="text-lg font-extrabold text-[#17364C]">Participant Team Login</h2>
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
                <div className="rounded-xl bg-[#FEECEC] border border-[#B4232C]/35 p-3 text-xs font-semibold text-[#B4232C] flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{loginError}</span>
                </div>
              )}

              <form onSubmit={handleTeamLogin} className="space-y-4">
                <div className="space-y-1.5">
                  <label htmlFor="fh-leader-email" className="block text-xs font-bold text-[#17364C]">
                    Team Leader&apos;s Email
                  </label>
                  <input
                    id="fh-leader-email"
                    type="email"
                    required
                    autoComplete="email"
                    value={leaderEmail}
                    onChange={(e) => setLeaderEmail(e.target.value)}
                    placeholder="Enter your registered team leader's email"
                    className="w-full px-3.5 py-2.5 rounded-xl bg-[#FFFDF8] border border-[#D7C9AA] text-base sm:text-sm text-[#17364C] focus:border-[#004B59] focus:bg-white focus:outline-none"
                  />
                </div>

                <div className="space-y-1.5">
                  <label htmlFor="fh-team-password" className="block text-xs font-bold text-[#17364C]">
                    Event Access Code
                  </label>
                  <input
                    id="fh-team-password"
                    type="text"
                    autoComplete="off"
                    required
                    value={teamPassword}
                    onChange={(e) => setTeamPassword(e.target.value.toUpperCase())}
                    placeholder="Enter the event access code"
                    className="w-full px-3.5 py-2.5 rounded-xl bg-[#FFFDF8] border border-[#D7C9AA] font-mono text-base sm:text-sm tracking-widest uppercase text-[#17364C] focus:border-[#004B59] focus:bg-white focus:outline-none"
                  />
                  <p className="text-[11px] text-[#5A6E7E]">
                    All teams use the same event access code. Enter your registered team leader&apos;s email and the access code to enter the competition.
                  </p>
                </div>

                <button
                  type="submit"
                  disabled={loginBusy}
                  className="w-full py-3 rounded-xl bg-[#004B59] hover:bg-[#003A48] text-[#FFF4DF] text-sm font-extrabold uppercase tracking-wider cursor-pointer disabled:opacity-50 transition-colors"
                >
                  {loginBusy ? 'Signing In...' : 'ENTER COMPETITION PORTAL'}
                </button>
              </form>
            </div>
          </div>
        )}
      </div>
    );
  }

  // ==================== AUTHENTICATED PARTICIPANT WORKSPACE ====================
  const warnCount = team.warnings || 0;
  const maxWarns = publicEvent.policySummary?.maxTabWarnings ?? 3;
  const round2Unlocked = team.stage !== 'UNLOCK';
  const round3Unlocked = team.stage === 'REVEAL' || team.stage === 'FINISHED';

  return (
    <div className="min-h-screen bg-[#FFF4DF] text-[#17364C] flex flex-col">
      <header className="sticky top-0 z-30 bg-[#003A48] text-[#FFF4DF] border-b-2 border-[#D9AE39]">
        <div className="max-w-6xl mx-auto px-3 sm:px-4 py-2 min-h-14 flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0">
            <div className="text-xs sm:text-sm font-extrabold text-white truncate">{team.name}</div>
            <div className="text-[10px] font-mono text-[#D9AE39] truncate">
              {brand.name} &bull; {brand.venue}
            </div>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <div className="px-2.5 py-1 rounded-lg bg-[#002D38] border border-[#D9AE39]/40 font-mono text-xs font-extrabold text-[#FFF4DF] tabular-nums">
              {publicEvent.status === 'PREPARED' ? 'PREPARED' : formatDurationMs(liveElapsedMs)}
            </div>
            <ConnectivityBadge state={connState} />
            {Boolean(publicEvent?.policySummary?.showPublicLeaderboard) && (
              <Link
                to="/leaderboard"
                className="hidden sm:inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#004B59] hover:bg-[#005969] border border-[#FFF4DF]/20 text-xs font-semibold text-[#FFF4DF]"
              >
                <BarChart3 className="w-3.5 h-3.5 text-[#D9AE39]" /> Board
              </Link>
            )}
            <button
              type="button"
              onClick={() => void handleLogout()}
              title="Sign out"
              aria-label="Sign out"
              className="p-1.5 rounded-lg bg-[#004B59] hover:bg-[#005969] text-[#FFF4DF] cursor-pointer"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </div>
      </header>

      <main className="max-w-6xl mx-auto px-3 sm:px-4 py-4 sm:py-5 space-y-4 sm:space-y-5 flex-1 w-full">
        {/* Status & Stage Switcher */}
        <div className="fh-card p-3.5 sm:p-4 bg-white flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <StatusBadge value={publicEvent.status} />
            <StatusBadge value={team.stage} />
            <StatusBadge
              value={`WARNINGS: ${warnCount}/${maxWarns}`}
              tone={warnCount >= maxWarns ? 'error' : warnCount >= 1 ? 'warning' : 'success'}
            />
            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md bg-[#FFF6DB] border border-[#D9AE39]/45 text-xs font-bold text-[#8F6510] tabular-nums">
              <Award className="w-3.5 h-3.5" /> {team.score} pts
            </span>
          </div>

          <div className="flex items-center gap-1.5 bg-[#FFF9EE] p-1 rounded-xl border border-[#E8DCC0] self-start md:self-auto">
            <button
              type="button"
              disabled={publicEvent.status === 'PREPARED'}
              onClick={() => setViewTab('ROUND1')}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold ${
                publicEvent.status === 'PREPARED'
                  ? 'text-[#A0ACB6] cursor-not-allowed'
                  : viewTab === 'ROUND1'
                    ? 'bg-[#004B59] text-[#FFF4DF] cursor-pointer'
                    : 'text-[#4E6272] cursor-pointer'
              }`}
            >
              1. Unlock
            </button>
            <button
              type="button"
              disabled={publicEvent.status === 'PREPARED' || !round2Unlocked}
              onClick={() => setViewTab('ROUND2')}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold ${
                publicEvent.status === 'PREPARED' || !round2Unlocked
                  ? 'text-[#A0ACB6] cursor-not-allowed'
                  : viewTab === 'ROUND2'
                    ? 'bg-[#004B59] text-[#FFF4DF] cursor-pointer'
                    : 'text-[#4E6272] cursor-pointer'
              }`}
            >
              2. Bingo
            </button>
            <button
              type="button"
              disabled={publicEvent.status === 'PREPARED' || !round3Unlocked}
              onClick={() => setViewTab('ROUND3')}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold ${
                publicEvent.status === 'PREPARED' || !round3Unlocked
                  ? 'text-[#A0ACB6] cursor-not-allowed'
                  : viewTab === 'ROUND3'
                    ? 'bg-[#004B59] text-[#FFF4DF] cursor-pointer'
                    : 'text-[#4E6272] cursor-pointer'
              }`}
            >
              3. Reveal
            </button>
          </div>
        </div>

        {/* Full Event Waiting Lobby while run is PREPARED — never show Round 1 questions until organizer clicks Start */}
        {publicEvent.status === 'PREPARED' && team.stage !== 'ELIMINATED' && (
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
                  Your team is signed in and verified. Round 1 begins automatically when the organizer starts the event!
                </p>
              </div>

              <div className="rounded-2xl bg-[#003A48] text-[#FFF4DF] p-4 min-w-[235px] space-y-1.5 border border-[#D9AE39]/45">
                <div className="flex items-center justify-between gap-2 text-[11px]">
                  <span className="font-bold uppercase text-[#D9AE39]">Event Status</span>
                  <StatusBadge value="AWAITING START" tone="warning" />
                </div>
                <div className="font-mono text-base sm:text-lg font-extrabold text-white">
                  AWAITING ORGANIZER START
                </div>
                <div className="text-[11px] text-[#FFF4DF]/75">
                  Stay on this screen — Round 1 opens automatically when started
                </div>
              </div>
            </div>

            <div
              className={`rounded-2xl p-5 border-2 flex flex-col sm:flex-row sm:items-center justify-between gap-4 transition-colors ${
                team.ready ? 'bg-[#E8F5EF] border-[#2E6F5E]' : 'bg-[#FFF9EE] border-[#D9AE39]'
              }`}
            >
              <div className="space-y-1">
                <div className="text-xs font-extrabold uppercase tracking-wider text-[#17364C] flex items-center gap-2">
                  {team.ready ? (
                    <>
                      <CheckCircle2 className="w-4 h-4 text-[#2E6F5E]" />
                      <span className="text-[#1D5B4B]">READY FOR ROUND 1</span>
                    </>
                  ) : (
                    <span>Round 1 Readiness Check-In</span>
                  )}
                </div>
                <p className="text-xs sm:text-sm text-[#344B5E]">
                  {team.ready
                    ? `Confirmed for ${team.name}! Stay connected — Round 1 questions will unlock automatically when the administrator launches the event.`
                    : `When your team members are seated inside ${brand.venue} and ready, press the button below so organizers know you are set.`}
                </p>
              </div>
              <button
                type="button"
                disabled={readyBusy || connState === 'OFFLINE'}
                onClick={() => void handleToggleReady(!team.ready)}
                className={`px-6 py-3.5 rounded-xl text-xs sm:text-sm font-extrabold uppercase tracking-wider cursor-pointer shrink-0 disabled:opacity-50 ${
                  team.ready
                    ? 'bg-white border-2 border-[#2E6F5E] text-[#1D5B4B]'
                    : 'bg-[#004B59] hover:bg-[#003A48] text-[#FFF4DF] shadow-md'
                }`}
              >
                {readyBusy ? 'Updating...' : team.ready ? 'Not Ready Yet (Cancel)' : 'WE ARE READY!'}
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
              <div className="rounded-xl bg-[#FFFDF8] border border-[#E3DCCB] p-4 space-y-2">
                <div className="font-extrabold text-[#17364C] uppercase tracking-wider">Lobby Instructions</div>
                <ul className="space-y-1.5 text-[#344B5E]">
                  <li>&bull; Team: <strong className="text-[#004B59]">{team.name}</strong> ({team.id}) &bull; Riddle Set #{team.set}</li>
                  <li>&bull; Connection: <strong>{connState}</strong></li>
                  <li>&bull; Venue: <strong>{brand.venue}</strong></li>
                </ul>
              </div>
              <div className="rounded-xl bg-[#FFF6DB]/75 border border-[#D9AE39]/60 p-4 space-y-2">
                <div className="font-extrabold text-[#8F6510] uppercase tracking-wider flex items-center gap-1.5">
                  <ShieldAlert className="w-3.5 h-3.5" /> Anti-Cheating &amp; Penalty Policy
                </div>
                <ul className="space-y-1.5 text-[#344B5E]">
                  <li>
                    &bull; Leaving/switching tabs during live play: <strong>-{publicEvent.policySummary?.tabSwitchPenaltyPoints ?? 2} pts</strong> per switch
                  </li>
                  <li>
                    &bull; <strong>{maxWarns} Tab-Switch Warnings = Automatic Elimination</strong>
                  </li>
                  <li>&bull; Questions stay hidden until the organizer starts the competition</li>
                </ul>
              </div>
              <div className="rounded-xl bg-[#FFFDF8] border border-[#E3DCCB] p-4 space-y-2">
                <div className="font-extrabold text-[#17364C] uppercase tracking-wider">Schedule ({brand.schedule})</div>
                <ul className="space-y-1 text-[#344B5E]">
                  <li>&bull; <strong>Round 1:</strong> UNLOCK (5 Sequential Clues)</li>
                  <li>&bull; <strong>Round 2:</strong> BINGO MAYHEM + Checkpoints 1 &amp; 2</li>
                  <li>&bull; <strong>Round 3:</strong> 4×4 Poster Reveal &amp; Awards</li>
                </ul>
              </div>
            </div>
          </div>
        )}

        {/* Pause & Concluded Notices */}
        {publicEvent.status === 'PAUSED' && (
          <div className="rounded-xl bg-[#FFF6DB] border-2 border-[#D9AE39] p-4 flex items-center gap-2.5 text-xs sm:text-sm font-semibold text-[#8F6510]">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>The competition is temporarily paused by organizers. All submissions resume once restarted.</span>
          </div>
        )}

        {(publicEvent.status === 'COMPLETED' || team.stage === 'EXPIRED') && team.stage !== 'ELIMINATED' && team.stage !== 'FINISHED' && (
          <div className="fh-card bg-white border-2 border-[#004B59]/40 p-6 text-center space-y-3">
            <h2 className="text-xl font-extrabold text-[#17364C]">Competition Concluded</h2>
            <p className="text-sm text-[#4E6272]">
              The event timer has ended. Your confirmed score ({team.score} pts), completed tasks ({team.completed.length}/25), and collected fragments ({team.fragments.length}/16) are saved.
            </p>
            {Boolean(publicEvent?.policySummary?.showPublicLeaderboard) && (
              <Link
                to="/leaderboard"
                className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-[#004B59] text-[#FFF4DF] text-xs font-bold"
              >
                <BarChart3 className="w-3.5 h-3.5 text-[#D9AE39]" /> View Live Leaderboard
              </Link>
            )}
          </div>
        )}

        {/* Winner / Runner-up Notice */}
        {publicEvent.awards.length > 0 && (
          <div className="rounded-xl bg-[#004B59] border border-[#D9AE39] p-3.5 text-[#FFF4DF] flex flex-wrap items-center gap-3 text-xs sm:text-sm">
            <Trophy className="w-5 h-5 text-[#D9AE39] shrink-0" />
            <div className="flex flex-wrap gap-3">
              {publicEvent.awards.map((a) => (
                <span key={a.team}>
                  <strong className="text-[#D9AE39]">{a.rank === 1 ? '1ST WINNER:' : '2ND RUNNER-UP:'}</strong>{' '}
                  <strong className="text-white">{a.name}</strong>
                </span>
              ))}
            </div>
          </div>
        )}

        {/* Eliminated Preserved Screen */}
        {team.stage === 'ELIMINATED' && (
          <div
            data-testid="participant-eliminated-screen"
            className="rounded-2xl bg-[#FEECEC] border-2 border-[#B4232C]/50 p-5 sm:p-6 text-center space-y-4"
          >
            <ShieldAlert className="w-11 h-11 text-[#B4232C] mx-auto" />
            <h2 className="text-xl font-extrabold text-[#B4232C]">
              {team.eliminationReason?.includes('Checkpoint 2') || team.cp2Rank
                ? 'ROUND 2 COMPLETED — YOU WERE NOT SELECTED FOR THE NEXT ROUND.'
                : team.eliminationReason || 'Team Eliminated at Checkpoint'}
            </h2>
            {(team.cp2Rank || team.cp1Rank) && (
              <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-white border border-[#B4232C]/30 text-xs font-extrabold text-[#B4232C]">
                Finalized Rank: #{team.cp2Rank || team.cp1Rank}
              </div>
            )}
            <p className="text-sm text-[#4E6272] max-w-lg mx-auto">
              Your team cannot submit further tasks. All confirmed tasks, scores, warnings, and collected fragments from this run are preserved below.
            </p>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 max-w-xl mx-auto text-left">
              <div className="rounded-xl bg-white/90 border border-[#E8DCC0] p-3">
                <div className="text-[10px] font-bold uppercase text-[#5A6E7E]">Completed</div>
                <div className="font-mono text-base font-extrabold text-[#004B59]">{team.completed.length}/25</div>
              </div>
              <div className="rounded-xl bg-white/90 border border-[#E8DCC0] p-3">
                <div className="text-[10px] font-bold uppercase text-[#5A6E7E]">Score</div>
                <div className="font-mono text-base font-extrabold text-[#8F6510]">{team.score} pts</div>
              </div>
              <div className="rounded-xl bg-white/90 border border-[#E8DCC0] p-3">
                <div className="text-[10px] font-bold uppercase text-[#5A6E7E]">Fragments</div>
                <div className="font-mono text-base font-extrabold text-[#17364C]">{team.fragments.length}/16</div>
              </div>
              <div className="rounded-xl bg-white/90 border border-[#E8DCC0] p-3">
                <div className="text-[10px] font-bold uppercase text-[#5A6E7E]">Warnings</div>
                <div className="font-mono text-base font-extrabold text-[#B4232C]">{warnCount}/{maxWarns}</div>
              </div>
            </div>
            {Boolean(publicEvent?.policySummary?.showPublicLeaderboard) && (
              <Link
                to="/leaderboard"
                className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-[#004B59] text-[#FFF4DF] text-xs font-bold"
              >
                <BarChart3 className="w-3.5 h-3.5 text-[#D9AE39]" /> View Live Leaderboard
              </Link>
            )}
          </div>
        )}

        {/* Active Round Workspace — strictly gated until organizer starts the event */}
        {publicEvent.status !== 'PREPARED' &&
          team.stage !== 'ELIMINATED' &&
          team.stage !== 'EXPIRED' &&
          !(publicEvent.status === 'COMPLETED' && team.stage !== 'FINISHED') && (
          <>
            {viewTab === 'ROUND1' && (
              <ErrorBoundary sectionName="Round 1 Unlock" compact>
                <Round1Unlock team={team} event={publicEvent} />
              </ErrorBoundary>
            )}
            {viewTab === 'ROUND2' && round2Unlocked && (
              <ErrorBoundary sectionName="Round 2 Bingo" compact>
                <Round2Bingo team={team} event={publicEvent} nowTick={nowTick} />
              </ErrorBoundary>
            )}
            {viewTab === 'ROUND3' && round3Unlocked && (
              <ErrorBoundary sectionName="Round 3 Reveal" compact>
                <div className="mb-4 rounded-2xl border-2 border-[#2E6F5E] bg-[#E8F5EF] p-4 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="text-sm sm:text-base font-extrabold text-[#1D5B4B]">
                      CONGRATULATIONS! YOU HAVE QUALIFIED FOR ROUND 3!
                    </div>
                    <p className="text-xs text-[#24594B]">
                      Rearrange all 16 fragments inside the single 4×4 matrix and submit before the other finalists.
                    </p>
                  </div>
                  {team.cp2Rank && (
                    <span className="px-3 py-1 rounded-full bg-white border border-[#2E6F5E]/30 text-xs font-extrabold text-[#1D5B4B]">
                      CP2 Rank #{team.cp2Rank}
                    </span>
                  )}
                </div>
                <Round3Reveal team={team} event={publicEvent} />
              </ErrorBoundary>
            )}
          </>
        )}
      </main>

      {tabWarningModal && (
        <div className="fixed inset-0 z-50 bg-[#002D38]/75 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white w-full max-w-md rounded-2xl border-2 border-[#B4232C] p-6 space-y-4 shadow-2xl">
            <h3 className="text-lg font-extrabold text-[#B4232C]">
              {tabWarningModal.eliminated
                ? 'Maximum Tab-Switch Warnings Reached — Eliminated'
                : `Tab-Switch Warning ${tabWarningModal.warningNumber} of ${tabWarningModal.maxWarnings}`}
            </h3>
            <p className="text-sm text-[#4E6272]">
              Penalty applied: <strong>-{tabWarningModal.penaltyApplied} pts</strong>. Current score:{' '}
              <strong>{tabWarningModal.score} pts</strong>.
            </p>
            <button
              type="button"
              onClick={() => setTabWarningModal(null)}
              className="w-full py-2.5 rounded-xl bg-[#004B59] text-[#FFF4DF] text-xs font-extrabold uppercase cursor-pointer"
            >
              Acknowledge
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
