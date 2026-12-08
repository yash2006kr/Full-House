import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Copy,
  Eye,
  EyeOff,
  History,
  KeyRound,
  Lock,
  RefreshCw,
  ShieldAlert,
} from 'lucide-react';
import { apiRequest, ApiError } from '../../lib/api';
import { formatIstDateTime } from '../../lib/time';
import { StatusBadge } from '../ui/StatusBadge';
import { useToast } from '../ui/ToastProvider';

interface AccessCodeHistoryEntry {
  id: string;
  version: number;
  isActive: boolean;
  createdByName: string | null;
  rotationReason: string | null;
  emergencyOverride: boolean;
  createdAt: string;
}

interface AccessCodePayload {
  eventId: string;
  isDemo: boolean;
  configured: boolean;
  accessCode: string | null;
  version: number;
  lockedForLiveEvent: boolean;
  eventStatus: string;
  updatedAt: string | null;
  history: AccessCodeHistoryEntry[];
}

export function TeamAccessCodeCard({
  eventStatus,
  onUpdated,
  compact = false,
}: {
  eventStatus?: string;
  onUpdated?: () => Promise<void>;
  compact?: boolean;
}) {
  const { pushToast } = useToast();
  const [data, setData] = useState<AccessCodePayload | null>(null);
  const [revealed, setRevealed] = useState(true);
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [customCode, setCustomCode] = useState('');
  const [showEmergency, setShowEmergency] = useState(false);
  const [overrideReason, setOverrideReason] = useState('');
  const [showHistory, setShowHistory] = useState(false);

  const loadCode = useCallback(async () => {
    try {
      const res = await apiRequest<AccessCodePayload>('/api/admin/access-code', { authKind: 'staff' });
      setData(res);
    } catch {
      // ignore if session expired (handled globally)
    }
  }, [eventStatus]);

  useEffect(() => {
    void loadCode();
  }, [loadCode]);

  async function handleCopy() {
    if (!data?.accessCode) return;
    try {
      await navigator.clipboard.writeText(data.accessCode);
      setCopied(true);
      pushToast('success', '4-digit Team Access Code copied to clipboard.');
      setTimeout(() => setCopied(false), 1800);
    } catch {
      pushToast('error', 'Clipboard copy failed — copy the code manually.');
    }
  }

  async function handleUpdate(opts: { rotate: boolean; emergencyOverride?: boolean }) {
    if (!opts.rotate && !/^\d{4}$/.test(customCode.trim())) {
      pushToast('error', 'Team Access Code must be exactly 4 numeric digits (0000–9999).');
      return;
    }
    if (opts.emergencyOverride && !overrideReason.trim()) {
      pushToast('error', 'Audit reason is required for post-start emergency rotation.');
      return;
    }

    setBusy(true);
    try {
      const res = await apiRequest<{ ok: boolean; accessCode: string; version: number }>('/api/admin/access-code', {
        method: 'PUT',
        authKind: 'staff',
        body: opts.rotate
          ? {
              rotate: true,
              emergencyOverride: Boolean(opts.emergencyOverride),
              reason: opts.emergencyOverride
                ? overrideReason.trim()
                : 'Pre-start generated random 4-digit code',
            }
          : {
              newCode: customCode.trim(),
              emergencyOverride: Boolean(opts.emergencyOverride),
              reason: opts.emergencyOverride
                ? overrideReason.trim()
                : 'Pre-start set 4-digit code',
            },
      });
      setCustomCode('');
      setOverrideReason('');
      setShowEmergency(false);
      setRevealed(true);
      pushToast('success', `TEAM ACCESS CODE updated to ${res.accessCode} (v${res.version}).`);
      await loadCode();
      if (onUpdated) await onUpdated();
    } catch (err) {
      pushToast('error', err instanceof ApiError ? err.message : 'Unable to update access code.');
    } finally {
      setBusy(false);
    }
  }

  const isLocked = Boolean(data?.lockedForLiveEvent);
  const displayCode = data?.accessCode ? (revealed ? data.accessCode : '••••') : '----';

  return (
    <div className="saas-card p-5 border-2 border-[#D9AE39]/70 bg-gradient-to-br from-[#FFFDF8] to-[#FFF6DF]/45 space-y-4">
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-wider text-[#004B59]">
              <KeyRound className="w-4 h-4 text-[#D9AE39]" /> TEAM ACCESS CODE
            </span>
            <StatusBadge
              value={isLocked ? `LOCKED LIVE • v${data?.version || 1}` : `PRE-START • v${data?.version || 1}`}
              tone={isLocked ? 'warning' : 'success'}
            />
          </div>
          <p className="text-xs text-[#5A6E7E]">
            This is the single 4-digit numeric code that all registered teams must enter along with their Team Leader Email to access{' '}
            <strong className="text-[#17364C]">FULL HOUSE</strong>.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <div className="px-4 py-2 rounded-xl bg-[#003A48] text-[#FFF4DF] border-2 border-[#D9AE39] flex items-center gap-3 shadow-sm">
            <span className="text-[11px] uppercase tracking-wider text-[#D9AE39] font-bold">TEAM ACCESS CODE:</span>
            <span
              data-testid="admin-common-access-code"
              className="font-mono text-xl sm:text-2xl font-black tracking-[0.22em] text-white tabular-nums"
            >
              {displayCode}
            </span>
          </div>

          <button
            type="button"
            onClick={() => setRevealed((r) => !r)}
            className="px-3 py-2.5 rounded-xl bg-white border border-[#D7C9AA] hover:border-[#004B59] text-xs font-semibold text-[#17364C] inline-flex items-center gap-1.5 cursor-pointer"
            title={revealed ? 'Hide access code' : 'Reveal access code'}
          >
            {revealed ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
            {revealed ? 'Hide' : 'Reveal'}
          </button>

          <button
            type="button"
            disabled={!data?.accessCode}
            onClick={() => void handleCopy()}
            className="px-3 py-2.5 rounded-xl bg-white border border-[#D7C9AA] hover:border-[#004B59] text-xs font-semibold text-[#17364C] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            {copied ? <Check className="w-3.5 h-3.5 text-[#1D5B4B]" /> : <Copy className="w-3.5 h-3.5" />}
            {copied ? 'Copied' : 'Copy'}
          </button>
        </div>
      </div>

      {!isLocked ? (
        <div className="flex flex-col sm:flex-row gap-2.5 pt-1 border-t border-[#EFE7D6]">
          <input
            type="text"
            inputMode="numeric"
            maxLength={4}
            value={customCode}
            onChange={(e) => setCustomCode(e.target.value.replace(/\D/g, '').slice(0, 4))}
            placeholder="Custom 4 digits (e.g. 4827)"
            className="w-full sm:w-56 px-3.5 py-2 rounded-xl bg-white border border-[#D7C9AA] font-mono text-sm font-bold tracking-widest text-[#17364C]"
          />
          <button
            type="button"
            disabled={busy || customCode.trim().length !== 4}
            onClick={() => void handleUpdate({ rotate: false })}
            className="px-4 py-2 rounded-xl bg-[#004B59] hover:bg-[#003A48] text-[#FFF4DF] text-xs font-bold cursor-pointer disabled:opacity-50"
          >
            Set 4-Digit Code
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleUpdate({ rotate: true })}
            className="px-4 py-2 rounded-xl bg-[#D9AE39] hover:bg-[#e5be4f] text-[#002D38] text-xs font-extrabold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className="w-3.5 h-3.5" /> Generate New Code
          </button>
          {!compact && data?.history && data.history.length > 0 && (
            <button
              type="button"
              onClick={() => setShowHistory((s) => !s)}
              className="sm:ml-auto px-3 py-2 rounded-xl bg-white border border-[#E3DCCB] text-xs font-semibold text-[#5A6E7E] inline-flex items-center gap-1 cursor-pointer"
            >
              <History className="w-3.5 h-3.5" /> History ({data.history.length})
            </button>
          )}
        </div>
      ) : (
        <div className="pt-2 border-t border-[#EFE7D6] space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="inline-flex items-center gap-1.5 font-semibold text-[#8F6510]">
              <Lock className="w-3.5 h-3.5" />
              Ordinary code regeneration is locked after the competition has started. Active code version: v{data?.version || 1}.
            </div>
            <div className="flex items-center gap-2">
              {!compact && data?.history && data.history.length > 0 && (
                <button
                  type="button"
                  onClick={() => setShowHistory((s) => !s)}
                  className="px-3 py-1.5 rounded-lg bg-white border border-[#E3DCCB] text-xs font-semibold text-[#5A6E7E] inline-flex items-center gap-1 cursor-pointer"
                >
                  <History className="w-3.5 h-3.5" /> History ({data.history.length})
                </button>
              )}
              <button
                type="button"
                onClick={() => setShowEmergency((s) => !s)}
                className="px-3 py-1.5 rounded-lg bg-[#FEECEC] border border-[#B4232C]/30 text-[#B4232C] text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
              >
                <ShieldAlert className="w-3.5 h-3.5" /> Emergency Override Rotation
              </button>
            </div>
          </div>

          {showEmergency && (
            <div className="rounded-xl bg-[#FEECEC] border border-[#B4232C]/35 p-3.5 space-y-2.5 text-xs">
              <div className="font-bold text-[#B4232C] flex items-center gap-1.5">
                <AlertTriangle className="w-4 h-4" /> Audited Mid-Event Emergency Rotation
              </div>
              <input
                type="text"
                value={overrideReason}
                onChange={(e) => setOverrideReason(e.target.value)}
                placeholder="Mandatory audit reason (e.g. Code leaked externally during break)"
                className="w-full px-3 py-2 rounded-lg bg-white border border-[#B4232C]/30 text-xs"
              />
              <div className="flex flex-wrap gap-2">
                <input
                  type="text"
                  inputMode="numeric"
                  maxLength={4}
                  value={customCode}
                  onChange={(e) => setCustomCode(e.target.value.replace(/\D/g, '').slice(0, 4))}
                  placeholder="Optional custom 4 digits"
                  className="w-44 px-3 py-1.5 rounded-lg bg-white border border-[#B4232C]/30 font-mono font-bold tracking-widest"
                />
                {customCode.length === 4 && (
                  <button
                    type="button"
                    disabled={busy || !overrideReason.trim()}
                    onClick={() => void handleUpdate({ rotate: false, emergencyOverride: true })}
                    className="px-3.5 py-1.5 rounded-lg bg-[#B4232C] text-white font-bold cursor-pointer disabled:opacity-50"
                  >
                    Override With Custom Code
                  </button>
                )}
                <button
                  type="button"
                  disabled={busy || !overrideReason.trim()}
                  onClick={() => void handleUpdate({ rotate: true, emergencyOverride: true })}
                  className="px-3.5 py-1.5 rounded-lg bg-[#B4232C] text-white font-bold cursor-pointer disabled:opacity-50"
                >
                  Generate Emergency Random 4-Digit Code
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {showHistory && data?.history && (
        <div className="rounded-xl bg-white/90 border border-[#E3DCCB] p-3 space-y-1.5 text-xs">
          <div className="font-bold text-[#17364C]">Access Code Version Audit</div>
          <div className="space-y-1 max-h-36 overflow-y-auto">
            {data.history.map((h) => (
              <div key={h.id} className="flex flex-wrap items-center justify-between gap-2 py-1 border-b border-[#F4EFE4] last:border-0">
                <div>
                  <span className="font-mono font-bold text-[#004B59]">v{h.version}</span>{' '}
                  {h.isActive && <span className="px-1.5 py-0.5 rounded bg-[#E8F5EF] text-[#1D5B4B] font-bold text-[10px]">ACTIVE</span>}{' '}
                  {h.emergencyOverride && <span className="px-1.5 py-0.5 rounded bg-[#FEECEC] text-[#B4232C] font-bold text-[10px]">OVERRIDE</span>}{' '}
                  <span className="text-[#17364C]">{h.rotationReason || 'Updated'}</span>
                  {h.createdByName ? <span className="text-[#5A6E7E]"> — {h.createdByName}</span> : null}
                </div>
                <span className="text-[#5A6E7E] tabular-nums">{formatIstDateTime(h.createdAt)}</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
