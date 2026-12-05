import { useEffect, useState } from 'react';
import QRCode from 'qrcode';

export function TeamQrBadge({ teamCode, teamName }: { teamCode: string; teamName: string }) {
  const [qrUrl, setQrUrl] = useState<string>('');

  useEffect(() => {
    QRCode.toDataURL(teamCode, {
      width: 220,
      margin: 2,
      color: { dark: '#172033', light: '#FFFFFF' },
    })
      .then(setQrUrl)
      .catch(() => {});
  }, [teamCode]);

  return (
    <div className="bg-[#F7F8FA] border border-[#E5E9F0] p-4 rounded-xl flex flex-col items-center text-center space-y-2">
      {qrUrl ? (
        <img src={qrUrl} alt={`QR code for ${teamCode}`} className="w-36 h-36 rounded-lg border border-[#E5E9F0] bg-white p-1" />
      ) : (
        <div className="w-36 h-36 bg-[#E5E9F0] rounded-lg animate-pulse" />
      )}
      <div className="font-mono text-sm font-semibold text-[#172033]">{teamCode}</div>
      <div className="text-xs text-[#687386]">{teamName} — Show to station volunteer</div>
    </div>
  );
}
