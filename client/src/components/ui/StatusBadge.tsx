export function StatusBadge({
  value,
  tone,
}: {
  value: string;
  tone?: 'neutral' | 'accent' | 'success' | 'warning' | 'error';
}) {
  const autoTone =
    tone ||
    (value === 'RUNNING' ||
    value === 'QUALIFIED' ||
    value === 'FINISHED' ||
    value === 'COMPLETED' ||
    value === 'APPROVED' ||
    value === 'ONLINE' ||
    value === 'FINALIZED'
      ? 'success'
      : value === 'PAUSED' ||
          value === 'CHECKPOINT_WAIT' ||
          value === 'PENDING_VERIFICATION' ||
          value === 'PENDING' ||
          value === 'OPEN'
        ? 'warning'
        : value === 'ELIMINATED' || value === 'ENDED' || value === 'EXPIRED' || value === 'REJECTED' || value === 'OFFLINE'
          ? 'error'
          : value === 'REVEAL_ACTIVE' || value === 'BINGO_OPEN' || value === 'BINGO_SEQUENTIAL' || value === 'UNLOCK_ACTIVE'
            ? 'accent'
            : 'neutral');

  const cls =
    autoTone === 'success'
      ? 'bg-[#ECFDF5] text-[#15966B] border-[#15966B]/25'
      : autoTone === 'warning'
        ? 'bg-[#FFFBEB] text-[#B47214] border-[#D99124]/25'
        : autoTone === 'error'
          ? 'bg-[#FEF2F2] text-[#D94B55] border-[#D94B55]/25'
          : autoTone === 'accent'
            ? 'bg-[#EEF2FF] text-[#4263EB] border-[#4263EB]/25'
            : 'bg-[#F1F3F7] text-[#687386] border-[#E5E9F0]';

  return (
    <span className={`inline-flex items-center px-2 py-0.5 rounded-md border text-[11px] font-semibold tracking-tight ${cls}`}>
      {value.replace(/_/g, ' ')}
    </span>
  );
}
