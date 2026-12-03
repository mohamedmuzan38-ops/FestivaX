import React, { useEffect, useState } from 'react';
import { apiRequest, formatDate, formatMoney } from '../api/client.js';
import StatusBadge from '../components/StatusBadge.jsx';

export default function AdminPage() {
  const [data, setData] = useState(null);
  const [settings, setSettings] = useState({});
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

  useEffect(() => {
    loadOverview();
  }, []);

  async function toggleUserStatus(u) {
    const next = u.status === 'active' ? 'suspended' : 'active';
    await apiRequest(`/api/admin/users/${u.id}`, { method: 'PATCH', body: { status: next } });
    await loadOverview();
  }

  async function saveSettings(e) {
    e.preventDefault();
    await apiRequest('/api/admin/settings', { method: 'PUT', body: settings });
    setMsg('Paramètres plateforme enregistrés.');
  }

  async function resolveDispute(id, status) {
    await apiRequest(`/api/admin/disputes/${id}`, {
      method: 'PATCH',
      body: { status, resolutionNote: status === 'approved' ? 'Remboursement approuvé par admin' : 'Rejeté' },
    });
    await loadOverview();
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

  if (err) return <div className="alert alert-error">{err}</div>;
  if (!data) return <p className="muted">Chargement du panneau d’administration...</p>;

  return (
    <div className="grid" style={{ gap: '1.25rem' }}>
      <h1 style={{ margin: 0 }}>Administration globale</h1>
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
        <button type="submit" className="btn btn-primary btn-sm">Enregistrer les paramètres</button>
      </form>

      <div className="card">
        <h2 style={{ marginTop: 0 }}>Événements ({data.events.length})</h2>
        {data.events.length === 0 ? (
          <p className="muted">Aucun événement enregistré.</p>
        ) : (
          <div className="table-wrap">
            <table>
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
                    <td><strong>{ev.title}</strong></td>
                    <td>{ev.organizer_name}</td>
                    <td>{formatDate(ev.start_at)}</td>
                    <td>{ev.sold_tickets} / {ev.max_capacity}</td>
                    <td><StatusBadge status={ev.status} /></td>
                    <td className="row">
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
          <table>
            <thead>
              <tr><th>Nom</th><th>E-mail</th><th>Rôle</th><th>Statut</th><th>Action</th></tr>
            </thead>
            <tbody>
              {data.users.map((u) => (
                <tr key={u.id}>
                  <td>{u.name}</td>
                  <td>{u.email}</td>
                  <td><span className="badge badge-info">{u.role}</span></td>
                  <td><StatusBadge status={u.status} /></td>
                  <td>
                    <button type="button" className="btn btn-secondary btn-sm" onClick={() => toggleUserStatus(u)}>
                      {u.status === 'active' ? 'Suspendre' : 'Réactiver'}
                    </button>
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
            <table>
              <thead>
                <tr><th>Commande</th><th>Motif</th><th>Montant</th><th>Statut</th><th>Action</th></tr>
              </thead>
              <tbody>
                {data.disputes.map((d) => (
                  <tr key={d.id}>
                    <td><code>{d.order_number}</code></td>
                    <td>{d.reason}</td>
                    <td>{formatMoney(d.total_cents)}</td>
                    <td><StatusBadge status={d.status} /></td>
                    <td className="row">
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
          <table>
            <thead>
              <tr><th>Date</th><th>Acteur</th><th>Action</th><th>Cible</th></tr>
            </thead>
            <tbody>
              {data.auditLogs.slice(0, 15).map((l) => (
                <tr key={l.id}>
                  <td>{formatDate(l.created_at)}</td>
                  <td>{l.actor_email || '-'}</td>
                  <td><code>{l.action}</code></td>
                  <td>{l.target_type} {l.target_id}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
