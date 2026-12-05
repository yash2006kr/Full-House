import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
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
  RefreshCw,
  Settings,
  Shield,
  Square,
  Users,
  Wrench,
  X,
} from 'lucide-react';
import { apiRequest, ApiError, getStoredToken, setStoredToken } from '../lib/api';
import { formatDurationMs, formatLocalDateTime, formatLocalTime } from '../lib/time';
import { useRealtime } from '../lib/useRealtime';
import { ConnectivityBadge } from '../components/ConnectivityBadge';
import { StatusBadge } from '../components/ui/StatusBadge';
import { ConfirmDialog } from '../components/ui/ConfirmDialog';
import { SkeletonCard } from '../components/ui/Skeleton';
import { useToast } from '../components/ui/ToastProvider';
import { VolunteerWorkspace } from '../components/admin/VolunteerWorkspace';
import { AdminRecoveryPanel } from '../components/admin/AdminRecoveryPanel';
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
  const [staffToken, setStaffToken] = useState<string | null>(() => getStoredToken('staff'));
  const [staff, setStaff] = useState<StaffProfile | null>(null);
  const [section, setSection] = useState<AdminSection>('overview');
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false);

  // Auth form
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [authError, setAuthError] = useState<string | null>(null);
  const [authBusy, setAuthBusy] = useState(false);

  // Overview & Teams
  const [overview, setOverview] = useState<any>(null);
  const [teams, setTeams] = useState<any[]>([]);
  const [teamSearch, setTeamSearch] = useState('');
  const [teamStateFilter, setTeamStateFilter] = useState('ALL');
  const [selectedProfile, setSelectedProfile] = useState<any>(null);

  // Team creation / import
  const [newTeamName, setNewTeamName] = useState('');
  const [newMembers, setNewMembers] = useState('');
  const [csvText, setCsvText] = useState('');
  const [generatedCreds, setGeneratedCreds] = useState<Array<{ teamCode: string; name: string; pin: string }>>([]);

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
        setStoredToken('staff', null);
        setStaffToken(null);
      }
    } catch {
      setStoredToken('staff', null);
      setStaffToken(null);
    }
  }, []);

  const loadAdminData = useCallback(async () => {
    if (!staff || staff.role === 'STATION_VOLUNTEER') return;
    try {
      const [ov, tm] = await Promise.all([
        apiRequest<any>('/api/admin/overview', { authKind: 'staff' }),
        apiRequest<{ teams: any[] }>('/api/admin/teams', { authKind: 'staff' }),
      ]);
      setOverview(ov);
      setTeams(tm.teams);
    } catch {}
  }, [staff]);

  useEffect(() => {
    void checkSession();
  }, [checkSession]);

  useEffect(() => {
    if (staff && staff.role !== 'STATION_VOLUNTEER') {
      void loadAdminData();
    }
  }, [staff, loadAdminData]);

  const connState = useRealtime(
    staffToken,
    useCallback(
      (type) => {
        if (type === 'admin:activity' || type === 'leaderboard:update' || type === 'winner:declared') {
          void loadAdminData();
        }
      },
      [loadAdminData]
    ),
    loadAdminData
  );

  async function handleStaffLogin(e: React.FormEvent) {
    e.preventDefault();
    setAuthBusy(true);
    setAuthError(null);
    try {
      const res = await apiRequest<{ token: string; staff: StaffProfile }>('/api/auth/staff', {
        method: 'POST',
        body: { username: username.trim(), password },
      });
      setStoredToken('staff', res.token);
      setStaffToken(res.token);
      setStaff(res.staff);
      setPassword('');
      pushToast('success', `Signed in as ${res.staff.displayName}`);
    } catch (err) {
      setAuthError(err instanceof ApiError ? err.message : 'Login failed.');
    } finally {
      setAuthBusy(false);
    }
  }

  function handleLogout() {
    setStoredToken('staff', null);
    setStaffToken(null);
    setStaff(null);
    setOverview(null);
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
    if (!newTeamName.trim()) return;
    const res = await apiRequest<{ team: { teamCode: string; name: string; pin: string } }>('/api/admin/teams', {
      method: 'POST',
      authKind: 'staff',
      body: {
        name: newTeamName.trim(),
        members: newMembers.split(',').map((s) => s.trim()).filter(Boolean),
      },
    });
    setGeneratedCreds([res.team]);
    setNewTeamName('');
    setNewMembers('');
    pushToast('success', `Team ${res.team.name} created.`);
    await loadAdminData();
  }

  async function importCsv() {
    if (!csvText.trim()) return;
    const res = await apiRequest<{ created: Array<{ teamCode: string; name: string; pin: string }> }>(
      '/api/admin/teams/import',
      { method: 'POST', authKind: 'staff', body: { csvText } }
    );
    setGeneratedCreds(res.created);
    setCsvText('');
    pushToast('success', `Imported ${res.created.length} teams.`);
    await loadAdminData();
  }

  async function generateRehearsalTeams() {
    const res = await apiRequest<{ teams: Array<{ teamCode: string; name: string; pin: string }> }>(
      '/api/admin/teams/generate-rehearsal',
      { method: 'POST', authKind: 'staff', body: { count: 8 } }
    );
    setGeneratedCreds(res.teams);
    pushToast('success', 'Generated 8 rehearsal teams with random credentials.');
    await loadAdminData();
  }

  async function openTeamProfile(teamId: string) {
    const res = await apiRequest<any>(`/api/admin/teams/${teamId}`, { authKind: 'staff' });
    setSelectedProfile(res);
  }

  // LOGIN SCREEN
  if (!staff) {
    return (
      <div className="min-h-screen bg-[#F7F8FA] flex items-center justify-center p-4">
        <div className="saas-card max-w-md w-full p-6 sm:p-8 space-y-6">
          <div className="space-y-1.5">
            <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#4263EB]">
              <Shield className="w-4 h-4" /> Operations &amp; Staff Portal
            </div>
            <h1 className="text-2xl font-bold text-[#172033]">Staff Sign In</h1>
            <p className="text-xs text-[#687386]">
              Sign in as Super Admin, Event Admin, or Station Volunteer.
            </p>
          </div>

          <form onSubmit={handleStaffLogin} className="space-y-4">
            <div className="space-y-1">
              <label className="text-xs font-medium text-[#172033]">Username</label>
              <input
                type="text"
                required
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="admin or vol_a004"
                className="w-full px-3.5 py-2.5 rounded-lg bg-[#F7F8FA] border border-[#E5E9F0] text-sm text-[#172033] focus:bg-white focus:border-[#4263EB] focus:outline-none"
              />
            </div>
            <div className="space-y-1">
              <label className="text-xs font-medium text-[#172033]">Password</label>
              <input
                type="password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
                className="w-full px-3.5 py-2.5 rounded-lg bg-[#F7F8FA] border border-[#E5E9F0] text-sm text-[#172033] focus:bg-white focus:border-[#4263EB] focus:outline-none"
              />
            </div>
            {authError && <div className="text-xs font-medium text-[#D94B55]">{authError}</div>}
            <button
              type="submit"
              disabled={authBusy}
              className="w-full py-3 rounded-lg bg-[#4263EB] hover:bg-[#3651C9] text-white text-sm font-semibold cursor-pointer disabled:opacity-50"
            >
              {authBusy ? 'Signing In...' : 'Sign In'}
            </button>
          </form>

          <div className="flex justify-between pt-3 border-t border-[#E5E9F0] text-xs font-medium">
            <Link to="/" className="text-[#687386] hover:text-[#172033]">&larr; Participant Portal</Link>
            <Link to="/leaderboard" className="text-[#4263EB] hover:underline">Live Leaderboard &rarr;</Link>
          </div>
        </div>
      </div>
    );
  }

  // STATION VOLUNTEER VIEW
  if (staff.role === 'STATION_VOLUNTEER') {
    return (
      <div className="min-h-screen bg-[#F7F8FA] flex flex-col">
        <header className="sticky top-0 z-40 bg-white border-b border-[#E5E9F0] px-4 h-14 flex items-center justify-between">
          <div className="text-sm font-bold text-[#172033]">Full House — Volunteer Operations</div>
          <div className="flex items-center gap-2.5">
            <ConnectivityBadge state={connState} />
            <button
              onClick={handleLogout}
              className="px-3 py-1.5 rounded-lg border border-[#E5E9F0] bg-white text-xs font-medium text-[#D94B55] hover:bg-[#FEF2F2] cursor-pointer"
            >
              Sign Out
            </button>
          </div>
        </header>
        <main className="max-w-6xl w-full mx-auto px-3 sm:px-6 py-6">
          <VolunteerWorkspace displayName={staff.displayName} role={staff.role} />
        </main>
      </div>
    );
  }

  const navItems: Array<{ id: AdminSection; label: string; icon: React.ReactNode }> = [
    { id: 'overview', label: 'Overview', icon: <LayoutDashboard className="w-4 h-4 shrink-0" /> },
    { id: 'teams', label: 'Teams', icon: <Users className="w-4 h-4 shrink-0" /> },
    { id: 'recovery', label: 'Team Recovery', icon: <Wrench className="w-4 h-4 shrink-0" /> },
    { id: 'checkpoint', label: 'Checkpoint', icon: <Flag className="w-4 h-4 shrink-0" /> },
    { id: 'tasks', label: 'Tasks & Dossiers', icon: <ClipboardCheck className="w-4 h-4 shrink-0" /> },
    { id: 'fragments', label: 'Poster & Fragments', icon: <Puzzle className="w-4 h-4 shrink-0" /> },
    { id: 'stations', label: 'Stations & Staff', icon: <MapPin className="w-4 h-4 shrink-0" /> },
    { id: 'volunteer', label: 'Volunteer Desk', icon: <Shield className="w-4 h-4 shrink-0" /> },
    { id: 'settings', label: 'Settings & Scoring', icon: <Settings className="w-4 h-4 shrink-0" /> },
    { id: 'logs', label: 'Activity & Exports', icon: <FileSpreadsheet className="w-4 h-4 shrink-0" /> },
  ];

  const activeNavLabel = navItems.find((n) => n.id === section)?.label || 'Overview';

  const filteredTeams = teams.filter((t) => {
    const matchesSearch =
      t.name.toLowerCase().includes(teamSearch.toLowerCase()) ||
      t.teamCode.toLowerCase().includes(teamSearch.toLowerCase());
    const matchesState = teamStateFilter === 'ALL' || t.state === teamStateFilter;
    return matchesSearch && matchesState;
  });

  const stateDistEntries = overview ? Object.entries(overview.stateDistribution || {}) : [];

  return (
    <div className="min-h-screen bg-[#F7F8FA] flex">
      {/* Desktop Collapsible Sidebar */}
      <aside
        className={`hidden lg:flex flex-col justify-between bg-white border-r border-[#E5E9F0] transition-all duration-200 shrink-0 ${
          sidebarCollapsed ? 'w-16' : 'w-60'
        }`}
      >
        <div className="p-3 space-y-5">
          <div className="flex items-center justify-between px-1.5 pt-1">
            {!sidebarCollapsed && (
              <div className="min-w-0">
                <div className="text-xs font-bold text-[#4263EB]">Full House Ops</div>
                <div className="text-xs font-semibold text-[#172033] truncate">{staff.displayName}</div>
              </div>
            )}
            <button
              onClick={() => setSidebarCollapsed((c) => !c)}
              className="p-1.5 rounded-lg text-[#687386] hover:bg-[#F7F8FA] cursor-pointer"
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
                className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                  section === item.id
                    ? 'bg-[#EEF2FF] text-[#4263EB] font-semibold'
                    : 'text-[#687386] hover:bg-[#F7F8FA] hover:text-[#172033]'
                }`}
              >
                {item.icon}
                {!sidebarCollapsed && <span className="truncate">{item.label}</span>}
              </button>
            ))}
          </nav>
        </div>

        <div className="p-3 border-t border-[#E5E9F0] space-y-2">
          {!sidebarCollapsed && (
            <div className="flex justify-between text-xs px-1">
              <Link to="/leaderboard" className="text-[#4263EB] font-medium hover:underline">Leaderboard</Link>
              <Link to="/" className="text-[#687386] hover:text-[#172033]">Participant</Link>
            </div>
          )}
          <button
            onClick={handleLogout}
            className="w-full py-2 px-2.5 rounded-lg border border-[#E5E9F0] text-xs font-medium text-[#D94B55] hover:bg-[#FEF2F2] cursor-pointer inline-flex items-center justify-center gap-1.5"
          >
            <LogOut className="w-3.5 h-3.5" />
            {!sidebarCollapsed && <span>Sign Out</span>}
          </button>
        </div>
      </aside>

      {/* Mobile Slide-Over Drawer */}
      {mobileDrawerOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="fixed inset-0 bg-[#172033]/40" onClick={() => setMobileDrawerOpen(false)} />
          <div className="relative z-10 w-64 max-w-[80vw] bg-white h-full border-r border-[#E5E9F0] p-4 flex flex-col justify-between overflow-y-auto">
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <div className="text-xs font-bold text-[#4263EB]">Full House Ops</div>
                  <div className="text-xs font-semibold text-[#172033]">{staff.displayName}</div>
                </div>
                <button onClick={() => setMobileDrawerOpen(false)} className="p-1.5 text-[#687386]" aria-label="Close navigation">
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
                    className={`w-full flex items-center gap-2.5 px-3 py-2.5 rounded-lg text-xs font-medium cursor-pointer ${
                      section === item.id ? 'bg-[#EEF2FF] text-[#4263EB] font-semibold' : 'text-[#687386]'
                    }`}
                  >
                    {item.icon}
                    <span>{item.label}</span>
                  </button>
                ))}
              </nav>
            </div>
            <div className="pt-4 border-t border-[#E5E9F0] space-y-2">
              <div className="flex justify-between text-xs">
                <Link to="/leaderboard" className="text-[#4263EB] font-medium">Leaderboard</Link>
                <Link to="/" className="text-[#687386]">Participant</Link>
              </div>
              <button
                onClick={handleLogout}
                className="w-full py-2 rounded-lg border border-[#E5E9F0] text-xs font-medium text-[#D94B55]"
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
        <header className="sticky top-0 z-30 bg-white/95 backdrop-blur border-b border-[#E5E9F0] px-3 sm:px-6 h-14 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              onClick={() => setMobileDrawerOpen(true)}
              className="lg:hidden p-2 rounded-lg border border-[#E5E9F0] text-[#172033] cursor-pointer"
              aria-label="Open menu"
            >
              <Menu className="w-4 h-4" />
            </button>
            <h1 className="text-sm sm:text-base font-bold text-[#172033] truncate">{activeNavLabel}</h1>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {overview && (
              <>
                <StatusBadge value={overview.event.status} />
                <span className="hidden sm:inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#F7F8FA] border border-[#E5E9F0] text-xs font-semibold tabular-nums">
                  <Clock className="w-3.5 h-3.5 text-[#4263EB]" />
                  {formatDurationMs(overview.event.remainingMs)}
                </span>
                {overview.event.status === 'RUNNING' && (
                  <button
                    onClick={() => void runEventAction('pause')}
                    className="hidden sm:inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#FFFBEB] border border-[#D99124]/30 text-[#B47214] text-xs font-semibold cursor-pointer"
                  >
                    <Pause className="w-3.5 h-3.5" /> Pause
                  </button>
                )}
                {overview.event.status === 'PAUSED' && (
                  <button
                    onClick={() => void runEventAction('resume')}
                    className="hidden sm:inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#ECFDF5] border border-[#15966B]/30 text-[#15966B] text-xs font-semibold cursor-pointer"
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
                {/* Event Control Bar */}
                <div className="saas-card p-5 flex flex-col xl:flex-row xl:items-center justify-between gap-4">
                  <div>
                    <div className="text-xs font-medium text-[#687386]">Live Event Control</div>
                    <h2 className="text-lg font-bold text-[#172033]">{overview.event.name}</h2>
                    {overview.event.checkpointRemainingMs !== null && (
                      <div className="text-xs text-[#687386] mt-0.5 tabular-nums">
                        Checkpoint cutoff in {formatDurationMs(overview.event.checkpointRemainingMs)}
                      </div>
                    )}
                  </div>

                  <div className="flex flex-wrap gap-2">
                    {(overview.event.status === 'READY' || overview.event.status === 'DRAFT') && (
                      <button
                        onClick={() => void runEventAction('start')}
                        className="px-4 py-2 rounded-lg bg-[#4263EB] hover:bg-[#3651C9] text-white text-xs font-semibold cursor-pointer inline-flex items-center gap-1.5"
                      >
                        <Play className="w-3.5 h-3.5" /> Start Event
                      </button>
                    )}
                    {overview.event.status === 'RUNNING' && (
                      <button
                        onClick={() => void runEventAction('pause')}
                        className="px-4 py-2 rounded-lg bg-[#D99124] hover:bg-[#c17f1c] text-white text-xs font-semibold cursor-pointer inline-flex items-center gap-1.5"
                      >
                        <Pause className="w-3.5 h-3.5" /> Pause
                      </button>
                    )}
                    {overview.event.status === 'PAUSED' && (
                      <button
                        onClick={() => void runEventAction('resume')}
                        className="px-4 py-2 rounded-lg bg-[#15966B] text-white text-xs font-semibold cursor-pointer inline-flex items-center gap-1.5"
                      >
                        <Play className="w-3.5 h-3.5" /> Resume
                      </button>
                    )}
                    {overview.event.checkpoint_status === 'OPEN' && (
                      <button
                        onClick={() => setSection('checkpoint')}
                        className="px-4 py-2 rounded-lg bg-white border border-[#E5E9F0] hover:border-[#4263EB] text-xs font-semibold text-[#172033] cursor-pointer"
                      >
                        Finalize Checkpoint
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
                    ['Time Left', formatDurationMs(overview.event.remainingMs)],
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
                                <div className="w-full h-2 rounded-full bg-[#F1F3F7] overflow-hidden">
                                  <div className="h-full bg-[#4263EB] rounded-full" style={{ width: `${pct}%` }} />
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
                        <span className="text-sm font-semibold text-[#172033]">Pre-Launch Checklist</span>
                        <StatusBadge value={overview.readiness.ready ? 'READY' : 'INCOMPLETE'} tone={overview.readiness.ready ? 'success' : 'warning'} />
                      </div>
                      <div className="space-y-2">
                        {overview.readiness.checks.map((c: { id: string; label: string; ok: boolean; detail: string }) => (
                          <div key={c.id} className="p-2.5 rounded-lg bg-[#F7F8FA] border border-[#E5E9F0] flex items-center justify-between gap-2 text-xs">
                            <div className="flex items-center gap-2 min-w-0">
                              {c.ok ? (
                                <CheckCircle2 className="w-4 h-4 text-[#15966B] shrink-0" />
                              ) : (
                                <AlertTriangle className="w-4 h-4 text-[#D99124] shrink-0" />
                              )}
                              <span className="text-[#172033] truncate">{c.label}</span>
                            </div>
                            <span className="text-[11px] text-[#687386] shrink-0 tabular-nums">{c.detail}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>

                  {/* Live Activity Feed */}
                  <div className="lg:col-span-7 saas-card p-5 space-y-3">
                    <div className="flex items-center gap-2 text-sm font-semibold text-[#172033]">
                      <Activity className="w-4 h-4 text-[#4263EB]" /> Live Event Activity
                    </div>
                    <div className="space-y-2 max-h-[430px] overflow-y-auto text-xs">
                      {overview.recentActivity.length === 0 ? (
                        <div className="text-[#687386] py-6 text-center">No activity events yet.</div>
                      ) : (
                        overview.recentActivity.map((a: any) => (
                          <div key={a.id} className="p-3 rounded-lg bg-[#F7F8FA] border border-[#E5E9F0] flex flex-col sm:flex-row sm:justify-between gap-1">
                            <div>
                              <span className="font-mono font-semibold text-[#4263EB]">{a.event_type}</span>{' '}
                              <span className="text-[#172033]">{a.summary}</span>
                            </div>
                            <span className="text-[#687386] tabular-nums shrink-0">{formatLocalTime(a.created_at)}</span>
                          </div>
                        ))
                      )}
                    </div>
                  </div>
                </div>
              </div>
            ))}

          {/* TEAMS MANAGEMENT */}
          {section === 'teams' && (
            <div className="space-y-5">
              <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
                <form onSubmit={createSingleTeam} className="saas-card p-5 space-y-3">
                  <h3 className="text-sm font-semibold text-[#172033]">Register Team</h3>
                  <input
                    required
                    value={newTeamName}
                    onChange={(e) => setNewTeamName(e.target.value)}
                    placeholder="Team Name"
                    className="w-full px-3 py-2 rounded-lg bg-[#F7F8FA] border border-[#E5E9F0] text-xs"
                  />
                  <input
                    value={newMembers}
                    onChange={(e) => setNewMembers(e.target.value)}
                    placeholder="Members (comma separated)"
                    className="w-full px-3 py-2 rounded-lg bg-[#F7F8FA] border border-[#E5E9F0] text-xs"
                  />
                  <button type="submit" className="w-full py-2.5 rounded-lg bg-[#4263EB] text-white text-xs font-semibold cursor-pointer">
                    Create Team
                  </button>
                </form>

                <div className="saas-card p-5 space-y-3">
                  <h3 className="text-sm font-semibold text-[#172033]">CSV Import (Name,Code,PIN,Members)</h3>
                  <textarea
                    rows={3}
                    value={csvText}
                    onChange={(e) => setCsvText(e.target.value)}
                    placeholder="Team Alpha,,&#10;Team Beta,,"
                    className="w-full px-3 py-2 rounded-lg bg-[#F7F8FA] border border-[#E5E9F0] font-mono text-xs"
                  />
                  <button onClick={() => void importCsv()} className="w-full py-2.5 rounded-lg bg-[#172033] text-white text-xs font-semibold cursor-pointer">
                    Import CSV
                  </button>
                </div>

                <div className="saas-card p-5 space-y-3 flex flex-col justify-between">
                  <div>
                    <h3 className="text-sm font-semibold text-[#172033]">Rehearsal Teams</h3>
                    <p className="text-xs text-[#687386] mt-1">
                      Generate 8 teams with cryptographically random codes and PINs for mock testing.
                    </p>
                  </div>
                  <button
                    onClick={() => void generateRehearsalTeams()}
                    className="w-full py-2.5 rounded-lg bg-white border border-[#E5E9F0] hover:border-[#4263EB] text-xs font-semibold text-[#4263EB] cursor-pointer"
                  >
                    Generate 8 Rehearsal Teams
                  </button>
                </div>
              </div>

              {generatedCreds.length > 0 && (
                <div className="saas-card p-5 border-[#15966B]/40 bg-[#ECFDF5]/60 space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-[#15966B]">
                      Issued Team Credentials (Save Now — PINs are salted &amp; hashed)
                    </span>
                    <button onClick={() => setGeneratedCreds([])} className="text-xs text-[#687386] cursor-pointer">
                      Dismiss
                    </button>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2 text-xs">
                    {generatedCreds.map((c) => (
                      <div key={c.teamCode} className="p-3 rounded-lg bg-white border border-[#E5E9F0]">
                        <div className="font-semibold text-[#172033]">{c.name}</div>
                        <div className="font-mono text-[#4263EB]">Code: {c.teamCode}</div>
                        <div className="font-mono text-[#15966B]">PIN: {c.pin}</div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div className="saas-card p-5 space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <h3 className="text-sm font-semibold text-[#172033]">Registered Teams ({filteredTeams.length})</h3>
                  <div className="flex flex-col sm:flex-row gap-2">
                    <select
                      value={teamStateFilter}
                      onChange={(e) => setTeamStateFilter(e.target.value)}
                      className="px-3 py-2 rounded-lg bg-[#F7F8FA] border border-[#E5E9F0] text-xs"
                    >
                      <option value="ALL">All States</option>
                      {['REGISTERED', 'UNLOCK_ACTIVE', 'BINGO_SEQUENTIAL', 'CHECKPOINT_WAIT', 'BINGO_OPEN', 'REVEAL_ACTIVE', 'FINISHED', 'ELIMINATED'].map((s) => (
                        <option key={s} value={s}>{s}</option>
                      ))}
                    </select>
                    <input
                      value={teamSearch}
                      onChange={(e) => setTeamSearch(e.target.value)}
                      placeholder="Search name or code..."
                      className="px-3 py-2 rounded-lg bg-[#F7F8FA] border border-[#E5E9F0] text-xs sm:w-56"
                    />
                  </div>
                </div>

                {/* Mobile Stacked Cards */}
                <div className="md:hidden space-y-2.5">
                  {filteredTeams.map((t) => (
                    <div key={t.id} className="p-4 rounded-xl bg-[#F7F8FA] border border-[#E5E9F0] space-y-2.5">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="font-semibold text-sm text-[#172033]">{t.name}</div>
                          <div className="font-mono text-xs text-[#4263EB]">{t.teamCode}</div>
                        </div>
                        <StatusBadge value={t.state} />
                      </div>
                      <div className="grid grid-cols-3 gap-2 text-xs text-[#687386] tabular-nums">
                        <span>Tasks: {t.tasksCompletedCount}/25</span>
                        <span>Frags: {t.fragmentsCount}/16</span>
                        <span>Pts: {t.points}</span>
                      </div>
                      <button
                        onClick={() => void openTeamProfile(t.id)}
                        className="w-full py-2 rounded-lg bg-white border border-[#E5E9F0] text-xs font-semibold text-[#172033] cursor-pointer"
                      >
                        Inspect Team Profile
                      </button>
                    </div>
                  ))}
                </div>

                {/* Desktop Table */}
                <div className="hidden md:block overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="text-[#687386] border-b border-[#E5E9F0]">
                      <tr>
                        <th className="py-2 pr-3 font-medium">Team</th>
                        <th className="py-2 pr-3 font-medium">Code</th>
                        <th className="py-2 pr-3 font-medium">State</th>
                        <th className="py-2 pr-3 font-medium">Unlock</th>
                        <th className="py-2 pr-3 font-medium">Tasks</th>
                        <th className="py-2 pr-3 font-medium">Frags</th>
                        <th className="py-2 pr-3 font-medium">Points</th>
                        <th className="py-2 pr-3 font-medium">Conn</th>
                        <th className="py-2 font-medium">Profile</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E5E9F0]">
                      {filteredTeams.map((t) => (
                        <tr key={t.id}>
                          <td className="py-3 pr-3 font-semibold text-[#172033]">{t.name}</td>
                          <td className="py-3 pr-3 font-mono text-[#4263EB]">{t.teamCode}</td>
                          <td className="py-3 pr-3"><StatusBadge value={t.state} /></td>
                          <td className="py-3 pr-3 tabular-nums">{t.unlockCompletedCount}/5</td>
                          <td className="py-3 pr-3 tabular-nums">{t.tasksCompletedCount}/25</td>
                          <td className="py-3 pr-3 tabular-nums">{t.fragmentsCount}/16</td>
                          <td className="py-3 pr-3 tabular-nums font-medium">{t.points}</td>
                          <td className="py-3 pr-3"><StatusBadge value={t.online ? 'ONLINE' : 'OFFLINE'} /></td>
                          <td className="py-3">
                            <button
                              onClick={() => void openTeamProfile(t.id)}
                              className="px-2.5 py-1 rounded-md bg-white border border-[#E5E9F0] hover:border-[#4263EB] text-xs font-medium cursor-pointer"
                            >
                              Inspect
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {section === 'recovery' && <AdminRecoveryPanel teams={teams} onRefreshGlobal={loadAdminData} />}
          {section === 'checkpoint' && <CheckpointPanel onRefreshGlobal={loadAdminData} />}
          {section === 'tasks' && <TasksPanel />}
          {section === 'fragments' && <FragmentsPanel />}
          {section === 'stations' && <StationsPanel />}
          {section === 'volunteer' && <VolunteerWorkspace displayName={staff.displayName} role={staff.role} />}
          {section === 'settings' && <SettingsAndScoringPanel teams={teams} onRefreshGlobal={loadAdminData} />}
          {section === 'logs' && <ActivityAndExportsPanel />}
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
                <div className="text-lg font-bold tabular-nums">{selectedProfile.sessions.length}</div>
              </div>
            </div>

            <div className="space-y-2">
              <div className="text-xs font-semibold text-[#172033]">Recent Activity</div>
              <div className="space-y-1.5 max-h-56 overflow-y-auto text-xs">
                {selectedProfile.activity.map((a: any) => (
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
    </div>
  );
}
