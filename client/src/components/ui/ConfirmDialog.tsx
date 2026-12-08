import { useState } from 'react';
import { AlertTriangle, HelpCircle, X } from 'lucide-react';

interface ConfirmDialogProps {
  open: boolean;
  title: string;
  description: string;
  confirmLabel?: string;
  cancelLabel?: string;
  variant?: 'primary' | 'danger' | 'warning';
  requireTextMatch?: string;
  requireTextPlaceholder?: string;
  onConfirm: () => void | Promise<void>;
  onCancel: () => void;
}

export function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  variant = 'primary',
  requireTextMatch,
  requireTextPlaceholder,
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);

  if (!open) return null;

  const canSubmit = !requireTextMatch || typed.trim() === requireTextMatch;

  async function handleConfirm() {
    if (!canSubmit || busy) return;
    setBusy(true);
    try {
      await onConfirm();
      setTyped('');
    } finally {
      setBusy(false);
    }
  }

  const btnStyle =
    variant === 'danger'
      ? 'bg-[#B4232C] hover:bg-[#961c24] text-white'
      : variant === 'warning'
        ? 'bg-[#D9AE39] hover:bg-[#c69d2c] text-[#002D38]'
        : 'bg-[#004B59] hover:bg-[#003A48] text-[#FFF4DF]';

  const iconBg =
    variant === 'danger'
      ? 'bg-[#FEECEC] text-[#B4232C]'
      : variant === 'warning'
        ? 'bg-[#FFF6DB] text-[#8F6510]'
        : 'bg-[#E6F1F3] text-[#004B59]';

  return (
    <div className="fixed inset-0 z-[65] bg-[#172033]/40 backdrop-blur-[2px] flex items-end sm:items-center justify-center p-0 sm:p-4">
      <div
        role="dialog"
        aria-modal="true"
        className="bg-white w-full sm:max-w-md rounded-t-2xl sm:rounded-xl border border-[#E5E9F0] shadow-xl p-5 sm:p-6 space-y-4"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 ${iconBg}`}>
              {variant === 'primary' ? <HelpCircle className="w-5 h-5" /> : <AlertTriangle className="w-5 h-5" />}
            </div>
            <div>
              <h3 className="text-base font-semibold text-[#172033]">{title}</h3>
              <p className="text-sm text-[#687386] mt-1 leading-relaxed">{description}</p>
            </div>
          </div>
          <button
            onClick={() => {
              setTyped('');
              onCancel();
            }}
            className="text-[#687386] hover:text-[#172033] p-1 cursor-pointer"
            aria-label="Close dialog"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {requireTextMatch && (
          <div className="space-y-1.5">
            <label className="block text-xs font-medium text-[#687386]">
              Type <span className="font-mono font-semibold text-[#172033]">{requireTextMatch}</span> to continue
            </label>
            <input
              type="text"
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
              placeholder={requireTextPlaceholder || requireTextMatch}
              className="w-full px-3 py-2 rounded-lg bg-[#F7F8FA] border border-[#E5E9F0] font-mono text-sm text-[#172033] focus:border-[#4263EB] focus:bg-white focus:outline-none"
            />
          </div>
        )}

        <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2 pt-2">
          <button
            type="button"
            onClick={() => {
              setTyped('');
              onCancel();
            }}
            className="w-full sm:w-auto px-4 py-2.5 rounded-lg border border-[#E5E9F0] bg-white text-sm font-medium text-[#172033] hover:bg-[#F7F8FA] cursor-pointer"
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            disabled={!canSubmit || busy}
            onClick={() => void handleConfirm()}
            className={`w-full sm:w-auto px-4 py-2.5 rounded-lg text-sm font-semibold disabled:opacity-40 cursor-pointer ${btnStyle}`}
          >
            {busy ? 'Working...' : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
