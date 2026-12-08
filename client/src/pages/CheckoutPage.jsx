import React, { useEffect, useState } from 'react';
import { useParams, Link } from 'react-router-dom';
import {
  CreditCard,
  Smartphone,
  Store,
  Clock,
  CheckCircle2,
  UserCheck,
  Copy,
  MessageCircle,
  ShoppingBag,
  Ticket,
} from 'lucide-react';
import { apiRequest, formatDate, formatMoney } from '../api/client.js';
import { useAuth } from '../context/AuthContext.jsx';
import StatusBadge from '../components/StatusBadge.jsx';
import TicketCard from '../components/TicketCard.jsx';
import { buildTicketShareLinks } from '../utils/shareLinks.js';

export default function CheckoutPage() {
  const { orderId } = useParams();
  const { user } = useAuth();
  const [order, setOrder] = useState(null);
  const [tickets, setTickets] = useState([]);
  const [method, setMethod] = useState('card');
  const [secondsLeft, setSecondsLeft] = useState(null);
  const [error, setError] = useState('');
  const [deliveryMessage, setDeliveryMessage] = useState('');
  const [copiedId, setCopiedId] = useState('');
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

  const currentUserId = user?.id || null;
  const currentUserEmail = String(user?.email || '').trim().toLowerCase();
  const isOwnCheckoutTicket = (t) => {
    if (!user) return !t.is_gift;
    if (t.attendee_user_id) return t.attendee_user_id === currentUserId;
    return !t.is_gift && (!t.attendee_email || t.attendee_email.toLowerCase() === currentUserEmail);
  };
  const ownTickets = tickets.filter(isOwnCheckoutTicket);
  const otherTickets = tickets.filter((t) => !isOwnCheckoutTicket(t));

  async function handleCopyShareLink(t) {
    const { shareUrl } = buildTicketShareLinks({ ...t, event_title: order?.event_title });
    if (!shareUrl) return;
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopiedId(t.id);
      setTimeout(() => setCopiedId(''), 2200);
    } catch {
      window.prompt('Copiez ce lien sécurisé :', shareUrl);
    }
  }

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
            <div className="row responsive-stack-xs">
              {user && (
                <Link to="/orders" className="btn btn-secondary btn-sm">
                  <ShoppingBag size={14} /> Mes commandes
                </Link>
              )}
              <Link to="/tickets" className="btn btn-primary btn-sm">
                <Ticket size={14} /> Mes billets
              </Link>
            </div>
          </div>

          {ownTickets.length > 0 && (
            <div style={{ marginBottom: otherTickets.length > 0 ? '1.15rem' : 0 }}>
              {otherTickets.length > 0 && (
                <h3 style={{ marginTop: 0, marginBottom: '0.65rem' }}>Vos billets personnels (QR)</h3>
              )}
              <div className="grid grid-tickets">
                {ownTickets.map((t) => (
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

          {otherTickets.length > 0 && (
            <div className="order-detail-panel">
              <div className="order-detail-head">
                Billets attribués à d’autres bénéficiaires ({otherTickets.length})
              </div>
              <div className="grid" style={{ gap: '0.65rem' }}>
                {otherTickets.map((t) => {
                  const { whatsappHref, smsHref } = buildTicketShareLinks({
                    ...t,
                    event_title: order.event_title,
                  });
                  return (
                    <div key={t.id} className="order-item-row">
                      <div className="order-item-main">
                        <div className="row" style={{ gap: '0.45rem', marginBottom: '0.25rem' }}>
                          <strong>{t.attendee_name}</strong>
                          <span className="badge badge-info">{t.ticket_type_name}</span>
                          <StatusBadge status={t.status} />
                        </div>
                        <div className="muted" style={{ fontSize: '0.82rem' }}>
                          <code>{t.ticket_number}</code>
                          {t.attendee_phone ? ` · ${t.attendee_phone}` : ''}
                          {t.attendee_email ? ` · ${t.attendee_email}` : ''}
                        </div>
                      </div>
                      <div className="order-item-attribution">
                        {t.attendee_is_registered ? (
                          <span className="badge badge-info">
                            <UserCheck size={12} /> Attribué au compte de {t.attendee_name}
                          </span>
                        ) : (
                          <div className="row" style={{ gap: '0.4rem', flexWrap: 'wrap' }}>
                            <span className="badge badge-neutral">Bénéficiaire sans compte</span>
                            {t.share_token && t.status === 'valid' && (
                              <>
                                <button
                                  type="button"
                                  className="btn btn-secondary btn-sm"
                                  onClick={() => handleCopyShareLink(t)}
                                >
                                  <Copy size={12} /> {copiedId === t.id ? 'Copié !' : 'Copier lien'}
                                </button>
                                <a href={whatsappHref} target="_blank" rel="noreferrer" className="btn btn-secondary btn-sm">
                                  <MessageCircle size={12} /> WhatsApp
                                </a>
                                <a href={smsHref} className="btn btn-secondary btn-sm">
                                  <Smartphone size={12} /> SMS
                                </a>
                              </>
                            )}
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
