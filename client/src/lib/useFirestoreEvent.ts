import { useEffect, useState } from 'react';
import { doc, onSnapshot } from 'firebase/firestore';
import { getFirestoreDb, isFirebaseConfigured } from './firebase';
import { normalizePublicEvent } from './normalize';
import type { ConnectionState, PublicEventCurrent } from '../types';

export function useFirestoreEvent(): {
  publicEvent: PublicEventCurrent | null;
  loadingEvent: boolean;
  eventError: string | null;
  connState: ConnectionState;
} {
  const [publicEvent, setPublicEvent] = useState<PublicEventCurrent | null>(null);
  const [loadingEvent, setLoadingEvent] = useState(true);
  const [eventError, setEventError] = useState<string | null>(null);
  const [connState, setConnState] = useState<ConnectionState>(() =>
    typeof navigator !== 'undefined' && !navigator.onLine ? 'OFFLINE' : 'RECONNECTING'
  );

  useEffect(() => {
    const onOnline = () => setConnState('CONNECTED');
    const onOffline = () => setConnState('OFFLINE');
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);

    if (!isFirebaseConfigured()) {
      setLoadingEvent(false);
      setConnState('OFFLINE');
      setEventError('Firebase Web SDK configuration is not set.');
      return () => {
        window.removeEventListener('online', onOnline);
        window.removeEventListener('offline', onOffline);
      };
    }

    const db = getFirestoreDb();
    if (!db) {
      setLoadingEvent(false);
      setConnState('OFFLINE');
      return () => {
        window.removeEventListener('online', onOnline);
        window.removeEventListener('offline', onOffline);
      };
    }

    const unsub = onSnapshot(
      doc(db, 'event/current'),
      (snap) => {
        setLoadingEvent(false);
        setConnState(typeof navigator !== 'undefined' && !navigator.onLine ? 'OFFLINE' : 'CONNECTED');
        if (!snap.exists()) {
          setPublicEvent(null);
          setEventError(null);
          return;
        }
        const parsed = normalizePublicEvent(snap.data());
        if (!parsed) {
          setEventError('Incomplete active event record received.');
          return;
        }
        setPublicEvent(parsed);
        setEventError(null);
      },
      (err) => {
        setLoadingEvent(false);
        setConnState(typeof navigator !== 'undefined' && !navigator.onLine ? 'OFFLINE' : 'RECONNECTING');
        setEventError(err.message || 'Unable to listen to live event state.');
      }
    );

    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      unsub();
    };
  }, []);

  return { publicEvent, loadingEvent, eventError, connState };
}
