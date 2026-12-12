import React, { useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { Calendar, Ticket, ShoppingBag, LayoutDashboard, QrCode, Store, Shield, LogIn, LogOut, User, Menu, X } from 'lucide-react';
import { useAuth } from '../context/AuthContext.jsx';

export default function Navbar() {
  const { user, logout } = useAuth();
  const location = useLocation();
  const [menuOpen, setMenuOpen] = useState(false);

  const isActive = (path) => (location.pathname === path ? 'nav-link active' : 'nav-link');
  const closeMenu = () => setMenuOpen(false);

  useEffect(() => {
    setMenuOpen(false);
  }, [location.pathname]);

  useEffect(() => {
    if (!menuOpen) return undefined;
    const onKeyDown = (e) => {
      if (e.key === 'Escape') setMenuOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [menuOpen]);

  return (
    <header className="navbar">
      <div className="navbar-inner">
        <Link to="/" className="brand" aria-label="FestivaX Accueil" onClick={closeMenu}>
          <img
            src="/logo-festivax.png"
            alt="FestivaX"
            style={{ height: 42, width: 'auto', display: 'block', objectFit: 'contain' }}
          />
        </Link>

        <nav className="nav-links nav-links--desktop" aria-label="Navigation principale">
          <Link to="/" className={isActive('/')}>
            <Calendar size={16} />
            Événements
          </Link>
          <Link to="/tickets" className={isActive('/tickets')}>
            <Ticket size={16} />
            Mes billets
          </Link>
          {user && (
            <Link to="/orders" className={isActive('/orders')}>
              <ShoppingBag size={16} />
              Mes commandes
            </Link>
          )}
          {user && ['organizer', 'admin'].includes(user.role) && (
            <Link to="/organizer" className={isActive('/organizer')}>
              <LayoutDashboard size={16} />
              Organisateur
            </Link>
          )}
          {user && ['organizer', 'scanner', 'admin'].includes(user.role) && (
            <>
              <Link to="/scanner" className={isActive('/scanner')}>
                <QrCode size={16} />
                Scanner
              </Link>
              <Link to="/cashier" className={isActive('/cashier')}>
                <Store size={16} />
                Encaissement
              </Link>
            </>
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

        <button
          type="button"
          className="nav-toggle-btn"
          aria-label={menuOpen ? 'Fermer le menu' : 'Ouvrir le menu'}
          aria-expanded={menuOpen}
          onClick={() => setMenuOpen((prev) => !prev)}
        >
          {menuOpen ? <X size={20} /> : <Menu size={20} />}
        </button>
      </div>

      <nav className={`nav-mobile-drawer ${menuOpen ? 'open' : ''}`} aria-label="Navigation mobile">
        <Link to="/" className={isActive('/')} onClick={closeMenu}>
          <Calendar size={17} />
          Événements
        </Link>
        <Link to="/tickets" className={isActive('/tickets')} onClick={closeMenu}>
          <Ticket size={17} />
          Mes billets
        </Link>
        {user && (
          <Link to="/orders" className={isActive('/orders')} onClick={closeMenu}>
            <ShoppingBag size={17} />
            Mes commandes
          </Link>
        )}
        {user && ['organizer', 'admin'].includes(user.role) && (
          <Link to="/organizer" className={isActive('/organizer')} onClick={closeMenu}>
            <LayoutDashboard size={17} />
            Organisateur
          </Link>
        )}
        {user && ['organizer', 'scanner', 'admin'].includes(user.role) && (
          <>
            <Link to="/scanner" className={isActive('/scanner')} onClick={closeMenu}>
              <QrCode size={17} />
              Scanner
            </Link>
            <Link to="/cashier" className={isActive('/cashier')} onClick={closeMenu}>
              <Store size={17} />
              Encaissement
            </Link>
          </>
        )}
        {user?.role === 'admin' && (
          <Link to="/admin" className={isActive('/admin')} onClick={closeMenu}>
            <Shield size={17} />
            Admin
          </Link>
        )}
        <div className="nav-mobile-actions">
          {user ? (
            <>
              <Link to="/auth" className="btn btn-secondary btn-sm" onClick={closeMenu}>
                <User size={15} />
                Mon compte ({user.name.split(' ')[0]})
              </Link>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => {
                  logout();
                  closeMenu();
                }}
              >
                <LogOut size={15} />
                Déconnexion
              </button>
            </>
          ) : (
            <Link to="/auth" className="btn btn-primary btn-sm" onClick={closeMenu}>
              <LogIn size={15} />
              Connexion
            </Link>
          )}
        </div>
      </nav>
    </header>
  );
}
