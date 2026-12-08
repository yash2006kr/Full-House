import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { ToastProvider } from './components/ui/ToastProvider';
import { ParticipantPortal } from './pages/ParticipantPortal';
import { AdminPortal } from './pages/AdminPortal';
import { VolunteerPortal } from './pages/VolunteerPortal';
import { PublicLeaderboard } from './pages/PublicLeaderboard';

export function App() {
  return (
    <ToastProvider>
      <BrowserRouter>
        <Routes>
          <Route path="/" element={<ParticipantPortal />} />
          <Route path="/admin" element={<AdminPortal />} />
          <Route path="/admin/dashboard" element={<AdminPortal />} />
          <Route path="/volunteer" element={<VolunteerPortal />} />
          <Route path="/volunteer/scanner" element={<VolunteerPortal />} />
          <Route path="/leaderboard" element={<PublicLeaderboard />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </BrowserRouter>
    </ToastProvider>
  );
}

export default App;
