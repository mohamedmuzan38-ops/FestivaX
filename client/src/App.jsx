import React from 'react';
import { BrowserRouter, Routes, Route, Navigate, useLocation, Link } from 'react-router-dom';
import { AuthProvider, useAuth } from './context/AuthContext.jsx';
import Navbar from './components/Navbar.jsx';
import EventsListPage from './pages/EventsListPage.jsx';
import EventDetailPage from './pages/EventDetailPage.jsx';
import CheckoutPage from './pages/CheckoutPage.jsx';
import MyTicketsPage from './pages/MyTicketsPage.jsx';
import MyOrdersPage from './pages/MyOrdersPage.jsx';
import OrganizerDashboardPage from './pages/OrganizerDashboardPage.jsx';
import ScannerPage from './pages/ScannerPage.jsx';
import AgentCashierPage from './pages/AgentCashierPage.jsx';
import AdminPage from './pages/AdminPage.jsx';
import AuthPage from './pages/AuthPage.jsx';
import PublicTicketPage from './pages/PublicTicketPage.jsx';

function ProtectedRoute({ roles, children }) {
  const { user, loading } = useAuth();
  if (loading) return <p className="muted">Chargement...</p>;
  if (!user) return <Navigate to="/auth" replace />;
  if (roles && !roles.includes(user.role)) return <Navigate to="/" replace />;
  return children;
}

function AppShell() {
  const location = useLocation();
  const { user } = useAuth();
  const isFullAuthStage = location.pathname === '/auth' && !user;

  return (
    <div className="app-shell">
      <Navbar />
      <main className={isFullAuthStage ? 'container container--full' : 'container'}>
        <Routes>
          <Route path="/" element={<EventsListPage />} />
          <Route path="/events/:id" element={<EventDetailPage />} />
          <Route path="/checkout/:orderId" element={<CheckoutPage />} />
          <Route path="/tickets" element={<MyTicketsPage />} />
          <Route path="/orders" element={<MyOrdersPage />} />
          <Route path="/ticket/:shareToken" element={<PublicTicketPage />} />
          <Route path="/auth" element={<AuthPage />} />
          <Route
            path="/organizer"
            element={
              <ProtectedRoute roles={['organizer', 'admin']}>
                <OrganizerDashboardPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/scanner"
            element={
              <ProtectedRoute roles={['organizer', 'scanner', 'admin']}>
                <ScannerPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/cashier"
            element={
              <ProtectedRoute roles={['organizer', 'scanner', 'admin']}>
                <AgentCashierPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/admin"
            element={
              <ProtectedRoute roles={['admin']}>
                <AdminPage />
              </ProtectedRoute>
            }
          />
        </Routes>
      </main>
      <footer className="footer">
        <div className="footer-inner">
          <span>
            <strong style={{ color: '#FFFFFF' }}>FestivaX</strong> — Billetterie électronique &amp; gestion d’événements
          </span>
          <nav className="footer-links" aria-label="Pied de page">
            <Link to="/" className="footer-link">Événements</Link>
            <Link to="/tickets" className="footer-link">Mes billets</Link>
            {user && <Link to="/orders" className="footer-link">Mes commandes</Link>}
            <Link to="/auth" className="footer-link">{user ? 'Mon compte' : 'Connexion / Inscription'}</Link>
          </nav>
        </div>
      </footer>
    </div>
  );
}

export default function App() {
  return (
    <AuthProvider>
      <BrowserRouter>
        <AppShell />
      </BrowserRouter>
    </AuthProvider>
  );
}
