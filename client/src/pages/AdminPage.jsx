import React, { useEffect, useState } from 'react';
import { RefreshCw, Search } from 'lucide-react';
import { apiRequest, formatDate, formatMoney } from '../api/client.js';
import { useAuth } from '../context/AuthContext.jsx';
import StatusBadge from '../components/StatusBadge.jsx';

export default function AdminPage() {
  const { user: currentUser } = useAuth();
  const [data, setData] = useState(null);
  const [settings, setSettings] = useState({});
  const [paymentsData, setPaymentsData] = useState(null);
  const [payFilters, setPayFilters] = useState({
    channel: 'all',
    eventId: 'all',
    status: 'all',
    dateFrom: '',
    dateTo: '',
    q: '',
  });
  const [payTab, setPayTab] = useState('payments');
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  async function loadOverview() {
    try {
      const res = await apiRequest('/api/admin/overview');
      setData(res);
      setSettings(res.settings || {});
    } catch (e) {
      setErr(e.message);
    }
  }

  async function loadPayments(filtersOverride = payFilters) {
    try {
      const qs = new URLSearchParams();
      if (filtersOverride.channel && filtersOverride.channel !== 'all') qs.set('channel', filtersOverride.channel);
      if (filtersOverride.eventId && filtersOverride.eventId !== 'all') qs.set('eventId', filtersOverride.eventId);
      if (filtersOverride.status && filtersOverride.status !== 'all') qs.set('status', filtersOverride.status);
      if (filtersOverride.dateFrom) qs.set('dateFrom', filtersOverride.dateFrom);
      if (filtersOverride.dateTo) qs.set('dateTo', filtersOverride.dateTo);
      if (filtersOverride.q?.trim()) qs.set('q', filtersOverride.q.trim());
      const queryStr = qs.toString() ? `?${qs.toString()}` : '';
      const res = await apiRequest(`/api/admin/payments${queryStr}`);
      setPaymentsData(res);
    } catch (e) {
      setErr(e.message);
    }
  }

  useEffect(() => {
    loadOverview();
    loadPayments();
  }, []);

  async function toggleUserStatus(u) {
    setErr('');
    setMsg('');
    try {
      const next = u.status === 'active' ? 'suspended' : 'active';
      await apiRequest(`/api/admin/users/${u.id}`, { method: 'PATCH', body: { status: next } });
      setMsg(`Statut de "${u.name}" mis à jour (${next}).`);
      await loadOverview();
    } catch (e) {
      setErr(e.message);
    }
  }

  async function deleteUser(u) {
    const warning =
      u.role === 'organizer'
        ? `Supprimer définitivement l’utilisateur "${u.name}" (${u.email}) ? Ses événements et données associées seront également supprimés.`
        : `Supprimer définitivement l’utilisateur "${u.name}" (${u.email}) ?`;
    if (!window.confirm(warning)) {
      return;
    }
    setErr('');
    setMsg('');
    try {
      await apiRequest(`/api/admin/users/${u.id}`, { method: 'DELETE' });
      setMsg(`Utilisateur "${u.name}" supprimé.`);
      await loadOverview();
    } catch (e) {
      setErr(e.message);
    }
  }

  async function saveSettings(e) {
    e.preventDefault();
    setErr('');
    setMsg('');
    try {
      await apiRequest('/api/admin/settings', { method: 'PUT', body: settings });
      setMsg('Paramètres plateforme enregistrés.');
      await loadOverview();
    } catch (e) {
      setErr(e.message);
    }
  }

  async function resolveDispute(id, status) {
    setErr('');
    setMsg('');
    try {
      await apiRequest(`/api/admin/disputes/${id}`, {
        method: 'PATCH',
        body: { status, resolutionNote: status === 'approved' ? 'Remboursement approuvé par admin' : 'Rejeté' },
      });
      setMsg(status === 'approved' ? 'Litige approuvé et remboursé.' : 'Litige rejeté.');
      await Promise.all([loadOverview(), loadPayments(payFilters)]);
    } catch (e) {
      setErr(e.message);
    }
  }

  async function moderateEvent(ev, status) {
    if (status === 'cancelled' && !window.confirm(`Annuler l'événement "${ev.title}" et invalider ses billets ?`)) {
      return;
    }
    setErr('');
    setMsg('');
    try {
      await apiRequest(`/api/admin/events/${ev.id}`, { method: 'PATCH', body: { status } });
      setMsg(`Statut de "${ev.title}" mis à jour (${status}).`);
      await loadOverview();
    } catch (e) {
      setErr(e.message);
    }
  }

  async function deleteEvent(ev) {
    if (
      !window.confirm(
        `Supprimer définitivement "${ev.title}" ? Tous ses billets, commandes et sessions seront supprimés.`
      )
    ) {
      return;
    }
    setErr('');
    setMsg('');
    try {
      await apiRequest(`/api/admin/events/${ev.id}`, { method: 'DELETE' });
      setMsg(`Événement "${ev.title}" supprimé.`);
      await loadOverview();
    } catch (e) {
      setErr(e.message);
    }
  }

  if (!data && err) return <div className="alert alert-error">{err}</div>;
  if (!data) return <p className="muted">Chargement du panneau d’administration...</p>;

  return (
    <div className="grid" style={{ gap: '1.25rem' }}>
      <h1 style={{ margin: 0 }}>Administration globale</h1>
      {err && <div className="alert alert-error">{err}</div>}
      {msg && <div className="alert alert-success">{msg}</div>}

      <form className="card" onSubmit={saveSettings}>
        <h2 style={{ marginTop: 0 }}>Paramètres de la plateforme</h2>
        <div className="grid grid-4">
          <div className="field">
            <label className="label">Commission (%)</label>
            <input
              className="input"
              value={settings.commission_percent || ''}
              onChange={(e) => setSettings({ ...settings, commission_percent: e.target.value })}
            />
          </div>
          <div className="field">
            <label className="label">TVA (%)</label>
            <input
              className="input"
              value={settings.tax_percent || ''}
              onChange={(e) => setSettings({ ...settings, tax_percent: e.target.value })}
            />
          </div>
          <div className="field">
            <label className="label">Devise</label>
            <input
              className="input"
              value={settings.currency || 'GNF'}
              onChange={(e) => setSettings({ ...settings, currency: e.target.value })}
            />
          </div>
          <div className="field">
            <label className="label">Langue par défaut</label>
            <input
              className="input"
              value={settings.default_language || 'fr'}
              onChange={(e) => setSettings({ ...settings, default_language: e.target.value })}
            />
          </div>
        </div>
        <div className="field" style={{ marginTop: '0.25rem' }}>
          <label className="label">Moyens de paiement sur place autorisés (séparés par des virgules)</label>
          <input
            className="input"
            placeholder="Espèces, Orange Money, MTN Mobile Money"
            value={settings.onsite_payment_methods || 'Espèces, Orange Money, MTN Mobile Money'}
            onChange={(e) => setSettings({ ...settings, onsite_payment_methods: e.target.value })}
          />
        </div>
        <button type="submit" className="btn btn-primary btn-sm">Enregistrer les paramètres</button>
      </form>

      <div className="card">
        <div className="between responsive-stack-xs" style={{ marginBottom: '0.9rem' }}>
          <div>
            <h2 style={{ margin: 0 }}>Paiements, Commandes &amp; Statistiques des ventes</h2>
            <p className="muted" style={{ margin: '0.2rem 0 0', fontSize: '0.86rem' }}>
              Suivi des recettes Mobile Money et sur place, traçabilité des agents et références de transaction.
            </p>
          </div>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => loadPayments(payFilters)}
          >
            <RefreshCw size={14} /> Actualiser
          </button>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            loadPayments(payFilters);
          }}
          className="grid grid-3"
          style={{ marginBottom: '1rem', alignItems: 'end' }}
        >
          <div className="field" style={{ marginBottom: 0 }}>
            <label className="label">Mode de paiement</label>
            <select
              className="select"
              value={payFilters.channel}
              onChange={(e) => {
                const next = { ...payFilters, channel: e.target.value };
                setPayFilters(next);
                loadPayments(next);
              }}
            >
              <option value="all">Tous les modes</option>
              <option value="online_mobile_money">Mobile Money (En ligne)</option>
              <option value="onsite">Paiement sur place (Agent)</option>
            </select>
          </div>

          <div className="field" style={{ marginBottom: 0 }}>
            <label className="label">Événement</label>
            <select
              className="select"
              value={payFilters.eventId}
              onChange={(e) => {
                const next = { ...payFilters, eventId: e.target.value };
                setPayFilters(next);
                loadPayments(next);
              }}
            >
              <option value="all">Tous les événements</option>
              {data.events.map((ev) => (
                <option key={ev.id} value={ev.id}>{ev.title}</option>
              ))}
            </select>
          </div>

          <div className="field" style={{ marginBottom: 0 }}>
            <label className="label">Statut</label>
            <select
              className="select"
              value={payFilters.status}
              onChange={(e) => {
                const next = { ...payFilters, status: e.target.value };
                setPayFilters(next);
                loadPayments(next);
              }}
            >
              <option value="all">Tous les statuts</option>
              <option value="paid">Payée</option>
              <option value="pending_payment">En attente de paiement</option>
              <option value="payment_processing">Paiement en cours</option>
              <option value="pending">En attente (Transaction)</option>
              <option value="failed">Échouée</option>
              <option value="cancelled">Annulée</option>
              <option value="refunded">Remboursée</option>
            </select>
          </div>

          <div className="field" style={{ marginBottom: 0 }}>
            <label className="label">Date début</label>
            <input
              type="date"
              className="input"
              value={payFilters.dateFrom}
              onChange={(e) => setPayFilters({ ...payFilters, dateFrom: e.target.value })}
            />
          </div>

          <div className="field" style={{ marginBottom: 0 }}>
            <label className="label">Date fin</label>
            <input
              type="date"
              className="input"
              value={payFilters.dateTo}
              onChange={(e) => setPayFilters({ ...payFilters, dateTo: e.target.value })}
            />
          </div>

          <div className="field" style={{ marginBottom: 0 }}>
            <label className="label">Recherche (réf., client, agent)</label>
            <div className="row">
              <input
                className="input"
                placeholder="TX-..., CMD-..., nom agent..."
                value={payFilters.q}
                onChange={(e) => setPayFilters({ ...payFilters, q: e.target.value })}
              />
              <button type="submit" className="btn btn-primary btn-sm">
                <Search size={14} /> Filtrer
              </button>
            </div>
          </div>
        </form>

        {paymentsData && (
          <>
            <div className="kpi-grid" style={{ marginBottom: '1rem' }}>
              <div className="kpi-card">
                <span className="kpi-label">Recettes totales encaissées</span>
                <strong className="kpi-value">{formatMoney(paymentsData.summary.totalRevenueCents)}</strong>
              </div>
              <div className="kpi-card">
                <span className="kpi-label">Mobile Money en ligne ({paymentsData.summary.mobileMoneyCount})</span>
                <strong className="kpi-value">{formatMoney(paymentsData.summary.mobileMoneyRevenueCents)}</strong>
              </div>
              <div className="kpi-card">
                <span className="kpi-label">Paiements sur place ({paymentsData.summary.onsiteCount})</span>
                <strong className="kpi-value">{formatMoney(paymentsData.summary.onsiteRevenueCents)}</strong>
              </div>
              <div className="kpi-card">
                <span className="kpi-label">Billets vendus / En attente</span>
                <strong className="kpi-value">
                  {paymentsData.summary.totalTicketsSold} / {paymentsData.summary.pendingPaymentOrdersCount}
                </strong>
              </div>
            </div>

            <div className="tabs-bar" style={{ marginBottom: '1rem' }}>
              <button
                type="button"
                className={`tab-btn ${payTab === 'payments' ? 'active' : ''}`}
                onClick={() => setPayTab('payments')}
              >
                Transactions ({paymentsData.payments.length})
              </button>
              <button
                type="button"
                className={`tab-btn ${payTab === 'orders' ? 'active' : ''}`}
                onClick={() => setPayTab('orders')}
              >
                Commandes ({paymentsData.orders.length})
              </button>
              <button
                type="button"
                className={`tab-btn ${payTab === 'stats' ? 'active' : ''}`}
                onClick={() => setPayTab('stats')}
              >
                Stats par événement &amp; agent
              </button>
            </div>

            {payTab === 'payments' && (
              paymentsData.payments.length === 0 ? (
                <p className="muted">Aucune transaction trouvée pour ces filtres.</p>
              ) : (
                <div className="table-wrap">
                  <table className="responsive-table">
                    <thead>
                      <tr>
                        <th>Date</th>
                        <th>Commande</th>
                        <th>Événement</th>
                        <th>Client</th>
                        <th>Mode / Opérateur</th>
                        <th>Référence &amp; Reçu</th>
                        <th>Agent encaisseur</th>
                        <th>Montant</th>
                        <th>Statut</th>
                      </tr>
                    </thead>
                    <tbody>
                      {paymentsData.payments.map((p) => {
                        const isOnsite = p.channel === 'onsite' || p.method === 'onsite' || Boolean(p.agent_id);
                        return (
                          <tr key={p.id}>
                            <td data-label="Date">{formatDate(p.paid_at || p.created_at)}</td>
                            <td data-label="Commande"><code>{p.order_number}</code></td>
                            <td data-label="Événement">{p.event_title}</td>
                            <td data-label="Client">
                              <div>{p.buyer_name}</div>
                              <div className="muted" style={{ fontSize: '0.78rem' }}>{p.buyer_email}</div>
                            </td>
                            <td data-label="Mode">
                              <span className={`badge ${isOnsite ? 'badge-coral' : 'badge-info'}`}>
                                {isOnsite ? 'Sur place' : 'Mobile Money'}
                              </span>
                              <div className="muted" style={{ fontSize: '0.78rem', marginTop: '0.15rem' }}>
                                {p.operator || p.method}
                              </div>
                            </td>
                            <td data-label="Référence">
                              <code>{p.external_reference || p.reference}</code>
                              {p.receipt_number && (
                                <div className="muted" style={{ fontSize: '0.76rem' }}>{p.receipt_number}</div>
                              )}
                            </td>
                            <td data-label="Agent">
                              {p.resolved_agent_name ? (
                                <>
                                  <strong>{p.resolved_agent_name}</strong>
                                  {p.agent_email && <div className="muted" style={{ fontSize: '0.76rem' }}>{p.agent_email}</div>}
                                </>
                              ) : (
                                <span className="muted">{isOnsite ? 'En attente agent' : 'Webhook / API'}</span>
                              )}
                            </td>
                            <td data-label="Montant"><strong>{formatMoney(p.amount_cents, p.currency)}</strong></td>
                            <td data-label="Statut"><StatusBadge status={p.status} /></td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )
            )}

            {payTab === 'orders' && (
              paymentsData.orders.length === 0 ? (
                <p className="muted">Aucune commande trouvée pour ces filtres.</p>
              ) : (
                <div className="table-wrap">
                  <table className="responsive-table">
                    <thead>
                      <tr>
                        <th>Date</th>
                        <th>Commande</th>
                        <th>Événement</th>
                        <th>Client</th>
                        <th>Billets</th>
                        <th>Canal</th>
                        <th>Référence</th>
                        <th>Agent</th>
                        <th>Total</th>
                        <th>Statut</th>
                      </tr>
                    </thead>
                    <tbody>
                      {paymentsData.orders.map((o) => (
                        <tr key={o.id}>
                          <td data-label="Date">{formatDate(o.created_at)}</td>
                          <td data-label="Commande"><code>{o.order_number}</code></td>
                          <td data-label="Événement">{o.event_title}</td>
                          <td data-label="Client">{o.buyer_name}</td>
                          <td data-label="Billets">{o.tickets_count}</td>
                          <td data-label="Canal">
                            {o.payment_channel === 'onsite' || o.payment_method === 'onsite'
                              ? `Sur place (${o.payment_operator || 'guichet'})`
                              : o.payment_method === 'free'
                                ? 'Gratuit'
                                : `Mobile Money (${o.payment_operator || '-'})`}
                          </td>
                          <td data-label="Référence"><code>{o.effective_reference || '-'}</code></td>
                          <td data-label="Agent">{o.agent_name || '-'}</td>
                          <td data-label="Total"><strong>{formatMoney(o.total_cents, o.currency)}</strong></td>
                          <td data-label="Statut"><StatusBadge status={o.status} /></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )
            )}

            {payTab === 'stats' && (
              <div className="grid" style={{ gap: '1rem' }}>
                <div>
                  <h3 style={{ margin: '0 0 0.5rem' }}>Ventes par événement</h3>
                  {paymentsData.byEvent.length === 0 ? (
                    <p className="muted">Aucune statistique disponible.</p>
                  ) : (
                    <div className="table-wrap">
                      <table className="responsive-table">
                        <thead>
                          <tr>
                            <th>Événement</th>
                            <th>Payées</th>
                            <th>En attente</th>
                            <th>Billets vendus</th>
                            <th>Mobile Money</th>
                            <th>Sur place</th>
                            <th>Total recettes</th>
                          </tr>
                        </thead>
                        <tbody>
                          {paymentsData.byEvent.map((ev) => (
                            <tr key={ev.event_id}>
                              <td data-label="Événement"><strong>{ev.event_title}</strong></td>
                              <td data-label="Payées">{ev.paid_orders_count}</td>
                              <td data-label="En attente">{ev.pending_payment_count}</td>
                              <td data-label="Billets vendus">{ev.tickets_sold}</td>
                              <td data-label="Mobile Money">{formatMoney(ev.mobile_money_revenue_cents)}</td>
                              <td data-label="Sur place">{formatMoney(ev.onsite_revenue_cents)}</td>
                              <td data-label="Total recettes"><strong>{formatMoney(ev.total_revenue_cents)}</strong></td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>

                <div>
                  <h3 style={{ margin: '0 0 0.5rem' }}>Encaissements par agent de billetterie</h3>
                  {paymentsData.byAgent.length === 0 ? (
                    <p className="muted">Aucun paiement sur place confirmé par un agent sur cette période.</p>
                  ) : (
                    <div className="table-wrap">
                      <table className="responsive-table">
                        <thead>
                          <tr>
                            <th>Agent</th>
                            <th>E-mail</th>
                            <th>Transactions encaissées</th>
                            <th>Total encaissé</th>
                          </tr>
                        </thead>
                        <tbody>
                          {paymentsData.byAgent.map((ag) => (
                            <tr key={ag.agent_id || ag.agent_name}>
                              <td data-label="Agent"><strong>{ag.agent_name}</strong></td>
                              <td data-label="E-mail">{ag.agent_email || '-'}</td>
                              <td data-label="Transactions">{ag.transactions_count}</td>
                              <td data-label="Total encaissé"><strong>{formatMoney(ag.total_collected_cents)}</strong></td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              </div>
            )}
          </>
        )}
      </div>

      <div className="card">
        <h2 style={{ marginTop: 0 }}>Événements ({data.events.length})</h2>
        {data.events.length === 0 ? (
          <p className="muted">Aucun événement enregistré.</p>
        ) : (
          <div className="table-wrap">
            <table className="responsive-table">
              <thead>
                <tr>
                  <th>Titre</th>
                  <th>Organisateur</th>
                  <th>Date</th>
                  <th>Billets</th>
                  <th>Statut</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {data.events.map((ev) => (
                  <tr key={ev.id}>
                    <td data-label="Titre"><strong>{ev.title}</strong></td>
                    <td data-label="Organisateur">{ev.organizer_name}</td>
                    <td data-label="Date">{formatDate(ev.start_at)}</td>
                    <td data-label="Billets">{ev.sold_tickets} / {ev.max_capacity}</td>
                    <td data-label="Statut"><StatusBadge status={ev.status} /></td>
                    <td data-label="Actions" className="row">
                      {ev.status !== 'published' && (
                        <button type="button" className="btn btn-success btn-sm" onClick={() => moderateEvent(ev, 'published')}>
                          Publier
                        </button>
                      )}
                      {ev.status === 'published' && (
                        <button type="button" className="btn btn-secondary btn-sm" onClick={() => moderateEvent(ev, 'unpublished')}>
                          Dépublier
                        </button>
                      )}
                      {ev.status !== 'cancelled' && (
                        <button type="button" className="btn btn-secondary btn-sm" onClick={() => moderateEvent(ev, 'cancelled')}>
                          Annuler
                        </button>
                      )}
                      <button type="button" className="btn btn-danger btn-sm" onClick={() => deleteEvent(ev)}>
                        Supprimer
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="card">
        <h2 style={{ marginTop: 0 }}>Utilisateurs ({data.users.length})</h2>
        <div className="table-wrap">
          <table className="responsive-table">
            <thead>
              <tr><th>Nom</th><th>E-mail</th><th>Rôle</th><th>Statut</th><th>Action</th></tr>
            </thead>
            <tbody>
              {data.users.map((u) => (
                <tr key={u.id}>
                  <td data-label="Nom">{u.name}</td>
                  <td data-label="E-mail">{u.email}</td>
                  <td data-label="Rôle"><span className="badge badge-info">{u.role}</span></td>
                  <td data-label="Statut"><StatusBadge status={u.status} /></td>
                  <td data-label="Action" className="row">
                    {currentUser?.id === u.id ? (
                      <span className="muted" style={{ fontSize: '0.82rem' }}>Compte connecté</span>
                    ) : (
                      <>
                        <button type="button" className="btn btn-secondary btn-sm" onClick={() => toggleUserStatus(u)}>
                          {u.status === 'active' ? 'Suspendre' : 'Réactiver'}
                        </button>
                        <button type="button" className="btn btn-danger btn-sm" onClick={() => deleteUser(u)}>
                          Supprimer
                        </button>
                      </>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="card">
        <h2 style={{ marginTop: 0 }}>Litiges &amp; Remboursements ({data.disputes.length})</h2>
        {data.disputes.length === 0 ? (
          <p className="muted">Aucun litige en cours.</p>
        ) : (
          <div className="table-wrap">
            <table className="responsive-table">
              <thead>
                <tr><th>Commande</th><th>Motif</th><th>Montant</th><th>Statut</th><th>Action</th></tr>
              </thead>
              <tbody>
                {data.disputes.map((d) => (
                  <tr key={d.id}>
                    <td data-label="Commande"><code>{d.order_number}</code></td>
                    <td data-label="Motif">{d.reason}</td>
                    <td data-label="Montant">{formatMoney(d.total_cents)}</td>
                    <td data-label="Statut"><StatusBadge status={d.status} /></td>
                    <td data-label="Action" className="row">
                      {d.status === 'open' && (
                        <>
                          <button type="button" className="btn btn-success btn-sm" onClick={() => resolveDispute(d.id, 'approved')}>
                            Rembourser
                          </button>
                          <button type="button" className="btn btn-danger btn-sm" onClick={() => resolveDispute(d.id, 'rejected')}>
                            Rejeter
                          </button>
                        </>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="card">
        <h2 style={{ marginTop: 0 }}>Journal d’audit récent</h2>
        <div className="table-wrap">
          <table className="responsive-table">
            <thead>
              <tr><th>Date</th><th>Acteur</th><th>Action</th><th>Cible</th></tr>
            </thead>
            <tbody>
              {data.auditLogs.slice(0, 15).map((l) => (
                <tr key={l.id}>
                  <td data-label="Date">{formatDate(l.created_at)}</td>
                  <td data-label="Acteur">{l.actor_email || '-'}</td>
                  <td data-label="Action"><code>{l.action}</code></td>
                  <td data-label="Cible">{l.target_type} {l.target_id}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
