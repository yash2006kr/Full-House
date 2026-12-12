import { useCallback, useEffect, useRef, useState } from 'react';
import { onAuthStateChanged, signInWithEmailAndPassword, signOut } from 'firebase/auth';
import { collection, doc, onSnapshot, orderBy, query, where } from 'firebase/firestore';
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
  callCommand,
  FunctionCallError,
  getFirebaseAuth,
  getFirestoreDb,
} from '../lib/firebase';
import { useFirestoreEvent } from '../lib/useFirestoreEvent';
import { formatLocalTime } from '../lib/time';
import { ConnectivityBadge } from '../components/ConnectivityBadge';
import { useToast } from '../components/ui/ToastProvider';
import type { ScanLogEntry, StaffProfile } from '../types';

interface ScanBannerState {
  outcome: string;
  message: string;
  teamName?: string | null;
  task?: string | null;
  taskTitle?: string | null;
}

const OUTCOME_MESSAGES: Record<string, string> = {
  APPROVED: 'Task verified and credited automatically!',
  ALREADY_APPROVED: 'Task or QR token was already approved previously.',
  EXPIRED: 'QR code expired or was superseded. Ask the team to tap Refresh QR Code.',
  INVALID: 'Invalid or unrecognized QR verification token.',
  UNAUTHORIZED: 'This task belongs to a different station.',
  EVENT_RUN_MISMATCH: 'Stale QR from an archived/previous event run.',
  NETWORK_ERROR: 'Network issue verifying token. Keep scanner open and retry scan.',
};

export function VolunteerPortal() {
  const { pushToast } = useToast();
  const { publicEvent, connState } = useFirestoreEvent();

  const [authUid, setAuthUid] = useState<string | null>(null);
  const [staff, setStaff] = useState<StaffProfile | null>(null);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  const [scans, setScans] = useState<ScanLogEntry[]>([]);
  const [scanning, setScanning] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment');
  const [torchSupported, setTorchSupported] = useState(false);
  const [torchOn, setTorchOn] = useState(false);
  const [processingScan, setProcessingScan] = useState(false);
  const [lastResult, setLastResult] = useState<ScanBannerState | null>(null);

  const scannerRef = useRef<Html5Qrcode | null>(null);
  const lastScannedRef = useRef<{ token: string; at: number } | null>(null);
  const busyScanRef = useRef(false);
  const resumeTimerRef = useRef<number | null>(null);
  const mountedRef = useRef(true);
  const runIdRef = useRef<string | null>(null);
  runIdRef.current = publicEvent?.runId ?? null;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (resumeTimerRef.current) clearTimeout(resumeTimerRef.current);
    };
  }, []);

  useEffect(() => {
    const auth = getFirebaseAuth();
    if (!auth) return;
    return onAuthStateChanged(auth, (user) => {
      setAuthUid(user && !user.isAnonymous ? user.uid : null);
      if (!user || user.isAnonymous) setStaff(null);
    });
  }, []);

  // Watch own staff document
  useEffect(() => {
    if (!authUid) {
      setStaff(null);
      return;
    }
    const db = getFirestoreDb();
    if (!db) return;
    return onSnapshot(
      doc(db, 'staff', authUid),
      (snap) => {
        if (!snap.exists()) {
          setStaff(null);
          setAuthError('No volunteer or admin staff record assigned to this account.');
          return;
        }
        const d = snap.data() as Omit<StaffProfile, 'uid'>;
        if (d.role !== 'volunteer' && d.role !== 'admin') {
          setStaff(null);
          setAuthError('Account is disabled or lacks volunteer permissions.');
          return;
        }
        setAuthError(null);
        setStaff({ uid: authUid, ...d });
      },
      (err) => {
        setAuthError(err.message);
      }
    );
  }, [authUid]);

  // Watch ONLY this volunteer's scans in current active run via Firestore realtime query
  useEffect(() => {
    if (!authUid || !staff || !publicEvent?.runId) {
      setScans([]);
      return;
    }
    const db = getFirestoreDb();
    if (!db) return;

    const q = query(
      collection(db, 'runs', publicEvent.runId, 'scans'),
      where('uid', '==', authUid),
      orderBy('at', 'desc')
    );
    return onSnapshot(
      q,
      (snap) => {
        const list = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<ScanLogEntry, 'id'>) }));
        setScans(list);
      },
      () => {
        // index building / offline safe fallback
      }
    );
  }, [authUid, staff?.uid, publicEvent?.runId]);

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
        // ignore stop error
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

      const inst = scannerRef.current;
      if (inst) {
        try {
          inst.pause(true);
        } catch {
          // ignore
        }
      }

      try {
        if (!runIdRef.current) {
          throw new FunctionCallError('No active competition run right now.', 'EVENT_RUN_MISMATCH');
        }
        const res = await callCommand<{
          outcome: string;
          teamName?: string | null;
          task?: string | null;
          taskTitle?: string | null;
        }>({
          action: 'scan',
          runId: runIdRef.current,
          token: clean,
        });

        const msg = OUTCOME_MESSAGES[res.outcome] || res.outcome;
        setLastResult({
          outcome: res.outcome,
          message: msg,
          teamName: res.teamName,
          task: res.task,
          taskTitle: res.taskTitle,
        });
        pushToast(res.outcome === 'APPROVED' ? 'success' : res.outcome === 'ALREADY_APPROVED' ? 'info' : 'error', msg);
      } catch (err) {
        const msg = err instanceof FunctionCallError ? err.message : OUTCOME_MESSAGES.NETWORK_ERROR;
        const outcome = msg.includes('EVENT_RUN_MISMATCH')
          ? 'EVENT_RUN_MISMATCH'
          : msg.includes('UNAUTHORIZED')
            ? 'UNAUTHORIZED'
            : 'NETWORK_ERROR';
        setLastResult({ outcome, message: msg });
        pushToast('error', msg);
      } finally {
        setProcessingScan(false);
        if (resumeTimerRef.current) clearTimeout(resumeTimerRef.current);
        resumeTimerRef.current = window.setTimeout(() => {
          busyScanRef.current = false;
          const active = scannerRef.current;
          if (mountedRef.current && active) {
            try {
              active.resume();
            } catch {
              // ignore
            }
          }
        }, 1200);
      }
    },
    [pushToast]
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
            qrbox: (vw: number, vh: number) => {
              const s = Math.floor(Math.min(vw, vh) * 0.72);
              const clamped = Math.max(180, Math.min(300, s));
              return { width: clamped, height: clamped };
            },
          },
          (text) => {
            void handleDecodedQr(text);
          },
          () => {}
        );

        if (!mountedRef.current) {
          await stopCamera();
          return;
        }
        setScanning(true);

        const video = container.querySelector('video');
        if (video) {
          video.setAttribute('playsinline', 'true');
          video.setAttribute('muted', 'true');
          if (video.readyState < 2 || video.videoWidth === 0) {
            await new Promise<void>((resolve) => {
              let settled = false;
              const done = () => {
                if (settled) return;
                settled = true;
                resolve();
              };
              const timer = window.setTimeout(done, 1200);
              video.addEventListener('loadedmetadata', () => { clearTimeout(timer); done(); }, { once: true });
            });
          }
        }

        try {
          const caps = html5Qr.getRunningTrackCapabilities() as { torch?: boolean; focusMode?: string[] };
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
        setCameraError(err instanceof Error ? err.message : 'Camera permission denied or unavailable.');
        setScanning(false);
      }
    },
    [facingMode, handleDecodedQr, stopCamera]
  );

  useEffect(() => {
    if (!staff) return;
    const t = window.setTimeout(() => void startCamera(facingMode), 180);
    return () => {
      clearTimeout(t);
      void stopCamera();
    };
  }, [Boolean(staff)]);

  async function toggleTorch() {
    const inst = scannerRef.current;
    if (!inst || !torchSupported) return;
    const next = !torchOn;
    try {
      await inst.applyVideoConstraints({ advanced: [{ torch: next } as unknown as MediaTrackConstraintSet] });
      setTorchOn(next);
    } catch {
      pushToast('error', 'Torch not supported on this device');
    }
  }

  async function handleLogin(e: React.FormEvent) {
    e.preventDefault();
    setAuthError(null);
    const auth = getFirebaseAuth();
    if (!auth) {
      setAuthError('Firebase is not configured.');
      return;
    }
    setAuthBusy(true);
    try {
      await signInWithEmailAndPassword(auth, email.trim(), password);
      setPassword('');
      pushToast('success', 'Signed in to Volunteer Scanner');
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Invalid volunteer credentials');
    } finally {
      setAuthBusy(false);
    }
  }

  async function handleSignOut() {
    await stopCamera();
    const auth = getFirebaseAuth();
    if (auth) await signOut(auth).catch(() => {});
    setStaff(null);
    setLastResult(null);
    pushToast('info', 'Signed out of Volunteer Scanner');
  }

  if (!authUid || !staff) {
    return (
      <div className="min-h-screen bg-[#003A48] flex items-center justify-center p-4">
        <div className="bg-white w-full max-w-md rounded-2xl border-2 border-[#D9AE39]/60 shadow-2xl p-6 sm:p-7 space-y-5">
          <div className="text-center space-y-2">
            <div className="w-12 h-12 rounded-2xl bg-[#004B59] text-[#D9AE39] flex items-center justify-center mx-auto">
              <QrCode className="w-6 h-6" />
            </div>
            <div className="text-[11px] font-bold uppercase tracking-[0.14em] text-[#8F6510]">
              FULL HOUSE &bull; Seminar Hall A-001
            </div>
            <h1 className="text-xl font-extrabold text-[#17364C]">Station Volunteer Scanner</h1>
            <p className="text-xs text-[#5A6E7E]">Sign in with your assigned Firebase Volunteer email &amp; password.</p>
          </div>

          {authError && (
            <div className="rounded-xl bg-[#FEECEC] border border-[#B4232C]/35 p-3 text-xs font-semibold text-[#B4232C] flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{authError}</span>
            </div>
          )}

          <form onSubmit={handleLogin} className="space-y-3.5">
            <div>
              <label className="block text-xs font-bold text-[#17364C] mb-1">Volunteer Email</label>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="volunteer-roam@fullhouse.local"
                className="w-full px-3.5 py-2.5 rounded-xl bg-[#FFFDF8] border border-[#D7C9AA] text-sm text-[#17364C]"
              />
            </div>
            <div>
              <label className="block text-xs font-bold text-[#17364C] mb-1">Password</label>
              <input
                type="password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-xl bg-[#FFFDF8] border border-[#D7C9AA] text-sm text-[#17364C]"
              />
            </div>
            <button
              type="submit"
              disabled={authBusy}
              className="w-full py-3 rounded-xl bg-[#004B59] hover:bg-[#003A48] text-[#FFF4DF] text-sm font-extrabold uppercase tracking-wider cursor-pointer disabled:opacity-50"
            >
              {authBusy ? 'Authenticating...' : 'Open QR Scanner'}
            </button>
          </form>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#FFF4DF] text-[#17364C] flex flex-col">
      <header className="sticky top-0 z-30 bg-[#003A48] text-[#FFF4DF] border-b-2 border-[#D9AE39]">
        <div className="max-w-2xl mx-auto px-3 sm:px-4 min-h-14 py-2 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0 flex-1">
            <div className="w-8 h-8 rounded-lg bg-[#D9AE39] text-[#002D38] flex items-center justify-center shrink-0">
              <QrCode className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <div className="text-xs sm:text-sm font-extrabold text-white truncate">FULL HOUSE — VOLUNTEER SCANNER</div>
              <div className="text-[11px] text-[#D9AE39] truncate">
                {staff.displayName || staff.email} &bull; {staff.station === '*' ? 'All Stations' : `Station ${staff.station}`}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <ConnectivityBadge state={connState} />
            <button
              type="button"
              onClick={() => void handleSignOut()}
              className="px-2.5 sm:px-3 py-1.5 rounded-lg bg-[#004B59] hover:bg-[#005969] text-[#FFF4DF] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" /> Exit
            </button>
          </div>
        </div>
      </header>

      <main className="max-w-2xl mx-auto w-full px-3 sm:px-4 py-4 sm:py-5 space-y-4 sm:space-y-5 flex-1">
        <div className="fh-card p-3.5 bg-white flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs font-semibold text-[#17364C]">
            <MapPin className="w-4 h-4 text-[#004B59] shrink-0" />
            <span>
              Assigned: <strong className="text-[#004B59]">{staff.station === '*' ? 'All Fun Stations (Roaming)' : `Station ${staff.station}`}</strong>
            </span>
          </div>
          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-[#E8F5EF] border border-[#2E6F5E]/30 text-[11px] font-bold text-[#1D5B4B]">
            <ShieldCheck className="w-3.5 h-3.5" /> Scanner-Only Mode
          </span>
        </div>

        <div className="fh-card p-4 sm:p-5 bg-white space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h1 className="text-base font-extrabold text-[#17364C]">Scan Participant Task QR</h1>
              <p className="text-xs text-[#5A6E7E]">
                Point rear camera at a participant&apos;s QR code. Scanning resumes automatically between teams.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {torchSupported && scanning && (
                <button
                  type="button"
                  onClick={() => void toggleTorch()}
                  className={`px-3 py-1.5 rounded-lg border text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer ${
                    torchOn ? 'bg-[#D9AE39] border-[#D9AE39] text-[#002D38]' : 'bg-[#FFF9EE] border-[#E3DCCB] text-[#17364C]'
                  }`}
                >
                  <Flashlight className="w-3.5 h-3.5" /> Torch
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  const next = facingMode === 'environment' ? 'user' : 'environment';
                  setFacingMode(next);
                  void startCamera(next);
                }}
                className="px-3 py-1.5 rounded-lg bg-[#FFF9EE] border border-[#D9AE39]/45 text-xs font-bold text-[#17364C] inline-flex items-center gap-1.5 cursor-pointer"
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
                <p className="text-xs font-semibold">Camera paused. Tap Start Camera to scan.</p>
              </div>
            )}
          </div>

          {cameraError && (
            <div className="rounded-xl bg-[#FFF6DB] border border-[#D9AE39] p-3.5 text-xs text-[#8F6510] space-y-1">
              <div className="font-bold flex items-center gap-1.5">
                <AlertTriangle className="w-4 h-4 shrink-0" /> Camera Permission / Hardware Notice
              </div>
              <p>{cameraError}</p>
            </div>
          )}

          {processingScan && (
            <div className="rounded-xl bg-[#E6F1F3] border border-[#004B59]/25 p-3 text-xs font-bold text-[#004B59] text-center">
              Validating token with Cloud Functions...
            </div>
          )}

          {lastResult && (
            <div
              data-testid="volunteer-scan-result"
              className={`rounded-xl border-2 p-4 space-y-1.5 ${
                lastResult.outcome === 'APPROVED'
                  ? 'bg-[#E8F5EF] border-[#2E6F5E] text-[#1D5B4B]'
                  : lastResult.outcome === 'ALREADY_APPROVED'
                    ? 'bg-[#FFF6DB] border-[#D9AE39] text-[#8F6510]'
                    : 'bg-[#FEECEC] border-[#B4232C] text-[#B4232C]'
              }`}
            >
              <div className="flex items-center gap-2 font-extrabold text-sm">
                {lastResult.outcome === 'APPROVED' ? (
                  <CheckCircle2 className="w-5 h-5 shrink-0" />
                ) : lastResult.outcome === 'ALREADY_APPROVED' ? (
                  <Info className="w-5 h-5 shrink-0" />
                ) : (
                  <AlertTriangle className="w-5 h-5 shrink-0" />
                )}
                <span>{lastResult.outcome}</span>
              </div>
              <p className="text-xs sm:text-sm font-semibold">{lastResult.message}</p>
              {lastResult.teamName && lastResult.task && (
                <p className="text-xs opacity-90">
                  Team: <strong>{lastResult.teamName}</strong> &bull; Task:{' '}
                  <strong>
                    {lastResult.task} {lastResult.taskTitle ? `— ${lastResult.taskTitle}` : ''}
                  </strong>
                </p>
              )}
            </div>
          )}
        </div>

        <div className="fh-card p-4 sm:p-5 bg-white space-y-3">
          <h2 className="text-sm font-extrabold text-[#17364C] inline-flex items-center gap-2">
            <History className="w-4 h-4 text-[#004B59]" /> Your Scans This Run ({scans.length})
          </h2>
          {scans.length === 0 ? (
            <p className="text-xs text-[#5A6E7E] py-4 text-center">No QR scans logged yet in the active run.</p>
          ) : (
            <div className="divide-y divide-[#F4EFE4]">
              {scans.slice(0, 40).map((s) => (
                <div key={s.id} className="py-2.5 flex items-start justify-between gap-3 text-xs">
                  <div className="min-w-0">
                    <div className="font-bold text-[#17364C] truncate">
                      {s.teamName ? `${s.teamName} — ${s.task || ''}` : s.outcome}
                    </div>
                    <div className="text-[#4E6272] truncate">{s.taskTitle || s.outcome}</div>
                  </div>
                  <div className="text-right shrink-0 space-y-0.5">
                    <span
                      className={`inline-block px-2 py-0.5 rounded font-bold text-[10px] ${
                        s.outcome === 'APPROVED'
                          ? 'bg-[#E8F5EF] text-[#1D5B4B]'
                          : s.outcome === 'ALREADY_APPROVED'
                            ? 'bg-[#FFF6DB] text-[#8F6510]'
                            : 'bg-[#FEECEC] text-[#B4232C]'
                      }`}
                    >
                      {s.outcome}
                    </span>
                    <div className="text-[10px] text-[#6A7B89] tabular-nums">
                      {formatLocalTime(new Date(s.at).toISOString())}
                    </div>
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
