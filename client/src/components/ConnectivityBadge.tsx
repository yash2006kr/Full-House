import type { ConnectionState } from '../lib/useRealtime';

export function ConnectivityBadge({ state }: { state: ConnectionState }) {
  const styles =
    state === 'CONNECTED'
      ? 'border-[#15966B]/25 bg-[#ECFDF5] text-[#15966B]'
      : state === 'RECONNECTING'
        ? 'border-[#D99124]/30 bg-[#FFFBEB] text-[#B47214]'
        : 'border-[#D94B55]/30 bg-[#FEF2F2] text-[#D94B55]';

  const dot =
    state === 'CONNECTED'
      ? 'bg-[#15966B]'
      : state === 'RECONNECTING'
        ? 'bg-[#D99124] animate-pulse'
        : 'bg-[#D94B55]';

  const label = state === 'CONNECTED' ? 'Live' : state === 'RECONNECTING' ? 'Syncing' : 'Offline';

  return (
    <span
      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border text-xs font-medium ${styles}`}
      title={`Real-time connection: ${state}`}
    >
      <span className={`w-1.5 h-1.5 rounded-full ${dot}`} />
      <span>{label}</span>
    </span>
  );
}
