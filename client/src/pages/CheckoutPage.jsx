import React, { useEffect, useState } from 'react';
import { useParams, Link } from 'react-router-dom';
import { CreditCard, Smartphone, Store, Clock, CheckCircle2 } from 'lucide-react';
import { apiRequest, formatDate, formatMoney } from '../api/client.js';
import { useAuth } from '../context/AuthContext.jsx';
import StatusBadge from '../components/StatusBadge.jsx';
import TicketCard from '../components/TicketCard.jsx';

export default function CheckoutPage() {
  const { orderId } = useParams();
  const { user } = useAuth();
  const [order, setOrder] = useState(null);
  const [tickets, setTickets] = useState([]);
  const [method, setMethod] = useState('card');
  const [secondsLeft, setSecondsLeft] = useState(null);
  const [error, setError] = useState('');
  const [deliveryMessage, setDeliveryMessage] = useState('');
  const [paying, setPaying] = useState(false);

  async function loadOrder() {
    try {
      const data = await apiRequest(`/api/orders/${orderId}`);
      setOrder(data.order);
      setTickets(data.tickets || []);
    } catch (err) {
      setError(err.message);
    }
  }

  useEffect(() => {
    loadOrder();
  }, [orderId]);

  useEffect(() => {
    if (!order?.reserved_until || order.status !== 'reserved') {
      setSecondsLeft(null);
      return;
    }
    const tick = () => {
      const diff = Math.max(0, Math.floor((new Date(order.reserved_until) - Date.now()) / 1000));
      setSecondsLeft(diff);
    };
    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [order]);

  async function handlePay(simulateFailure = false) {
    setError('');
    setDeliveryMessage('');
    setPaying(true);
    try {
      const payRes = await apiRequest(`/api/orders/${orderId}/pay`, {
        method: 'POST',
        body: { method, simulateFailure },
      });
      await loadOrder();
      const deliveries = Array.isArray(payRes?.deliveries) ? payRes.deliveries : [];
      if (deliveries.some((d) => d.email?.delivered || d.phone?.delivered)) {
        setDeliveryMessage('Vos billets QR (PDF + PNG) ont été envoyés automatiquement.');
      } else if (deliveries.length > 0) {
        setDeliveryMessage(
          'Vos billets QR sont prêts ci-dessous (téléchargement PDF, image QR PNG ou partage WhatsApp / SMS).'
        );
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setPaying(false);
    }
  }

  if (!order) {
    return error ? <div className="alert alert-error">{error}</div> : <p className="muted">Chargement de la commande...</p>;
  }

  const mins = secondsLeft !== null ? Math.floor(secondsLeft / 60) : 0;
  const secs = secondsLeft !== null ? String(secondsLeft % 60).padStart(2, '0') : '00';

  return (
    <div className="grid" style={{ maxWidth: 820, margin: '0 auto', gap: '1.25rem' }}>
      <div className="card">
        <div className="between">
          <div>
            <span className="muted">Commande {order.order_number}</span>
            <h1 style={{ margin: '0.25rem 0' }}>{order.event_title}</h1>
            <p className="muted" style={{ margin: 0 }}>{formatDate(order.event_start_at)} — {order.location_name}</p>
          </div>
          <StatusBadge status={order.status} />
        </div>

        {order.status === 'reserved' && secondsLeft !== null && (
          <div className="alert alert-info" style={{ marginTop: '1rem', marginBottom: 0 }}>
            <div className="between">
              <span className="meta-item"><Clock size={16} /> <span>Places réservées temporairement pendant le paiement :</span></span>
              <strong>{mins}:{secs}</strong>
            </div>
          </div>
        )}
      </div>

      {error && <div className="alert alert-error">{error}</div>}
      {deliveryMessage && <div className="alert alert-success">{deliveryMessage}</div>}

      {order.status === 'reserved' && (
        <div className="card">
          <h2 style={{ marginTop: 0 }}>Paiement sécurisé</h2>
          <div className="between responsive-stack-xs" style={{ marginBottom: '1rem', padding: '0.85rem', background: 'var(--bg)', border: '1px solid var(--border)', borderRadius: 12 }}>
            <div>
              <div>Sous-total : {formatMoney(order.subtotal_cents, order.currency)}</div>
              {order.discount_cents > 0 && (
                <div style={{ color: 'var(--coral-hover)', fontWeight: 600 }}>Réduction promo : -{formatMoney(order.discount_cents, order.currency)}</div>
              )}
            </div>
            <div className="checkout-total-box">
              <span className="muted">Total à payer</span>
              <div style={{ fontSize: '1.4rem', fontWeight: 800, color: 'var(--navy)' }}>{formatMoney(order.total_cents, order.currency)}</div>
            </div>
          </div>

          <div className="grid grid-3" style={{ marginBottom: '1rem' }}>
            <button
              type="button"
              className={`btn ${method === 'card' ? 'btn-blue' : 'btn-secondary'}`}
              onClick={() => setMethod('card')}
            >
              <CreditCard size={16} /> Carte bancaire
            </button>
            <button
              type="button"
              className={`btn ${method === 'mobile_money' ? 'btn-blue' : 'btn-secondary'}`}
              onClick={() => setMethod('mobile_money')}
            >
              <Smartphone size={16} /> Mobile Money
            </button>
            <button
              type="button"
              className={`btn ${method === 'onsite' ? 'btn-blue' : 'btn-secondary'}`}
              onClick={() => setMethod('onsite')}
            >
              <Store size={16} /> Payer sur place
            </button>
          </div>

          <div className="row responsive-stack-xs">
            <button type="button" className="btn btn-coral" disabled={paying} onClick={() => handlePay(false)}>
              <CheckCircle2 size={17} />
              {paying ? 'Traitement...' : `Confirmer le paiement (${formatMoney(order.total_cents, order.currency)})`}
            </button>
            <button type="button" className="btn btn-secondary btn-sm" disabled={paying} onClick={() => handlePay(true)}>
              Simuler un échec paiement
            </button>
          </div>
        </div>
      )}

      {['paid', 'pending_approval'].includes(order.status) && (
        <div className="card">
          <div className="between responsive-stack-xs" style={{ marginBottom: '1rem' }}>
            <div>
              <h2 style={{ margin: 0 }}>
                {order.status === 'paid' ? 'Vos billets QR sont prêts !' : 'Inscription en attente de validation'}
              </h2>
              <div className="muted" style={{ fontSize: '0.85rem' }}>
                Acheteur : <strong>{order.buyer_name}</strong> ({order.buyer_email})
              </div>
              {order.receipt_number && (
                <span className="muted">Reçu n° {order.receipt_number} ({order.payment_reference})</span>
              )}
            </div>
            <Link to="/tickets" className="btn btn-secondary btn-sm">Tous mes billets</Link>
          </div>

          <div className="grid grid-tickets">
            {tickets.map((t) => (
              <TicketCard
                key={t.id}
                ticket={t}
                currentUser={user}
                eventTitle={order.event_title}
                eventStartAt={order.event_start_at}
                locationName={order.location_name}
              />
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
