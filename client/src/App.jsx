import React from 'react';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { AuthProvider, useAuth } from './context/AuthContext.jsx';
import Navbar from './components/Navbar.jsx';
import EventsListPage from './pages/EventsListPage.jsx';
import EventDetailPage from './pages/EventDetailPage.jsx';
import CheckoutPage from './pages/CheckoutPage.jsx';
import MyTicketsPage from './pages/MyTicketsPage.jsx';
import OrganizerDashboardPage from './pages/OrganizerDashboardPage.jsx';
import ScannerPage from './pages/ScannerPage.jsx';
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

export default function App() {
  return (
    <AuthProvider>
      <BrowserRouter>
        <Navbar />
        <main className="container">
          <Routes>
            <Route path="/" element={<EventsListPage />} />
            <Route path="/events/:id" element={<EventDetailPage />} />
            <Route path="/checkout/:orderId" element={<CheckoutPage />} />
            <Route path="/tickets" element={<MyTicketsPage />} />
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
              path="/admin"
              element={
                <ProtectedRoute roles={['admin']}>
                  <AdminPage />
                </ProtectedRoute>
              }
            />
          </Routes>
        </main>
      </BrowserRouter>
    </AuthProvider>
  );
}
