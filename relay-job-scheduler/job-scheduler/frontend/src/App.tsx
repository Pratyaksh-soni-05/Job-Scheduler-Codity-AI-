import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { AuthProvider, useAuth } from './lib/auth';
import { ProjectProvider } from './lib/project';
import { Shell } from './components/Shell';
import { Login } from './pages/Login';
import { Register } from './pages/Register';
import { Overview } from './pages/Overview';
import { Queues } from './pages/Queues';
import { QueueDetail } from './pages/QueueDetail';
import { Workers } from './pages/Workers';
import { DeadLetter } from './pages/DeadLetter';

function RequireAuth({ children }: { children: React.ReactNode }) {
  const { user } = useAuth();
  if (!user) return <Navigate to="/login" replace />;
  return <>{children}</>;
}

export default function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <Routes>
          <Route path="/login" element={<Login />} />
          <Route path="/register" element={<Register />} />
          <Route
            path="/"
            element={
              <RequireAuth>
                <ProjectProvider>
                  <Shell />
                </ProjectProvider>
              </RequireAuth>
            }
          >
            <Route index element={<Overview />} />
            <Route path="queues" element={<Queues />} />
            <Route path="queues/:queueId" element={<QueueDetail />} />
            <Route path="workers" element={<Workers />} />
            <Route path="dead-letter" element={<DeadLetter />} />
          </Route>
        </Routes>
      </AuthProvider>
    </BrowserRouter>
  );
}
