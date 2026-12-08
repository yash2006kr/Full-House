import type { ConnectionState } from '../lib/useRealtime';

export function ConnectivityBadge({ state }: { state: ConnectionState }) {
  const styles =
    state === 'CONNECTED'
      ? 'border-[#2E6F5E]/35 bg-[#E8F5EF] text-[#1D5B4B]'
      : state === 'RECONNECTING'
        ? 'border-[#D9AE39]/55 bg-[#FFF6DB] text-[#8F6510]'
        : 'border-[#B4232C]/35 bg-[#FEECEC] text-[#B4232C]';

  const dot =
    state === 'CONNECTED'
      ? 'bg-[#2E6F5E]'
      : state === 'RECONNECTING'
        ? 'bg-[#D9AE39] animate-pulse'
        : 'bg-[#B4232C]';

  const label = state === 'CONNECTED' ? 'Live / Connected' : state === 'RECONNECTING' ? 'Reconnecting' : 'Offline';

  return (
    <span
      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border text-[11px] font-bold ${styles}`}
      title={`Real-time connection: ${state}`}
    >
      <span className={`w-1.5 h-1.5 rounded-full ${dot}`} />
      <span>{label}</span>
    </span>
  );
}
