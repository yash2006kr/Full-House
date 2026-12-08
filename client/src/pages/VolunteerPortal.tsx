import { useCallback, useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { Html5Qrcode } from 'html5-qrcode';
import {
  AlertTriangle,
  Camera,
  CameraOff,
  CheckCircle2,
  Flashlight,
  History,
  Info,
  LogOut,
  MapPin,
  QrCode,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import {
  ApiError,
  apiRequest,
  clearEntitySessionToken,
  getStoredToken,
  setEntitySessionToken,
} from '../lib/api';
import { formatLocalTime } from '../lib/time';
import { useRealtime } from '../lib/useRealtime';
import { ConnectivityBadge } from '../components/ConnectivityBadge';
import { useToast } from '../components/ui/ToastProvider';

interface VolunteerMeta {
  id: string;
  displayName: string;
  role: string;
  station: { id: string; code: string; name: string; locationLabel: string } | null;
}

interface ScanHistoryRow {
  id: string;
  teamName: string | null;
  taskCode: string | null;
  taskTitle: string | null;
  outcome: string;
  message: string;
  createdAt: string;
}

interface ScanResultBanner {
  outcome: string;
  message: string;
  teamName?: string;
  taskCode?: string;
  taskTitle?: string;
}

export function VolunteerPortal() {
  const { pushToast } = useToast();
  const navigate = useNavigate();
  const location = useLocation();

  const [token, setToken] = useState<string | null>(() => getStoredToken('volunteer'));
  const [accessCode, setAccessCode] = useState('');
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  const [volunteer, setVolunteer] = useState<VolunteerMeta | null>(null);
  const [history, setHistory] = useState<ScanHistoryRow[]>([]);

  // Scanner state
  const [scanning, setScanning] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment');
  const [torchSupported, setTorchSupported] = useState(false);
  const [torchOn, setTorchOn] = useState(false);
  const [processingScan, setProcessingScan] = useState(false);
  const [lastResult, setLastResult] = useState<ScanResultBanner | null>(null);

  const scannerRef = useRef<Html5Qrcode | null>(null);
  const lastScannedRef = useRef<{ token: string; at: number } | null>(null);
  const busyScanRef = useRef(false);
  const resumeTimerRef = useRef<number | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (resumeTimerRef.current) clearTimeout(resumeTimerRef.current);
    };
  }, []);

  const loadVolunteerData = useCallback(async () => {
    if (!getStoredToken('volunteer')) {
      setVolunteer(null);
      return;
    }
    try {
      const [meRes, histRes] = await Promise.all([
        apiRequest<{ volunteer: VolunteerMeta }>('/api/volunteer/me', { authKind: 'volunteer' }),
        apiRequest<{ allScans: ScanHistoryRow[] }>('/api/volunteer/history', { authKind: 'volunteer' }),
      ]);
      setVolunteer(meRes.volunteer);
      setHistory(histRes.allScans);
    } catch (err) {
      if (err instanceof ApiError && (err.status === 401 || err.status === 403)) {
        clearEntitySessionToken('volunteer');
        setToken(null);
        setVolunteer(null);
      }
    }
  }, []);

  useEffect(() => {
    void loadVolunteerData();
  }, [loadVolunteerData, token]);

  const connState = useRealtime(
    token,
    useCallback(
      (type) => {
        if (type === 'volunteer:scan_update' || type === 'event:status' || type === 'leaderboard:update') {
          void loadVolunteerData();
        }
      },
      [loadVolunteerData]
    ),
    loadVolunteerData
  );

  useEffect(() => {
    if (token && volunteer && location.pathname === '/volunteer') {
      navigate('/volunteer/scanner', { replace: true });
    }
  }, [token, volunteer, location.pathname, navigate]);

  const stopCamera = useCallback(async () => {
    if (resumeTimerRef.current) {
      clearTimeout(resumeTimerRef.current);
      resumeTimerRef.current = null;
    }
    const inst = scannerRef.current;
    scannerRef.current = null;
    setTorchOn(false);
    setTorchSupported(false);
    setScanning(false);
    if (inst) {
      try {
        if (inst.isScanning) await inst.stop();
        inst.clear();
      } catch {
        // ignore stop failures
      }
    }
  }, []);

  const handleDecodedQr = useCallback(
    async (decodedText: string) => {
      const clean = decodedText.trim();
      if (!clean || busyScanRef.current) return;

      const now = Date.now();
      if (lastScannedRef.current && lastScannedRef.current.token === clean && now - lastScannedRef.current.at < 3500) {
        return;
      }
      lastScannedRef.current = { token: clean, at: now };
      busyScanRef.current = true;
      setProcessingScan(true);

      // Pause active viewfinder decoding cleanly while validating with server
      const inst = scannerRef.current;
      if (inst) {
        try {
          inst.pause(true);
        } catch {
          // ignore if scanner state doesn't support pause
        }
      }

      try {
        const res = await apiRequest<{
          ok?: boolean;
          alreadyVerified?: boolean;
          outcome: string;
          message: string;
          teamName?: string;
          taskCode?: string;
          taskTitle?: string;
        }>('/api/volunteer/scan', {
          method: 'POST',
          authKind: 'volunteer',
          body: { qrToken: clean },
        });

        setLastResult({
          outcome: res.outcome || 'APPROVED',
          message: res.message,
          teamName: res.teamName,
          taskCode: res.taskCode,
          taskTitle: res.taskTitle,
        });
        pushToast(res.outcome === 'APPROVED' ? 'success' : 'info', res.message);
        await loadVolunteerData();
      } catch (err) {
        const apiErr = err instanceof ApiError ? err : null;
        const bodyData = (apiErr?.data as { outcome?: string; error?: string } | undefined) || {};
        const outcome = bodyData.outcome || 'INVALID_QR';
        const message = apiErr?.message || 'Unable to verify QR code';
        setLastResult({ outcome, message });
        pushToast('error', message);
        await loadVolunteerData();
      } finally {
        setProcessingScan(false);
        if (resumeTimerRef.current) clearTimeout(resumeTimerRef.current);
        resumeTimerRef.current = window.setTimeout(() => {
          busyScanRef.current = false;
          const activeScanner = scannerRef.current;
          if (mountedRef.current && activeScanner) {
            try {
              activeScanner.resume();
            } catch {
              // ignore if already running or stopped
            }
          }
        }, 1200);
      }
    },
    [loadVolunteerData, pushToast]
  );

  const startCamera = useCallback(
    async (mode: 'environment' | 'user' = facingMode) => {
      await stopCamera();
      setCameraError(null);

      const container = document.getElementById('fh-qr-reader');
      if (!container) return;

      try {
        const html5Qr = new Html5Qrcode('fh-qr-reader', { verbose: false });
        scannerRef.current = html5Qr;
        await html5Qr.start(
          { facingMode: mode },
          {
            fps: 12,
            disableFlip: false,
            qrbox: (viewfinderWidth: number, viewfinderHeight: number) => {
              const size = Math.floor(Math.min(viewfinderWidth, viewfinderHeight) * 0.72);
              const clamped = Math.max(180, Math.min(300, size));
              return { width: clamped, height: clamped };
            },
          },
          (decodedText) => {
            void handleDecodedQr(decodedText);
          },
          () => {
            // frame scan miss is normal
          }
        );
        if (!mountedRef.current) {
          await stopCamera();
          return;
        }
        setScanning(true);

        // Wait cleanly for video metadata & enforce Safari playsInline compatibility
        const video = container.querySelector('video');
        if (video) {
          video.setAttribute('playsinline', 'true');
          video.setAttribute('muted', 'true');
          if (video.readyState < 2 || video.videoWidth === 0) {
            await new Promise<void>((resolve) => {
              let settled = false;
              const finish = () => {
                if (settled) return;
                settled = true;
                resolve();
              };
              const timer = window.setTimeout(finish, 1200);
              video.addEventListener(
                'loadedmetadata',
                () => {
                  clearTimeout(timer);
                  finish();
                },
                { once: true }
              );
            });
          }
        }

        try {
          const caps = html5Qr.getRunningTrackCapabilities() as {
            torch?: boolean;
            focusMode?: string[];
          };
          setTorchSupported(Boolean(caps?.torch));
          if (Array.isArray(caps?.focusMode) && caps.focusMode.includes('continuous')) {
            await html5Qr.applyVideoConstraints({
              advanced: [{ focusMode: 'continuous' } as unknown as MediaTrackConstraintSet],
            });
          }
        } catch {
          setTorchSupported(false);
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Camera permission denied or camera unavailable.';
        setCameraError(msg);
        setScanning(false);
      }
    },
    [facingMode, handleDecodedQr, stopCamera]
  );

  // Auto-start camera when volunteer enters /volunteer/scanner
  useEffect(() => {
    if (!token || !volunteer) return;
    const t = window.setTimeout(() => {
      void startCamera(facingMode);
    }, 180);
    return () => {
      clearTimeout(t);
      void stopCamera();
    };
    // Only auto-init when volunteer logs in
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [Boolean(token && volunteer)]);

  async function toggleTorch() {
    const inst = scannerRef.current;
    if (!inst || !torchSupported) return;
    const next = !torchOn;
    try {
      await inst.applyVideoConstraints({
        advanced: [{ torch: next } as unknown as MediaTrackConstraintSet],
      });
      setTorchOn(next);
    } catch {
      pushToast('error', 'Flashlight control not supported by this browser/camera.');
    }
  }

  async function switchCamera() {
    const next = facingMode === 'environment' ? 'user' : 'environment';
    setFacingMode(next);
    await startCamera(next);
  }

  async function handleVolunteerLogin(e: React.FormEvent) {
    e.preventDefault();
    setAuthError(null);
    if (!accessCode.trim()) {
      setAuthError('Enter your Volunteer Access Code.');
      return;
    }
    setAuthBusy(true);
    try {
      const res = await apiRequest<{ token: string; staff: { id: string } }>('/api/auth/volunteer', {
        method: 'POST',
        body: { accessCode: accessCode.trim() },
      });
      setEntitySessionToken('volunteer', res.staff.id, res.token);
      setToken(res.token);
      setAccessCode('');
      pushToast('success', 'Volunteer scanner unlocked');
      navigate('/volunteer/scanner', { replace: true });
    } catch (err) {
      setAuthError(err instanceof ApiError ? err.message : 'Invalid Volunteer Access Code');
    } finally {
      setAuthBusy(false);
    }
  }

  async function handleSignOut() {
    await stopCamera();
    clearEntitySessionToken('volunteer');
    setToken(null);
    setVolunteer(null);
    setLastResult(null);
    navigate('/volunteer', { replace: true });
  }

  // ==================== SINGLE-FIELD VOLUNTEER LOGIN ====================
  if (!token || !volunteer) {
    return (
      <div className="min-h-screen bg-[#003A48] text-[#FFF4DF] flex items-center justify-center p-4">
        <div className="w-full max-w-md bg-white text-[#17364C] rounded-2xl border-2 border-[#D9AE39] shadow-2xl p-6 sm:p-7 space-y-5">
          <div className="text-center space-y-1.5">
            <div className="w-12 h-12 rounded-2xl bg-[#004B59] text-[#D9AE39] flex items-center justify-center mx-auto shadow">
              <QrCode className="w-6 h-6" />
            </div>
            <div className="text-[11px] font-extrabold uppercase tracking-[0.16em] text-[#8F6510]">
              FULL HOUSE — Christmas Fest 2026
            </div>
            <h1 className="text-xl font-extrabold text-[#17364C]">Volunteer QR Scanner Portal</h1>
            <p className="text-xs text-[#5A6E7E]">
              Enter your Volunteer Access Code to launch the station QR verifier.
            </p>
          </div>

          {authError && (
            <div className="rounded-xl bg-[#FEECEC] border border-[#B4232C]/30 p-3 text-xs font-semibold text-[#B4232C] flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{authError}</span>
            </div>
          )}

          <form onSubmit={handleVolunteerLogin} className="space-y-4">
            <div className="space-y-1.5">
              <label htmlFor="fh-vol-code" className="block text-xs font-bold text-[#17364C]">
                Volunteer Access Code
              </label>
              <input
                id="fh-vol-code"
                type="password"
                autoComplete="off"
                required
                value={accessCode}
                onChange={(e) => setAccessCode(e.target.value)}
                placeholder="Enter Volunteer Access Code"
                className="w-full px-4 py-3 rounded-xl bg-[#FFFDF8] border border-[#D7C9AA] font-mono text-sm font-semibold text-[#17364C] focus:border-[#004B59] focus:bg-white focus:outline-none"
              />
            </div>

            <button
              type="submit"
              disabled={authBusy}
              className="w-full py-3 rounded-xl bg-[#004B59] hover:bg-[#003A48] text-[#FFF4DF] text-sm font-extrabold uppercase tracking-wider cursor-pointer disabled:opacity-50 transition-colors"
            >
              {authBusy ? 'Verifying...' : 'Open QR Scanner'}
            </button>
          </form>
        </div>
      </div>
    );
  }

  // ==================== VOLUNTEER QR-ONLY SCANNER ====================
  return (
    <div className="min-h-screen bg-[#FFF4DF] text-[#17364C] flex flex-col">
      <header className="sticky top-0 z-30 bg-[#003A48] text-[#FFF4DF] border-b-2 border-[#D9AE39]">
        <div className="max-w-2xl mx-auto px-3 sm:px-4 min-h-14 py-2 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0 flex-1">
            <div className="w-8 h-8 rounded-lg bg-[#D9AE39] text-[#002D38] flex items-center justify-center shrink-0">
              <QrCode className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <div className="text-xs sm:text-sm font-extrabold text-white truncate">
                FULL HOUSE — VOLUNTEER SCANNER
              </div>
              <div className="text-[11px] text-[#D9AE39] truncate">
                {volunteer.displayName} &bull; {volunteer.station ? `${volunteer.station.name}` : 'All Stations (Roaming)'}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <ConnectivityBadge state={connState} />
            <button
              type="button"
              onClick={handleSignOut}
              className="px-2.5 sm:px-3 py-1.5 rounded-lg bg-[#004B59] hover:bg-[#005969] text-[#FFF4DF] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer shrink-0"
            >
              <LogOut className="w-3.5 h-3.5" /> Exit
            </button>
          </div>
        </div>
      </header>

      <main className="max-w-2xl mx-auto w-full px-3 sm:px-4 py-4 sm:py-5 space-y-4 sm:space-y-5 flex-1">
        {/* Station Assignment Pill */}
        <div className="fh-card p-3.5 bg-white flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs font-semibold text-[#17364C]">
            <MapPin className="w-4 h-4 text-[#004B59] shrink-0" />
            <span>
              Assigned Station:{' '}
              <strong className="text-[#004B59]">
                {volunteer.station ? `${volunteer.station.name} (${volunteer.station.locationLabel})` : 'Roaming Verification'}
              </strong>
            </span>
          </div>
          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-[#E8F5EF] border border-[#2E6F5E]/30 text-[11px] font-bold text-[#1D5B4B]">
            <ShieldCheck className="w-3.5 h-3.5" /> QR-Only Mode Active
          </span>
        </div>

        {/* Camera QR Scanner Card */}
        <div className="fh-card p-4 sm:p-5 bg-white space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h1 className="text-base font-extrabold text-[#17364C]">Scan Team Task QR Code</h1>
              <p className="text-xs text-[#5A6E7E]">
                Point camera at a team&apos;s QR code. Verification approves automatically with no manual lookups.
              </p>
            </div>
            <div className="flex items-center gap-2">
              {torchSupported && scanning && (
                <button
                  type="button"
                  onClick={toggleTorch}
                  className={`px-3 py-1.5 rounded-lg border text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer ${
                    torchOn
                      ? 'bg-[#D9AE39] border-[#D9AE39] text-[#002D38]'
                      : 'bg-[#FFF9EE] border-[#E3DCCB] text-[#17364C]'
                  }`}
                >
                  <Flashlight className="w-3.5 h-3.5" /> Torch
                </button>
              )}
              <button
                type="button"
                onClick={switchCamera}
                className="px-3 py-1.5 rounded-lg bg-[#FFF9EE] hover:bg-[#FFF0CC] border border-[#D9AE39]/45 text-xs font-bold text-[#17364C] inline-flex items-center gap-1.5 cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" /> Switch Camera
              </button>
              {scanning ? (
                <button
                  type="button"
                  onClick={() => void stopCamera()}
                  className="px-3 py-1.5 rounded-lg bg-[#FEECEC] border border-[#B4232C]/25 text-xs font-bold text-[#B4232C] inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <CameraOff className="w-3.5 h-3.5" /> Stop
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => void startCamera(facingMode)}
                  className="px-3 py-1.5 rounded-lg bg-[#004B59] text-[#FFF4DF] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Camera className="w-3.5 h-3.5" /> Start Camera
                </button>
              )}
            </div>
          </div>

          <div className="relative rounded-2xl overflow-hidden bg-[#002D38] border-2 border-[#004B59] min-h-[240px] sm:min-h-[280px] flex items-center justify-center">
            <div id="fh-qr-reader" className="w-full max-w-full overflow-hidden" />
            {!scanning && !cameraError && (
              <div className="absolute inset-0 flex flex-col items-center justify-center text-[#FFF4DF] p-6 text-center space-y-2 pointer-events-none">
                <Camera className="w-10 h-10 text-[#D9AE39]" />
                <p className="text-xs font-semibold">Camera paused. Tap &ldquo;Start Camera&rdquo; to scan a participant QR.</p>
              </div>
            )}
          </div>

          {cameraError && (
            <div className="rounded-xl bg-[#FFF6DB] border border-[#D9AE39] p-3.5 text-xs text-[#8F6510] space-y-1">
              <div className="font-bold flex items-center gap-1.5">
                <AlertTriangle className="w-4 h-4 shrink-0" /> Camera Access Notice
              </div>
              <p>{cameraError}</p>
              <p className="text-[11px] opacity-85">
                Ensure camera permissions are allowed for this origin and a camera sensor is attached.
              </p>
            </div>
          )}

          {processingScan && (
            <div className="rounded-xl bg-[#E6F1F3] border border-[#004B59]/25 p-3 text-xs font-bold text-[#004B59] text-center">
              Validating cryptographic QR token...
            </div>
          )}

          {/* Scan Result Banner */}
          {lastResult && (
            <div
              className={`rounded-xl border-2 p-4 space-y-1.5 ${
                lastResult.outcome === 'APPROVED'
                  ? 'bg-[#E8F5EF] border-[#2E6F5E] text-[#1D5B4B]'
                  : lastResult.outcome === 'ALREADY_VERIFIED'
                    ? 'bg-[#FFF6DB] border-[#D9AE39] text-[#8F6510]'
                    : 'bg-[#FEECEC] border-[#B4232C] text-[#B4232C]'
              }`}
            >
              <div className="flex items-center gap-2 font-extrabold text-sm">
                {lastResult.outcome === 'APPROVED' ? (
                  <CheckCircle2 className="w-5 h-5 shrink-0" />
                ) : lastResult.outcome === 'ALREADY_VERIFIED' ? (
                  <Info className="w-5 h-5 shrink-0" />
                ) : (
                  <AlertTriangle className="w-5 h-5 shrink-0" />
                )}
                <span>{lastResult.outcome.replace(/_/g, ' ')}</span>
              </div>
              <p className="text-xs sm:text-sm font-semibold">{lastResult.message}</p>
              {lastResult.teamName && lastResult.taskCode && (
                <p className="text-xs opacity-90">
                  Team: <strong>{lastResult.teamName}</strong> &bull; Task:{' '}
                  <strong>
                    {lastResult.taskCode} — {lastResult.taskTitle}
                  </strong>
                </p>
              )}
            </div>
          )}
        </div>

        {/* Recent Scans by This Volunteer ONLY */}
        <div className="fh-card p-4 sm:p-5 bg-white space-y-3">
          <div className="flex items-center justify-between border-b border-[#EFE7D6] pb-2.5">
            <h2 className="text-sm font-extrabold text-[#17364C] inline-flex items-center gap-2">
              <History className="w-4 h-4 text-[#004B59]" /> Your Recent Scans ({history.length})
            </h2>
            <button
              type="button"
              onClick={() => void loadVolunteerData()}
              className="text-xs font-bold text-[#004B59] hover:underline cursor-pointer"
            >
              Refresh
            </button>
          </div>

          {history.length === 0 ? (
            <p className="text-xs text-[#5A6E7E] py-4 text-center">
              No QR scans recorded by you yet. Scan a participant&apos;s task QR code above.
            </p>
          ) : (
            <div className="divide-y divide-[#F4EFE4]">
              {history.map((item) => (
                <div key={item.id} className="py-2.5 flex items-start justify-between gap-3 text-xs">
                  <div className="min-w-0">
                    <div className="font-bold text-[#17364C]">
                      {item.teamName ? `${item.teamName} — ${item.taskCode || ''}` : item.outcome.replace(/_/g, ' ')}
                    </div>
                    <div className="text-[#4E6272] truncate">{item.message}</div>
                  </div>
                  <div className="text-right shrink-0 space-y-0.5">
                    <span
                      className={`inline-block px-2 py-0.5 rounded font-bold text-[10px] ${
                        item.outcome === 'APPROVED'
                          ? 'bg-[#E8F5EF] text-[#1D5B4B]'
                          : item.outcome === 'ALREADY_VERIFIED'
                            ? 'bg-[#FFF6DB] text-[#8F6510]'
                            : 'bg-[#FEECEC] text-[#B4232C]'
                      }`}
                    >
                      {item.outcome}
                    </span>
                    <div className="text-[10px] text-[#6A7B89] tabular-nums">{formatLocalTime(item.createdAt)}</div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </main>
    </div>
  );
}
