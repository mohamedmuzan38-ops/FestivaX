import React, { useEffect, useState } from 'react';
import { apiRequest, formatDate, formatMoney } from '../api/client.js';
import { useAuth } from '../context/AuthContext.jsx';
import StatusBadge from '../components/StatusBadge.jsx';

export default function AdminPage() {
  const { user: currentUser } = useAuth();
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
      await loadOverview();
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
        <button type="submit" className="btn btn-primary btn-sm">Enregistrer les paramètres</button>
      </form>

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
