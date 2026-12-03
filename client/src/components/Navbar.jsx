import React from 'react';
import { Link, useLocation } from 'react-router-dom';
import { Calendar, Ticket, LayoutDashboard, QrCode, Shield, LogIn, LogOut, User } from 'lucide-react';
import { useAuth } from '../context/AuthContext.jsx';

export default function Navbar() {
  const { user, logout } = useAuth();
  const location = useLocation();
  const isActive = (path) => (location.pathname === path ? 'nav-link active' : 'nav-link');

  return (
    <header className="navbar">
      <div className="navbar-inner">
        <Link to="/" className="brand" aria-label="FestivaX Accueil">
          <img
            src="/logo-festivax.png"
            alt="FestivaX"
            style={{ height: 44, width: 'auto', display: 'block', objectFit: 'contain' }}
          />
        </Link>

        <nav className="nav-links" aria-label="Navigation principale">
          <Link to="/" className={isActive('/')}>
            <Calendar size={16} />
            Événements
          </Link>
          <Link to="/tickets" className={isActive('/tickets')}>
            <Ticket size={16} />
            Mes billets
          </Link>
          {user && ['organizer', 'admin'].includes(user.role) && (
            <Link to="/organizer" className={isActive('/organizer')}>
              <LayoutDashboard size={16} />
              Organisateur
            </Link>
          )}
          {user && ['organizer', 'scanner', 'admin'].includes(user.role) && (
            <Link to="/scanner" className={isActive('/scanner')}>
              <QrCode size={16} />
              Scanner
            </Link>
          )}
          {user?.role === 'admin' && (
            <Link to="/admin" className={isActive('/admin')}>
              <Shield size={16} />
              Admin
            </Link>
          )}
          {user ? (
            <>
              <Link to="/auth" className={isActive('/auth')}>
                <User size={16} />
                {user.name.split(' ')[0]}
              </Link>
              <button type="button" className="btn btn-secondary btn-sm" onClick={logout}>
                <LogOut size={15} />
                Déconnexion
              </button>
            </>
          ) : (
            <Link to="/auth" className="btn btn-primary btn-sm">
              <LogIn size={15} />
              Connexion
            </Link>
          )}
        </nav>
      </div>
    </header>
  );
}
