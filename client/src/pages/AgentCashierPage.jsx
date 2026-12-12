import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Search,
  RefreshCw,
  CheckCircle2,
  QrCode,
  Store,
  Users,
  Receipt,
  CreditCard,
} from 'lucide-react';
import { apiRequest, formatDate, formatMoney } from '../api/client.js';
import { useAuth } from '../context/AuthContext.jsx';
import StatusBadge from '../components/StatusBadge.jsx';

export default function AgentCashierPage() {
  const { user } = useAuth();
  const [events, setEvents] = useState([]);
  const [onsiteMethods, setOnsiteMethods] = useState(['Espèces', 'Orange Money', 'MTN Mobile Money']);
  const [pendingOrders, setPendingOrders] = useState([]);
  const [historyPayments, setHistoryPayments] = useState([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedEventId, setSelectedEventId] = useState('');
  const [formState, setFormState] = useState({});
  const [confirmingId, setConfirmingId] = useState('');
  const [loading, setLoading] = useState(true);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  async function loadCashierData(qOverride = searchQuery, eventOverride = selectedEventId) {
    setErr('');
    try {
      const qs = new URLSearchParams();
      if (qOverride.trim()) qs.set('q', qOverride.trim());
      if (eventOverride) qs.set('eventId', eventOverride);
      const queryStr = qs.toString() ? `?${qs.toString()}` : '';

      const [cfgRes, evRes, pendingRes, historyRes] = await Promise.all([
        apiRequest('/api/payments/config').catch(() => null),
        apiRequest('/api/events/mine').catch(() => ({ events: [] })),
        apiRequest(`/api/payments/onsite/pending${queryStr}`),
        apiRequest('/api/payments/onsite/history'),
      ]);

      const methods = cfgRes?.onsiteMethods?.length
        ? cfgRes.onsiteMethods
        : ['Espèces', 'Orange Money', 'MTN Mobile Money'];
      setOnsiteMethods(methods);
      setEvents(evRes?.events || []);

      const pendingList = pendingRes?.orders || [];
      setPendingOrders(pendingList);
      setHistoryPayments(historyRes?.payments || []);

      setFormState((prev) => {
        const next = { ...prev };
        for (const o of pendingList) {
          if (!next[o.id]) {
            next[o.id] = {
              onsiteMethod: methods[0],
              transactionReference: '',
              note: '',
            };
          } else if (!methods.includes(next[o.id].onsiteMethod)) {
            next[o.id] = { ...next[o.id], onsiteMethod: methods[0] };
          }
        }
        return next;
      });
    } catch (e) {
      setErr(e.message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadCashierData('', '');
  }, []);

  function updateOrderForm(orderId, patch) {
    setFormState((prev) => ({
      ...prev,
      [orderId]: {
        onsiteMethod: onsiteMethods[0],
        transactionReference: '',
        note: '',
        ...(prev[orderId] || {}),
        ...patch,
      },
    }));
  }

  async function handleSearch(e) {
    e.preventDefault();
    await loadCashierData(searchQuery, selectedEventId);
  }

  async function handleConfirmPayment(order) {
    const state = formState[order.id] || {
      onsiteMethod: onsiteMethods[0],
      transactionReference: '',
      note: '',
    };
    if (!state.onsiteMethod) {
      setErr('Sélectionnez le moyen de paiement reçu.');
      return;
    }
    const confirmLabel =
      `Confirmer la réception de ${formatMoney(order.total_cents, order.currency)} pour ${order.order_number} (${state.onsiteMethod}) ?`;
    if (!window.confirm(confirmLabel)) return;

    setErr('');
    setMsg('');
    setConfirmingId(order.id);
    try {
      const res = await apiRequest(`/api/payments/onsite/${order.id}/confirm`, {
        method: 'POST',
        body: {
          onsiteMethod: state.onsiteMethod,
          transactionReference: state.transactionReference,
          note: state.note,
        },
      });
      setMsg(
        `Paiement confirmé pour ${order.order_number} (${state.onsiteMethod}) — Reçu ${res.payment?.receipt_number || ''} · ${res.tickets?.length || 0} billet(s) QR activé(s) et attribué(s).`
      );
      await loadCashierData(searchQuery, selectedEventId);
    } catch (e) {
      setErr(e.message);
    } finally {
      setConfirmingId('');
    }
  }

  const totalPendingAmount = pendingOrders.reduce((acc, o) => acc + Number(o.total_cents || 0), 0);

  return (
    <div className="grid" style={{ gap: '1.25rem' }}>
      <div className="card">
        <div className="between responsive-stack-xs" style={{ gap: '0.85rem' }}>
          <div>
            <div className="row" style={{ gap: '0.45rem', marginBottom: '0.2rem' }}>
              <Store size={20} style={{ color: 'var(--navy)' }} />
              <h1 style={{ margin: 0, fontSize: '1.45rem' }}>Caisse Agent — Paiements sur place</h1>
            </div>
            <p className="muted" style={{ margin: 0 }}>
              Agent connecté : <strong>{user?.name}</strong> ({user?.email}) · Seul un agent autorisé peut encaisser et activer les QR Codes.
            </p>
          </div>
          <div className="row responsive-stack-xs">
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => loadCashierData(searchQuery, selectedEventId)}
            >
              <RefreshCw size={15} /> Actualiser
            </button>
            <Link to="/scanner" className="btn btn-primary btn-sm">
              <QrCode size={15} /> Contrôle QR / Scan
            </Link>
          </div>
        </div>
      </div>

      {err && <div className="alert alert-error">{err}</div>}
      {msg && <div className="alert alert-success">{msg}</div>}

      <div className="kpi-grid">
        <div className="kpi-card">
          <span className="kpi-label">Réservations en attente</span>
          <strong className="kpi-value">{pendingOrders.length}</strong>
        </div>
        <div className="kpi-card">
          <span className="kpi-label">Montant à encaisser</span>
          <strong className="kpi-value">{formatMoney(totalPendingAmount)}</strong>
        </div>
        <div className="kpi-card">
          <span className="kpi-label">Encaissements validés récents</span>
          <strong className="kpi-value">{historyPayments.length}</strong>
        </div>
      </div>

      <form className="card" onSubmit={handleSearch}>
        <div className="grid grid-3" style={{ alignItems: 'end' }}>
          <div className="field" style={{ marginBottom: 0 }}>
            <label className="label">Rechercher par référence, nom ou téléphone</label>
            <input
              className="input"
              placeholder="Ex : CMD-..., Mamadou, +224..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
            />
          </div>
          <div className="field" style={{ marginBottom: 0 }}>
            <label className="label">Filtrer par événement</label>
            <select
              className="select"
              value={selectedEventId}
              onChange={(e) => {
                const nextEv = e.target.value;
                setSelectedEventId(nextEv);
                loadCashierData(searchQuery, nextEv);
              }}
            >
              <option value="">Tous mes événements</option>
              {events.map((ev) => (
                <option key={ev.id} value={ev.id}>{ev.title}</option>
              ))}
            </select>
          </div>
          <div className="row responsive-stack-xs">
            <button type="submit" className="btn btn-primary">
              <Search size={15} /> Rechercher
            </button>
            {(searchQuery || selectedEventId) && (
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => {
                  setSearchQuery('');
                  setSelectedEventId('');
                  loadCashierData('', '');
                }}
              >
                Réinitialiser
              </button>
            )}
          </div>
        </div>
      </form>

      <div className="grid" style={{ gap: '1rem' }}>
        <h2 style={{ margin: 0 }}>Réservations à encaisser ({pendingOrders.length})</h2>
        {loading ? (
          <p className="muted">Chargement des réservations en attente...</p>
        ) : pendingOrders.length === 0 ? (
          <div className="card">
            <p className="muted" style={{ margin: 0 }}>
              Aucune réservation en attente de paiement sur place pour ces critères.
            </p>
          </div>
        ) : (
          pendingOrders.map((o) => {
            const state = formState[o.id] || {
              onsiteMethod: onsiteMethods[0],
              transactionReference: '',
              note: '',
            };
            const isMobileCounterMethod = /orange|mtn|mobile|moov|wave|om/i.test(state.onsiteMethod || '');

            return (
              <article key={o.id} className="card order-card">
                <div className="between responsive-stack-xs" style={{ gap: '0.75rem' }}>
                  <div>
                    <div className="row" style={{ gap: '0.5rem', marginBottom: '0.25rem' }}>
                      <code style={{ fontSize: '0.95rem', fontWeight: 700 }}>{o.order_number}</code>
                      <StatusBadge status={o.status} />
                    </div>
                    <h3 style={{ margin: '0 0 0.2rem' }}>{o.event_title}</h3>
                    <div className="muted" style={{ fontSize: '0.85rem' }}>
                      Client : <strong>{o.buyer_name}</strong> · {o.buyer_email}
                      {o.buyer_phone ? ` · ${o.buyer_phone}` : ''}
                    </div>
                    <div className="muted" style={{ fontSize: '0.8rem', marginTop: '0.15rem' }}>
                      Réservé le {formatDate(o.created_at)}
                    </div>
                  </div>
                  <div className="order-amount-col">
                    <span className="muted" style={{ fontSize: '0.78rem' }}>Total à encaisser</span>
                    <div className="order-amount-value" style={{ color: 'var(--coral-hover)' }}>
                      {formatMoney(o.total_cents, o.currency)}
                    </div>
                    <span className="muted" style={{ fontSize: '0.8rem' }}>{o.tickets_count} billet(s)</span>
                  </div>
                </div>

                <div className="order-detail-panel" style={{ marginTop: '0.85rem' }}>
                  <div className="order-detail-head">Catégories &amp; bénéficiaires</div>
                  <div className="row" style={{ gap: '0.45rem', flexWrap: 'wrap', marginBottom: '0.6rem' }}>
                    {(o.items_summary || []).map((item, idx) => (
                      <span key={idx} className="badge badge-info">
                        {item.quantity} × {item.ticket_type_name} ({formatMoney(item.unit_price_cents, o.currency)})
                      </span>
                    ))}
                  </div>
                  <div className="row muted" style={{ fontSize: '0.83rem', gap: '0.45rem', flexWrap: 'wrap' }}>
                    <Users size={14} />
                    <span>Bénéficiaires :</span>
                    {(o.beneficiaries || []).map((b, idx) => (
                      <span key={b.id}>
                        {b.attendee_name} ({b.ticket_type_name}){idx < o.beneficiaries.length - 1 ? ',' : ''}
                      </span>
                    ))}
                  </div>
                </div>

                <div className="grid grid-3" style={{ marginTop: '0.9rem', alignItems: 'end' }}>
                  <div className="field" style={{ marginBottom: 0 }}>
                    <label className="label">Moyen de paiement reçu *</label>
                    <select
                      className="select"
                      value={state.onsiteMethod}
                      onChange={(e) => updateOrderForm(o.id, { onsiteMethod: e.target.value })}
                    >
                      {onsiteMethods.map((m) => (
                        <option key={m} value={m}>{m}</option>
                      ))}
                    </select>
                  </div>
                  <div className="field" style={{ marginBottom: 0 }}>
                    <label className="label">
                      Référence transaction {isMobileCounterMethod ? '(recommandée)' : '(optionnelle)'}
                    </label>
                    <input
                      className="input"
                      placeholder="Ex : OM-984512 ou N° reçu"
                      value={state.transactionReference}
                      onChange={(e) => updateOrderForm(o.id, { transactionReference: e.target.value })}
                    />
                  </div>
                  <div>
                    <button
                      type="button"
                      className="btn btn-coral"
                      style={{ width: '100%' }}
                      disabled={confirmingId === o.id}
                      onClick={() => handleConfirmPayment(o)}
                    >
                      <CheckCircle2 size={16} />
                      {confirmingId === o.id
                        ? 'Validation...'
                        : `Confirmer l’encaissement (${formatMoney(o.total_cents, o.currency)})`}
                    </button>
                  </div>
                </div>
              </article>
            );
          })
        )}
      </div>

      <div className="card">
        <div className="row" style={{ gap: '0.45rem', marginBottom: '0.75rem' }}>
          <Receipt size={18} style={{ color: 'var(--navy)' }} />
          <h2 style={{ margin: 0 }}>Mes encaissements récents ({historyPayments.length})</h2>
        </div>
        {historyPayments.length === 0 ? (
          <p className="muted" style={{ margin: 0 }}>Aucun paiement sur place encaissé pour le moment.</p>
        ) : (
          <div className="table-wrap">
            <table className="responsive-table">
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Commande</th>
                  <th>Événement</th>
                  <th>Client</th>
                  <th>Moyen</th>
                  <th>Référence</th>
                  <th>Agent</th>
                  <th>Montant</th>
                  <th>Statut</th>
                </tr>
              </thead>
              <tbody>
                {historyPayments.map((p) => (
                  <tr key={p.id}>
                    <td data-label="Date">{formatDate(p.paid_at || p.created_at)}</td>
                    <td data-label="Commande"><code>{p.order_number}</code></td>
                    <td data-label="Événement">{p.event_title}</td>
                    <td data-label="Client">{p.buyer_name}</td>
                    <td data-label="Moyen">
                      <span className="badge badge-info">
                        <CreditCard size={11} /> {p.operator || p.method}
                      </span>
                    </td>
                    <td data-label="Référence">
                      <code>{p.external_reference || p.reference}</code>
                      {p.receipt_number && <div className="muted" style={{ fontSize: '0.76rem' }}>{p.receipt_number}</div>}
                    </td>
                    <td data-label="Agent">{p.agent_name || '-'}</td>
                    <td data-label="Montant"><strong>{formatMoney(p.amount_cents, p.currency)}</strong></td>
                    <td data-label="Statut"><StatusBadge status={p.status} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
