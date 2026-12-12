import React, { useEffect, useState } from 'react';
import { useParams, Link } from 'react-router-dom';
import {
  Smartphone,
  Store,
  Clock,
  UserCheck,
  Copy,
  MessageCircle,
  ShoppingBag,
  Ticket,
  ShieldCheck,
  RefreshCw,
  AlertTriangle,
  ExternalLink,
  CheckCircle2,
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
  const [paymentConfig, setPaymentConfig] = useState(null);
  const [selectedChannel, setSelectedChannel] = useState('online_mobile_money');
  const [selectedOperator, setSelectedOperator] = useState('');
  const [payerPhone, setPayerPhone] = useState('');
  const [initiatedInfo, setInitiatedInfo] = useState(null);
  const [secondsLeft, setSecondsLeft] = useState(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [copiedId, setCopiedId] = useState('');
  const [copiedRef, setCopiedRef] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [verifying, setVerifying] = useState(false);

  async function loadCheckoutData() {
    try {
      const [orderData, cfgData] = await Promise.all([
        apiRequest(`/api/orders/${orderId}`),
        apiRequest('/api/payments/config').catch(() => null),
      ]);
      setOrder(orderData.order);
      setTickets(orderData.tickets || []);
      if (orderData.order?.buyer_phone) {
        setPayerPhone((prev) => prev || orderData.order.buyer_phone);
      }
      if (cfgData) {
        setPaymentConfig(cfgData);
        const firstEnabled = (cfgData.onlineProviders || []).find((p) => p.enabled);
        if (firstEnabled) {
          setSelectedOperator((prev) => prev || firstEnabled.id);
        }
      }
    } catch (err) {
      setError(err.message);
    }
  }

  useEffect(() => {
    loadCheckoutData();
  }, [orderId]);

  useEffect(() => {
    if (!order?.reserved_until || order.status !== 'reserved') {
      setSecondsLeft(null);
      return undefined;
    }
    const tick = () => {
      const diff = Math.max(0, Math.floor((new Date(order.reserved_until) - Date.now()) / 1000));
      setSecondsLeft(diff);
    };
    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [order]);

  useEffect(() => {
    if (!order || !['pending_payment', 'payment_processing'].includes(order.status)) {
      return undefined;
    }
    const poller = setInterval(() => {
      loadCheckoutData();
    }, 6000);
    return () => clearInterval(poller);
  }, [order?.id, order?.status]);

  async function handleSelectOnsite() {
    setError('');
    setNotice('');
    setSubmitting(true);
    try {
      await apiRequest('/api/payments/onsite/select', {
        method: 'POST',
        body: { orderId },
      });
      await loadCheckoutData();
      setNotice(
        'Réservation enregistrée pour paiement sur place. Présentez votre référence à un agent de billetterie pour activer vos QR codes.'
      );
    } catch (err) {
      setError(err.message);
    } finally {
      setSubmitting(false);
    }
  }

  async function handleInitiateMobileMoney(e) {
    e.preventDefault();
    setError('');
    setNotice('');
    setSubmitting(true);
    try {
      const res = await apiRequest('/api/payments/mobile-money/initiate', {
        method: 'POST',
        body: {
          orderId,
          operator: selectedOperator,
          payerPhone,
        },
      });
      setInitiatedInfo(res);
      await loadCheckoutData();
      setNotice(
        'Paiement Mobile Money initié. Validez l’opération sur votre téléphone puis attendez la confirmation officielle.'
      );
    } catch (err) {
      setError(err.message);
    } finally {
      setSubmitting(false);
    }
  }

  async function handleVerifyOnlinePayment() {
    setError('');
    setNotice('');
    setVerifying(true);
    try {
      const res = await apiRequest(`/api/payments/mobile-money/${orderId}/verify`, {
        method: 'POST',
        body: {},
      });
      await loadCheckoutData();
      if (res.verified) {
        setNotice('Paiement confirmé par le fournisseur ! Vos billets QR sont activés.');
      } else if (res.failed) {
        setError('Le fournisseur indique que le paiement a échoué ou a expiré.');
      } else {
        setNotice('Paiement toujours en cours de validation par votre opérateur.');
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setVerifying(false);
    }
  }

  async function handleCopyReference() {
    if (!order?.order_number) return;
    try {
      await navigator.clipboard.writeText(order.order_number);
      setCopiedRef(true);
      setTimeout(() => setCopiedRef(false), 2200);
    } catch {
      window.prompt('Copiez votre référence de réservation :', order.order_number);
    }
  }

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

  if (!order) {
    return error ? <div className="alert alert-error">{error}</div> : <p className="muted">Chargement de la commande...</p>;
  }

  const mins = secondsLeft !== null ? Math.floor(secondsLeft / 60) : 0;
  const secs = secondsLeft !== null ? String(secondsLeft % 60).padStart(2, '0') : '00';

  const onlineProviders = paymentConfig?.onlineProviders || [];
  const enabledProviders = onlineProviders.filter((p) => p.enabled);
  const hasRealOnlineProvider = Boolean(paymentConfig?.hasRealOnlineProvider);
  const onsiteMethods = paymentConfig?.onsiteMethods || ['Espèces', 'Orange Money', 'MTN Mobile Money'];

  const currentUserId = user?.id || null;
  const currentUserEmail = String(user?.email || '').trim().toLowerCase();
  const isOwnCheckoutTicket = (t) => {
    if (!user) return !t.is_gift;
    if (t.attendee_user_id) return t.attendee_user_id === currentUserId;
    return !t.is_gift && (!t.attendee_email || t.attendee_email.toLowerCase() === currentUserEmail);
  };
  const ownTickets = tickets.filter(isOwnCheckoutTicket);
  const otherTickets = tickets.filter((t) => !isOwnCheckoutTicket(t));

  return (
    <div className="grid" style={{ maxWidth: 860, margin: '0 auto', gap: '1.25rem' }}>
      <div className="card">
        <div className="between responsive-stack-xs">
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
              <span className="meta-item"><Clock size={16} /> <span>Places réservées temporairement pendant le choix du paiement :</span></span>
              <strong>{mins}:{secs}</strong>
            </div>
          </div>
        )}
      </div>

      {error && <div className="alert alert-error">{error}</div>}
      {notice && <div className="alert alert-success">{notice}</div>}

      {order.status === 'reserved' && (
        <div className="card">
          <h2 style={{ marginTop: 0 }}>Choisir votre mode de paiement</h2>
          <div
            className="between responsive-stack-xs"
            style={{
              marginBottom: '1.1rem',
              padding: '0.9rem 1rem',
              background: 'var(--bg)',
              border: '1px solid var(--border)',
              borderRadius: 12,
            }}
          >
            <div>
              <div>Sous-total : {formatMoney(order.subtotal_cents, order.currency)}</div>
              {order.discount_cents > 0 && (
                <div style={{ color: 'var(--coral-hover)', fontWeight: 600 }}>
                  Réduction promo : -{formatMoney(order.discount_cents, order.currency)}
                </div>
              )}
              <div className="muted" style={{ fontSize: '0.84rem', marginTop: '0.2rem' }}>
                {tickets.length} billet(s) — Référence : <code>{order.order_number}</code>
              </div>
            </div>
            <div className="checkout-total-box">
              <span className="muted">Total à payer</span>
              <div style={{ fontSize: '1.45rem', fontWeight: 800, color: 'var(--navy)' }}>
                {formatMoney(order.total_cents, order.currency)}
              </div>
            </div>
          </div>

          <div className="payment-choice-grid">
            <button
              type="button"
              className={`payment-choice-card ${selectedChannel === 'online_mobile_money' ? 'active' : ''}`}
              onClick={() => setSelectedChannel('online_mobile_money')}
            >
              <div className="between" style={{ width: '100%' }}>
                <span className="payment-choice-tag">A. PAYER EN LIGNE</span>
                <Smartphone size={20} />
              </div>
              <strong>Mobile Money</strong>
              <span className="muted">
                {hasRealOnlineProvider
                  ? `${enabledProviders.map((p) => p.label).join(' · ')}`
                  : 'Vérification fournisseur en temps réel'}
              </span>
            </button>

            <button
              type="button"
              className={`payment-choice-card ${selectedChannel === 'onsite' ? 'active' : ''}`}
              onClick={() => setSelectedChannel('onsite')}
            >
              <div className="between" style={{ width: '100%' }}>
                <span className="payment-choice-tag">B. PAYER SUR PLACE</span>
                <Store size={20} />
              </div>
              <strong>Régler auprès d’un agent de billetterie</strong>
              <span className="muted">{onsiteMethods.join(' · ')}</span>
            </button>
          </div>

          {selectedChannel === 'online_mobile_money' && (
            <div className="payment-panel">
              {!hasRealOnlineProvider ? (
                <div className="grid" style={{ gap: '0.75rem' }}>
                  <div className="alert alert-info" style={{ marginBottom: 0 }}>
                    <strong>Aucun fournisseur Mobile Money en ligne n’est encore connecté</strong>
                    <p style={{ margin: '0.35rem 0 0' }}>
                      Pour votre sécurité, Guinée-Event ne simule jamais un paiement. Aucun opérateur en ligne n’est actif tant que les clés API officielles (Orange Money / MTN MoMo) ne sont pas configurées sur le serveur.
                    </p>
                  </div>
                  <div className="grid grid-2">
                    {onlineProviders.map((prov) => (
                      <div key={prov.id} className="operator-status-box">
                        <div className="between">
                          <strong>{prov.label}</strong>
                          <span className="badge badge-neutral">Non connecté</span>
                        </div>
                        <span className="muted" style={{ fontSize: '0.82rem' }}>{prov.reason}</span>
                      </div>
                    ))}
                  </div>
                  <div className="row responsive-stack-xs">
                    <button
                      type="button"
                      className="btn btn-coral"
                      onClick={() => setSelectedChannel('onsite')}
                    >
                      <Store size={16} /> Utiliser le paiement sur place
                    </button>
                  </div>
                </div>
              ) : (
                <form onSubmit={handleInitiateMobileMoney} className="grid" style={{ gap: '0.85rem' }}>
                  <div>
                    <label className="label">Choisissez votre opérateur disponible *</label>
                    <div className="row" style={{ gap: '0.6rem', flexWrap: 'wrap' }}>
                      {enabledProviders.map((prov) => (
                        <button
                          key={prov.id}
                          type="button"
                          className={`btn btn-sm ${selectedOperator === prov.id ? 'btn-blue' : 'btn-secondary'}`}
                          onClick={() => setSelectedOperator(prov.id)}
                        >
                          <Smartphone size={14} /> {prov.label}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="field" style={{ maxWidth: 360 }}>
                    <label className="label">Numéro Mobile Money du payeur *</label>
                    <input
                      className="input"
                      required
                      placeholder="+224 622 00 00 00"
                      value={payerPhone}
                      onChange={(e) => setPayerPhone(e.target.value)}
                    />
                  </div>
                  <div className="row responsive-stack-xs">
                    <button type="submit" className="btn btn-coral" disabled={submitting || !selectedOperator}>
                      <ShieldCheck size={17} />
                      {submitting
                        ? 'Connexion au fournisseur...'
                        : `Lancer le paiement (${formatMoney(order.total_cents, order.currency)})`}
                    </button>
                  </div>
                </form>
              )}
            </div>
          )}

          {selectedChannel === 'onsite' && (
            <div className="payment-panel">
              <h3 style={{ marginTop: 0, marginBottom: '0.4rem' }}>Paiement sur place auprès d’un agent de billetterie</h3>
              <p className="muted" style={{ marginTop: 0 }}>
                Votre commande passera en statut <strong>En attente de paiement</strong>. Vos billets resteront en attente et vos QR Codes ne seront activés qu’après encaissement réel par un agent autorisé.
              </p>
              <div className="row" style={{ gap: '0.4rem', flexWrap: 'wrap', marginBottom: '0.9rem' }}>
                {onsiteMethods.map((m) => (
                  <span key={m} className="badge badge-info">{m}</span>
                ))}
              </div>
              <button
                type="button"
                className="btn btn-coral"
                disabled={submitting}
                onClick={handleSelectOnsite}
              >
                <Store size={17} />
                {submitting
                  ? 'Enregistrement...'
                  : `Confirmer la réservation sur place (${formatMoney(order.total_cents, order.currency)})`}
              </button>
            </div>
          )}
        </div>
      )}

      {order.status === 'pending_payment' && (
        <div className="card">
          <div className="between responsive-stack-xs" style={{ marginBottom: '1rem' }}>
            <div>
              <h2 style={{ margin: 0 }}>Réservation en attente de paiement sur place</h2>
              <p className="muted" style={{ margin: '0.25rem 0 0' }}>
                Présentez votre référence unique ci-dessous à un agent de billetterie avant l’accès à l’événement.
              </p>
            </div>
            <StatusBadge status="pending_payment" />
          </div>

          <div className="onsite-reference-box">
            <div>
              <span className="muted" style={{ fontSize: '0.82rem' }}>Référence de réservation unique</span>
              <div className="row" style={{ gap: '0.5rem', marginTop: '0.2rem' }}>
                <strong style={{ fontSize: '1.35rem', color: 'var(--navy)', letterSpacing: '0.03em' }}>
                  {order.order_number}
                </strong>
                <button type="button" className="btn btn-secondary btn-sm" onClick={handleCopyReference}>
                  <Copy size={13} /> {copiedRef ? 'Copié !' : 'Copier'}
                </button>
              </div>
            </div>
            <div className="checkout-total-box">
              <span className="muted" style={{ fontSize: '0.82rem' }}>Montant à payer à l’agent</span>
              <div style={{ fontSize: '1.4rem', fontWeight: 800, color: 'var(--coral-hover)' }}>
                {formatMoney(order.total_cents, order.currency)}
              </div>
            </div>
          </div>

          <div className="alert alert-info" style={{ marginTop: '1rem' }}>
            <strong>Sécurité des QR Codes :</strong> vos {tickets.length} billet(s) sont actuellement au statut <strong>En attente</strong> et aucun QR Code n’est actif tant que l’agent n’a pas validé l’encaissement ({onsiteMethods.join(', ')}).
          </div>

          <div className="order-detail-panel" style={{ marginTop: '0.75rem' }}>
            <div className="order-detail-head">Billets réservés ({tickets.length})</div>
            <div className="grid" style={{ gap: '0.5rem' }}>
              {tickets.map((t) => (
                <div key={t.id} className="order-item-row">
                  <div className="order-item-main">
                    <div className="row" style={{ gap: '0.45rem' }}>
                      <strong>{t.attendee_name}</strong>
                      <span className="badge badge-info">{t.ticket_type_name}</span>
                      <StatusBadge status={t.status} />
                    </div>
                    <div className="muted" style={{ fontSize: '0.82rem' }}>
                      <code>{t.ticket_number}</code> · QR Code en attente d’activation
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="row responsive-stack-xs" style={{ marginTop: '1rem' }}>
            <button type="button" className="btn btn-primary btn-sm" onClick={loadCheckoutData}>
              <RefreshCw size={14} /> Actualiser le statut
            </button>
            {user && (
              <Link to="/orders" className="btn btn-secondary btn-sm">
                <ShoppingBag size={14} /> Voir « Mes commandes »
              </Link>
            )}
          </div>
        </div>
      )}

      {order.status === 'payment_processing' && (
        <div className="card">
          <div className="between responsive-stack-xs" style={{ marginBottom: '0.9rem' }}>
            <div>
              <h2 style={{ margin: 0 }}>Paiement Mobile Money en cours</h2>
              <p className="muted" style={{ margin: '0.25rem 0 0' }}>
                En attente de la confirmation officielle de votre opérateur ({order.payment_operator || 'Mobile Money'}).
              </p>
            </div>
            <StatusBadge status="payment_processing" />
          </div>

          <div className="onsite-reference-box">
            <div>
              <span className="muted" style={{ fontSize: '0.82rem' }}>Référence transaction</span>
              <div><strong>{order.payment_reference || initiatedInfo?.reference || '-'}</strong></div>
              {order.payer_phone && <div className="muted">Numéro : {order.payer_phone}</div>}
            </div>
            <div className="checkout-total-box">
              <span className="muted" style={{ fontSize: '0.82rem' }}>Montant</span>
              <div style={{ fontSize: '1.35rem', fontWeight: 800, color: 'var(--navy)' }}>
                {formatMoney(order.total_cents, order.currency)}
              </div>
            </div>
          </div>

          {initiatedInfo?.ussdInstruction && (
            <div className="alert alert-info" style={{ marginTop: '0.9rem' }}>
              {initiatedInfo.ussdInstruction}
            </div>
          )}

          <div className="row responsive-stack-xs" style={{ marginTop: '1rem' }}>
            {initiatedInfo?.paymentUrl && (
              <a
                href={initiatedInfo.paymentUrl}
                target="_blank"
                rel="noreferrer"
                className="btn btn-coral btn-sm"
              >
                <ExternalLink size={14} /> Ouvrir la page de paiement
              </a>
            )}
            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={verifying}
              onClick={handleVerifyOnlinePayment}
            >
              <RefreshCw size={14} />
              {verifying ? 'Vérification...' : 'Vérifier le paiement auprès du fournisseur'}
            </button>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              disabled={submitting}
              onClick={handleSelectOnsite}
            >
              <Store size={14} /> Passer au paiement sur place
            </button>
          </div>
        </div>
      )}

      {['failed', 'cancelled', 'expired', 'refunded'].includes(order.status) && (
        <div className="card">
          <div className="row" style={{ gap: '0.6rem', marginBottom: '0.5rem' }}>
            <AlertTriangle size={20} style={{ color: 'var(--danger)' }} />
            <h2 style={{ margin: 0 }}>Commande non active</h2>
          </div>
          <p className="muted" style={{ marginTop: 0 }}>
            Cette commande est actuellement au statut <strong>{order.status}</strong>. Aucun QR code n’est utilisable.
          </p>
          <Link to={`/events/${order.event_id}`} className="btn btn-primary btn-sm">
            Retour à l’événement
          </Link>
        </div>
      )}

      {['paid', 'pending_approval'].includes(order.status) && (
        <div className="card">
          <div className="between responsive-stack-xs" style={{ marginBottom: '1rem' }}>
            <div>
              <div className="row" style={{ gap: '0.45rem', marginBottom: '0.2rem' }}>
                {order.status === 'paid' && <CheckCircle2 size={20} style={{ color: 'var(--success)' }} />}
                <h2 style={{ margin: 0 }}>
                  {order.status === 'paid' ? 'Paiement confirmé — Vos billets QR sont prêts !' : 'Inscription en attente de validation'}
                </h2>
              </div>
              <div className="muted" style={{ fontSize: '0.85rem' }}>
                Acheteur : <strong>{order.buyer_name}</strong> ({order.buyer_email})
                {order.payment_agent_name ? ` · Encaissé par ${order.payment_agent_name}` : ''}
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
