export function StatusBadge({
  value,
  tone,
}: {
  value: string;
  tone?: 'neutral' | 'accent' | 'success' | 'warning' | 'error';
}) {
  const norm = value.toUpperCase();
  const autoTone =
    tone ||
    (norm === 'RUNNING' ||
    norm === 'QUALIFIED' ||
    norm === 'FINISHED' ||
    norm === 'COMPLETED' ||
    norm === 'APPROVED' ||
    norm === 'ONLINE' ||
    norm === 'READY' ||
    norm === 'FINALIZED'
      ? 'success'
      : norm === 'PAUSED' ||
          norm === 'CHECKPOINT_WAIT' ||
          norm === 'CHECKPOINT_2_WAIT' ||
          norm === 'WAITING AT CHECKPOINT' ||
          norm === 'PENDING_VERIFICATION' ||
          norm === 'PENDING' ||
          norm === 'NOT READY' ||
          norm === 'RECONNECTING' ||
          norm === 'UPCOMING' ||
          norm === 'READY TO START' ||
          norm === 'OPEN'
        ? 'warning'
        : norm === 'ELIMINATED' || norm === 'ENDED' || norm === 'EXPIRED' || norm === 'REJECTED' || norm === 'OFFLINE'
          ? 'error'
          : norm === 'REVEAL_ACTIVE' ||
              norm === 'BINGO_OPEN' ||
              norm === 'BINGO_SEQUENTIAL' ||
              norm === 'UNLOCK_ACTIVE' ||
              norm === 'ACTIVE' ||
              norm === 'LOGGED IN' ||
              norm === 'REGISTRATION OPEN'
            ? 'accent'
            : norm === 'EVENT NOT STARTED'
              ? 'warning'
              : 'neutral');

  const cls =
    autoTone === 'success'
      ? 'bg-[#E8F5EF] text-[#1D5B4B] border-[#2E6F5E]/30'
      : autoTone === 'warning'
        ? 'bg-[#FFF6DB] text-[#8F6510] border-[#D9AE39]/45'
        : autoTone === 'error'
          ? 'bg-[#FEECEC] text-[#B4232C] border-[#B4232C]/25'
          : autoTone === 'accent'
            ? 'bg-[#E6F1F3] text-[#004B59] border-[#004B59]/25'
            : 'bg-[#F4EFE4] text-[#4E6272] border-[#E3DCCB]';

  return (
    <span className={`inline-flex items-center px-2 py-0.5 rounded-md border text-[11px] font-semibold tracking-tight whitespace-nowrap ${cls}`}>
      {value.replace(/_/g, ' ')}
    </span>
  );
}
