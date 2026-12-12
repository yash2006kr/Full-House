import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { onAuthStateChanged, signInWithEmailAndPassword, signOut } from 'firebase/auth';
import { collection, doc, onSnapshot, orderBy, query } from 'firebase/firestore';
import {
  Activity,
  AlertTriangle,
  BookOpen,
  Clock,
  Flag,
  LayoutDashboard,
  LogOut,
  MapPin,
  Menu,
  Pause,
  Play,
  Puzzle,
  QrCode,
  RotateCcw,
  Settings,
  Shield,
  Sliders,
  Square,
  Users,
  Wrench,
  X,
} from 'lucide-react';
import {
  callClaimInitialAdmin,
  callCommand,
  callInspectTeam,
  FunctionCallError,
  getFirebaseAuth,
  getFirestoreDb,
} from '../lib/firebase';
import { useFirestoreEvent } from '../lib/useFirestoreEvent';
import { computeRunElapsedMs, normalizeBrand, normalizeStanding } from '../lib/normalize';
import { formatDurationMs, formatLocalTime } from '../lib/time';
import { ConnectivityBadge } from '../components/ConnectivityBadge';
import { ErrorBoundary } from '../components/ui/ErrorBoundary';
import { StatusBadge } from '../components/ui/StatusBadge';
import { ConfirmDialog } from '../components/ui/ConfirmDialog';
import { useToast } from '../components/ui/ToastProvider';
import { LiveTeamMonitorPanel } from '../components/admin/LiveTeamMonitorPanel';
import {
  CheckpointsPanel,
  PolicyAndAuditPanel,
  PosterManagerPanel,
  RosterPanel,
  VolunteersAndScansPanel,
} from '../components/admin/FirebaseAdminPanels';
import {
  ActivityAndExportsPanel,
  OverviewControlsPanel,
  StationsAndStaffPanel,
  TasksAndRiddlesPanel,
  TeamRecoveryPanel,
} from '../components/admin/AdminExtendedPanels';
import type {
  BrandConfig,
  EventPolicyConfig,
  RosterTeamRow,
  ScanLogEntry,
  StaffProfile,
  StandingEntry,
  TeamWorkspace,
  WarningLogEntry,
} from '../types';

type AdminSection =
  | 'monitor'
  | 'overview'
  | 'roster'
  | 'recovery'
  | 'checkpoints'
  | 'tasks'
  | 'poster'
  | 'stations'
  | 'volunteers'
  | 'settings'
  | 'activity';

export function AdminPortal() {
  const { pushToast } = useToast();
  const { publicEvent, connState } = useFirestoreEvent();

  const [authUid, setAuthUid] = useState<string | null>(null);
  const [staff, setStaff] = useState<StaffProfile | null>(null);
  const [section, setSection] = useState<AdminSection>('monitor');
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false);

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  const [roster, setRoster] = useState<RosterTeamRow[]>([]);
  const [policy, setPolicy] = useState<EventPolicyConfig | null>(null);
  const [configBrand, setConfigBrand] = useState<BrandConfig | null>(null);
  const [posterVersion, setPosterVersion] = useState<string | null>(null);
  const [standings, setStandings] = useState<Map<string, StandingEntry>>(new Map());
  const [leases, setLeases] = useState<Map<string, { uid: string; until: number; lastSeen: number }>>(new Map());
  const [staffList, setStaffList] = useState<StaffProfile[]>([]);
  const [scans, setScans] = useState<ScanLogEntry[]>([]);
  const [warnings, setWarnings] = useState<WarningLogEntry[]>([]);
  const [auditLogs, setAuditLogs] = useState<Array<{ id: string; action: string; uid: string; at: number }>>([]);
  const [nowTick, setNowTick] = useState(() => Date.now());
  const [resetConfirmOpen, setResetConfirmOpen] = useState(false);
  const [endConfirmOpen, setEndConfirmOpen] = useState(false);
  const [busyAction, setBusyAction] = useState(false);
  const [recoveryTeamId, setRecoveryTeamId] = useState<string | null>(null);
  const [profileModalTeam, setProfileModalTeam] = useState<TeamWorkspace | null>(null);
  const [profileLoading, setProfileLoading] = useState(false);
  const [profileReason, setProfileReason] = useState('');
  const [profileWarningsTo, setProfileWarningsTo] = useState(0);
  const [profileBusy, setProfileBusy] = useState(false);

  useEffect(() => {
    const id = window.setInterval(() => setNowTick(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    const auth = getFirebaseAuth();
    if (!auth) return;
    return onAuthStateChanged(auth, (user) => {
      setAuthUid(user && !user.isAnonymous ? user.uid : null);
      if (!user || user.isAnonymous) setStaff(null);
    });
  }, []);

  // Verify admin staff profile
  useEffect(() => {
    if (!authUid) {
      setStaff(null);
      return;
    }
    const db = getFirestoreDb();
    if (!db) return;
    return onSnapshot(
      doc(db, 'staff', authUid),
      (snap) => {
        if (!snap.exists()) {
          setStaff(null);
          return;
        }
        const d = snap.data() as Omit<StaffProfile, 'uid'>;
        if (d.role !== 'admin') {
          setStaff(null);
          setAuthError('Administrator role required.');
          return;
        }
        setAuthError(null);
        setStaff({ uid: authUid, ...d });
      },
      (err) => setAuthError(err.message)
    );
  }, [authUid]);

  // Listen to global config, roster, staff directory
  useEffect(() => {
    if (!staff) return;
    const db = getFirestoreDb();
    if (!db) return;

    const u1 = onSnapshot(doc(db, 'private', 'roster'), (s) => {
      setRoster(Array.isArray(s.data()?.teams) ? (s.data()?.teams as RosterTeamRow[]) : []);
    });
    const u2 = onSnapshot(doc(db, 'private', 'config'), (s) => {
      const d = s.data();
      if (d?.policy) setPolicy(d.policy as EventPolicyConfig);
      if (d?.brand) setConfigBrand(normalizeBrand(d.brand));
      setPosterVersion((d?.posterVersion as string | null) ?? null);
    });
    const u3 = onSnapshot(collection(db, 'staff'), (s) => {
      setStaffList(s.docs.map((d) => ({ uid: d.id, ...(d.data() as Omit<StaffProfile, 'uid'>) })));
    });
    return () => { u1(); u2(); u3(); };
  }, [staff?.uid]);

  // Listen to active run collections
  useEffect(() => {
    if (!staff || !publicEvent?.runId) {
      setStandings(new Map());
      setLeases(new Map());
      setScans([]);
      setWarnings([]);
      setAuditLogs([]);
      return;
    }
    const db = getFirestoreDb();
    if (!db) return;
    const runId = publicEvent.runId;

    const u1 = onSnapshot(collection(db, 'runs', runId, 'standings'), (s) => {
      const m = new Map<string, StandingEntry>();
      s.docs.forEach((d) => {
        const parsed = normalizeStanding(d.data());
        if (parsed) m.set(d.id, parsed);
      });
      setStandings(m);
    });
    const u2 = onSnapshot(collection(db, 'runs', runId, 'leases'), (s) => {
      const m = new Map<string, { uid: string; until: number; lastSeen: number }>();
      s.docs.forEach((d) => m.set(d.id, d.data() as { uid: string; until: number; lastSeen: number }));
      setLeases(m);
    });
    const u3 = onSnapshot(query(collection(db, 'runs', runId, 'scans'), orderBy('at', 'desc')), (s) => {
      setScans(s.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<ScanLogEntry, 'id'>) })));
    });
    const u4 = onSnapshot(query(collection(db, 'runs', runId, 'audit'), orderBy('at', 'desc')), (s) => {
      setAuditLogs(s.docs.map((d) => ({ id: d.id, ...(d.data() as { action: string; uid: string; at: number }) })));
    });
    const u5 = onSnapshot(query(collection(db, 'runs', runId, 'warnings'), orderBy('at', 'desc')), (s) => {
      setWarnings(s.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<WarningLogEntry, 'id'>) })));
    });
    return () => { u1(); u2(); u3(); u4(); u5(); };
  }, [staff?.uid, publicEvent?.runId]);

  async function handleLogin(e: React.FormEvent) {
    e.preventDefault();
    setAuthError(null);
    const auth = getFirebaseAuth();
    if (!auth) {
      setAuthError('Firebase is not configured.');
      return;
    }
    setAuthBusy(true);
    try {
      await signInWithEmailAndPassword(auth, email.trim(), password);
      setPassword('');
      pushToast('success', 'Signed in as Administrator');
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Sign in failed');
    } finally {
      setAuthBusy(false);
    }
  }

  async function handleClaimFirstAdmin() {
    setAuthBusy(true);
    try {
      await callClaimInitialAdmin();
      pushToast('success', 'Admin role claimed and default configuration initialized!');
    } catch (err) {
      pushToast('error', err instanceof FunctionCallError ? err.message : 'Unable to claim admin role');
    } finally {
      setAuthBusy(false);
    }
  }

  async function handlePrepareNewRun() {
    setBusyAction(true);
    try {
      const res = await callCommand<{ runId: string }>({
        action: 'prepare',
        confirm: true,
        runId: publicEvent?.runId ?? null,
      });
      setResetConfirmOpen(false);
      pushToast('success', `Prepared fresh competition run (${res.runId.slice(0, 8)}). All teams reset cleanly.`);
    } catch (err) {
      pushToast('error', err instanceof FunctionCallError ? err.message : 'Prepare new run failed');
    } finally {
      setBusyAction(false);
    }
  }

  async function runEventAction(action: 'start' | 'pause' | 'resume' | 'end' | 'rebalanceSets') {
    if (!publicEvent?.runId) return;
    setBusyAction(true);
    try {
      await callCommand({ action, runId: publicEvent.runId });
      pushToast('success', `Event ${action} executed.`);
    } catch (err) {
      pushToast('error', err instanceof FunctionCallError ? err.message : `Failed to ${action}`);
    } finally {
      setBusyAction(false);
    }
  }

  async function openTeamProfileModal(teamId: string) {
    if (!publicEvent?.runId) {
      setRecoveryTeamId(teamId);
      setSection('recovery');
      return;
    }
    setProfileLoading(true);
    setProfileReason('');
    setProfileWarningsTo(0);
    try {
      const ws = await callInspectTeam(publicEvent.runId, teamId);
      setProfileModalTeam(ws);
    } catch (err) {
      pushToast('error', err instanceof FunctionCallError ? err.message : 'Unable to load team profile');
    } finally {
      setProfileLoading(false);
    }
  }

  function exportStandingsCsv() {
    const header = ['ID', 'Name', 'Set', 'Stage', 'Tasks', 'Fragments', 'Score', 'Warnings', 'CP1_ms', 'CP2_ms', 'Place'];
    const lines = [
      header.join(','),
      ...roster.map((r) => {
        const s = standings.get(r.id);
        return [
          r.id,
          `"${r.name.replace(/"/g, '""')}"`,
          r.set,
          s?.stage || 'UNLOCK',
          s?.count ?? 0,
          s?.fragmentsCount ?? 0,
          s?.score ?? 0,
          s?.warnings ?? 0,
          s?.cp1Elapsed ?? '',
          s?.cp2Elapsed ?? '',
          s?.place ?? '',
        ].join(',');
      }),
    ].join('\n');
    const blob = new Blob([lines], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `fullhouse-standings-${publicEvent?.shortCode || 'run'}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  const elapsedMs = useMemo(() => computeRunElapsedMs(publicEvent, nowTick), [publicEvent, nowTick]);

  const navItems: Array<{ id: AdminSection; label: string; icon: React.ReactNode }> = [
    { id: 'monitor', label: 'Live Team Monitor', icon: <LayoutDashboard className="w-4 h-4 shrink-0" /> },
    { id: 'overview', label: 'Overview & Controls', icon: <Sliders className="w-4 h-4 shrink-0" /> },
    { id: 'roster', label: 'Teams & Export', icon: <Users className="w-4 h-4 shrink-0" /> },
    { id: 'recovery', label: 'Team Recovery', icon: <Wrench className="w-4 h-4 shrink-0" /> },
    { id: 'checkpoints', label: 'Checkpoints (1 & 2)', icon: <Flag className="w-4 h-4 shrink-0" /> },
    { id: 'tasks', label: 'Tasks & Riddle Sets', icon: <BookOpen className="w-4 h-4 shrink-0" /> },
    { id: 'poster', label: 'Poster & Fragments', icon: <Puzzle className="w-4 h-4 shrink-0" /> },
    { id: 'stations', label: 'Stations & Staff', icon: <MapPin className="w-4 h-4 shrink-0" /> },
    { id: 'volunteers', label: 'Volunteers & QR Scans', icon: <QrCode className="w-4 h-4 shrink-0" /> },
    { id: 'settings', label: 'Settings & Scoring', icon: <Settings className="w-4 h-4 shrink-0" /> },
    { id: 'activity', label: 'Activity & Exports', icon: <Activity className="w-4 h-4 shrink-0" /> },
  ];

  if (!authUid || !staff) {
    return (
      <div className="min-h-screen bg-[#003A48] flex items-center justify-center p-4">
        <div className="bg-white w-full max-w-md rounded-2xl border-2 border-[#D9AE39]/60 shadow-2xl p-6 sm:p-8 space-y-5">
          <div className="text-center space-y-2">
            <div className="w-12 h-12 rounded-2xl bg-[#004B59] text-[#D9AE39] flex items-center justify-center mx-auto">
              <Shield className="w-6 h-6" />
            </div>
            <div className="text-[11px] font-bold uppercase tracking-[0.16em] text-[#8F6510]">
              FULL HOUSE — Seminar Hall A-001
            </div>
            <h1 className="text-xl font-extrabold text-[#17364C]">Administrator Control Center</h1>
          </div>

          {authError && (
            <div className="rounded-xl bg-[#FEECEC] border border-[#B4232C]/35 p-3 text-xs font-semibold text-[#B4232C] flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{authError}</span>
            </div>
          )}

          <form onSubmit={handleLogin} className="space-y-4">
            <div>
              <label className="block text-xs font-bold text-[#17364C] mb-1">Admin Email</label>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="admin@fullhouse.local"
                className="w-full px-3.5 py-2.5 rounded-xl bg-[#FFFDF8] border border-[#D7C9AA] text-sm text-[#17364C]"
              />
            </div>
            <div>
              <label className="block text-xs font-bold text-[#17364C] mb-1">Password</label>
              <input
                type="password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-xl bg-[#FFFDF8] border border-[#D7C9AA] text-sm text-[#17364C]"
              />
            </div>
            <button
              type="submit"
              disabled={authBusy}
              className="w-full py-3 rounded-xl bg-[#004B59] hover:bg-[#003A48] text-[#FFF4DF] text-sm font-extrabold uppercase tracking-wider cursor-pointer disabled:opacity-50"
            >
              {authBusy ? 'Signing In...' : 'Open Admin Dashboard'}
            </button>
          </form>

          {authUid && !staff && (
            <button
              type="button"
              disabled={authBusy}
              onClick={() => void handleClaimFirstAdmin()}
              className="w-full py-2.5 rounded-xl bg-[#FFF6DB] border border-[#D9AE39] text-[#8F6510] text-xs font-bold cursor-pointer"
            >
              Claim First Admin Account (Initial Setup Only)
            </button>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#FFF4DF] text-[#17364C] flex">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex flex-col bg-[#003A48] text-[#FFF4DF] border-r-2 border-[#D9AE39]/40 w-64 sticky top-0 h-screen justify-between">
        <div className="p-4 space-y-5 overflow-y-auto">
          <div>
            <div className="text-xs font-extrabold uppercase tracking-[0.14em] text-[#D9AE39]">FULL HOUSE Ops</div>
            <div className="text-xs text-[#FFF4DF]/80 truncate mt-0.5">{staff.displayName || staff.email}</div>
          </div>
          <nav className="space-y-1">
            {navItems.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setSection(item.id)}
                className={`w-full flex items-center gap-2.5 px-3 py-2.5 rounded-lg text-xs font-semibold cursor-pointer transition-colors ${
                  section === item.id ? 'bg-[#D9AE39] text-[#002D38] font-extrabold' : 'text-[#FFF4DF]/85 hover:bg-[#004B59]'
                }`}
              >
                {item.icon}
                <span>{item.label}</span>
              </button>
            ))}
          </nav>
        </div>

        <div className="p-4 border-t border-[#FFF4DF]/15 space-y-2.5">
          <div className="flex justify-between text-xs px-1">
            <Link to="/leaderboard" className="text-[#D9AE39] font-semibold hover:underline">Leaderboard</Link>
            <Link to="/" className="text-[#FFF4DF]/75 hover:text-white">Portal</Link>
          </div>
          <button
            type="button"
            onClick={() => {
              const auth = getFirebaseAuth();
              if (auth) void signOut(auth);
            }}
            className="w-full py-2 rounded-lg border border-[#FFF4DF]/20 text-xs font-semibold text-[#FFF4DF] hover:bg-[#B4232C] inline-flex items-center justify-center gap-1.5 cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" /> Sign Out
          </button>
        </div>
      </aside>

      {/* Mobile Drawer */}
      {mobileDrawerOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="fixed inset-0 bg-[#002D38]/60" onClick={() => setMobileDrawerOpen(false)} />
          <div className="relative z-10 w-64 max-w-[80vw] bg-[#003A48] text-[#FFF4DF] h-full border-r-2 border-[#D9AE39]/50 p-4 flex flex-col justify-between overflow-y-auto">
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <div className="text-xs font-extrabold text-[#D9AE39]">FULL HOUSE Ops</div>
                <button type="button" onClick={() => setMobileDrawerOpen(false)} aria-label="Close menu">
                  <X className="w-5 h-5" />
                </button>
              </div>
              <nav className="space-y-1">
                {navItems.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setSection(item.id);
                      setMobileDrawerOpen(false);
                    }}
                    className={`w-full flex items-center gap-2.5 px-3 py-2.5 rounded-lg text-xs font-semibold cursor-pointer ${
                      section === item.id ? 'bg-[#D9AE39] text-[#002D38] font-extrabold' : 'text-[#FFF4DF]/85'
                    }`}
                  >
                    {item.icon}
                    <span>{item.label}</span>
                  </button>
                ))}
              </nav>
            </div>
          </div>
        </div>
      )}

      {/* Main Content */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="sticky top-0 z-30 bg-white/95 backdrop-blur border-b-2 border-[#D9AE39]/35 px-3 sm:px-6 min-h-14 py-2 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={() => setMobileDrawerOpen(true)}
              className="lg:hidden p-2 rounded-lg border border-[#D7C9AA] text-[#004B59] cursor-pointer"
              aria-label="Open menu"
            >
              <Menu className="w-4 h-4" />
            </button>
            <h1 className="text-sm sm:text-base font-extrabold text-[#17364C] truncate">
              {navItems.find((i) => i.id === section)?.label}
            </h1>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <StatusBadge
              value={publicEvent?.startedAt ? publicEvent.status : 'EVENT NOT STARTED'}
              tone={!publicEvent?.startedAt ? 'warning' : undefined}
            />
            {publicEvent?.startedAt ? (
              <span className="hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#FFF9EE] border border-[#D9AE39]/45 text-xs font-bold text-[#004B59] tabular-nums">
                <Clock className="w-3.5 h-3.5 text-[#D9AE39]" />
                {formatDurationMs(elapsedMs)}
              </span>
            ) : (
              <span className="hidden sm:inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#FFF6DB] border border-[#D9AE39]/55 text-[11px] font-extrabold uppercase tracking-wider text-[#8F6510]">
                <Clock className="w-3.5 h-3.5" /> EVENT NOT STARTED
              </span>
            )}
            {publicEvent?.status === 'RUNNING' && (
              <button
                type="button"
                disabled={busyAction}
                onClick={() => void runEventAction('pause')}
                className="hidden sm:inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#FFF6DB] border border-[#D9AE39]/45 text-[#8F6510] text-xs font-bold cursor-pointer disabled:opacity-45"
              >
                <Pause className="w-3.5 h-3.5" /> Pause
              </button>
            )}
            {publicEvent?.status === 'PAUSED' && (
              <button
                type="button"
                disabled={busyAction}
                onClick={() => void runEventAction('resume')}
                className="hidden sm:inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#E8F5EF] border border-[#2E6F5E]/35 text-[#1D5B4B] text-xs font-bold cursor-pointer disabled:opacity-45"
              >
                <Play className="w-3.5 h-3.5" /> Resume
              </button>
            )}
            {publicEvent?.runId && !['COMPLETED', 'ARCHIVED'].includes(publicEvent.status) && (
              <button
                type="button"
                disabled={busyAction}
                onClick={() => setEndConfirmOpen(true)}
                className="hidden sm:inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-white border border-[#D94B55]/40 text-[#D94B55] hover:bg-[#FEF2F2] text-xs font-bold cursor-pointer disabled:opacity-45"
              >
                <Square className="w-3.5 h-3.5" /> End Event
              </button>
            )}
            <ConnectivityBadge state={connState} />
          </div>
        </header>

        <main className="p-3 sm:p-6 space-y-5 max-w-7xl w-full mx-auto">
          {/* Separated Prepare New Run vs Start/Pause/Resume/End Control Strip */}
          <div className="saas-card p-4 flex flex-col md:flex-row md:items-center justify-between gap-3 bg-white">
            <div className="text-xs">
              <div className="font-bold text-[#17364C]">
                Active Run: <span className="font-mono text-[#004B59]">{publicEvent?.runId ? publicEvent.shortCode : 'None Prepared'}</span>
                {publicEvent?.runId && <span className="text-[#5A6E7E]"> ({publicEvent.runId.slice(0, 8)}...)</span>}
              </div>
              <div className="text-[#5A6E7E]">
                Poster Version: <strong className="font-mono">{posterVersion ? posterVersion.slice(0, 8) : 'Not Generated/Selected'}</strong>
              </div>
            </div>

            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={busyAction || roster.length === 0}
                onClick={() => setResetConfirmOpen(true)}
                className="px-3.5 py-2 rounded-lg bg-[#FFF6DB] hover:bg-[#ffe9aa] border border-[#D9AE39] text-[#8F6510] text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-45"
              >
                <RotateCcw className="w-3.5 h-3.5" /> Prepare New Event / Reset All Teams
              </button>

              {publicEvent?.status === 'PREPARED' && (
                <button
                  type="button"
                  disabled={busyAction || !publicEvent?.posterVersion}
                  onClick={() => void runEventAction('start')}
                  className="px-4 py-2 rounded-lg bg-[#004B59] hover:bg-[#003A48] text-[#FFF4DF] text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-45"
                >
                  <Play className="w-3.5 h-3.5 text-[#D9AE39]" /> Start Event / Round 1
                </button>
              )}

              {publicEvent?.status === 'PAUSED' ? (
                <button
                  type="button"
                  disabled={busyAction}
                  onClick={() => void runEventAction('resume')}
                  className="px-3.5 py-2 rounded-lg bg-[#E8F5EF] border border-[#2E6F5E] text-[#1D5B4B] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Play className="w-3.5 h-3.5" /> Resume Event
                </button>
              ) : (
                <button
                  type="button"
                  disabled={busyAction || publicEvent?.status !== 'RUNNING'}
                  title={publicEvent?.status === 'RUNNING' ? 'Pause event timer' : 'Start event first to pause'}
                  onClick={() => void runEventAction('pause')}
                  className="px-3.5 py-2 rounded-lg bg-[#FFF6DB] border border-[#D9AE39] text-[#8F6510] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-45"
                >
                  <Pause className="w-3.5 h-3.5" /> Pause Event
                </button>
              )}

              {publicEvent?.runId && !['COMPLETED', 'ARCHIVED'].includes(publicEvent.status) && (
                <button
                  type="button"
                  disabled={busyAction}
                  onClick={() => setEndConfirmOpen(true)}
                  className="px-3.5 py-2 rounded-lg bg-white border border-[#D94B55]/45 text-[#B4232C] hover:bg-[#FEECEC] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-45"
                >
                  <Square className="w-3.5 h-3.5" /> End Event
                </button>
              )}
            </div>
          </div>

          <ErrorBoundary sectionName="Admin Section">
            {section === 'monitor' && (
              <LiveTeamMonitorPanel
                runId={publicEvent?.runId ?? null}
                eventStatus={publicEvent?.status ?? null}
                roster={roster}
                standings={standings}
                leases={leases}
                nowMs={nowTick}
                onInspectTeam={(tid) => void openTeamProfileModal(tid)}
                onStartRound1={() => void runEventAction('start')}
                onRebalanceSets={() => void runEventAction('rebalanceSets')}
              />
            )}
            {section === 'overview' && (
              <OverviewControlsPanel
                publicEvent={publicEvent}
                roster={roster}
                standings={standings}
                leases={leases}
                staffList={staffList}
                policy={policy}
                auditLogs={auditLogs}
                scans={scans}
                warnings={warnings}
                posterVersion={posterVersion || publicEvent?.posterVersion || null}
                nowTick={nowTick}
                busyAction={busyAction}
                onPrepareClick={() => setResetConfirmOpen(true)}
                onStart={() => void runEventAction('start')}
                onPause={() => void runEventAction('pause')}
                onResume={() => void runEventAction('resume')}
                onEnd={() => void runEventAction('end')}
                onRebalanceSets={() => void runEventAction('rebalanceSets')}
                onOpenCheckpoints={() => setSection('checkpoints')}
                onInspectTeam={(tid) => void openTeamProfileModal(tid)}
                onSync={() => pushToast('success', 'Firestore realtime listeners are synchronized.')}
              />
            )}
            {section === 'roster' && <RosterPanel roster={roster} />}
            {section === 'recovery' && (
              <TeamRecoveryPanel
                runId={publicEvent?.runId ?? null}
                roster={roster}
                standings={standings}
                leases={leases}
                initialTeamId={recoveryTeamId}
              />
            )}
            {section === 'checkpoints' && <CheckpointsPanel event={publicEvent} standings={standings} />}
            {section === 'tasks' && <TasksAndRiddlesPanel roster={roster} />}
            {section === 'poster' && <PosterManagerPanel activeVersion={posterVersion || publicEvent?.posterVersion} />}
            {section === 'stations' && (
              <StationsAndStaffPanel
                runId={publicEvent?.runId ?? null}
                staffList={staffList}
                roster={roster}
                standings={standings}
              />
            )}
            {section === 'volunteers' && (
              <VolunteersAndScansPanel
                runId={publicEvent?.runId ?? null}
                staffList={staffList}
                scans={scans}
              />
            )}
            {section === 'settings' && (
              <PolicyAndAuditPanel
                policy={policy}
                brand={configBrand}
                auditLogs={auditLogs}
                onExportCsv={exportStandingsCsv}
              />
            )}
            {section === 'activity' && (
              <ActivityAndExportsPanel
                publicEvent={publicEvent}
                roster={roster}
                standings={standings}
                scans={scans}
                auditLogs={auditLogs}
              />
            )}
          </ErrorBoundary>
        </main>
      </div>

      <ConfirmDialog
        open={resetConfirmOpen}
        title="Prepare New Event & Reset All Teams"
        description="This archives the active run, issues a new runId, invalidates all previous team sessions and QR tokens, and resets every team to Round 1 with 0 progress. Registered teams remain untouched."
        confirmLabel="Confirm Reset & Prepare Run"
        requireTextMatch="RESET"
        requireTextPlaceholder="Type RESET to confirm"
        variant="danger"
        onCancel={() => setResetConfirmOpen(false)}
        onConfirm={handlePrepareNewRun}
      />

      <ConfirmDialog
        open={endConfirmOpen}
        title="End Competition?"
        description="Stops the competition clock and marks unfinished teams as expired. Completed scores, ranks, and awards are preserved."
        confirmLabel="End Event"
        variant="danger"
        onCancel={() => setEndConfirmOpen(false)}
        onConfirm={async () => {
          setEndConfirmOpen(false);
          await runEventAction('end');
        }}
      />

      {/* Team Profile & Disciplinary History Modal */}
      {(profileModalTeam || profileLoading) && (
        <div className="fixed inset-0 z-50 bg-[#172033]/50 backdrop-blur-[2px] flex items-end sm:items-center justify-center p-0 sm:p-4">
          <div className="bg-white w-full sm:max-w-2xl rounded-t-2xl sm:rounded-xl border border-[#E5E9F0] p-6 space-y-5 max-h-[90vh] overflow-y-auto relative shadow-2xl">
            <button
              type="button"
              onClick={() => setProfileModalTeam(null)}
              className="absolute top-4 right-4 p-1.5 text-[#687386] hover:text-[#172033] cursor-pointer"
              aria-label="Close team profile"
            >
              <X className="w-5 h-5" />
            </button>

            {profileLoading || !profileModalTeam ? (
              <div className="py-10 text-center text-xs text-[#5A6E7E]">Loading team profile &amp; disciplinary audit...</div>
            ) : (
              <>
                <div>
                  <div className="font-mono text-xs text-[#004B59] font-bold">
                    {profileModalTeam.id} &bull; Riddle Set #{profileModalTeam.set}
                  </div>
                  <h3 className="text-xl font-bold text-[#172033]">{profileModalTeam.name}</h3>
                  <div className="flex flex-wrap items-center gap-2 mt-1">
                    <StatusBadge value={profileModalTeam.stage} />
                    <span className="text-xs font-bold text-[#8F6510]">{profileModalTeam.score} pts</span>
                    <span className="text-xs text-[#5A6E7E]">Retries: {profileModalTeam.retries}</span>
                  </div>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                  <div className="p-3 rounded-lg bg-[#FFFDF8] border border-[#E3DCCB]">
                    <div className="text-[#5A6E7E]">Tasks Done</div>
                    <div className="text-lg font-bold tabular-nums">{profileModalTeam.completed.length}/25</div>
                  </div>
                  <div className="p-3 rounded-lg bg-[#FFFDF8] border border-[#E3DCCB]">
                    <div className="text-[#5A6E7E]">Fragments</div>
                    <div className="text-lg font-bold tabular-nums">{profileModalTeam.fragments.length}/16</div>
                  </div>
                  <div className="p-3 rounded-lg bg-[#FFFDF8] border border-[#E3DCCB]">
                    <div className="text-[#5A6E7E]">CP1 / CP2 Rank</div>
                    <div className="text-lg font-bold tabular-nums">
                      #{profileModalTeam.cp1Rank ?? '—'} / #{profileModalTeam.cp2Rank ?? '—'}
                    </div>
                  </div>
                  <div className="p-3 rounded-lg bg-[#FFFDF8] border border-[#E3DCCB]">
                    <div className="text-[#5A6E7E]">Tab Warnings</div>
                    <div className="text-lg font-bold tabular-nums text-[#B4232C]">
                      {profileModalTeam.warnings}/{policy?.maxTabWarnings ?? 3}
                    </div>
                  </div>
                </div>

                {profileModalTeam.eliminationReason && (
                  <div className="rounded-lg bg-[#FEECEC] border border-[#B4232C]/30 p-3 text-xs text-[#B4232C] font-semibold">
                    Elimination Reason: {profileModalTeam.eliminationReason}
                  </div>
                )}

                {(profileModalTeam.stage === 'ELIMINATED' || profileModalTeam.warnings > 0) && (
                  <div className="rounded-xl bg-[#FFF6DB] border border-[#D9AE39]/60 p-3.5 space-y-2.5 text-xs">
                    <div className="font-bold text-[#8F6510]">
                      {profileModalTeam.stage === 'ELIMINATED'
                        ? 'Reinstate Eliminated Team & Reset Warnings'
                        : 'Reset Tab-Switch Warnings'}
                    </div>
                    <div className="flex flex-col sm:flex-row gap-2">
                      <select
                        value={profileWarningsTo}
                        onChange={(e) => setProfileWarningsTo(Number(e.target.value))}
                        className="px-2.5 py-1.5 rounded-lg bg-white border border-[#D7C9AA]"
                      >
                        <option value={0}>Reset warnings to 0/{policy?.maxTabWarnings ?? 3}</option>
                        <option value={1}>Reset warnings to 1/{policy?.maxTabWarnings ?? 3}</option>
                        <option value={2}>Reset warnings to 2/{policy?.maxTabWarnings ?? 3}</option>
                      </select>
                      <input
                        type="text"
                        value={profileReason}
                        onChange={(e) => setProfileReason(e.target.value)}
                        placeholder="Mandatory audit reason..."
                        className="flex-1 px-3 py-1.5 rounded-lg bg-white border border-[#D7C9AA]"
                      />
                      <button
                        type="button"
                        disabled={profileBusy || !profileReason.trim()}
                        onClick={async () => {
                          if (!publicEvent?.runId) return;
                          setProfileBusy(true);
                          try {
                            await callCommand({
                              action: 'adjustWarnings',
                              runId: publicEvent.runId,
                              team: profileModalTeam.id,
                              warnings: profileWarningsTo,
                              reason: profileReason.trim(),
                            });
                            if (profileModalTeam.stage === 'ELIMINATED') {
                              await callCommand({
                                action: 'reinstate',
                                runId: publicEvent.runId,
                                team: profileModalTeam.id,
                                reason: profileReason.trim(),
                              }).catch(() => {});
                            }
                            pushToast('success', 'Team warnings / reinstatement updated.');
                            await openTeamProfileModal(profileModalTeam.id);
                          } catch (err) {
                            pushToast('error', err instanceof FunctionCallError ? err.message : 'Recovery failed');
                          } finally {
                            setProfileBusy(false);
                          }
                        }}
                        className="px-3.5 py-1.5 rounded-lg bg-[#004B59] text-[#FFF4DF] font-bold cursor-pointer disabled:opacity-45"
                      >
                        {profileModalTeam.stage === 'ELIMINATED' ? 'Reinstate & Save' : 'Reset Warnings'}
                      </button>
                    </div>
                  </div>
                )}

                <div className="space-y-2">
                  <div className="text-xs font-semibold text-[#172033]">
                    Team Audit Trail ({profileModalTeam.teamAudit?.length || 0})
                  </div>
                  <div className="space-y-1.5 max-h-48 overflow-y-auto text-xs">
                    {!profileModalTeam.teamAudit || profileModalTeam.teamAudit.length === 0 ? (
                      <div className="p-3 rounded-lg bg-[#FFFDF8] border border-[#E3DCCB] text-[#5A6E7E]">
                        No team audit entries yet.
                      </div>
                    ) : (
                      profileModalTeam.teamAudit.map((a) => (
                        <div key={a.id} className="p-2.5 rounded-lg bg-[#FFFDF8] border border-[#E3DCCB] flex justify-between gap-2">
                          <span>
                            <strong className="font-mono text-[#004B59]">{a.action}</strong>{' '}
                            <span className="text-[#4E6272]">{a.reason || (a.task ? `Task ${a.task}` : '')}</span>
                          </span>
                          <span className="text-[#5A6E7E] shrink-0 tabular-nums">
                            {formatLocalTime(new Date(a.at).toISOString())}
                          </span>
                        </div>
                      ))
                    )}
                  </div>
                </div>

                <div className="flex justify-end gap-2 pt-2 border-t border-[#EFE7D6]">
                  <button
                    type="button"
                    onClick={() => {
                      setRecoveryTeamId(profileModalTeam.id);
                      setProfileModalTeam(null);
                      setSection('recovery');
                    }}
                    className="px-4 py-2 rounded-lg bg-[#004B59] text-[#FFF4DF] text-xs font-bold cursor-pointer"
                  >
                    Open Full Team Recovery (Levels 1–5)
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
