import { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  Copy,
  KeyRound,
  Plus,
  QrCode,
  RefreshCw,
  ShieldCheck,
  Trash2,
  UserCheck,
} from 'lucide-react';
import { ApiError, apiRequest } from '../../lib/api';
import { formatLocalTime } from '../../lib/time';
import { ConfirmDialog } from '../ui/ConfirmDialog';
import { useToast } from '../ui/ToastProvider';

interface StationRow {
  id: string;
  code: string;
  name: string;
  location_label: string;
}

interface StaffRow {
  id: string;
  username: string;
  display_name: string;
  role: string;
  assigned_station_id: string | null;
  active: number;
  deleted_at?: string | null;
}

interface ScanLogRow {
  id: string;
  volunteer_id: string;
  volunteer_name: string;
  station_name: string | null;
  station_code: string | null;
  team_name: string | null;
  task_code: string | null;
  task_title: string | null;
  outcome: string;
  message: string;
  created_at: string;
}

export function VolunteerManagerPanel() {
  const { pushToast } = useToast();
  const [stations, setStations] = useState<StationRow[]>([]);
  const [volunteers, setVolunteers] = useState<StaffRow[]>([]);
  const [scans, setScans] = useState<ScanLogRow[]>([]);
  const [outcomeFilter, setOutcomeFilter] = useState<string>('ALL');

  const [displayName, setDisplayName] = useState('');
  const [assignedStationId, setAssignedStationId] = useState('');
  const [busy, setBusy] = useState(false);

  // One-time revealed Volunteer Access Code banner (since access codes are hashed)
  const [issuedCodeBanner, setIssuedCodeBanner] = useState<{ displayName: string; accessCode: string } | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<StaffRow | null>(null);

  const loadAll = useCallback(async () => {
    try {
      const [stRes, scanRes] = await Promise.all([
        apiRequest<{ stations: StationRow[]; staff: StaffRow[] }>('/api/admin/stations', { authKind: 'staff' }),
        apiRequest<{ scans: ScanLogRow[] }>('/api/admin/volunteers/scan-history', { authKind: 'staff' }),
      ]);
      setStations(stRes.stations);
      setVolunteers(stRes.staff.filter((u) => u.role === 'STATION_VOLUNTEER' && !u.deleted_at));
      setScans(scanRes.scans);
    } catch {
      // ignore transient errors
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  async function handleCreateVolunteer(e: React.FormEvent) {
    e.preventDefault();
    if (!displayName.trim()) return;
    setBusy(true);
    try {
      const res = await apiRequest<{
        volunteer: { id: string; displayName: string; assignedStationId: string | null; accessCode: string };
      }>('/api/admin/volunteers', {
        method: 'POST',
        authKind: 'staff',
        body: {
          displayName: displayName.trim(),
          assignedStationId: assignedStationId || null,
        },
      });
      setIssuedCodeBanner({
        displayName: res.volunteer.displayName,
        accessCode: res.volunteer.accessCode,
      });
      setDisplayName('');
      pushToast('success', `Created volunteer "${res.volunteer.displayName}". Save the generated Access Code!`);
      await loadAll();
    } catch (err) {
      pushToast('error', err instanceof ApiError ? err.message : 'Failed to create volunteer');
    } finally {
      setBusy(false);
    }
  }

  async function handleRegenerateCode(vol: StaffRow) {
    try {
      const res = await apiRequest<{ ok: boolean; accessCode: string }>(
        `/api/admin/volunteers/${vol.id}/regenerate-code`,
        { method: 'POST', authKind: 'staff' }
      );
      setIssuedCodeBanner({ displayName: vol.display_name, accessCode: res.accessCode });
      pushToast('success', `New access code issued for ${vol.display_name}`);
      await loadAll();
    } catch (err) {
      pushToast('error', err instanceof ApiError ? err.message : 'Failed to regenerate code');
    }
  }

  async function handleToggleActive(vol: StaffRow) {
    try {
      await apiRequest(`/api/admin/staff/${vol.id}`, {
        method: 'PUT',
        authKind: 'staff',
        body: { active: !vol.active },
      });
      pushToast('success', `${vol.display_name} ${vol.active ? 'disabled' : 'enabled'}.`);
      await loadAll();
    } catch (err) {
      pushToast('error', err instanceof ApiError ? err.message : 'Failed to update status');
    }
  }

  async function handleStationChange(volId: string, stationId: string) {
    try {
      await apiRequest(`/api/admin/staff/${volId}`, {
        method: 'PUT',
        authKind: 'staff',
        body: { assignedStationId: stationId || null },
      });
      pushToast('success', 'Station assignment updated.');
      await loadAll();
    } catch (err) {
      pushToast('error', err instanceof ApiError ? err.message : 'Failed to change station');
    }
  }

  async function handleDeleteVolunteer() {
    if (!deleteTarget) return;
    try {
      await apiRequest(`/api/admin/volunteers/${deleteTarget.id}`, {
        method: 'DELETE',
        authKind: 'staff',
      });
      pushToast('success', `Volunteer ${deleteTarget.display_name} deleted (scan history preserved).`);
      setDeleteTarget(null);
      await loadAll();
    } catch (err) {
      pushToast('error', err instanceof ApiError ? err.message : 'Failed to delete volunteer');
    }
  }

  function copyCode(text: string) {
    navigator.clipboard?.writeText(text).then(
      () => pushToast('info', 'Copied Volunteer Access Code to clipboard.'),
      () => {}
    );
  }

  const filteredScans = outcomeFilter === 'ALL' ? scans : scans.filter((s) => s.outcome === outcomeFilter);

  return (
    <div className="space-y-5">
      {/* One-time Issued Code Banner */}
      {issuedCodeBanner && (
        <div className="rounded-xl bg-[#E8F5EF] border-2 border-[#2E6F5E] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="space-y-1">
            <div className="text-xs font-extrabold uppercase tracking-wider text-[#1D5B4B] inline-flex items-center gap-1.5">
              <KeyRound className="w-4 h-4" /> New Volunteer Access Code Issued (Save Now)
            </div>
            <div className="text-sm text-[#17364C]">
              Volunteer: <strong>{issuedCodeBanner.displayName}</strong> &bull; Code:{' '}
              <span className="font-mono font-extrabold text-[#004B59] bg-white px-2.5 py-0.5 rounded border border-[#2E6F5E]/30">
                {issuedCodeBanner.accessCode}
              </span>
            </div>
            <p className="text-[11px] text-[#344B5E]">
              Share this single-field code only with this volunteer for login at the hidden <code className="font-mono">/volunteer</code> scanner route.
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => copyCode(issuedCodeBanner.accessCode)}
              className="px-3 py-1.5 rounded-lg bg-white border border-[#2E6F5E]/40 text-xs font-bold text-[#1D5B4B] inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Copy className="w-3.5 h-3.5" /> Copy
            </button>
            <button
              type="button"
              onClick={() => setIssuedCodeBanner(null)}
              className="px-3 py-1.5 rounded-lg text-xs text-[#5A6E7E] hover:text-[#17364C] cursor-pointer"
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Create Volunteer + Manage List */}
        <div className="lg:col-span-5 saas-card p-5 space-y-4">
          <div className="border-b border-[#E3DCCB] pb-3">
            <h3 className="text-sm font-bold text-[#17364C] inline-flex items-center gap-2">
              <UserCheck className="w-4 h-4 text-[#004B59]" /> Volunteer Access &amp; Station Manager
            </h3>
            <p className="text-xs text-[#5A6E7E] mt-0.5">
              Volunteers sign in with a single access code and can verify challenges strictly by QR scan.
            </p>
          </div>

          <form onSubmit={handleCreateVolunteer} className="space-y-2.5">
            <input
              type="text"
              required
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              placeholder="Volunteer Full Name (e.g. Ananya Rao)"
              className="w-full px-3 py-2 rounded-lg bg-[#FFFDF8] border border-[#D7C9AA] text-xs text-[#17364C] focus:border-[#004B59] focus:outline-none"
            />
            <div className="flex gap-2">
              <select
                value={assignedStationId}
                onChange={(e) => setAssignedStationId(e.target.value)}
                className="flex-1 px-3 py-2 rounded-lg bg-[#FFFDF8] border border-[#D7C9AA] text-xs text-[#17364C]"
              >
                <option value="">All Stations (Roaming Volunteer)</option>
                {stations.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.code} — {s.name}
                  </option>
                ))}
              </select>
              <button
                type="submit"
                disabled={busy}
                className="px-4 py-2 rounded-lg bg-[#004B59] hover:bg-[#003A48] text-[#FFF4DF] text-xs font-bold inline-flex items-center gap-1 cursor-pointer shrink-0"
              >
                <Plus className="w-3.5 h-3.5" /> Add
              </button>
            </div>
          </form>

          <div className="space-y-2.5 max-h-[420px] overflow-y-auto pt-1">
            {volunteers.map((v) => (
              <div
                key={v.id}
                className={`p-3 rounded-xl border text-xs space-y-2 ${
                  v.active ? 'bg-[#FFFDF8] border-[#E3DCCB]' : 'bg-[#F5F2EA] border-[#D8D0BE] opacity-75'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="font-bold text-[#17364C] flex items-center gap-1.5">
                      {v.display_name}
                      {!v.active && (
                        <span className="px-1.5 py-0.5 rounded bg-[#FEECEC] text-[#B4232C] text-[10px] font-bold">
                          DISABLED
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] font-mono text-[#5A6E7E]">{v.username}</div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setDeleteTarget(v)}
                    title="Soft delete volunteer (audit log preserved)"
                    className="p-1.5 rounded-md text-[#B4232C] hover:bg-[#FEECEC] cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <select
                    value={v.assigned_station_id || ''}
                    onChange={(e) => void handleStationChange(v.id, e.target.value)}
                    className="flex-1 min-w-[140px] px-2.5 py-1.5 rounded-lg bg-white border border-[#D7C9AA] text-[11px]"
                  >
                    <option value="">Roaming (All Stations)</option>
                    {stations.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.code} — {s.name}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    onClick={() => void handleRegenerateCode(v)}
                    className="px-2.5 py-1.5 rounded-lg bg-[#FFF6DB] hover:bg-[#FFEBB3] border border-[#D9AE39]/45 text-[#8F6510] text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
                  >
                    <RefreshCw className="w-3 h-3" /> New Code
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleToggleActive(v)}
                    className={`px-2.5 py-1.5 rounded-lg border text-[11px] font-bold cursor-pointer ${
                      v.active
                        ? 'bg-white border-[#D7C9AA] text-[#4E6272] hover:text-[#B4232C]'
                        : 'bg-[#E8F5EF] border-[#2E6F5E]/30 text-[#1D5B4B]'
                    }`}
                  >
                    {v.active ? 'Disable' : 'Enable'}
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Full QR Scan Verification Audit Log */}
        <div className="lg:col-span-7 saas-card p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E3DCCB] pb-3">
            <div>
              <h3 className="text-sm font-bold text-[#17364C] inline-flex items-center gap-2">
                <QrCode className="w-4 h-4 text-[#004B59]" /> Complete Volunteer QR Scan History ({filteredScans.length})
              </h3>
              <p className="text-xs text-[#5A6E7E]">
                Every scan attempt recorded chronologically — approved, duplicate, expired, or wrong-station.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <select
                value={outcomeFilter}
                onChange={(e) => setOutcomeFilter(e.target.value)}
                className="px-2.5 py-1.5 rounded-lg bg-[#FFFDF8] border border-[#D7C9AA] text-xs"
              >
                <option value="ALL">All Outcomes</option>
                <option value="APPROVED">Approved</option>
                <option value="ALREADY_VERIFIED">Already Verified</option>
                <option value="EXPIRED_QR">Expired QR</option>
                <option value="WRONG_STATION">Wrong Station</option>
                <option value="INVALID_QR">Invalid QR</option>
              </select>
              <button
                type="button"
                onClick={() => void loadAll()}
                className="px-2.5 py-1.5 rounded-lg bg-[#FFF9EE] border border-[#D9AE39]/40 text-xs font-bold text-[#004B59] cursor-pointer"
              >
                Refresh
              </button>
            </div>
          </div>

          <div className="space-y-2 max-h-[500px] overflow-y-auto">
            {filteredScans.length === 0 ? (
              <div className="py-10 text-center text-xs text-[#5A6E7E]">
                No volunteer QR scans recorded yet.
              </div>
            ) : (
              filteredScans.map((s) => (
                <div
                  key={s.id}
                  className="p-3 rounded-xl bg-[#FFFDF8] border border-[#E3DCCB] flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                >
                  <div className="space-y-0.5 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`px-2 py-0.5 rounded font-bold text-[10px] ${
                          s.outcome === 'APPROVED'
                            ? 'bg-[#E8F5EF] text-[#1D5B4B]'
                            : s.outcome === 'ALREADY_VERIFIED'
                              ? 'bg-[#FFF6DB] text-[#8F6510]'
                              : 'bg-[#FEECEC] text-[#B4232C]'
                        }`}
                      >
                        {s.outcome}
                      </span>
                      <span className="font-bold text-[#17364C]">{s.volunteer_name}</span>
                      {s.station_name && <span className="text-[#5A6E7E]">@ {s.station_name}</span>}
                    </div>
                    <div className="text-[#344B5E]">
                      {s.team_name ? (
                        <>
                          <strong>{s.team_name}</strong> &bull; {s.task_code} ({s.task_title})
                        </>
                      ) : (
                        s.message
                      )}
                    </div>
                  </div>
                  <div className="text-[11px] text-[#5A6E7E] tabular-nums shrink-0">
                    {formatLocalTime(s.created_at)}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Delete Volunteer Account?"
        description={`Deletes volunteer login access for ${deleteTarget?.display_name || ''}. All historical QR verification approvals and scan logs remain permanently preserved in the audit trail.`}
        confirmLabel="Delete Volunteer"
        variant="danger"
        onConfirm={handleDeleteVolunteer}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}
