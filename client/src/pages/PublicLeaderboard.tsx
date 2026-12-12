import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { onAuthStateChanged } from 'firebase/auth';
import { collection, doc, getDoc, onSnapshot } from 'firebase/firestore';
import { Award, Clock, Home, Lock, MapPin, Trophy, Users } from 'lucide-react';
import { getFirebaseAuth, getFirestoreDb } from '../lib/firebase';
import { useFirestoreEvent } from '../lib/useFirestoreEvent';
import { computeRunElapsedMs, normalizeBrand, normalizeStanding } from '../lib/normalize';
import { formatDurationMs } from '../lib/time';
import { ConnectivityBadge } from '../components/ConnectivityBadge';
import { StatusBadge } from '../components/ui/StatusBadge';
import { CandyCaneStripe, InstitutionalLogos, SnowflakeIcon } from '../components/FestiveArt';
import type { StandingEntry } from '../types';

export function PublicLeaderboard() {
  const { publicEvent, loadingEvent, eventError, connState } = useFirestoreEvent();
  const [standings, setStandings] = useState<StandingEntry[]>([]);
  const [nowTick, setNowTick] = useState(() => Date.now());
  const [isAdminViewer, setIsAdminViewer] = useState(false);

  const showPublicLeaderboard = Boolean(publicEvent?.policySummary?.showPublicLeaderboard);
  const canViewStandings = showPublicLeaderboard || isAdminViewer;

  useEffect(() => {
    const auth = getFirebaseAuth();
    const db = getFirestoreDb();
    if (!auth || !db) return;
    return onAuthStateChanged(auth, async (user) => {
      if (!user) {
        setIsAdminViewer(false);
        return;
      }
      try {
        const snap = await getDoc(doc(db, 'staff', user.uid));
        setIsAdminViewer(snap.exists() && snap.data()?.role === 'admin');
      } catch {
        setIsAdminViewer(false);
      }
    });
  }, []);

  useEffect(() => {
    const id = window.setInterval(() => setNowTick(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    if (!publicEvent?.runId || !canViewStandings) {
      setStandings([]);
      return;
    }
    const db = getFirestoreDb();
    if (!db) return;

    const unsub = onSnapshot(collection(db, 'runs', publicEvent.runId, 'standings'), (snap) => {
      const list = snap.docs
        .map((d) => normalizeStanding(d.data()))
        .filter((s): s is StandingEntry => Boolean(s));

      list.sort((a, b) => {
        if ((a.place ?? 99) !== (b.place ?? 99)) return (a.place ?? 99) - (b.place ?? 99);
        if (a.stage === 'ELIMINATED' && b.stage !== 'ELIMINATED') return 1;
        if (b.stage === 'ELIMINATED' && a.stage !== 'ELIMINATED') return -1;
        if (b.count !== a.count) return b.count - a.count;
        if (b.score !== a.score) return b.score - a.score;
        if ((a.cp1Elapsed ?? Infinity) !== (b.cp1Elapsed ?? Infinity)) {
          return (a.cp1Elapsed ?? Infinity) - (b.cp1Elapsed ?? Infinity);
        }
        return a.name.localeCompare(b.name);
      });
      setStandings(list);
    });

    return () => unsub();
  }, [publicEvent?.runId, canViewStandings]);

  const brand = useMemo(() => normalizeBrand(publicEvent?.event), [publicEvent?.event]);
  const liveElapsedMs = useMemo(() => computeRunElapsedMs(publicEvent, nowTick), [publicEvent, nowTick]);

  const winner = publicEvent?.awards?.find((a) => a.rank === 1) || null;
  const runnerUp = publicEvent?.awards?.find((a) => a.rank === 2) || null;
  const activeCount = standings.filter((s) => s.stage !== 'ELIMINATED' && s.stage !== 'EXPIRED').length;

  return (
    <div className="min-h-screen bg-[#FFF4DF] text-[#17364C] flex flex-col">
      <header className="bg-[#003A48] text-[#FFF4DF] border-b-2 border-[#D9AE39] relative overflow-hidden">
        <SnowflakeIcon className="w-6 h-6 text-[#D9AE39]/25 absolute top-3 right-6 pointer-events-none" />
        <div className="max-w-7xl mx-auto px-3 sm:px-4 py-3 sm:py-4 flex flex-col md:flex-row md:items-center justify-between gap-3 sm:gap-4">
          <div className="flex flex-wrap items-center gap-3 sm:gap-4 min-w-0">
            <InstitutionalLogos variant="light" />
            <div className="min-w-0">
              <div className="text-[11px] font-bold uppercase tracking-[0.14em] text-[#D9AE39] break-words">
                {brand.institution} &bull; {brand.department}
              </div>
              <h1 className="text-lg sm:text-2xl font-extrabold tracking-tight text-white break-words">
                {brand.name} — {canViewStandings ? 'Live Standings' : 'Results'} ({brand.host})
              </h1>
              <div className="text-xs text-[#FFF4DF]/80 inline-flex items-center gap-1.5 mt-0.5 break-words">
                <MapPin className="w-3.5 h-3.5 text-[#D9AE39] shrink-0" /> {brand.venue} &bull; {brand.schedule}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0 max-w-full">
            <div className="px-3 py-1.5 rounded-xl bg-[#002D38] border border-[#D9AE39]/50 text-xs sm:text-sm text-white tabular-nums inline-flex items-center gap-1.5 font-mono font-extrabold">
              <Clock className="w-4 h-4 text-[#D9AE39]" />
              {publicEvent?.startedAt ? formatDurationMs(liveElapsedMs) : 'PREPARED'}
            </div>
            <StatusBadge value={publicEvent?.status || 'PREPARED'} />
            <ConnectivityBadge state={connState} />
            <Link
              to="/"
              className="px-3.5 py-2 rounded-xl bg-[#D9AE39] hover:bg-[#e5be4f] text-[#002D38] text-xs font-extrabold uppercase tracking-wide inline-flex items-center gap-1.5"
            >
              <Home className="w-3.5 h-3.5" /> Portal
            </Link>
          </div>
        </div>
        <CandyCaneStripe className="h-1 w-full rounded-none" />
      </header>

      <main className="max-w-7xl mx-auto w-full px-3 sm:px-6 py-5 sm:py-6 space-y-5 flex-1">
        {eventError && (
          <div className="rounded-xl bg-[#FEECEC] border border-[#B4232C]/35 p-3.5 text-xs font-semibold text-[#B4232C]">
            {eventError}
          </div>
        )}

        {!loadingEvent && !canViewStandings ? (
          <div className="fh-card bg-white p-8 sm:p-10 text-center space-y-4 max-w-xl mx-auto">
            <div className="w-14 h-14 rounded-2xl bg-[#FFF6DB] border border-[#D9AE39] text-[#8F6510] flex items-center justify-center mx-auto">
              <Lock className="w-7 h-7" />
            </div>
            <h2 className="text-xl font-extrabold text-[#17364C]">Official Results Announcement Pending</h2>
            <p className="text-sm text-[#4E6272]">
              Live standings are hidden for participants and visitors. Official winners will be declared live by the organizers at {brand.venue}.
            </p>
            <Link
              to="/"
              className="inline-flex items-center gap-1.5 px-5 py-2.5 rounded-xl bg-[#004B59] text-[#FFF4DF] text-xs font-extrabold uppercase tracking-wide"
            >
              <Home className="w-3.5 h-3.5" /> Back to Competition Portal
            </Link>
          </div>
        ) : (
          <>
            {/* Winner & Runner-Up Cards */}
        {(winner || runnerUp) && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {winner && (
              <div className="rounded-2xl border-2 border-[#D9AE39] bg-gradient-to-r from-[#004B59] to-[#003A48] p-5 text-[#FFF4DF] shadow-xl flex items-center gap-4">
                <div className="w-12 h-12 rounded-2xl bg-[#D9AE39] text-[#002D38] flex items-center justify-center shrink-0">
                  <Trophy className="w-7 h-7" />
                </div>
                <div className="min-w-0">
                  <div className="text-xs font-extrabold uppercase tracking-[0.15em] text-[#D9AE39]">
                    1ST — OFFICIAL WINNER
                  </div>
                  <div className="text-2xl font-extrabold text-white truncate">{winner.name}</div>
                </div>
              </div>
            )}
            {runnerUp && (
              <div className="rounded-2xl border-2 border-[#2E6F5E] bg-white p-5 text-[#17364C] shadow-lg flex items-center gap-4">
                <div className="w-12 h-12 rounded-2xl bg-[#E8F5EF] border border-[#2E6F5E] text-[#1D5B4B] flex items-center justify-center shrink-0">
                  <Award className="w-7 h-7" />
                </div>
                <div className="min-w-0">
                  <div className="text-xs font-extrabold uppercase tracking-[0.15em] text-[#1D5B4B]">
                    2ND — RUNNER-UP
                  </div>
                  <div className="text-2xl font-extrabold text-[#17364C] truncate">{runnerUp.name}</div>
                </div>
              </div>
            )}
          </div>
        )}

        {/* KPI Bar */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <div className="fh-card p-3.5 sm:p-4 bg-white">
            <div className="text-[11px] font-bold uppercase text-[#5A6E7E]">Active / Total</div>
            <div className="text-xl sm:text-2xl font-extrabold text-[#004B59] tabular-nums mt-0.5 flex items-center gap-2">
              <Users className="w-5 h-5 text-[#D9AE39]" /> {activeCount} / {standings.length}
            </div>
          </div>
          <div className="fh-card p-3.5 sm:p-4 bg-white">
            <div className="text-[11px] font-bold uppercase text-[#5A6E7E]">Checkpoint 1</div>
            <div className="mt-1.5">
              <StatusBadge value={publicEvent?.cp1 ? 'FINALIZED' : 'OPEN'} />
            </div>
          </div>
          <div className="fh-card p-3.5 sm:p-4 bg-white">
            <div className="text-[11px] font-bold uppercase text-[#5A6E7E]">Checkpoint 2</div>
            <div className="mt-1.5">
              <StatusBadge
                value={publicEvent?.cp2 ? 'FINALIZED' : publicEvent?.cp2Started !== null ? 'ACTIVE' : 'PENDING'}
              />
            </div>
          </div>
          <div className="fh-card p-3.5 sm:p-4 bg-white">
            <div className="text-[11px] font-bold uppercase text-[#5A6E7E]">Venue</div>
            <div className="text-sm font-extrabold text-[#17364C] mt-1">{brand.venue}</div>
          </div>
        </div>

        {/* Loading or Empty */}
        {loadingEvent && standings.length === 0 ? (
          <div className="fh-card p-8 bg-white text-center text-sm font-semibold text-[#004B59]">
            Synchronizing Cloud Firestore Standings...
          </div>
        ) : standings.length === 0 ? (
          <div className="fh-card p-8 bg-white text-center text-sm text-[#5A6E7E]">
            No standings recorded yet for this event run.
          </div>
        ) : (
          <>
            {/* Mobile Cards */}
            <div className="md:hidden space-y-2.5">
              {standings.map((t, i) => (
                <div
                  key={t.id}
                  className={`fh-card p-4 space-y-2 ${
                    t.place === 1
                      ? 'bg-[#FFF9EE] border-2 border-[#D9AE39]'
                      : t.stage === 'ELIMINATED'
                        ? 'bg-[#FFF5F5] opacity-80'
                        : 'bg-white'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span className="w-8 h-8 rounded-lg bg-[#004B59] text-[#FFF4DF] font-mono text-xs font-extrabold flex items-center justify-center shrink-0">
                        #{i + 1}
                      </span>
                      <div className="min-w-0">
                        <div className="font-extrabold text-sm text-[#17364C] truncate">{t.name}</div>
                        <div className="text-[11px] font-semibold text-[#5A6E7E]">
                          {t.place === 1 ? '1st Winner' : t.place === 2 ? '2nd Runner-Up' : t.stage}
                        </div>
                      </div>
                    </div>
                    <span className="font-mono text-xs font-bold text-[#004B59] shrink-0">{t.score} pts</span>
                  </div>
                  <div className="grid grid-cols-3 gap-2 text-[11px] pt-1 border-t border-[#EFE7D6]">
                    <div>Tasks: <strong>{t.count}/25</strong></div>
                    <div>Frags: <strong>{t.fragmentsCount}/16</strong></div>
                    <div>CP1: <strong>{t.cp1Elapsed !== null ? formatDurationMs(t.cp1Elapsed) : '—'}</strong></div>
                  </div>
                </div>
              ))}
            </div>

            {/* Desktop Table */}
            <div className="hidden md:block fh-card bg-white overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-[#003A48] text-[#FFF4DF] uppercase text-[10px] tracking-wider">
                  <tr>
                    <th className="px-4 py-3">Rank</th>
                    <th className="px-4 py-3">Team</th>
                    <th className="px-4 py-3">Stage</th>
                    <th className="px-4 py-3">R1</th>
                    <th className="px-4 py-3">Tasks</th>
                    <th className="px-4 py-3">Frags</th>
                    <th className="px-4 py-3">CP1 Time</th>
                    <th className="px-4 py-3">CP2 Time</th>
                    <th className="px-4 py-3">Score</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EFE7D6]">
                  {standings.map((t, i) => (
                    <tr key={t.id} className={t.stage === 'ELIMINATED' ? 'bg-[#FFF5F5]/60 opacity-75' : 'hover:bg-[#FFF9EE]'}>
                      <td className="px-4 py-3 font-mono font-bold text-[#004B59]">#{i + 1}</td>
                      <td className="px-4 py-3 font-bold text-[#17364C]">
                        {t.name}
                        {t.place === 1 && (
                          <span className="ml-2 px-2 py-0.5 rounded bg-[#D9AE39] text-[#002D38] text-[10px] font-extrabold">WINNER</span>
                        )}
                        {t.place === 2 && (
                          <span className="ml-2 px-2 py-0.5 rounded bg-[#E8F5EF] text-[#1D5B4B] text-[10px] font-extrabold">RUNNER-UP</span>
                        )}
                      </td>
                      <td className="px-4 py-3"><StatusBadge value={t.stage} /></td>
                      <td className="px-4 py-3 font-mono">{t.solvedCount}/5</td>
                      <td className="px-4 py-3 font-mono font-bold">{t.count}/25</td>
                      <td className="px-4 py-3 font-mono">{t.fragmentsCount}/16</td>
                      <td className="px-4 py-3 font-mono">{t.cp1Elapsed !== null ? formatDurationMs(t.cp1Elapsed) : '—'}</td>
                      <td className="px-4 py-3 font-mono">{t.cp2Elapsed !== null ? formatDurationMs(t.cp2Elapsed) : '—'}</td>
                      <td className="px-4 py-3 font-mono font-bold text-[#004B59]">{t.score}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
          </>
        )}
      </main>
    </div>
  );
}
