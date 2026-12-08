import { useEffect } from 'react';
import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { ToastProvider } from './components/ui/ToastProvider';
import { ErrorBoundary } from './components/ui/ErrorBoundary';
import { installGlobalErrorDiagnostics, recordDiagnostic } from './lib/diagnostics';
import { ParticipantPortal } from './pages/ParticipantPortal';
import { AdminPortal } from './pages/AdminPortal';
import { VolunteerPortal } from './pages/VolunteerPortal';
import { PublicLeaderboard } from './pages/PublicLeaderboard';

installGlobalErrorDiagnostics();

function RouteDiagnosticTracker() {
  const location = useLocation();
  useEffect(() => {
    recordDiagnostic({
      category: 'ROUTE_NAV',
      action: `Navigate:${location.pathname}`,
      message: `Navigated to ${location.pathname}`,
    });
  }, [location.pathname]);
  return null;
}

export function App() {
  return (
    <ErrorBoundary sectionName="Application Root">
      <ToastProvider>
        <BrowserRouter>
          <RouteDiagnosticTracker />
          <Routes>
            <Route
              path="/"
              element={
                <ErrorBoundary sectionName="Participant Portal">
                  <ParticipantPortal />
                </ErrorBoundary>
              }
            />
            <Route
              path="/admin"
              element={
                <ErrorBoundary sectionName="Administrator Portal">
                  <AdminPortal />
                </ErrorBoundary>
              }
            />
            <Route
              path="/admin/dashboard"
              element={
                <ErrorBoundary sectionName="Administrator Dashboard">
                  <AdminPortal />
                </ErrorBoundary>
              }
            />
            <Route
              path="/volunteer"
              element={
                <ErrorBoundary sectionName="Volunteer Portal">
                  <VolunteerPortal />
                </ErrorBoundary>
              }
            />
            <Route
              path="/volunteer/scanner"
              element={
                <ErrorBoundary sectionName="Volunteer Scanner">
                  <VolunteerPortal />
                </ErrorBoundary>
              }
            />
            <Route
              path="/leaderboard"
              element={
                <ErrorBoundary sectionName="Public Leaderboard">
                  <PublicLeaderboard />
                </ErrorBoundary>
              }
            />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </BrowserRouter>
      </ToastProvider>
    </ErrorBoundary>
  );
}

export default App;
