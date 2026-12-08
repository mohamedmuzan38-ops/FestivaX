import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Search, ShoppingBag, Ticket } from 'lucide-react';
import { apiRequest } from '../api/client.js';
import { useAuth } from '../context/AuthContext.jsx';
import TicketCard from '../components/TicketCard.jsx';

export default function MyTicketsPage() {
  const { user } = useAuth();
  const [tickets, setTickets] = useState([]);
  const [lookupOrder, setLookupOrder] = useState('');
  const [lookupEmail, setLookupEmail] = useState('');
  const [transferTarget, setTransferTarget] = useState(null);
  const [transferForm, setTransferForm] = useState({ attendeeName: '', attendeeEmail: '' });
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  async function loadMine() {
    if (!user) {
      setTickets([]);
      setTransferTarget(null);
      setMessage('');
      setError('');
      return;
    }
    try {
      const tData = await apiRequest('/api/tickets/mine');
      setTickets(tData.tickets || []);
    } catch (err) {
      setError(err.message);
    }
  }

  useEffect(() => {
    loadMine();
  }, [user]);

  async function handleLookup(e) {
    e.preventDefault();
    setError('');
    setMessage('');
    try {
      const data = await apiRequest(
        `/api/tickets/lookup?orderNumber=${encodeURIComponent(lookupOrder)}&email=${encodeURIComponent(lookupEmail)}`
      );
      setTickets(data.tickets || []);
      if ((data.tickets || []).length === 0) {
        setMessage('Aucun billet trouvé pour cette commande et cet e-mail.');
      }
    } catch (err) {
      setError(err.message);
    }
  }

  async function handleResend(ticketId) {
    setError('');
    setMessage('');
    try {
      const res = await apiRequest(`/api/tickets/${ticketId}/resend`, {
        method: 'POST',
        ...( !user && lookupEmail ? { body: { email: lookupEmail } } : {} ),
      });
      setMessage(res.message || `Billet renvoyé à ${res.email}.`);
    } catch (err) {
      setError(err.message);
    }
  }

  async function handleTransferSubmit(e) {
    e.preventDefault();
    setError('');
    setMessage('');
    try {
      await apiRequest(`/api/tickets/${transferTarget}/transfer`, {
        method: 'POST',
        body: transferForm,
      });
      setTransferTarget(null);
      setTransferForm({ attendeeName: '', attendeeEmail: '' });
      setMessage('Billet transféré ! Un nouveau QR code a été généré (l’ancien est invalidé).');
      await loadMine();
    } catch (err) {
      setError(err.message);
    }
  }

  return (
    <div className="grid" style={{ gap: '1.25rem' }}>
      <div className="between responsive-stack-xs">
        <div>
          <h1 style={{ margin: 0 }}>Mes billets</h1>
          <p className="muted" style={{ margin: '0.25rem 0 0' }}>
            {user
              ? 'Uniquement les billets QR dont vous êtes personnellement le bénéficiaire.'
              : 'Consultez vos billets invité ou connectez-vous pour retrouver vos billets personnels.'}
          </p>
        </div>
        {user && (
          <div className="space-switch-bar">
            <span className="btn btn-primary btn-sm" style={{ pointerEvents: 'none' }}>
              <Ticket size={15} /> Mes billets
            </span>
            <Link to="/orders" className="btn btn-secondary btn-sm">
              <ShoppingBag size={15} /> Mes commandes
            </Link>
          </div>
        )}
      </div>

      {error && <div className="alert alert-error">{error}</div>}
      {message && <div className="alert alert-success">{message}</div>}

      {!user && (
        <form className="card" onSubmit={handleLookup}>
          <h2 style={{ marginTop: 0 }}>Retrouver une commande invité (sans compte)</h2>
          <div className="grid grid-3">
            <div>
              <label className="label">Numéro de commande</label>
              <input
                className="input"
                placeholder="CMD-XXXXXXXX"
                required
                value={lookupOrder}
                onChange={(e) => setLookupOrder(e.target.value)}
              />
            </div>
            <div>
              <label className="label">E-mail d’achat</label>
              <input
                type="email"
                className="input"
                required
                value={lookupEmail}
                onChange={(e) => setLookupEmail(e.target.value)}
              />
            </div>
            <div style={{ display: 'flex', alignItems: 'flex-end' }}>
              <button type="submit" className="btn btn-primary" style={{ width: '100%' }}>
                <Search size={16} /> Retrouver mes billets
              </button>
            </div>
          </div>
        </form>
      )}

      {transferTarget && (
        <form className="card" onSubmit={handleTransferSubmit}>
          <h3 style={{ marginTop: 0 }}>Transférer le billet à un autre participant</h3>
          <div className="grid grid-2">
            <div className="field">
              <label className="label">Nom du nouveau participant *</label>
              <input
                className="input"
                required
                value={transferForm.attendeeName}
                onChange={(e) => setTransferForm({ ...transferForm, attendeeName: e.target.value })}
              />
            </div>
            <div className="field">
              <label className="label">E-mail du nouveau participant *</label>
              <input
                type="email"
                className="input"
                required
                value={transferForm.attendeeEmail}
                onChange={(e) => setTransferForm({ ...transferForm, attendeeEmail: e.target.value })}
              />
            </div>
          </div>
          <div className="row responsive-stack-xs">
            <button type="submit" className="btn btn-primary btn-sm">Confirmer le transfert</button>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => setTransferTarget(null)}>Annuler</button>
          </div>
        </form>
      )}

      {tickets.length === 0 ? (
        <div className="card">
          <p className="muted" style={{ marginTop: 0 }}>
            Aucun billet personnel disponible pour le moment.
          </p>
          {user && (
            <div className="row responsive-stack-xs">
              <Link to="/" className="btn btn-coral btn-sm">Découvrir les événements</Link>
              <Link to="/orders" className="btn btn-secondary btn-sm">
                <ShoppingBag size={14} /> Voir mes commandes
              </Link>
            </div>
          )}
        </div>
      ) : (
        <div className="grid grid-tickets">
          {tickets.map((t) => (
            <TicketCard
              key={t.id}
              ticket={t}
              currentUser={user}
              canTransfer={Boolean(user)}
              onResend={handleResend}
              onTransfer={(id) => setTransferTarget(id)}
            />
          ))}
        </div>
      )}
    </div>
  );
}
