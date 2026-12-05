import { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, History, MapPin, Search, ShieldCheck, XCircle } from 'lucide-react';
import { apiRequest, ApiError, newIdempotencyKey } from '../../lib/api';
import { formatLocalTime } from '../../lib/time';
import { StatusBadge } from '../ui/StatusBadge';
import { useToast } from '../ui/ToastProvider';

interface StationInfo {
  id: string;
  code: string;
  name: string;
  location_label: string;
  description: string;
  tasks: Array<{ id: string; code: string; title: string; prompt: string }>;
}

interface TeamSearchItem {
  id: string;
  teamCode: string;
  name: string;
  state: string;
  qualificationStatus: string;
}

interface EligibleTask {
  taskId: string;
  code: string;
  title: string;
  prompt: string;
  status: string;
  eligible: boolean;
  completedAt: string | null;
}

export function VolunteerWorkspace({ displayName, role }: { displayName: string; role: string }) {
  const { pushToast } = useToast();
  const [stations, setStations] = useState<StationInfo[]>([]);
  const [selectedStationId, setSelectedStationId] = useState<string>('');
  const [lockedStationId, setLockedStationId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [teams, setTeams] = useState<TeamSearchItem[]>([]);
  const [selectedTeam, setSelectedTeam] = useState<TeamSearchItem | null>(null);
  const [eligibleTasks, setEligibleTasks] = useState<EligibleTask[]>([]);
  const [eventStatus, setEventStatus] = useState<string>('READY');
  const [notes, setNotes] = useState('');
  const [busyTaskId, setBusyTaskId] = useState<string | null>(null);
  const [history, setHistory] = useState<Array<Record<string, unknown>>>([]);

  const loadStationsAndHistory = useCallback(async () => {
    try {
      const [stRes, histRes] = await Promise.all([
        apiRequest<{ assignedStationId: string | null; stations: StationInfo[] }>('/api/volunteer/stations', {
          authKind: 'staff',
        }),
        apiRequest<{ history: Array<Record<string, unknown>> }>('/api/volunteer/history', { authKind: 'staff' }),
      ]);
      setStations(stRes.stations);
      setLockedStationId(role === 'STATION_VOLUNTEER' ? stRes.assignedStationId : null);
      setSelectedStationId((prev) => prev || stRes.assignedStationId || stRes.stations[0]?.id || '');
      setHistory(histRes.history);
    } catch {}
  }, [role]);

  const searchTeams = useCallback(async (q: string) => {
    try {
      const res = await apiRequest<{ teams: TeamSearchItem[] }>(
        `/api/volunteer/teams/search?q=${encodeURIComponent(q)}`,
        { authKind: 'staff' }
      );
      setTeams(res.teams);
    } catch {}
  }, []);

  const loadTeamEligible = useCallback(async (teamId: string, stationId: string) => {
    try {
      const res = await apiRequest<{ team: TeamSearchItem; eventStatus: string; tasks: EligibleTask[] }>(
        `/api/volunteer/team/${encodeURIComponent(teamId)}/eligible?stationId=${encodeURIComponent(stationId)}`,
        { authKind: 'staff' }
      );
      setSelectedTeam(res.team);
      setEventStatus(res.eventStatus);
      setEligibleTasks(res.tasks);
    } catch (err) {
      pushToast('error', err instanceof ApiError ? err.message : 'Unable to fetch team tasks.');
    }
  }, [pushToast]);

  useEffect(() => {
    void loadStationsAndHistory();
    void searchTeams('');
  }, [loadStationsAndHistory, searchTeams]);

  useEffect(() => {
    if (selectedTeam && selectedStationId) {
      void loadTeamEligible(selectedTeam.id, selectedStationId);
    }
  }, [selectedStationId, selectedTeam?.id, loadTeamEligible]);

  async function handleDecision(taskId: string, decision: 'APPROVED' | 'REJECTED') {
    if (!selectedTeam) return;
    setBusyTaskId(taskId);
    try {
      const res = await apiRequest<{ ok: boolean; duplicate?: boolean; message?: string }>('/api/volunteer/approve', {
        method: 'POST',
        authKind: 'staff',
        body: {
          teamId: selectedTeam.id,
          taskId,
          stationId: selectedStationId,
          decision,
          notes: notes.trim() || undefined,
          idempotencyKey: newIdempotencyKey(),
        },
      });
      pushToast(
        'success',
        res.duplicate ? res.message || 'Already completed.' : `${decision} recorded for ${selectedTeam.name}.`
      );
      setNotes('');
      await Promise.all([loadTeamEligible(selectedTeam.id, selectedStationId), loadStationsAndHistory()]);
    } catch (err) {
      pushToast('error', err instanceof ApiError ? err.message : 'Verification failed.');
    } finally {
      setBusyTaskId(null);
    }
  }

  const activeStation = stations.find((s) => s.id === selectedStationId);

  return (
    <div className="space-y-5">
      {/* Station Header */}
      <div className="saas-card p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <div className="text-xs font-semibold uppercase tracking-wider text-[#4263EB]">Station Verification Desk</div>
          <h2 className="text-xl font-bold text-[#172033] mt-0.5">{displayName}</h2>
          <p className="text-xs text-[#687386] mt-0.5">
            Verify physical challenges for eligible teams. Duplicate approvals do not double-count progress.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <MapPin className="w-4 h-4 text-[#4263EB] shrink-0" />
          <select
            value={selectedStationId}
            disabled={Boolean(lockedStationId)}
            onChange={(e) => setSelectedStationId(e.target.value)}
            className="w-full sm:w-auto px-3 py-2 rounded-lg bg-[#F7F8FA] border border-[#E5E9F0] text-xs font-medium text-[#172033] disabled:opacity-75"
          >
            {stations.map((s) => (
              <option key={s.id} value={s.id}>
                {s.code} — {s.name} ({s.location_label})
              </option>
            ))}
          </select>
        </div>
      </div>

      {activeStation && (
        <div className="saas-card p-4 flex flex-wrap items-center gap-2">
          <span className="text-xs font-medium text-[#687386] mr-1">Assigned Tasks:</span>
          {activeStation.tasks.map((t) => (
            <span key={t.id} className="px-2.5 py-1 rounded-md bg-[#F7F8FA] border border-[#E5E9F0] text-xs text-[#172033]">
              <strong className="font-mono text-[#4263EB]">{t.code}</strong> {t.title}
            </span>
          ))}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Team Lookup */}
        <div className="lg:col-span-5 saas-card p-5 space-y-3">
          <h3 className="text-sm font-semibold text-[#172033]">1. Find Team</h3>
          <div className="relative">
            <Search className="w-4 h-4 text-[#687386] absolute left-3 top-3" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                void searchTeams(e.target.value);
              }}
              placeholder="Search team name or code..."
              className="w-full pl-9 pr-3 py-2.5 rounded-lg bg-[#F7F8FA] border border-[#E5E9F0] text-sm text-[#172033] focus:bg-white focus:border-[#4263EB] focus:outline-none"
            />
          </div>

          <div className="space-y-2 max-h-80 overflow-y-auto pr-1">
            {teams.length === 0 ? (
              <div className="py-8 text-center text-xs text-[#687386]">No teams match your search.</div>
            ) : (
              teams.map((t) => (
                <button
                  key={t.id}
                  onClick={() => void loadTeamEligible(t.id, selectedStationId)}
                  className={`w-full p-3 rounded-lg border text-left flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                    selectedTeam?.id === t.id
                      ? 'bg-[#EEF2FF] border-[#4263EB]'
                      : 'bg-white border-[#E5E9F0] hover:bg-[#F7F8FA]'
                  }`}
                >
                  <div className="min-w-0">
                    <div className="text-sm font-semibold text-[#172033] truncate">{t.name}</div>
                    <div className="font-mono text-xs text-[#687386]">{t.teamCode}</div>
                  </div>
                  <StatusBadge value={t.state} />
                </button>
              ))
            )}
          </div>
        </div>

        {/* Eligible Verification Tasks */}
        <div className="lg:col-span-7 saas-card p-5 space-y-4">
          <h3 className="text-sm font-semibold text-[#172033]">2. Verify Station Tasks</h3>

          {!selectedTeam ? (
            <div className="p-8 text-center text-sm text-[#687386] bg-[#F7F8FA] border border-dashed border-[#E5E9F0] rounded-xl">
              Select a team from the list to inspect station task eligibility.
            </div>
          ) : (
            <div className="space-y-4">
              <div className="p-3.5 rounded-lg bg-[#F7F8FA] border border-[#E5E9F0] flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="text-sm font-bold text-[#172033]">
                    {selectedTeam.name} <span className="font-mono text-xs text-[#687386]">({selectedTeam.teamCode})</span>
                  </div>
                  <div className="text-xs text-[#687386] mt-0.5">
                    Event: {eventStatus} &bull; Qualification: {selectedTeam.qualificationStatus}
                  </div>
                </div>
                <StatusBadge value={selectedTeam.state} />
              </div>

              <input
                type="text"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Optional verification note (e.g. Won best of 3)"
                className="w-full px-3 py-2.5 rounded-lg bg-[#F7F8FA] border border-[#E5E9F0] text-sm text-[#172033] focus:bg-white focus:border-[#4263EB] focus:outline-none"
              />

              <div className="space-y-3">
                {eligibleTasks.map((t) => (
                  <div key={t.taskId} className="p-4 rounded-xl bg-white border border-[#E5E9F0] space-y-3">
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <span className="font-mono text-xs font-semibold text-[#4263EB]">{t.code}</span>
                        <div className="text-sm font-semibold text-[#172033]">{t.title}</div>
                        <p className="text-xs text-[#687386] mt-1">{t.prompt}</p>
                      </div>
                      <StatusBadge value={t.status} />
                    </div>

                    {t.status === 'COMPLETED' ? (
                      <div className="text-xs font-medium text-[#15966B] flex items-center gap-1.5">
                        <ShieldCheck className="w-4 h-4" /> Verified at {formatLocalTime(t.completedAt)}
                      </div>
                    ) : t.eligible ? (
                      <div className="flex flex-col sm:flex-row gap-2">
                        <button
                          onClick={() => void handleDecision(t.taskId, 'APPROVED')}
                          disabled={busyTaskId === t.taskId}
                          className="flex-1 py-2.5 px-4 rounded-lg bg-[#15966B] hover:opacity-95 text-white text-xs font-semibold disabled:opacity-50 cursor-pointer inline-flex items-center justify-center gap-1.5"
                        >
                          <CheckCircle2 className="w-4 h-4" /> Approve Completion
                        </button>
                        <button
                          onClick={() => void handleDecision(t.taskId, 'REJECTED')}
                          disabled={busyTaskId === t.taskId}
                          className="py-2.5 px-4 rounded-lg bg-white border border-[#D94B55]/40 text-[#D94B55] hover:bg-[#FEF2F2] text-xs font-semibold cursor-pointer inline-flex items-center justify-center gap-1.5"
                        >
                          <XCircle className="w-4 h-4" /> Reject
                        </button>
                      </div>
                    ) : (
                      <div className="text-xs text-[#687386]">
                        Not yet eligible (requires Checkpoint 1 survival and running event).
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Approval History */}
      <div className="saas-card p-5 space-y-3">
        <div className="flex items-center gap-2 text-sm font-semibold text-[#172033]">
          <History className="w-4 h-4 text-[#4263EB]" /> Recent Approval History
        </div>

        {history.length === 0 ? (
          <div className="text-xs text-[#687386] py-4">No verifications recorded yet.</div>
        ) : (
          <>
            {/* Mobile cards */}
            <div className="md:hidden space-y-2">
              {history.map((h) => (
                <div key={String(h.id)} className="p-3 rounded-lg bg-[#F7F8FA] border border-[#E5E9F0] space-y-1 text-xs">
                  <div className="flex justify-between items-center">
                    <span className="font-semibold text-[#172033]">{String(h.teamName)}</span>
                    <StatusBadge value={String(h.decision)} />
                  </div>
                  <div className="text-[#687386]">
                    <span className="font-mono text-[#4263EB]">{String(h.taskCode)}</span> &bull; {String(h.stationName || '—')} &bull;{' '}
                    {formatLocalTime(String(h.created_at))}
                  </div>
                </div>
              ))}
            </div>

            {/* Desktop table */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="text-[#687386] border-b border-[#E5E9F0]">
                  <tr>
                    <th className="py-2 pr-3 font-medium">Time</th>
                    <th className="py-2 pr-3 font-medium">Team</th>
                    <th className="py-2 pr-3 font-medium">Task</th>
                    <th className="py-2 pr-3 font-medium">Station</th>
                    <th className="py-2 pr-3 font-medium">Decision</th>
                    <th className="py-2 font-medium">Notes</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E5E9F0]">
                  {history.map((h) => (
                    <tr key={String(h.id)}>
                      <td className="py-2.5 pr-3 text-[#687386] tabular-nums">{formatLocalTime(String(h.created_at))}</td>
                      <td className="py-2.5 pr-3 font-medium text-[#172033]">{String(h.teamName)}</td>
                      <td className="py-2.5 pr-3 font-mono text-[#4263EB]">{String(h.taskCode)}</td>
                      <td className="py-2.5 pr-3 text-[#687386]">{String(h.stationName || '—')}</td>
                      <td className="py-2.5 pr-3">
                        <StatusBadge value={String(h.decision)} />
                      </td>
                      <td className="py-2.5 text-[#687386]">{String(h.notes || '—')}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
