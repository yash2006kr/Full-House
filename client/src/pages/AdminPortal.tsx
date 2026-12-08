import { useCallback, useEffect, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ClipboardCheck,
  Clock,
  FileSpreadsheet,
  Flag,
  LayoutDashboard,
  LogOut,
  MapPin,
  Menu,
  Pause,
  Play,
  Puzzle,
  QrCode,
  RefreshCw,
  Settings,
  Shield,
  Square,
  Trash2,
  Trophy,
  Users,
  Wrench,
  X,
} from 'lucide-react';
import {
  apiRequest,
  ApiError,
  clearEntitySessionToken,
  getStoredToken,
  setEntitySessionToken,
} from '../lib/api';
import {
  computeAuthoritativeClock,
  formatDurationMs,
  formatIstTime,
  formatLocalDateTime,
  formatLocalTime,
} from '../lib/time';
import { useRealtime } from '../lib/useRealtime';
import { ConnectivityBadge } from '../components/ConnectivityBadge';
import { ErrorBoundary } from '../components/ui/ErrorBoundary';
import { StatusBadge } from '../components/ui/StatusBadge';
import { ConfirmDialog } from '../components/ui/ConfirmDialog';
import { SkeletonCard } from '../components/ui/Skeleton';
import { useToast } from '../components/ui/ToastProvider';
import { recordDiagnostic } from '../lib/diagnostics';
import type { EventViolationsSnapshot, LiveTeamMonitorPayload } from '../types';
import { VolunteerManagerPanel } from '../components/admin/VolunteerManagerPanel';
import { TeamImportWizard } from '../components/admin/TeamImportWizard';
import { LiveTeamMonitorPanel } from '../components/admin/LiveTeamMonitorPanel';
import { AdminRecoveryPanel } from '../components/admin/AdminRecoveryPanel';
import { TeamAccessCodeCard } from '../components/admin/TeamAccessCodeCard';
import { ViolationsPanel } from '../components/admin/ViolationsPanel';
import {
  ActivityAndExportsPanel,
  CheckpointPanel,
  FragmentsPanel,
  SettingsAndScoringPanel,
  StationsPanel,
  TasksPanel,
} from '../components/admin/AdminContentPanels';

interface StaffProfile {
  id: string;
  username: string;
  displayName: string;
  role: 'SUPER_ADMIN' | 'EVENT_ADMIN' | 'STATION_VOLUNTEER';
  assignedStationId: string | null;
}

type AdminSection =
  | 'monitor'
  | 'overview'
  | 'teams'
  | 'recovery'
  | 'checkpoint'
  | 'tasks'
  | 'fragments'
  | 'stations'
  | 'volunteer'
  | 'settings'
  | 'logs';

export function AdminPortal() {
  const { pushToast } = useToast();
  const navigate = useNavigate();
  const location = useLocation();
  const [staffToken, setStaffToken] = useState<string | null>(() => getStoredToken('staff'));
  const [staff, setStaff] = useState<StaffProfile | null>(null);
  const [section, setSection] = useState<AdminSection>('monitor');
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false);

  // Single-field Administrator Access Code
  const [adminAccessCode, setAdminAccessCode] = useState('');
  const [authError, setAuthError] = useState<string | null>(null);
  const [authBusy, setAuthBusy] = useState(false);

  // Overview, Monitor, Violations & Teams
  const [overview, setOverview] = useState<any>(null);
  const [violations, setViolations] = useState<EventViolationsSnapshot | null>(null);
  const [monitor, setMonitor] = useState<LiveTeamMonitorPayload | null>(null);
  const [teams, setTeams] = useState<any[]>([]);
  const [teamSearch, setTeamSearch] = useState('');
  const [teamStateFilter, setTeamStateFilter] = useState('ALL');
  const [selectedTeamIds, setSelectedTeamIds] = useState<string[]>([]);
  const [generatingTestTeams, setGeneratingTestTeams] = useState(false);
  const [deleteModalTeams, setDeleteModalTeams] = useState<any[] | null>(null);
  const [deleteOverrideHistory, setDeleteOverrideHistory] = useState(false);
  const [deleteReason, setDeleteReason] = useState('');
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [selectedProfile, setSelectedProfile] = useState<any>(null);
  const [serverOffsetMs, setServerOffsetMs] = useState(0);
  const [, setClockTick] = useState(0);

  // Team creation & disciplinary reinstatement
  const [newTeamName, setNewTeamName] = useState('');
  const [newLeaderEmail, setNewLeaderEmail] = useState('');
  const [newMembers, setNewMembers] = useState('');
  const [generatedCreds, setGeneratedCreds] = useState<Array<{ teamCode: string; name: string; leaderEmail?: string | null; unlockSetNumber?: number }>>([]);
  const [reinstateReason, setReinstateReason] = useState('');
  const [reinstateWarningsTo, setReinstateWarningsTo] = useState(2);
  const [reinstateBusy, setReinstateBusy] = useState(false);

  // Confirmation Dialog state
  const [confirmState, setConfirmState] = useState<{
    title: string;
    description: string;
    confirmLabel: string;
    variant: 'primary' | 'danger' | 'warning';
    requireMatch?: string;
    onConfirm: () => Promise<void>;
  } | null>(null);

  const checkSession = useCallback(async () => {
    const tok = getStoredToken('staff');
    if (!tok) return;
    try {
      const me = await apiRequest<{ kind: string; staff?: StaffProfile }>('/api/auth/me', { authKind: 'staff' });
      if (me.kind === 'staff' && me.staff) {
        setStaff(me.staff);
      } else {
        clearEntitySessionToken('staff');
        setStaffToken(null);
      }
    } catch {
      clearEntitySessionToken('staff');
      setStaffToken(null);
    }
  }, []);

  const forceSignOutStaleStaff = useCallback(() => {
    clearEntitySessionToken('staff');
    setStaffToken(null);
    setStaff(null);
    setOverview(null);
    setMonitor(null);
    setTeams([]);
    navigate('/admin', { replace: true });
  }, [navigate]);

  useEffect(() => {
    const onInvalid = (evt: Event) => {
      const detail = (evt as CustomEvent<{ kind?: string }>).detail;
      if (detail?.kind === 'staff') {
        forceSignOutStaleStaff();
      }
    };
    window.addEventListener('fh-auth-invalid', onInvalid);
    return () => window.removeEventListener('fh-auth-invalid', onInvalid);
  }, [forceSignOutStaleStaff]);

  const loadAdminData = useCallback(async () => {
    if (!staff || staff.role === 'STATION_VOLUNTEER') return;
    try {
      const [ov, tm, mon] = await Promise.all([
        apiRequest<any>('/api/admin/overview', { authKind: 'staff' }),
        apiRequest<{ teams: any[] }>('/api/admin/teams', { authKind: 'staff' }),
        apiRequest<LiveTeamMonitorPayload>('/api/admin/monitor', { authKind: 'staff' }),
      ]);
      setOverview(ov);
      setViolations(ov.violations || null);
      setTeams(tm.teams);
      setSelectedTeamIds((prev) => {
        const validSet = new Set(tm.teams.map((t: any) => t.id));
        return prev.filter((id) => validSet.has(id));
      });
      setMonitor(mon);
      if (ov?.serverTime) {
        setServerOffsetMs(Date.now() - new Date(ov.serverTime).getTime());
      }
    } catch (err) {
      if (err instanceof ApiError && (err.status === 401 || err.status === 403)) {
        forceSignOutStaleStaff();
      }
    }
  }, [staff, forceSignOutStaleStaff]);

  useEffect(() => {
    const id = setInterval(() => setClockTick((t) => t + 1), 1000);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    void checkSession();
  }, [checkSession]);

  useEffect(() => {
    if (staff && staff.role !== 'STATION_VOLUNTEER') {
      if (location.pathname === '/admin') {
        navigate('/admin/dashboard', { replace: true });
      }
      void loadAdminData();
    }
  }, [staff, loadAdminData, location.pathname, navigate]);

  const connState = useRealtime(
    staffToken,
    useCallback(
      (type, payload) => {
        if (type === 'admin:violation' && payload) {
          const v = payload as { teamName?: string; warningNumber?: number; eliminated?: boolean; penaltyApplied?: number };
          if (v.teamName && v.warningNumber) {
            pushToast(
              v.eliminated ? 'error' : v.warningNumber >= 2 ? 'error' : 'info',
              v.eliminated
                ? `${v.teamName} hit Warning ${v.warningNumber}/3 and was AUTOMATICALLY ELIMINATED (-${v.penaltyApplied || 0} pts).`
                : `${v.teamName}: Tab-Switch Warning ${v.warningNumber}/3 (-${v.penaltyApplied || 0} pts).`
            );
          }
          void loadAdminData();
          return;
        }

        if (type === 'admin:monitor' && payload) {
          setMonitor(payload as LiveTeamMonitorPayload);
          return;
        }
        if (
          type === 'admin:activity' ||
          type === 'admin:presence' ||
          type === 'admin:readiness' ||
          type === 'leaderboard:update' ||
          type === 'event:status' ||
          type === 'winner:declared'
        ) {
          void loadAdminData();
        }
      },
      [loadAdminData, pushToast]
    ),
    loadAdminData
  );

  async function handleAdminLogin(e: React.FormEvent) {
    e.preventDefault();
    setAuthBusy(true);
    setAuthError(null);
    try {
      const res = await apiRequest<{ token: string; staff: StaffProfile }>('/api/auth/admin', {
        method: 'POST',
        body: { accessCode: adminAccessCode.trim() },
      });
      setEntitySessionToken('staff', res.staff.id, res.token);
      setStaffToken(res.token);
      setStaff(res.staff);
      setAdminAccessCode('');
      pushToast('success', `Signed in as ${res.staff.displayName}`);
      navigate('/admin/dashboard', { replace: true });
    } catch (err) {
      setAuthError(err instanceof ApiError ? err.message : 'Invalid Administrator Access Code.');
    } finally {
      setAuthBusy(false);
    }
  }

  function handleLogout() {
    clearEntitySessionToken('staff');
    setStaffToken(null);
    setStaff(null);
    setOverview(null);
    navigate('/admin', { replace: true });
  }

  async function runEventAction(action: 'start' | 'pause' | 'resume' | 'end' | 'reset', body: Record<string, unknown> = {}) {
    try {
      await apiRequest(`/api/admin/event/${action}`, { method: 'POST', authKind: 'staff', body });
      pushToast('success', `Event ${action} completed.`);
      await loadAdminData();
    } catch (err) {
      if (err instanceof ApiError && err.code === 'READINESS_FAILED') {
        setConfirmState({
          title: 'Setup Validation Incomplete',
          description: `${err.message} Launch the event anyway with an administrative override?`,
          confirmLabel: 'Launch Anyway',
          variant: 'warning',
          onConfirm: async () => {
            setConfirmState(null);
            await runEventAction('start', { forceOverride: true });
          },
        });
        return;
      }
      pushToast('error', err instanceof ApiError ? err.message : `Failed to ${action} event.`);
    }
  }

  async function createSingleTeam(e: React.FormEvent) {
    e.preventDefault();
    if (!newTeamName.trim() || !newLeaderEmail.trim()) {
      pushToast('error', 'Team Name and Team Leader Email are required.');
      return;
    }
    try {
      const res = await apiRequest<{ team: { teamCode: string; name: string; leaderEmail?: string; unlockSetNumber?: number } }>('/api/admin/teams', {
        method: 'POST',
        authKind: 'staff',
        body: {
          name: newTeamName.trim(),
          leaderEmail: newLeaderEmail.trim().toLowerCase(),
          members: newMembers.split(',').map((s) => s.trim()).filter(Boolean),
        },
      });
      setGeneratedCreds([res.team]);
      setNewTeamName('');
      setNewLeaderEmail('');
      setNewMembers('');
      pushToast('success', `Team ${res.team.name} registered (Set ${res.team.unlockSetNumber || 1}).`);
      await loadAdminData();
    } catch (err) {
      pushToast('error', err instanceof ApiError ? err.message : 'Failed to create team');
    }
  }

  async function handleGenerate30TestTeams() {
    setGeneratingTestTeams(true);
    try {
      const res = await apiRequest<{
        ok: boolean;
        createdCount: number;
        teams: Array<{ id: string; teamCode: string; name: string; leaderEmail: string; unlockSetNumber: number }>;
      }>('/api/admin/teams/generate-test-teams', {
        method: 'POST',
        authKind: 'staff',
      });
      setGeneratedCreds(res.teams);
      pushToast('success', `Generated ${res.createdCount} test teams inside the active FULL HOUSE roster!`);
      await loadAdminData();
    } catch (err) {
      pushToast('error', err instanceof ApiError ? err.message : 'Failed to generate test teams');
    } finally {
      setGeneratingTestTeams(false);
    }
  }

  function toggleTeamSelection(teamId: string) {
    setSelectedTeamIds((prev) =>
      prev.includes(teamId) ? prev.filter((id) => id !== teamId) : [...prev, teamId]
    );
  }

  function openDeleteConfirmation(targetTeams: any[]) {
    if (targetTeams.length === 0) return;
    setDeleteModalTeams(targetTeams);
    setDeleteOverrideHistory(false);
    setDeleteReason('');
  }

  async function executeBulkDelete() {
    if (!deleteModalTeams || deleteModalTeams.length === 0) return;
    const ids = deleteModalTeams.map((t) => t.id);
    const hasHistory = deleteModalTeams.some((t) => t.hasHistory || t.state !== 'REGISTERED');
    setDeleteBusy(true);
    try {
      const res = await apiRequest<{ ok: boolean; deletedCount: number }>('/api/admin/teams/bulk-delete', {
        method: 'POST',
        authKind: 'staff',
        body: {
          teamIds: ids,
          forceDeleteWithHistory: hasHistory ? deleteOverrideHistory : false,
          reason: deleteReason.trim() || `Deleted ${ids.length} team(s) via Teams & Export`,
        },
      });
      setSelectedTeamIds((prev) => prev.filter((id) => !ids.includes(id)));
      setDeleteModalTeams(null);
      pushToast('success', `Deleted ${res.deletedCount} team(s) cleanly.`);
      await loadAdminData();
    } catch (err) {
      pushToast('error', err instanceof ApiError ? err.message : 'Failed to delete selected teams');
    } finally {
      setDeleteBusy(false);
    }
  }

  async function confirmOfficialWinner(teamId?: string) {
    try {
      await apiRequest('/api/admin/event/confirm-winner', {
        method: 'POST',
        authKind: 'staff',
        body: { teamId, reason: 'Confirmed verbally & digitally by event host' },
      });
      pushToast('success', 'Official FULL HOUSE Winner confirmed!');
      await loadAdminData();
    } catch (err) {
      pushToast('error', err instanceof ApiError ? err.message : 'Unable to confirm winner');
    }
  }

  async function openTeamProfile(teamId: string) {
    try {
      const res = await apiRequest<any>(`/api/admin/teams/${teamId}`, { authKind: 'staff' });
      setSelectedProfile({
        ...res,
        sessions: Array.isArray(res?.sessions) ? res.sessions : [],
        activity: Array.isArray(res?.activity) ? res.activity : [],
      });
      setReinstateReason('');
      setReinstateWarningsTo(2);
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : 'Unable to open team profile.';
      pushToast('error', msg);
      recordDiagnostic({
        category: 'ADMIN_ACTION',
        action: `OpenTeamProfile:${teamId}`,
        message: msg,
        error: err,
      });
    }
  }

  async function handleReinstateTeam(teamId: string) {
    if (!reinstateReason.trim()) {
      pushToast('error', 'Audit reason is required to reinstate an eliminated team.');
      return;
    }
    setReinstateBusy(true);
    try {
      await apiRequest(`/api/admin/recovery/${teamId}/reinstate-tab-elimination`, {
        method: 'POST',
        authKind: 'staff',
        body: {
          resetWarningsTo: reinstateWarningsTo,
          reason: reinstateReason.trim(),
        },
      });
      pushToast('success', 'Team reinstated and audit log recorded.');
      setReinstateReason('');
      await Promise.all([loadAdminData(), openTeamProfile(teamId)]);
    } catch (err) {
      pushToast('error', err instanceof ApiError ? err.message : 'Unable to reinstate team.');
    } finally {
      setReinstateBusy(false);
    }
  }

  // LOGIN SCREEN (Single-Field Administrator Access Code)
  if (!staff) {
    return (
      <div className="min-h-screen bg-[#003A48] flex items-center justify-center p-4">
        <div className="bg-white max-w-md w-full rounded-2xl border-2 border-[#D9AE39] shadow-2xl p-6 sm:p-8 space-y-6">
          <div className="text-center space-y-1.5">
            <div className="w-12 h-12 rounded-2xl bg-[#004B59] text-[#D9AE39] flex items-center justify-center mx-auto shadow">
              <Shield className="w-6 h-6" />
            </div>
            <div className="text-[11px] font-extrabold uppercase tracking-[0.16em] text-[#8F6510]">
              FULL HOUSE — Christmas Fest 2026
            </div>
            <h1 className="text-xl font-extrabold text-[#17364C]">Administrator Access</h1>
            <p className="text-xs text-[#5A6E7E]">
              Enter your Administrator Access Code to open the operations control center.
            </p>
          </div>

          {authError && (
            <div className="rounded-xl bg-[#FEECEC] border border-[#B4232C]/30 p-3 text-xs font-semibold text-[#B4232C] flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{authError}</span>
            </div>
          )}

          <form onSubmit={handleAdminLogin} className="space-y-4">
            <div className="space-y-1.5">
              <label htmlFor="fh-admin-code" className="text-xs font-bold text-[#17364C] block">
                Administrator Access Code
              </label>
              <input
                id="fh-admin-code"
                type="password"
                autoComplete="off"
                required
                value={adminAccessCode}
                onChange={(e) => setAdminAccessCode(e.target.value)}
                placeholder="Enter Administrator Access Code"
                className="w-full px-4 py-3 rounded-xl bg-[#FFFDF8] border border-[#D7C9AA] font-mono text-sm font-semibold text-[#17364C] focus:bg-white focus:border-[#004B59] focus:outline-none"
              />
            </div>

            <button
              type="submit"
              disabled={authBusy}
              className="w-full py-3 rounded-xl bg-[#004B59] hover:bg-[#003A48] text-[#FFF4DF] text-sm font-extrabold uppercase tracking-wider cursor-pointer disabled:opacity-50 transition-colors"
            >
              {authBusy ? 'Verifying...' : 'Open Admin Dashboard'}
            </button>
          </form>
        </div>
      </div>
    );
  }

  if (staff.role === 'STATION_VOLUNTEER') {
    return (
      <div className="min-h-screen bg-[#FFF4DF] flex items-center justify-center p-4">
        <div className="saas-card p-6 max-w-md w-full text-center space-y-3">
          <QrCode className="w-10 h-10 text-[#004B59] mx-auto" />
          <h2 className="text-lg font-bold text-[#17364C]">Volunteer Account Signed In</h2>
          <p className="text-xs text-[#5A6E7E]">
            Volunteers verify challenges exclusively inside the QR Scanner route.
          </p>
          <div className="flex justify-center gap-2">
            <Link to="/volunteer/scanner" className="px-4 py-2 rounded-lg bg-[#004B59] text-[#FFF4DF] text-xs font-bold">
              Go to Volunteer Scanner
            </Link>
            <button onClick={handleLogout} className="px-4 py-2 rounded-lg border border-[#D7C9AA] text-xs font-semibold cursor-pointer">
              Sign Out
            </button>
          </div>
        </div>
      </div>
    );
  }

  const navItems: Array<{ id: AdminSection; label: string; icon: React.ReactNode }> = [
    { id: 'monitor', label: 'Live Team Monitor', icon: <Activity className="w-4 h-4 shrink-0" /> },
    { id: 'overview', label: 'Overview & Controls', icon: <LayoutDashboard className="w-4 h-4 shrink-0" /> },
    { id: 'teams', label: 'Teams & Export', icon: <Users className="w-4 h-4 shrink-0" /> },
    { id: 'recovery', label: 'Team Recovery', icon: <Wrench className="w-4 h-4 shrink-0" /> },
    { id: 'checkpoint', label: 'Checkpoints (1 & 2)', icon: <Flag className="w-4 h-4 shrink-0" /> },
    { id: 'tasks', label: 'Tasks & Riddle Sets', icon: <ClipboardCheck className="w-4 h-4 shrink-0" /> },
    { id: 'fragments', label: 'Poster & Fragments', icon: <Puzzle className="w-4 h-4 shrink-0" /> },
    { id: 'stations', label: 'Stations & Staff', icon: <MapPin className="w-4 h-4 shrink-0" /> },
    { id: 'volunteer', label: 'Volunteers & QR Scans', icon: <QrCode className="w-4 h-4 shrink-0" /> },
    { id: 'settings', label: 'Settings & Scoring', icon: <Settings className="w-4 h-4 shrink-0" /> },
    { id: 'logs', label: 'Activity & Exports', icon: <FileSpreadsheet className="w-4 h-4 shrink-0" /> },
  ];

  const activeNavLabel = navItems.find((n) => n.id === section)?.label || 'Live Team Monitor';
  const authClock = overview
    ? computeAuthoritativeClock({
        status: overview.event.status,
        startedAt: overview.event.startedAt,
        pausedAt: overview.event.pausedAt,
        totalPausedMs: overview.event.totalPausedMs,
        totalDurationMinutes: overview.event.totalDurationMinutes,
        elapsedMsFallback: overview.event.elapsedMs,
        remainingMsFallback: overview.event.remainingMs,
        serverOffsetMs,
      })
    : { hasStarted: false, elapsedMs: 0, remainingMs: 0 };

  const filteredTeams = teams.filter((t) => {
    const matchesSearch =
      t.name.toLowerCase().includes(teamSearch.toLowerCase()) ||
      t.teamCode.toLowerCase().includes(teamSearch.toLowerCase());
    const matchesState = teamStateFilter === 'ALL' || t.state === teamStateFilter;
    return matchesSearch && matchesState;
  });

  const stateDistEntries = overview ? Object.entries(overview.stateDistribution || {}) : [];

  return (
    <div className="min-h-screen bg-[#FFF4DF] flex">
      {/* Desktop Collapsible Sidebar — FULL HOUSE Deep Teal & Gold */}
      <aside
        className={`hidden lg:flex flex-col justify-between bg-[#003A48] text-[#FFF4DF] border-r-2 border-[#D9AE39]/40 transition-all duration-200 shrink-0 ${
          sidebarCollapsed ? 'w-16' : 'w-64'
        }`}
      >
        <div className="p-3 space-y-5">
          <div className="flex items-center justify-between px-1.5 pt-1">
            {!sidebarCollapsed && (
              <div className="min-w-0">
                <div className="text-[11px] font-extrabold uppercase tracking-[0.14em] text-[#D9AE39]">
                  FULL HOUSE Ops
                </div>
                <div className="text-xs font-bold text-white truncate">{staff.displayName}</div>
              </div>
            )}
            <button
              onClick={() => setSidebarCollapsed((c) => !c)}
              className="p-1.5 rounded-lg text-[#FFF4DF]/80 hover:bg-[#004B59] cursor-pointer"
              aria-label="Toggle sidebar"
            >
              {sidebarCollapsed ? <ChevronRight className="w-4 h-4" /> : <ChevronLeft className="w-4 h-4" />}
            </button>
          </div>

          <nav className="space-y-1">
            {navItems.map((item) => (
              <button
                key={item.id}
                onClick={() => setSection(item.id)}
                title={item.label}
                className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                  section === item.id
                    ? 'bg-[#D9AE39] text-[#002D38] font-extrabold shadow-xs'
                    : 'text-[#FFF4DF]/80 hover:bg-[#004B59] hover:text-white'
                }`}
              >
                {item.icon}
                {!sidebarCollapsed && <span className="truncate">{item.label}</span>}
              </button>
            ))}
          </nav>
        </div>

        <div className="p-3 border-t border-[#FFF4DF]/15 space-y-2">
          {!sidebarCollapsed && (
            <div className="flex justify-between text-xs px-1">
              <Link to="/leaderboard" className="text-[#D9AE39] font-semibold hover:underline">Leaderboard</Link>
              <Link to="/" className="text-[#FFF4DF]/75 hover:text-white">Participant</Link>
            </div>
          )}
          <button
            onClick={handleLogout}
            className="w-full py-2 px-2.5 rounded-lg border border-[#FFF4DF]/20 text-xs font-semibold text-[#FFF4DF] hover:bg-[#B4232C] hover:border-[#B4232C] cursor-pointer inline-flex items-center justify-center gap-1.5 transition-colors"
          >
            <LogOut className="w-3.5 h-3.5" />
            {!sidebarCollapsed && <span>Sign Out</span>}
          </button>
        </div>
      </aside>

      {/* Mobile Slide-Over Drawer */}
      {mobileDrawerOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="fixed inset-0 bg-[#002D38]/60" onClick={() => setMobileDrawerOpen(false)} />
          <div className="relative z-10 w-64 max-w-[80vw] bg-[#003A48] text-[#FFF4DF] h-full border-r-2 border-[#D9AE39]/50 p-4 flex flex-col justify-between overflow-y-auto">
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <div className="text-xs font-extrabold text-[#D9AE39]">FULL HOUSE Ops</div>
                  <div className="text-xs font-bold text-white">{staff.displayName}</div>
                </div>
                <button onClick={() => setMobileDrawerOpen(false)} className="p-1.5 text-[#FFF4DF]" aria-label="Close navigation">
                  <X className="w-5 h-5" />
                </button>
              </div>
              <nav className="space-y-1">
                {navItems.map((item) => (
                  <button
                    key={item.id}
                    onClick={() => {
                      setSection(item.id);
                      setMobileDrawerOpen(false);
                    }}
                    className={`w-full flex items-center gap-2.5 px-3 py-2.5 rounded-lg text-xs font-semibold cursor-pointer ${
                      section === item.id ? 'bg-[#D9AE39] text-[#002D38] font-extrabold' : 'text-[#FFF4DF]/85 hover:bg-[#004B59]'
                    }`}
                  >
                    {item.icon}
                    <span>{item.label}</span>
                  </button>
                ))}
              </nav>
            </div>
            <div className="pt-4 border-t border-[#FFF4DF]/15 space-y-2">
              <div className="flex justify-between text-xs">
                <Link to="/leaderboard" className="text-[#D9AE39] font-semibold">Leaderboard</Link>
                <Link to="/" className="text-[#FFF4DF]/75">Participant</Link>
              </div>
              <button
                onClick={handleLogout}
                className="w-full py-2 rounded-lg border border-[#FFF4DF]/20 text-xs font-semibold text-[#FFF4DF]"
              >
                Sign Out
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Clean Top Navigation */}
        <header className="sticky top-0 z-30 bg-white/95 backdrop-blur border-b-2 border-[#D9AE39]/35 px-3 sm:px-6 min-h-14 py-1.5 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              onClick={() => setMobileDrawerOpen(true)}
              className="lg:hidden p-2 rounded-lg border border-[#D7C9AA] text-[#004B59] cursor-pointer"
              aria-label="Open menu"
            >
              <Menu className="w-4 h-4" />
            </button>
            <h1 className="text-sm sm:text-base font-extrabold text-[#17364C] truncate">{activeNavLabel}</h1>
          </div>

          <div className="flex items-center gap-2 shrink-0 flex-wrap justify-end">
            {overview && (
              <>
                <StatusBadge
                  value={authClock.hasStarted ? overview.event.status : 'EVENT NOT STARTED'}
                  tone={!authClock.hasStarted ? 'warning' : undefined}
                />
                {authClock.hasStarted ? (
                  <span
                    data-testid="admin-authoritative-clock"
                    className="hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#FFF9EE] border border-[#D9AE39]/45 text-xs font-bold text-[#004B59] tabular-nums"
                  >
                    <Clock className="w-3.5 h-3.5 text-[#D9AE39]" />
                    Elapsed {formatDurationMs(authClock.elapsedMs)} • Left {formatDurationMs(authClock.remainingMs)}
                  </span>
                ) : (
                  <span
                    data-testid="admin-not-started-clock"
                    className="hidden sm:inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#FFF6DB] border border-[#D9AE39]/55 text-[11px] font-extrabold uppercase tracking-wider text-[#8F6510]"
                  >
                    <Clock className="w-3.5 h-3.5" /> EVENT NOT STARTED
                  </span>
                )}
                {overview.event.status === 'RUNNING' && (
                  <button
                    onClick={() => void runEventAction('pause')}
                    className="hidden sm:inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#FFF6DB] border border-[#D9AE39]/45 text-[#8F6510] text-xs font-bold cursor-pointer"
                  >
                    <Pause className="w-3.5 h-3.5" /> Pause
                  </button>
                )}
                {overview.event.status === 'PAUSED' && (
                  <button
                    onClick={() => void runEventAction('resume')}
                    className="hidden sm:inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#E8F5EF] border border-[#2E6F5E]/35 text-[#1D5B4B] text-xs font-bold cursor-pointer"
                  >
                    <Play className="w-3.5 h-3.5" /> Resume
                  </button>
                )}
              </>
            )}
            <ConnectivityBadge state={connState} />
          </div>
        </header>

        <main className="p-3 sm:p-6 space-y-6 max-w-7xl w-full mx-auto">
          {section === 'monitor' && (
            <ErrorBoundary sectionName="Live Team Monitor" compact onResetSection={() => void loadAdminData()}>
              <LiveTeamMonitorPanel
                monitor={monitor}
                onRefresh={loadAdminData}
                onStartEvent={async () => runEventAction('start')}
                onInspectTeam={openTeamProfile}
              />
            </ErrorBoundary>
          )}
          {/* OVERVIEW */}
          {section === 'overview' &&
            (!overview ? (
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <SkeletonCard rows={3} />
                <SkeletonCard rows={3} />
                <SkeletonCard rows={3} />
              </div>
            ) : (
              <div className="space-y-6">
                {/* Prominent Common 4-Digit Team Access Code */}
                <TeamAccessCodeCard
                  eventStatus={overview.event.status}
                  onUpdated={loadAdminData}
                />

                {/* Event Control Bar */}
                <div className="saas-card p-5 flex flex-col xl:flex-row xl:items-center justify-between gap-4">
                  <div className="space-y-1">
                    <div className="text-xs font-medium text-[#687386]">Live Event Control &amp; Authoritative Clock</div>
                    <h2 className="text-lg font-bold text-[#172033]">{overview.event.name}</h2>
                    {!authClock.hasStarted ? (
                      <div className="inline-flex items-center gap-2 text-xs font-extrabold text-[#8F6510] bg-[#FFF6DB] px-2.5 py-1 rounded-lg border border-[#D9AE39]/45">
                        EVENT NOT STARTED — Competition timer starts only when the organizer clicks Start Event.
                      </div>
                    ) : (
                      <div className="flex flex-wrap items-center gap-3 text-xs text-[#17364C] tabular-nums">
                        <span>
                          Started: <strong>{formatIstTime(overview.event.startedAt)}</strong>
                        </span>
                        <span>
                          Elapsed: <strong className="font-mono text-[#004B59]">{formatDurationMs(authClock.elapsedMs)}</strong>
                        </span>
                        <span>
                          Remaining: <strong className="font-mono text-[#004B59]">{formatDurationMs(authClock.remainingMs)}</strong>
                        </span>
                        {overview.event.checkpointRemainingMs !== null && (
                          <span className="text-[#687386]">
                            CP1 Cutoff: {formatDurationMs(overview.event.checkpointRemainingMs)}
                          </span>
                        )}
                      </div>
                    )}
                  </div>

                  <div className="flex flex-wrap gap-2">
                    {(overview.event.status === 'READY' || overview.event.status === 'DRAFT') && (
                      <button
                        onClick={() => void runEventAction('start')}
                        className="px-4 py-2 rounded-lg bg-[#D9AE39] hover:bg-[#e5be4f] text-[#002D38] text-xs font-extrabold cursor-pointer inline-flex items-center gap-1.5"
                      >
                        <Play className="w-3.5 h-3.5" /> Start Event
                      </button>
                    )}
                    {overview.event.status === 'RUNNING' && (
                      <button
                        onClick={() => void runEventAction('pause')}
                        className="px-4 py-2 rounded-lg bg-[#D9AE39] hover:bg-[#c89e2e] text-[#002D38] text-xs font-bold cursor-pointer inline-flex items-center gap-1.5"
                      >
                        <Pause className="w-3.5 h-3.5" /> Pause
                      </button>
                    )}
                    {overview.event.status === 'PAUSED' && (
                      <button
                        onClick={() => void runEventAction('resume')}
                        className="px-4 py-2 rounded-lg bg-[#2E6F5E] text-white text-xs font-bold cursor-pointer inline-flex items-center gap-1.5"
                      >
                        <Play className="w-3.5 h-3.5" /> Resume
                      </button>
                    )}
                    {overview.event.checkpoint_status === 'OPEN' && (
                      <button
                        onClick={() => setSection('checkpoint')}
                        className="px-4 py-2 rounded-lg bg-white border border-[#D7C9AA] hover:border-[#004B59] text-xs font-semibold text-[#17364C] cursor-pointer"
                      >
                        Checkpoints (1 &amp; 2)
                      </button>
                    )}
                    {overview.kpis.winner && !overview.kpis.winner.confirmedByHost && (
                      <button
                        onClick={() => void confirmOfficialWinner(overview.kpis.winner.teamId)}
                        className="px-4 py-2 rounded-lg bg-[#D9AE39] hover:bg-[#e5be4f] text-[#002D38] text-xs font-extrabold cursor-pointer inline-flex items-center gap-1.5"
                      >
                        <Trophy className="w-3.5 h-3.5" /> Confirm Winner: {overview.kpis.winner.teamName}
                      </button>
                    )}
                    {overview.event.status !== 'ENDED' && (
                      <button
                        onClick={() =>
                          setConfirmState({
                            title: 'End Competition?',
                            description: 'Stops the competition clock and marks unfinished teams as expired.',
                            confirmLabel: 'End Event',
                            variant: 'danger',
                            onConfirm: async () => {
                              setConfirmState(null);
                              await runEventAction('end');
                            },
                          })
                        }
                        className="px-4 py-2 rounded-lg bg-white border border-[#D94B55]/40 text-[#D94B55] hover:bg-[#FEF2F2] text-xs font-semibold cursor-pointer inline-flex items-center gap-1.5"
                      >
                        <Square className="w-3.5 h-3.5" /> End Event
                      </button>
                    )}
                    <button
                      onClick={() =>
                        setConfirmState({
                          title: 'Reset Entire Event?',
                          description:
                            'Clears all team progress, attempts, checkpoints, and results while preserving audit logs.',
                          confirmLabel: 'Reset Event',
                          variant: 'danger',
                          requireMatch: 'RESET_EVENT',
                          onConfirm: async () => {
                            setConfirmState(null);
                            await runEventAction('reset', { confirmText: 'RESET_EVENT', reason: 'Admin full reset' });
                          },
                        })
                      }
                      className="px-3 py-2 rounded-lg bg-white border border-[#E5E9F0] text-xs font-medium text-[#687386] hover:text-[#D94B55] cursor-pointer inline-flex items-center gap-1"
                    >
                      <RefreshCw className="w-3.5 h-3.5" /> Reset
                    </button>
                  </div>
                </div>

                {/* KPI Grid */}
                <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-6 gap-3">
                  {[
                    ['Registered', overview.kpis.totalRegisteredTeams],
                    ['Active', overview.kpis.activeTeams],
                    ['Waiting CP', overview.kpis.waitingTeams],
                    ['Qualified', overview.kpis.qualifiedTeams],
                    ['Eliminated', overview.kpis.eliminatedTeams],
                    ['Disconnected', overview.kpis.disconnectedTeams],
                    ['Tasks Done', overview.kpis.totalCompletedTasks],
                    ['Pending Vol', overview.kpis.pendingVolunteerApprovals],
                    ['Time Left', authClock.hasStarted ? formatDurationMs(authClock.remainingMs) : 'NOT STARTED'],
                    ['Leader', overview.kpis.currentLeader || '—'],
                    ['Winner', overview.kpis.winner?.teamName || 'Pending'],
                    ['Status', overview.event.status],
                  ].map(([label, val]) => (
                    <div key={String(label)} className="saas-card p-3.5">
                      <div className="text-[11px] font-medium text-[#687386]">{String(label)}</div>
                      <div className="text-base sm:text-lg font-bold text-[#172033] tabular-nums mt-0.5 truncate">
                        {String(val)}
                      </div>
                    </div>
                  ))}
                </div>

                {/* Distribution Chart + Checklist + Activity Feed */}
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
                  <div className="lg:col-span-5 space-y-5">
                    {/* State Distribution Bar Chart */}
                    <div className="saas-card p-5 space-y-3">
                      <div className="text-sm font-semibold text-[#172033]">Team Stage Distribution</div>
                      {stateDistEntries.length === 0 ? (
                        <div className="text-xs text-[#687386]">No teams registered yet.</div>
                      ) : (
                        <div className="space-y-2.5">
                          {stateDistEntries.map(([st, count]) => {
                            const total = Math.max(1, overview.kpis.totalRegisteredTeams);
                            const pct = Math.round(((count as number) / total) * 100);
                            return (
                              <div key={st} className="space-y-1 text-xs">
                                <div className="flex justify-between">
                                  <span className="font-medium text-[#172033]">{st.replace(/_/g, ' ')}</span>
                                  <span className="text-[#687386] tabular-nums">{String(count)} ({pct}%)</span>
                                </div>
                                <div className="w-full h-2 rounded-full bg-[#EFE7D6] overflow-hidden">
                                  <div className="h-full bg-[#004B59] rounded-full" style={{ width: `${pct}%` }} />
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>

                    {/* Readiness Checklist */}
                    <div className="saas-card p-5 space-y-3">
                      <div className="flex items-center justify-between">
                        <span className="text-sm font-semibold text-[#17364C]">Pre-Launch Checklist</span>
                        <StatusBadge value={overview.readiness.ready ? 'READY' : 'INCOMPLETE'} tone={overview.readiness.ready ? 'success' : 'warning'} />
                      </div>
                      <div className="space-y-2">
                        {overview.readiness.checks.map((c: { id: string; label: string; ok: boolean; detail: string }) => (
                          <div key={c.id} className="p-2.5 rounded-lg bg-[#FFF9EE] border border-[#E3DCCB] flex items-center justify-between gap-2 text-xs">
                            <div className="flex items-center gap-2 min-w-0">
                              {c.ok ? (
                                <CheckCircle2 className="w-4 h-4 text-[#2E6F5E] shrink-0" />
                              ) : (
                                <AlertTriangle className="w-4 h-4 text-[#D9AE39] shrink-0" />
                              )}
                              <span className="text-[#17364C] truncate">{c.label}</span>
                            </div>
                            <span className="text-[11px] text-[#5A6E7E] shrink-0 tabular-nums">{c.detail}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>

                  {/* Live Activity Feed */}
                  <div className="lg:col-span-7 saas-card p-5 space-y-3">
                    <div className="flex items-center gap-2 text-sm font-semibold text-[#17364C]">
                      <Activity className="w-4 h-4 text-[#004B59]" /> Live Event Activity
                    </div>
                    <div className="space-y-2 max-h-[430px] overflow-y-auto text-xs">
                      {overview.recentActivity.length === 0 ? (
                        <div className="text-[#5A6E7E] py-6 text-center">No activity events yet.</div>
                      ) : (
                        overview.recentActivity.map((a: any) => (
                          <div key={a.id} className="p-3 rounded-lg bg-[#FFFDF8] border border-[#E3DCCB] flex flex-col sm:flex-row sm:justify-between gap-1">
                            <div>
                              <span className="font-mono font-semibold text-[#004B59]">{a.event_type}</span>{' '}
                              <span className="text-[#17364C]">{a.summary}</span>
                            </div>
                            <span className="text-[#5A6E7E] tabular-nums shrink-0">{formatLocalTime(a.created_at)}</span>
                          </div>
                        ))
                      )}
                    </div>
                  </div>
                </div>

                {/* Live Team Warnings & Violations */}
                <ViolationsPanel
                  violations={violations || overview.violations || null}
                  onInspectTeam={openTeamProfile}
                />
              </div>
            ))}

          {/* TEAMS & EXPORT */}
          {section === 'teams' && (() => {
            const selectedSet = new Set(selectedTeamIds);
            const selectedTeamsList = teams.filter((t) => selectedSet.has(t.id));
            const allFilteredSelected =
              filteredTeams.length > 0 && filteredTeams.every((t) => selectedSet.has(t.id));

            return (
              <div className="space-y-5">
                {/* Common Team Access Code Management (Shared Across All Teams) */}
                <TeamAccessCodeCard
                  eventStatus={overview?.event?.status}
                  onUpdated={loadAdminData}
                  compact
                />

                {/* Unified 30 Test Teams Generator Card */}
                <div className="saas-card p-5 border-2 border-[#D9AE39]/60 bg-gradient-to-r from-[#FFFDF8] to-[#FFF6DB]/45 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div className="space-y-1">
                    <h3 className="text-sm font-extrabold text-[#17364C] inline-flex items-center gap-2">
                      <Users className="w-4 h-4 text-[#004B59]" /> Test Team Generation (Team A – Team AD)
                    </h3>
                    <p className="text-xs text-[#5A6E7E]">
                      Generates 30 synthetic test teams directly into the active FULL HOUSE roster using the shared 4-digit event access code so they appear on the live leaderboard and behave identically to regular teams.
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={generatingTestTeams}
                    onClick={() => void handleGenerate30TestTeams()}
                    className="px-5 py-2.5 rounded-xl bg-[#D9AE39] hover:bg-[#e5be4f] text-[#002D38] text-xs font-extrabold uppercase tracking-wider inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50 shrink-0 shadow-xs"
                  >
                    <Users className="w-4 h-4" />
                    {generatingTestTeams ? 'Generating...' : 'GENERATE 30 TEST TEAMS'}
                  </button>
                </div>

                {/* Structured Excel / CSV Roster Import Wizard */}
                <TeamImportWizard
                  eventStatus={overview?.event?.status || 'READY'}
                  onImported={async (creds) => {
                    setGeneratedCreds(creds);
                    await loadAdminData();
                  }}
                />

                {/* Single Manual Team Registration */}
                <form onSubmit={createSingleTeam} className="saas-card p-5 space-y-3">
                  <h3 className="text-sm font-bold text-[#17364C]">Add Single Team Manually</h3>
                  <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5">
                    <input
                      required
                      value={newTeamName}
                      onChange={(e) => setNewTeamName(e.target.value)}
                      placeholder="Team Name"
                      className="px-3 py-2 rounded-lg bg-[#FFFDF8] border border-[#D7C9AA] text-xs"
                    />
                    <input
                      required
                      type="email"
                      value={newLeaderEmail}
                      onChange={(e) => setNewLeaderEmail(e.target.value)}
                      placeholder="Team Leader Email"
                      className="px-3 py-2 rounded-lg bg-[#FFFDF8] border border-[#D7C9AA] text-xs"
                    />
                    <input
                      value={newMembers}
                      onChange={(e) => setNewMembers(e.target.value)}
                      placeholder="Members (comma separated)"
                      className="px-3 py-2 rounded-lg bg-[#FFFDF8] border border-[#D7C9AA] text-xs"
                    />
                    <button type="submit" className="py-2 px-4 rounded-lg bg-[#004B59] hover:bg-[#003A48] text-[#FFF4DF] text-xs font-bold cursor-pointer">
                      Register Team
                    </button>
                  </div>
                </form>

                {generatedCreds.length > 0 && (
                  <div className="saas-card p-5 border-[#2E6F5E]/40 bg-[#E8F5EF]/70 space-y-3">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold text-[#1D5B4B] inline-flex items-center gap-1.5">
                        <CheckCircle2 className="w-4 h-4" /> Newly Registered Teams ({generatedCreds.length}) — Use Leader Email + Common 4-Digit Access Code
                      </span>
                      <button onClick={() => setGeneratedCreds([])} className="text-xs text-[#5A6E7E] cursor-pointer">
                        Dismiss
                      </button>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2 text-xs max-h-60 overflow-y-auto">
                      {generatedCreds.map((c) => (
                        <div key={c.teamCode} className="p-3 rounded-lg bg-white border border-[#E3DCCB]">
                          <div className="font-bold text-[#17364C]">{c.name}</div>
                          {c.leaderEmail && <div className="text-[11px] text-[#5A6E7E] truncate">{c.leaderEmail}</div>}
                          <div className="font-mono text-[#004B59] text-[11px] mt-1">
                            {c.teamCode} &bull; Set #{c.unlockSetNumber || 1}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                <div className="saas-card p-5 space-y-4">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <h3 className="text-sm font-bold text-[#17364C]">Registered Teams ({filteredTeams.length})</h3>
                    <div className="flex flex-col sm:flex-row gap-2">
                      <select
                        value={teamStateFilter}
                        onChange={(e) => setTeamStateFilter(e.target.value)}
                        className="px-3 py-2 rounded-lg bg-[#FFFDF8] border border-[#D7C9AA] text-xs"
                      >
                        <option value="ALL">All States</option>
                        {['REGISTERED', 'UNLOCK_ACTIVE', 'BINGO_SEQUENTIAL', 'CHECKPOINT_WAIT', 'BINGO_OPEN', 'CHECKPOINT_2_WAIT', 'REVEAL_ACTIVE', 'FINISHED', 'ELIMINATED'].map((s) => (
                          <option key={s} value={s}>{s}</option>
                        ))}
                      </select>
                      <input
                        value={teamSearch}
                        onChange={(e) => setTeamSearch(e.target.value)}
                        placeholder="Search name, email, or code..."
                        className="px-3 py-2 rounded-lg bg-[#FFFDF8] border border-[#D7C9AA] text-xs sm:w-56"
                      />
                    </div>
                  </div>

                  {/* Selection Counter & Bulk Delete Action Bar */}
                  <div className="rounded-xl bg-[#FFF9EE] border border-[#E3DCCB] p-3 flex flex-wrap items-center justify-between gap-2.5 text-xs">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        data-testid="selected-teams-counter"
                        className="px-2.5 py-1 rounded-lg bg-[#004B59] text-[#FFF4DF] font-bold tabular-nums"
                      >
                        {selectedTeamsList.length} {selectedTeamsList.length === 1 ? 'team' : 'teams'} selected
                      </span>
                      <button
                        type="button"
                        disabled={filteredTeams.length === 0}
                        onClick={() => {
                          const idsToAdd = filteredTeams.map((t) => t.id);
                          setSelectedTeamIds((prev) => Array.from(new Set([...prev, ...idsToAdd])));
                        }}
                        className="px-3 py-1 rounded-lg bg-white border border-[#D7C9AA] hover:border-[#004B59] font-semibold text-[#17364C] cursor-pointer disabled:opacity-45"
                      >
                        Select All ({filteredTeams.length})
                      </button>
                      <button
                        type="button"
                        disabled={selectedTeamsList.length === 0}
                        onClick={() => setSelectedTeamIds([])}
                        className="px-3 py-1 rounded-lg bg-white border border-[#D7C9AA] hover:border-[#004B59] font-semibold text-[#5A6E7E] cursor-pointer disabled:opacity-45"
                      >
                        Clear Selection
                      </button>
                    </div>

                    <button
                      type="button"
                      disabled={selectedTeamsList.length === 0}
                      onClick={() => openDeleteConfirmation(selectedTeamsList)}
                      className="px-3.5 py-1.5 rounded-lg bg-[#B4232C] hover:bg-[#991b22] text-white font-extrabold uppercase tracking-wide inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-40"
                    >
                      <Trash2 className="w-3.5 h-3.5" /> DELETE SELECTED TEAMS
                    </button>
                  </div>

                  {/* Mobile Stacked Cards */}
                  <div className="md:hidden space-y-2.5">
                    {filteredTeams.map((t) => {
                      const isSel = selectedSet.has(t.id);
                      return (
                        <div
                          key={t.id}
                          className={`p-4 rounded-xl border space-y-2.5 ${
                            isSel ? 'bg-[#FFF6DB]/60 border-[#D9AE39]' : 'bg-[#FFFDF8] border-[#E3DCCB]'
                          }`}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="flex items-start gap-2.5 min-w-0">
                              <input
                                type="checkbox"
                                checked={isSel}
                                onChange={() => toggleTeamSelection(t.id)}
                                aria-label={`Select ${t.name}`}
                                className="mt-1 w-4 h-4 accent-[#004B59] cursor-pointer shrink-0"
                              />
                              <div className="min-w-0">
                                <div className="font-bold text-sm text-[#17364C]">{t.name}</div>
                                <div className="text-[11px] text-[#5A6E7E] truncate">{t.leaderEmail || 'No email'}</div>
                                <div className="font-mono text-xs text-[#004B59]">{t.teamCode} &bull; Set #{t.unlockSetNumber || 1}</div>
                              </div>
                            </div>
                            <StatusBadge value={t.state} />
                          </div>
                          <div className="grid grid-cols-3 gap-2 text-xs text-[#5A6E7E] tabular-nums">
                            <span>Tasks: {t.tasksCompletedCount}/25</span>
                            <span>Frags: {t.fragmentsCount}/16</span>
                            <span>Pts: {t.points}</span>
                          </div>
                          <div className="flex gap-2">
                            <button
                              onClick={() => void openTeamProfile(t.id)}
                              className="flex-1 py-2 rounded-lg bg-white border border-[#D7C9AA] text-xs font-semibold text-[#17364C] cursor-pointer"
                            >
                              Inspect Team
                            </button>
                            <button
                              type="button"
                              onClick={() => openDeleteConfirmation([t])}
                              className="px-3 py-2 rounded-lg bg-[#FEECEC] border border-[#B4232C]/30 text-xs font-bold text-[#B4232C] cursor-pointer"
                            >
                              Delete
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  {/* Desktop Table */}
                  <div className="hidden md:block overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="text-[#5A6E7E] border-b border-[#E3DCCB]">
                        <tr>
                          <th className="py-2 pr-3 w-8">
                            <input
                              type="checkbox"
                              checked={allFilteredSelected}
                              onChange={(e) => {
                                const visibleIds = filteredTeams.map((t) => t.id);
                                if (e.target.checked) {
                                  setSelectedTeamIds((prev) => Array.from(new Set([...prev, ...visibleIds])));
                                } else {
                                  const visibleSet = new Set(visibleIds);
                                  setSelectedTeamIds((prev) => prev.filter((id) => !visibleSet.has(id)));
                                }
                              }}
                              aria-label="Select all visible teams"
                              className="w-4 h-4 accent-[#004B59] cursor-pointer"
                            />
                          </th>
                          <th className="py-2 pr-3 font-medium">Team &amp; Leader Email</th>
                          <th className="py-2 pr-3 font-medium">Code</th>
                          <th className="py-2 pr-3 font-medium">State</th>
                          <th className="py-2 pr-3 font-medium">Unlock</th>
                          <th className="py-2 pr-3 font-medium">Tasks</th>
                          <th className="py-2 pr-3 font-medium">Frags</th>
                          <th className="py-2 pr-3 font-medium">Points</th>
                          <th className="py-2 pr-3 font-medium">Conn</th>
                          <th className="py-2 font-medium text-right">Actions</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#EFE7D6]">
                        {filteredTeams.map((t) => {
                          const isSel = selectedSet.has(t.id);
                          return (
                            <tr key={t.id} className={isSel ? 'bg-[#FFF6DB]/50' : 'hover:bg-[#FFFDF8]'}>
                              <td className="py-3 pr-3">
                                <input
                                  type="checkbox"
                                  checked={isSel}
                                  onChange={() => toggleTeamSelection(t.id)}
                                  aria-label={`Select ${t.name}`}
                                  className="w-4 h-4 accent-[#004B59] cursor-pointer"
                                />
                              </td>
                              <td className="py-3 pr-3">
                                <div className="font-bold text-[#17364C]">{t.name}</div>
                                <div className="text-[11px] text-[#5A6E7E]">{t.leaderEmail || 'No leader email'}</div>
                              </td>
                              <td className="py-3 pr-3 font-mono text-[#004B59]">{t.teamCode}</td>
                              <td className="py-3 pr-3"><StatusBadge value={t.state} /></td>
                              <td className="py-3 pr-3 tabular-nums">{t.unlockCompletedCount}/5</td>
                              <td className="py-3 pr-3 tabular-nums">{t.tasksCompletedCount}/25</td>
                              <td className="py-3 pr-3 tabular-nums">{t.fragmentsCount}/16</td>
                              <td className="py-3 pr-3 tabular-nums font-medium">{t.points}</td>
                              <td className="py-3 pr-3"><StatusBadge value={t.online ? 'ONLINE' : 'OFFLINE'} /></td>
                              <td className="py-3 text-right space-x-1.5 whitespace-nowrap">
                                <button
                                  onClick={() => void openTeamProfile(t.id)}
                                  className="px-2.5 py-1 rounded-md bg-white border border-[#D7C9AA] hover:border-[#004B59] text-xs font-medium cursor-pointer"
                                >
                                  Inspect
                                </button>
                                <button
                                  type="button"
                                  onClick={() => openDeleteConfirmation([t])}
                                  aria-label={`Delete ${t.name}`}
                                  className="px-2.5 py-1 rounded-md bg-[#FEECEC] border border-[#B4232C]/30 hover:border-[#B4232C] text-[#B4232C] text-xs font-semibold cursor-pointer"
                                >
                                  Delete
                                </button>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            );
          })()}

          {section === 'recovery' && (
            <ErrorBoundary sectionName="Team Recovery" compact onResetSection={() => setSection('overview')}>
              <AdminRecoveryPanel teams={teams} onRefreshGlobal={loadAdminData} />
            </ErrorBoundary>
          )}
          {section === 'checkpoint' && (
            <ErrorBoundary sectionName="Checkpoints" compact onResetSection={() => setSection('overview')}>
              <CheckpointPanel monitor={monitor} onRefreshGlobal={loadAdminData} />
            </ErrorBoundary>
          )}
          {section === 'tasks' && (
            <ErrorBoundary sectionName="Tasks & Riddle Sets" compact onResetSection={() => setSection('overview')}>
              <TasksPanel />
            </ErrorBoundary>
          )}
          {section === 'fragments' && (
            <ErrorBoundary sectionName="Poster & Fragments" compact onResetSection={() => setSection('overview')}>
              <FragmentsPanel />
            </ErrorBoundary>
          )}
          {section === 'stations' && (
            <ErrorBoundary sectionName="Stations & Staff" compact onResetSection={() => setSection('overview')}>
              <StationsPanel />
            </ErrorBoundary>
          )}
          {section === 'volunteer' && (
            <ErrorBoundary sectionName="Volunteers & QR Scans" compact onResetSection={() => setSection('overview')}>
              <VolunteerManagerPanel />
            </ErrorBoundary>
          )}
          {section === 'settings' && (
            <ErrorBoundary sectionName="Settings & Scoring" compact onResetSection={() => setSection('overview')}>
              <SettingsAndScoringPanel teams={teams} onRefreshGlobal={loadAdminData} />
            </ErrorBoundary>
          )}
          {section === 'logs' && (
            <ErrorBoundary sectionName="Activity & Exports" compact onResetSection={() => setSection('overview')}>
              <ActivityAndExportsPanel />
            </ErrorBoundary>
          )}
        </main>
      </div>

      {/* Team Profile Drawer/Modal */}
      {selectedProfile && (
        <div className="fixed inset-0 z-50 bg-[#172033]/40 backdrop-blur-[2px] flex items-end sm:items-center justify-center p-0 sm:p-4">
          <div className="bg-white w-full sm:max-w-2xl rounded-t-2xl sm:rounded-xl border border-[#E5E9F0] p-6 space-y-5 max-h-[90vh] overflow-y-auto relative shadow-2xl">
            <button
              onClick={() => setSelectedProfile(null)}
              className="absolute top-4 right-4 p-1.5 text-[#687386] hover:text-[#172033] cursor-pointer"
              aria-label="Close profile"
            >
              <X className="w-5 h-5" />
            </button>
            <div>
              <div className="font-mono text-xs text-[#4263EB] font-semibold">{selectedProfile.team.teamCode}</div>
              <h3 className="text-xl font-bold text-[#172033]">{selectedProfile.team.name}</h3>
              <div className="flex flex-wrap items-center gap-2 mt-1">
                <StatusBadge value={selectedProfile.team.state} />
                <StatusBadge value={selectedProfile.team.qualificationStatus} />
                <span className="text-xs text-[#687386]">Points: {selectedProfile.team.points}</span>
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
              <div className="p-3 rounded-lg bg-[#F7F8FA] border border-[#E5E9F0]">
                <div className="text-[#687386]">Tasks</div>
                <div className="text-lg font-bold tabular-nums">{selectedProfile.team.completedTasksCount}/25</div>
              </div>
              <div className="p-3 rounded-lg bg-[#F7F8FA] border border-[#E5E9F0]">
                <div className="text-[#687386]">Fragments</div>
                <div className="text-lg font-bold tabular-nums">{selectedProfile.team.fragmentsCount}/16</div>
              </div>
              <div className="p-3 rounded-lg bg-[#F7F8FA] border border-[#E5E9F0]">
                <div className="text-[#687386]">CP Rank</div>
                <div className="text-lg font-bold tabular-nums">#{selectedProfile.team.checkpointRank ?? '—'}</div>
              </div>
              <div className="p-3 rounded-lg bg-[#F7F8FA] border border-[#E5E9F0]">
                <div className="text-[#687386]">Sessions</div>
                <div className="text-lg font-bold tabular-nums">{(selectedProfile.sessions ?? []).length}</div>
              </div>
            </div>

            {/* Disciplinary History */}
            {selectedProfile.disciplinaryHistory && (
              <div className="rounded-xl border border-[#D9AE39]/50 bg-[#FFFDF8] p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h4 className="text-xs font-extrabold uppercase tracking-wider text-[#17364C]">
                    DISCIPLINARY HISTORY
                  </h4>
                  <div className="flex items-center gap-2 text-xs">
                    <StatusBadge
                      value={`WARNINGS: ${selectedProfile.disciplinaryHistory.tabWarningCount} / ${selectedProfile.disciplinaryHistory.maxTabWarnings}`}
                      tone={
                        selectedProfile.disciplinaryHistory.tabWarningCount >= 3
                          ? 'error'
                          : selectedProfile.disciplinaryHistory.tabWarningCount >= 1
                            ? 'warning'
                            : 'success'
                      }
                    />
                    <span className="font-mono font-bold text-[#B4232C]">
                      -{selectedProfile.disciplinaryHistory.pointsDeducted} penalty pts
                    </span>
                  </div>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                  <div className="p-2.5 rounded-lg bg-white border border-[#E3DCCB]">
                    <div className="text-[#5A6E7E]">Tab Warnings</div>
                    <div className="font-bold text-[#17364C] tabular-nums">
                      {selectedProfile.disciplinaryHistory.tabWarningCount} / 3
                    </div>
                  </div>
                  <div className="p-2.5 rounded-lg bg-white border border-[#E3DCCB]">
                    <div className="text-[#5A6E7E]">Retry Penalties</div>
                    <div className="font-bold text-[#17364C] tabular-nums">
                      {selectedProfile.disciplinaryHistory.retryCount}
                    </div>
                  </div>
                  <div className="p-2.5 rounded-lg bg-white border border-[#E3DCCB]">
                    <div className="text-[#5A6E7E]">Total Deducted</div>
                    <div className="font-bold text-[#B4232C] tabular-nums">
                      -{selectedProfile.disciplinaryHistory.pointsDeducted} pts
                    </div>
                  </div>
                  <div className="p-2.5 rounded-lg bg-white border border-[#E3DCCB]">
                    <div className="text-[#5A6E7E]">Current Balance</div>
                    <div className="font-bold text-[#004B59] tabular-nums">
                      {selectedProfile.disciplinaryHistory.currentPoints} pts
                    </div>
                  </div>
                </div>

                {selectedProfile.disciplinaryHistory.eliminationReason && (
                  <div className="rounded-lg bg-[#FEECEC] border border-[#B4232C]/30 p-2.5 text-xs text-[#B4232C] font-semibold">
                    Elimination Reason: {selectedProfile.disciplinaryHistory.eliminationReason}
                  </div>
                )}

                {selectedProfile.disciplinaryHistory.incidents?.length > 0 && (
                  <div className="space-y-1.5 max-h-40 overflow-y-auto text-xs">
                    {selectedProfile.disciplinaryHistory.incidents.map((inc: any) => (
                      <div key={inc.id} className="p-2 rounded-lg bg-white border border-[#E3DCCB] flex justify-between gap-2">
                        <span>
                          <strong className="text-[#17364C]">{inc.incident}</strong> ({inc.warningLabel}){' '}
                          <span className="text-[#B4232C] font-mono">
                            {inc.pointsDelta !== 0 ? `${inc.pointsDelta} pts (${inc.previousScore}→${inc.newScore})` : '0 pts'}
                          </span>
                        </span>
                        <span className="text-[#5A6E7E] tabular-nums shrink-0">{formatIstTime(inc.createdAt)}</span>
                      </div>
                    ))}
                  </div>
                )}

                {(selectedProfile.team.state === 'ELIMINATED' || selectedProfile.disciplinaryHistory.tabWarningCount > 0) && (
                  <div className="rounded-xl bg-[#FFF6DB] border border-[#D9AE39]/60 p-3 space-y-2 text-xs">
                    <div className="font-bold text-[#8F6510]">
                      {selectedProfile.team.state === 'ELIMINATED'
                        ? 'Audited Elimination Reinstatement & Warning Reset'
                        : 'Reset Tab-Switch Warnings & Refund Penalty'}
                    </div>
                    <div className="flex flex-col sm:flex-row gap-2">
                      <select
                        value={reinstateWarningsTo}
                        onChange={(e) => setReinstateWarningsTo(Number(e.target.value))}
                        className="px-2.5 py-1.5 rounded-lg bg-white border border-[#D7C9AA]"
                      >
                        <option value={0}>Reset warnings to 0/3</option>
                        <option value={1}>Reset warnings to 1/3</option>
                        <option value={2}>Reset warnings to 2/3 (final)</option>
                      </select>
                      <input
                        type="text"
                        value={reinstateReason}
                        onChange={(e) => setReinstateReason(e.target.value)}
                        placeholder="Mandatory audit reason..."
                        className="flex-1 px-3 py-1.5 rounded-lg bg-white border border-[#D7C9AA]"
                      />
                      {selectedProfile.team.state === 'ELIMINATED' ? (
                        <button
                          type="button"
                          disabled={reinstateBusy || !reinstateReason.trim()}
                          onClick={() => void handleReinstateTeam(selectedProfile.team.id)}
                          className="px-3.5 py-1.5 rounded-lg bg-[#004B59] text-[#FFF4DF] font-bold cursor-pointer disabled:opacity-50"
                        >
                          Reinstate Team
                        </button>
                      ) : (
                        <button
                          type="button"
                          disabled={reinstateBusy}
                          onClick={async () => {
                            setReinstateBusy(true);
                            try {
                              await apiRequest(`/api/admin/recovery/${selectedProfile.team.id}/reset-warnings`, {
                                method: 'POST',
                                authKind: 'staff',
                                body: {
                                  resetTo: reinstateWarningsTo,
                                  reason: reinstateReason.trim() || `Admin reset warnings to ${reinstateWarningsTo}/3`,
                                },
                              });
                              pushToast('success', `Warnings reset to ${reinstateWarningsTo}/3.`);
                              setReinstateReason('');
                              await Promise.all([loadAdminData(), openTeamProfile(selectedProfile.team.id)]);
                            } catch (err) {
                              pushToast('error', err instanceof ApiError ? err.message : 'Failed to reset warnings');
                            } finally {
                              setReinstateBusy(false);
                            }
                          }}
                          className="px-3.5 py-1.5 rounded-lg bg-[#004B59] text-[#FFF4DF] font-bold cursor-pointer disabled:opacity-50"
                        >
                          Reset Warnings
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </div>
            )}

            <div className="space-y-2">
              <div className="text-xs font-semibold text-[#172033]">Recent Activity</div>
              <div className="space-y-1.5 max-h-56 overflow-y-auto text-xs">
                {(selectedProfile.activity ?? []).map((a: any) => (
                  <div key={a.id} className="p-2.5 rounded-lg bg-[#F7F8FA] border border-[#E5E9F0] flex justify-between gap-2">
                    <span className="text-[#172033]">{a.summary}</span>
                    <span className="text-[#687386] shrink-0 tabular-nums">{formatLocalDateTime(a.created_at)}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(confirmState)}
        title={confirmState?.title || ''}
        description={confirmState?.description || ''}
        confirmLabel={confirmState?.confirmLabel || 'Confirm'}
        variant={confirmState?.variant || 'primary'}
        requireTextMatch={confirmState?.requireMatch}
        onConfirm={() => confirmState?.onConfirm()}
        onCancel={() => setConfirmState(null)}
      />

      {/* Explicit Bulk / Individual Team Deletion Confirmation Modal */}
      {deleteModalTeams && (
        <div
          data-testid="delete-teams-modal"
          className="fixed inset-0 z-50 bg-[#002D38]/70 backdrop-blur-[2px] flex items-center justify-center p-4"
        >
          <div className="bg-white w-full max-w-lg rounded-2xl border-2 border-[#B4232C] p-6 space-y-4 shadow-2xl">
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="text-[11px] font-extrabold uppercase tracking-wider text-[#B4232C]">
                  Irreversible Roster Action
                </div>
                <h3 className="text-lg font-extrabold text-[#17364C]">
                  Delete {deleteModalTeams.length} Selected {deleteModalTeams.length === 1 ? 'Team' : 'Teams'}?
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setDeleteModalTeams(null)}
                className="text-[#5A6E7E] hover:text-[#17364C] p-1 cursor-pointer"
                aria-label="Close deletion modal"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <p className="text-xs text-[#4E6272]">
              Exactly <strong>{deleteModalTeams.length}</strong> {deleteModalTeams.length === 1 ? 'team' : 'teams'} listed below will be permanently removed from the active FULL HOUSE roster and public leaderboard. All unselected teams will remain untouched.
            </p>

            <div className="max-h-44 overflow-y-auto rounded-xl bg-[#FFFDF8] border border-[#E3DCCB] p-3 flex flex-wrap gap-1.5 text-xs">
              {deleteModalTeams.map((dt) => (
                <span
                  key={dt.id}
                  className="px-2.5 py-1 rounded-lg bg-white border border-[#D7C9AA] font-semibold text-[#17364C] inline-flex items-center gap-1.5"
                >
                  <span>{dt.name}</span>
                  <span className="font-mono text-[10px] text-[#5A6E7E]">({dt.teamCode})</span>
                </span>
              ))}
            </div>

            {deleteModalTeams.some((dt) => dt.hasHistory || dt.state !== 'REGISTERED') && (
              <div className="rounded-xl bg-[#FEECEC] border border-[#B4232C]/40 p-3.5 space-y-2 text-xs">
                <div className="font-extrabold text-[#B4232C] flex items-center gap-1.5">
                  <AlertTriangle className="w-4 h-4 shrink-0" /> Competition History Protection Active
                </div>
                <p className="text-[#4E6272]">
                  Some selected teams already have active gameplay, completions, or scores. Confirm explicit administrator override below to delete them permanently.
                </p>
                <label className="inline-flex items-center gap-2 cursor-pointer font-bold text-[#B4232C]">
                  <input
                    type="checkbox"
                    checked={deleteOverrideHistory}
                    onChange={(e) => setDeleteOverrideHistory(e.target.checked)}
                    className="w-4 h-4 accent-[#B4232C]"
                  />
                  <span>Override history protection and permanently delete these teams</span>
                </label>
              </div>
            )}

            <input
              type="text"
              value={deleteReason}
              onChange={(e) => setDeleteReason(e.target.value)}
              placeholder="Optional audit log reason (e.g. Removing synthetic test teams)"
              className="w-full px-3 py-2 rounded-lg bg-[#FFFDF8] border border-[#D7C9AA] text-xs"
            />

            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={deleteBusy}
                onClick={() => setDeleteModalTeams(null)}
                className="px-4 py-2 rounded-xl border border-[#D7C9AA] text-xs font-semibold text-[#5A6E7E] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={
                  deleteBusy ||
                  (deleteModalTeams.some((dt) => dt.hasHistory || dt.state !== 'REGISTERED') &&
                    !deleteOverrideHistory)
                }
                onClick={() => void executeBulkDelete()}
                className="px-4 py-2 rounded-xl bg-[#B4232C] hover:bg-[#991b22] text-white text-xs font-extrabold uppercase tracking-wide cursor-pointer disabled:opacity-45"
              >
                {deleteBusy
                  ? 'Deleting...'
                  : `Confirm Delete (${deleteModalTeams.length})`}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
