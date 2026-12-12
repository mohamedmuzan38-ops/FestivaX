import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ShoppingBag,
  Ticket,
  Calendar,
  MapPin,
  ChevronDown,
  ChevronUp,
  XCircle,
  CreditCard,
  UserCheck,
  Copy,
  MessageCircle,
  Smartphone,
  LogIn,
} from 'lucide-react';
import { apiRequest, formatDate, formatMoney } from '../api/client.js';
import { useAuth } from '../context/AuthContext.jsx';
import StatusBadge from '../components/StatusBadge.jsx';
import { TICKET_TIERS, resolveTicketTier } from '../utils/ticketTiers.js';
import { buildTicketShareLinks } from '../utils/shareLinks.js';

export default function MyOrdersPage() {
  const { user, loading } = useAuth();
  const [orders, setOrders] = useState([]);
  const [expandedOrders, setExpandedOrders] = useState({});
  const [copiedId, setCopiedId] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  async function loadOrders() {
    if (!user) {
      setOrders([]);
      setExpandedOrders({});
      setMessage('');
      setError('');
      return;
    }
    setError('');
    try {
      const data = await apiRequest('/api/orders/mine');
      const list = data.orders || [];
      setOrders(list);
      if (list.length > 0) {
        setExpandedOrders((prev) =>
          Object.keys(prev).length > 0 ? prev : { [list[0].id]: true }
        );
      }
    } catch (err) {
      setError(err.message);
    }
  }

  useEffect(() => {
    loadOrders();
  }, [user]);

  function toggleOrderDetails(orderId) {
    setExpandedOrders((prev) => ({ ...prev, [orderId]: !prev[orderId] }));
  }

  async function handleCancelOrder(orderId) {
    if (!window.confirm('Confirmer l’annulation de cette commande et de ses billets ?')) return;
    setError('');
    setMessage('');
    try {
      await apiRequest(`/api/orders/${orderId}/cancel`, { method: 'POST', body: {} });
      setMessage('Commande annulée.');
      await loadOrders();
    } catch (err) {
      setError(err.message);
    }
  }

  async function handleCopyShareLink(item) {
    const { shareUrl } = buildTicketShareLinks(item);
    if (!shareUrl) return;
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopiedId(item.id);
      setTimeout(() => setCopiedId(''), 2200);
    } catch {
      window.prompt('Copiez ce lien sécurisé :', shareUrl);
    }
  }

  if (loading) {
    return <p className="muted">Chargement de vos commandes...</p>;
  }

  if (!user) {
    return (
      <div className="card" style={{ maxWidth: 600, margin: '1.5rem auto', textAlign: 'center' }}>
        <h1 style={{ marginTop: 0 }}>Mes commandes</h1>
        <p className="muted">
          Connectez-vous pour consulter l’historique de vos commandes payées et l’attribution à chaque bénéficiaire.
        </p>
        <div className="row" style={{ justifyContent: 'center' }}>
          <Link to="/auth" className="btn btn-coral">
            <LogIn size={16} /> Se connecter
          </Link>
          <Link to="/tickets" className="btn btn-secondary">
            <Ticket size={16} /> Recherche invité
          </Link>
        </div>
      </div>
    );
  }

  const paidOrdersCount = orders.filter((o) => o.status === 'paid').length;
  const totalTicketsCount = orders.reduce((acc, o) => acc + Number(o.tickets_count || 0), 0);

  return (
    <div className="grid" style={{ gap: '1.25rem' }}>
      <div className="between responsive-stack-xs">
        <div>
          <h1 style={{ margin: 0 }}>Mes commandes</h1>
          <p className="muted" style={{ margin: '0.25rem 0 0' }}>
            Retrouvez vos achats payés et le détail d’attribution à chaque bénéficiaire, séparés de vos billets personnels.
          </p>
        </div>
        <div className="space-switch-bar">
          <Link to="/tickets" className="btn btn-secondary btn-sm">
            <Ticket size={15} /> Mes billets
          </Link>
          <span className="btn btn-primary btn-sm" style={{ pointerEvents: 'none' }}>
            <ShoppingBag size={15} /> Mes commandes
          </span>
        </div>
      </div>

      {error && <div className="alert alert-error">{error}</div>}
      {message && <div className="alert alert-success">{message}</div>}

      <div className="kpi-grid">
        <div className="kpi-card">
          <span className="kpi-label">Commandes totales</span>
          <strong className="kpi-value">{orders.length}</strong>
        </div>
        <div className="kpi-card">
          <span className="kpi-label">Commandes payées</span>
          <strong className="kpi-value">{paidOrdersCount}</strong>
        </div>
        <div className="kpi-card">
          <span className="kpi-label">Billets achetés</span>
          <strong className="kpi-value">{totalTicketsCount}</strong>
        </div>
      </div>

      {orders.length === 0 ? (
        <div className="card">
          <p className="muted" style={{ marginTop: 0 }}>
            Vous n’avez encore effectué aucune commande.
          </p>
          <Link to="/" className="btn btn-coral btn-sm">Découvrir les événements</Link>
        </div>
      ) : (
        <div className="grid" style={{ gap: '1rem' }}>
          {orders.map((o) => {
            const isExpanded = Boolean(expandedOrders[o.id]);
            const items = Array.isArray(o.items) ? o.items : [];
            return (
              <article key={o.id} className="card order-card">
                <div className="between responsive-stack-xs" style={{ gap: '0.75rem' }}>
                  <div>
                    <div className="row" style={{ gap: '0.5rem', marginBottom: '0.3rem' }}>
                      <code>{o.order_number}</code>
                      <StatusBadge status={o.status} />
                      {o.receipt_number && (
                        <span className="badge badge-neutral">Reçu {o.receipt_number}</span>
                      )}
                    </div>
                    <h2 style={{ margin: '0 0 0.25rem' }}>{o.event_title}</h2>
                    <div className="row muted" style={{ fontSize: '0.85rem', gap: '0.85rem' }}>
                      <span className="meta-item"><Calendar size={14} /> {formatDate(o.event_start_at)}</span>
                      {o.location_name && (
                        <span className="meta-item"><MapPin size={14} /> {o.location_name}</span>
                      )}
                    </div>
                  </div>
                  <div className="order-amount-col">
                    <span className="muted" style={{ fontSize: '0.78rem' }}>Montant total</span>
                    <div className="order-amount-value">{formatMoney(o.total_cents, o.currency)}</div>
                  </div>
                </div>

                <div className="order-meta-grid">
                  <div>
                    <span className="muted">Date de commande</span>
                    <strong>{formatDate(o.created_at)}</strong>
                  </div>
                  <div>
                    <span className="muted">Billets achetés</span>
                    <strong>{o.tickets_count} billet(s)</strong>
                  </div>
                  <div>
                    <span className="muted">Statut paiement</span>
                    <div><StatusBadge status={o.payment_status || o.status} /></div>
                  </div>
                  <div>
                    <span className="muted">Mode / Référence</span>
                    <strong>
                      {o.payment_channel === 'onsite' || o.payment_method === 'onsite'
                        ? `Sur place${o.payment_operator && o.payment_operator !== 'onsite_pending' ? ` · ${o.payment_operator}` : ''}`
                        : o.payment_method === 'free'
                          ? 'Gratuit'
                          : `Mobile Money${o.payment_operator ? ` · ${o.payment_operator}` : ''}`}
                    </strong>
                    {o.payment_reference && (
                      <span className="muted" style={{ fontSize: '0.78rem' }}>
                        <code>{o.payment_reference}</code>
                        {o.payment_agent_name ? ` · Agent : ${o.payment_agent_name}` : ''}
                      </span>
                    )}
                  </div>
                  <div>
                    <span className="muted">Bénéficiaires</span>
                    <strong>
                      {items.map((it) => it.attendee_name).filter(Boolean).join(', ') || '-'}
                    </strong>
                  </div>
                </div>

                <div className="between responsive-stack-xs" style={{ marginTop: '0.9rem', paddingTop: '0.8rem', borderTop: '1px solid var(--border)' }}>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => toggleOrderDetails(o.id)}
                  >
                    {isExpanded ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
                    {isExpanded ? 'Masquer les détails' : `Voir les détails (${items.length})`}
                  </button>

                  <div className="row responsive-stack-xs">
                    {['reserved', 'pending_payment', 'payment_processing'].includes(o.status) && (
                      <Link to={`/checkout/${o.id}`} className="btn btn-coral btn-sm">
                        <CreditCard size={14} /> {o.status === 'pending_payment' ? 'Référence guichet' : 'Finaliser le paiement'}
                      </Link>
                    )}
                    {['paid', 'reserved', 'pending_payment', 'payment_processing', 'pending_approval'].includes(o.status) && (
                      <button
                        type="button"
                        className="btn btn-danger btn-sm"
                        onClick={() => handleCancelOrder(o.id)}
                      >
                        <XCircle size={14} /> Annuler
                      </button>
                    )}
                  </div>
                </div>

                {isExpanded && (
                  <div className="order-detail-panel">
                    <div className="order-detail-head">Détail des billets attribués</div>
                    <div className="grid" style={{ gap: '0.65rem' }}>
                      {items.map((item) => {
                        const tier = resolveTicketTier(item.ticket_tier, item.ticket_type_name);
                        const tierMeta = TICKET_TIERS[tier] || TICKET_TIERS.standard;
                        const { whatsappHref, smsHref } = buildTicketShareLinks(item, o.event_title);

                        return (
                          <div key={item.id} className="order-item-row">
                            <div className="order-item-main">
                              <div className="row" style={{ gap: '0.45rem', marginBottom: '0.25rem' }}>
                                <strong>{item.attendee_name}</strong>
                                <span className="badge badge-info">
                                  {tierMeta.label} · {item.ticket_type_name}
                                </span>
                                <StatusBadge status={item.status} />
                              </div>
                              <div className="muted" style={{ fontSize: '0.82rem' }}>
                                <code>{item.ticket_number}</code>
                                {item.attendee_phone ? ` · ${item.attendee_phone}` : ''}
                                {item.attendee_email ? ` · ${item.attendee_email}` : ''}
                              </div>
                            </div>

                            <div className="order-item-attribution">
                              {item.is_own_ticket ? (
                                <Link to="/tickets" className="badge badge-success">
                                  <Ticket size={12} /> Votre billet (voir « Mes billets »)
                                </Link>
                              ) : item.attendee_is_registered ? (
                                <span className="badge badge-info">
                                  <UserCheck size={12} /> Attribué au compte de {item.attendee_name}
                                </span>
                              ) : (
                                <div className="row" style={{ gap: '0.4rem', flexWrap: 'wrap' }}>
                                  <span className="badge badge-neutral">Bénéficiaire sans compte</span>
                                  {item.share_token && (
                                    <>
                                      <button
                                        type="button"
                                        className="btn btn-secondary btn-sm"
                                        onClick={() => handleCopyShareLink(item)}
                                      >
                                        <Copy size={12} /> {copiedId === item.id ? 'Copié !' : 'Copier lien'}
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
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
