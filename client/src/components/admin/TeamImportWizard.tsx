import { useMemo, useState } from 'react';
import * as XLSX from 'xlsx';
import { AlertTriangle, CheckCircle2, Download, FileSpreadsheet, Upload } from 'lucide-react';
import { ApiError, apiRequest } from '../../lib/api';
import { useToast } from '../ui/ToastProvider';

interface IssuedCredentialRow {
  id: string;
  teamCode: string;
  name: string;
  leaderEmail: string;
  members: string[];
  unlockSetNumber?: number;
}

interface ImportReportResponse {
  report: {
    totalRows: number;
    importedCount: number;
    skippedDuplicatesCount: number;
    errorCount: number;
  };
  created: IssuedCredentialRow[];
  skippedDuplicates: Array<{ row: number; name: string; leaderEmail: string; reason: string }>;
  errors: Array<{ row: number; name: string; leaderEmail: string; error: string }>;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function guessColumn(headers: string[], candidates: string[]): string {
  const lower = headers.map((h) => ({ orig: h, norm: h.toLowerCase().replace(/[^a-z0-9]/g, '') }));
  for (const c of candidates) {
    const found = lower.find((h) => h.norm.includes(c));
    if (found) return found.orig;
  }
  return '';
}

export function TeamImportWizard({
  eventStatus,
  onImported,
}: {
  eventStatus: string;
  onImported: (createdCreds: IssuedCredentialRow[]) => Promise<void>;
}) {
  const { pushToast } = useToast();
  const [fileName, setFileName] = useState<string>('');
  const [headers, setHeaders] = useState<string[]>([]);
  const [rawRows, setRawRows] = useState<Array<Record<string, unknown>>>([]);
  const [teamCol, setTeamCol] = useState<string>('');
  const [emailCol, setEmailCol] = useState<string>('');
  const [membersCol, setMembersCol] = useState<string>('');
  const [overrideFrozen, setOverrideFrozen] = useState(false);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [report, setReport] = useState<ImportReportResponse | null>(null);

  async function handleFileSelect(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setReport(null);
    setFileName(file.name);
    try {
      const buf = await file.arrayBuffer();
      const wb = XLSX.read(buf, { type: 'array' });
      const firstSheet = wb.SheetNames[0];
      if (!firstSheet) {
        pushToast('error', 'Spreadsheet contains no worksheets.');
        return;
      }
      const ws = wb.Sheets[firstSheet];
      const json = XLSX.utils.sheet_to_json<Record<string, unknown>>(ws, { defval: '' });
      if (json.length === 0) {
        pushToast('error', 'No data rows found in spreadsheet.');
        return;
      }
      const cols = Object.keys(json[0]);
      setHeaders(cols);
      setRawRows(json);
      setTeamCol(guessColumn(cols, ['teamname', 'team', 'name', 'squad']) || cols[0] || '');
      setEmailCol(guessColumn(cols, ['leaderemail', 'email', 'mail', 'contact']) || cols[1] || '');
      setMembersCol(guessColumn(cols, ['member', 'participant', 'teammate']));
      pushToast('success', `Loaded ${json.length} rows from "${file.name}". Verify column mapping below.`);
    } catch {
      pushToast('error', 'Could not parse spreadsheet file. Please upload a valid .xlsx or .csv.');
    }
  }

  const mappedPreview = useMemo(() => {
    if (!teamCol || !emailCol) return [];
    const seenEmails = new Set<string>();
    const seenNames = new Set<string>();

    return rawRows.map((r, idx) => {
      const name = String(r[teamCol] ?? '').trim();
      const leaderEmail = String(r[emailCol] ?? '').trim().toLowerCase();
      const rawMembers = membersCol ? String(r[membersCol] ?? '') : '';
      const members = rawMembers
        .split(/[,;|]+/)
        .map((m) => m.trim())
        .filter(Boolean);

      let issue: string | null = null;
      if (!name) issue = 'Missing Team Name';
      else if (!EMAIL_RE.test(leaderEmail)) issue = 'Invalid Email';
      else if (seenNames.has(name.toLowerCase())) issue = 'Duplicate Team Name in sheet';
      else if (seenEmails.has(leaderEmail)) issue = 'Duplicate Email in sheet';

      if (name) seenNames.add(name.toLowerCase());
      if (leaderEmail) seenEmails.add(leaderEmail);

      return { rowNum: idx + 1, name, leaderEmail, members, issue };
    });
  }, [rawRows, teamCol, emailCol, membersCol]);

  async function handleRunImport() {
    if (mappedPreview.length === 0) return;
    setBusy(true);
    try {
      const res = await apiRequest<ImportReportResponse>('/api/admin/teams/import-structured', {
        method: 'POST',
        authKind: 'staff',
        body: {
          rows: mappedPreview.map((r) => ({
            name: r.name,
            leaderEmail: r.leaderEmail,
            members: r.members,
          })),
          overrideFrozen,
          reason: reason || `Spreadsheet import (${fileName})`,
        },
      });
      setReport(res);
      pushToast(
        'success',
        `Imported ${res.report.importedCount} teams (${res.report.skippedDuplicatesCount} duplicates skipped, ${res.report.errorCount} errors).`
      );
      await onImported(res.created);
    } catch (err) {
      pushToast('error', err instanceof ApiError ? err.message : 'Excel team import failed');
    } finally {
      setBusy(false);
    }
  }

  function downloadCredentialsCsv(rows: IssuedCredentialRow[]) {
    const header = ['Team Name', 'Leader Email', 'Team Code', 'Assigned Riddle Set', 'Members'];
    const lines = [
      header.join(','),
      ...rows.map((r) =>
        [
          `"${r.name.replace(/"/g, '""')}"`,
          `"${r.leaderEmail}"`,
          `"${r.teamCode}"`,
          `"Set ${r.unlockSetNumber || 1}"`,
          `"${r.members.join('; ').replace(/"/g, '""')}"`,
        ].join(',')
      ),
    ];
    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `fullhouse-registered-teams-${Date.now()}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  const isLocked = eventStatus === 'RUNNING' || eventStatus === 'PAUSED';

  return (
    <div className="saas-card p-5 space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-[#E3DCCB] pb-3">
        <div>
          <h3 className="text-sm font-bold text-[#17364C] inline-flex items-center gap-2">
            <FileSpreadsheet className="w-4 h-4 text-[#004B59]" /> Import Registered Teams (Excel / CSV)
          </h3>
          <p className="text-xs text-[#5A6E7E]">
            Upload <code className="font-mono">.xlsx</code> or <code className="font-mono">.csv</code> with Team Name, Team Leader Email, and Members. Teams authenticate via Leader Email + the configured Common Team Access Code.
          </p>
        </div>

        <label className="px-4 py-2 rounded-lg bg-[#004B59] hover:bg-[#003A48] text-[#FFF4DF] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer shrink-0">
          <Upload className="w-3.5 h-3.5 text-[#D9AE39]" /> Choose Spreadsheet
          <input type="file" accept=".xlsx,.xls,.csv" onChange={handleFileSelect} className="hidden" />
        </label>
      </div>

      {headers.length > 0 && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
            <div>
              <label className="block font-bold text-[#17364C] mb-1">Team Name Column</label>
              <select value={teamCol} onChange={(e) => setTeamCol(e.target.value)} className="w-full px-3 py-2 rounded-lg bg-[#FFFDF8] border border-[#D7C9AA]">
                <option value="">Select column...</option>
                {headers.map((h) => (
                  <option key={h} value={h}>{h}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block font-bold text-[#17364C] mb-1">Team Leader Email Column</label>
              <select value={emailCol} onChange={(e) => setEmailCol(e.target.value)} className="w-full px-3 py-2 rounded-lg bg-[#FFFDF8] border border-[#D7C9AA]">
                <option value="">Select column...</option>
                {headers.map((h) => (
                  <option key={h} value={h}>{h}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block font-bold text-[#17364C] mb-1">Members Column (Optional)</label>
              <select value={membersCol} onChange={(e) => setMembersCol(e.target.value)} className="w-full px-3 py-2 rounded-lg bg-[#FFFDF8] border border-[#D7C9AA]">
                <option value="">None</option>
                {headers.map((h) => (
                  <option key={h} value={h}>{h}</option>
                ))}
              </select>
            </div>
          </div>

          {isLocked && (
            <div className="rounded-xl bg-[#FFF6DB] border border-[#D9AE39] p-3 text-xs space-y-2">
              <div className="font-bold text-[#8F6510] flex items-center gap-1.5">
                <AlertTriangle className="w-4 h-4 shrink-0" /> Event is currently {eventStatus} — Team roster is frozen by default
              </div>
              <div className="flex flex-col sm:flex-row gap-2">
                <label className="inline-flex items-center gap-2 font-semibold text-[#17364C] cursor-pointer">
                  <input type="checkbox" checked={overrideFrozen} onChange={(e) => setOverrideFrozen(e.target.checked)} />
                  Override Roster Lock (Audited)
                </label>
                {overrideFrozen && (
                  <input
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                    placeholder="Reason for mid-event import..."
                    className="flex-1 px-3 py-1.5 rounded-lg bg-white border border-[#D7C9AA]"
                  />
                )}
              </div>
            </div>
          )}

          {/* Validation Preview Table (First 8 rows) */}
          <div className="overflow-x-auto border border-[#E3DCCB] rounded-xl">
            <table className="w-full text-left text-xs">
              <thead className="bg-[#FFF9EE] text-[#5A6E7E] border-b border-[#E3DCCB]">
                <tr>
                  <th className="py-2 px-3">#</th>
                  <th className="py-2 px-3">Team Name</th>
                  <th className="py-2 px-3">Leader Email</th>
                  <th className="py-2 px-3">Members</th>
                  <th className="py-2 px-3">Validation</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EFE7D6]">
                {mappedPreview.slice(0, 8).map((r) => (
                  <tr key={r.rowNum} className={r.issue ? 'bg-[#FEECEC]/50' : ''}>
                    <td className="py-2 px-3 font-mono">{r.rowNum}</td>
                    <td className="py-2 px-3 font-semibold">{r.name || '—'}</td>
                    <td className="py-2 px-3 font-mono">{r.leaderEmail || '—'}</td>
                    <td className="py-2 px-3 text-[#5A6E7E]">{r.members.join(', ') || '—'}</td>
                    <td className="py-2 px-3">
                      {r.issue ? (
                        <span className="text-[#B4232C] font-bold">{r.issue}</span>
                      ) : (
                        <span className="text-[#1D5B4B] font-bold">Valid</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {mappedPreview.length > 8 && (
            <p className="text-[11px] text-[#5A6E7E]">Showing first 8 of {mappedPreview.length} rows.</p>
          )}

          <div className="flex justify-end">
            <button
              type="button"
              disabled={busy || !teamCol || !emailCol || (isLocked && !overrideFrozen)}
              onClick={() => void handleRunImport()}
              className="px-5 py-2.5 rounded-lg bg-[#004B59] hover:bg-[#003A48] text-[#FFF4DF] text-xs font-extrabold uppercase tracking-wider cursor-pointer disabled:opacity-45"
            >
              {busy ? 'Importing...' : `Import ${mappedPreview.length} Registered Teams`}
            </button>
          </div>
        </div>
      )}

      {/* Import Report & Credentials Export */}
      {report && (
        <div className="rounded-xl bg-[#E8F5EF] border border-[#2E6F5E]/40 p-4 space-y-3 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="font-bold text-[#1D5B4B] flex items-center gap-1.5">
              <CheckCircle2 className="w-4 h-4" /> Import Complete: {report.report.importedCount} imported &bull;{' '}
              {report.report.skippedDuplicatesCount} duplicates skipped &bull; {report.report.errorCount} errors
            </div>
            {report.created.length > 0 && (
              <button
                type="button"
                onClick={() => downloadCredentialsCsv(report.created)}
                className="px-3.5 py-1.5 rounded-lg bg-white border border-[#2E6F5E]/40 text-[#1D5B4B] font-bold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" /> Download Credentials CSV
              </button>
            )}
          </div>

          {report.skippedDuplicates.length > 0 && (
            <div className="text-[11px] text-[#8F6510]">
              Duplicates skipped:{' '}
              {report.skippedDuplicates.map((d) => `Row ${d.row} (${d.name || d.leaderEmail}: ${d.reason})`).join('; ')}
            </div>
          )}
          {report.errors.length > 0 && (
            <div className="text-[11px] text-[#B4232C]">
              Errors: {report.errors.map((e) => `Row ${e.row} (${e.error})`).join('; ')}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
