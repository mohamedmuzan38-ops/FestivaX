import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Plus, Copy, Download, Send, Users, CheckCircle, Ban, RefreshCw, Image as ImageIcon, Trash2, Ticket, Calendar, MapPin, ExternalLink } from 'lucide-react';
import { apiRequest, formatDate, formatMoney, getToken } from '../api/client.js';
import StatusBadge from '../components/StatusBadge.jsx';
import PosterModal, { ClickablePoster } from '../components/PosterModal.jsx';
import { TICKET_TIERS } from '../utils/ticketTiers.js';

function createTicketCategory(tier = 'standard', overrides = {}) {
  const meta = TICKET_TIERS[tier] || TICKET_TIERS.standard;
  return {
    tier,
    name: meta.defaultName,
    price_cents: tier === 'vvip' ? 300000 : tier === 'vip' ? 150000 : 50000,
    quantity_total: tier === 'vvip' ? 30 : tier === 'vip' ? 100 : 500,
    description: meta.defaultDescription,
    perksText: meta.defaultPerks.join('\n'),
    sale_start_at: '',
    sale_end_at: '',
    ...overrides,
  };
}

export default function OrganizerDashboardPage() {
  const [events, setEvents] = useState([]);
  const [selectedId, setSelectedId] = useState('');
  const [dash, setDash] = useState(null);
  const [promos, setPromos] = useState([]);
  const [team, setTeam] = useState([]);
  const [tab, setTab] = useState('overview');
  const [showCreate, setShowCreate] = useState(false);
  const [uploadingBanner, setUploadingBanner] = useState(false);
  const [activePoster, setActivePoster] = useState(null);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  const [newEvent, setNewEvent] = useState({
    title: '',
    category: 'Conférence',
    description: '',
    start_at: new Date(Date.now() + 7 * 86400_000).toISOString().slice(0, 16),
    end_at: new Date(Date.now() + 7 * 86400_000 + 3600_000 * 4).toISOString().slice(0, 16),
    location_name: '',
    address: '',
    banner_url: '',
    max_capacity: 630,
    visibility: 'public',
    require_manual_approval: false,
    ticketTypes: [createTicketCategory('standard', { price_cents: 50000, quantity_total: 100 })],
  });

  const [newTicketTypeForm, setNewTicketTypeForm] = useState(createTicketCategory('vip'));
  const [editingTtId, setEditingTtId] = useState(null);
  const [editingTtQty, setEditingTtQty] = useState('');
  const [promoForm, setPromoForm] = useState({ code: '', discount_type: 'percent', discount_value: 15, max_uses: 50 });
  const [sessionForm, setSessionForm] = useState({ title: '', speaker: '', room: '', start_at: '', end_at: '' });
  const [teamForm, setTeamForm] = useState({ email: '', name: '', role: 'scanner' });
  const [broadcastForm, setBroadcastForm] = useState({ subject: '', body: '' });

  async function loadMyEvents(preferredId = null) {
    const data = await apiRequest('/api/events/mine');
    const list = data.events || [];
    setEvents(list);
    if (preferredId) {
      setSelectedId(preferredId);
    } else if (list.length > 0 && !list.some((e) => e.id === selectedId)) {
      setSelectedId(list[0].id);
    }
  }

  async function loadDashboard(eventId) {
    if (!eventId) return;
    try {
      const [dData, pData, tData] = await Promise.all([
        apiRequest(`/api/dashboard/events/${eventId}`),
        apiRequest(`/api/events/${eventId}/promos`),
        apiRequest(`/api/events/${eventId}/team`),
      ]);
      setDash(dData);
      setPromos(pData.promos || []);
      setTeam(tData.members || []);
    } catch (e) {
      setErr(e.message);
    }
  }

  useEffect(() => {
    loadMyEvents();
  }, []);

  useEffect(() => {
    if (selectedId) loadDashboard(selectedId);
  }, [selectedId]);

  const currentEvent = events.find((e) => e.id === selectedId);

  async function handleCreateEvent(e) {
    e.preventDefault();
    setErr('');
    setMsg('');
    if (!newEvent.ticketTypes || newEvent.ticketTypes.length === 0) {
      setErr('Ajoutez au moins une catégorie de billet.');
      return;
    }
    const preparedTickets = newEvent.ticketTypes.map((tt) => ({
      name: tt.name.trim() || 'Standard',
      tier: tt.tier || 'standard',
      category: Number(tt.price_cents) > 0 ? (tt.tier === 'standard' ? 'paid' : tt.tier) : 'free',
      description: tt.description || '',
      perks: (tt.perksText || '')
        .split(/\r?\n|,/)
        .map((p) => p.trim())
        .filter(Boolean),
      price_cents: Math.max(0, Math.round(Number(tt.price_cents || 0))),
      quantity_total: Math.max(1, Number(tt.quantity_total || 1)),
      sale_start_at: tt.sale_start_at ? new Date(tt.sale_start_at).toISOString() : null,
      sale_end_at: tt.sale_end_at ? new Date(tt.sale_end_at).toISOString() : null,
    }));
    const seatsSum = preparedTickets.reduce((s, t) => s + t.quantity_total, 0);

    try {
      const res = await apiRequest('/api/events', {
        method: 'POST',
        body: {
          title: newEvent.title,
          category: newEvent.category,
          description: newEvent.description,
          start_at: new Date(newEvent.start_at).toISOString(),
          end_at: new Date(newEvent.end_at).toISOString(),
          location_name: newEvent.location_name,
          address: newEvent.address,
          banner_url: newEvent.banner_url,
          max_capacity: seatsSum,
          visibility: newEvent.visibility,
          require_manual_approval: newEvent.require_manual_approval,
          status: 'published',
          ticket_types: preparedTickets,
        },
      });
      setShowCreate(false);
      setNewEvent((prev) => ({
        ...prev,
        title: '',
        description: '',
        banner_url: '',
        ticketTypes: [createTicketCategory('standard', { price_cents: 50000, quantity_total: 100 })],
      }));
      setMsg('Événement créé et publié !');
      await loadMyEvents(res.event.id);
    } catch (e) {
      setErr(e.message);
    }
  }

  async function handleUpdateTicketSeats(ttId, nextQty) {
    if (!selectedId) return;
    setErr('');
    setMsg('');
    try {
      await apiRequest(`/api/events/${selectedId}/ticket-types/${ttId}`, {
        method: 'PATCH',
        body: { quantity_total: Number(nextQty) },
      });
      await loadMyEvents(selectedId);
      await loadDashboard(selectedId);
      setMsg('Nombre de places et capacité globale mis à jour.');
    } catch (errorUpd) {
      setErr(errorUpd.message);
    }
  }

  async function handleAddTicketCategory(e) {
    e.preventDefault();
    if (!selectedId) return;
    setErr('');
    setMsg('');
    try {
      await apiRequest(`/api/events/${selectedId}/ticket-types`, {
        method: 'POST',
        body: {
          name: newTicketTypeForm.name.trim(),
          tier: newTicketTypeForm.tier,
          category: Number(newTicketTypeForm.price_cents) > 0 ? (newTicketTypeForm.tier === 'standard' ? 'paid' : newTicketTypeForm.tier) : 'free',
          description: newTicketTypeForm.description,
          perks: (newTicketTypeForm.perksText || '')
            .split(/\r?\n|,/)
            .map((p) => p.trim())
            .filter(Boolean),
          price_cents: Math.max(0, Math.round(Number(newTicketTypeForm.price_cents || 0))),
          quantity_total: Math.max(1, Number(newTicketTypeForm.quantity_total || 1)),
          sale_start_at: newTicketTypeForm.sale_start_at ? new Date(newTicketTypeForm.sale_start_at).toISOString() : null,
          sale_end_at: newTicketTypeForm.sale_end_at ? new Date(newTicketTypeForm.sale_end_at).toISOString() : null,
        },
      });
      setNewTicketTypeForm(createTicketCategory('standard'));
      await loadMyEvents(selectedId);
      await loadDashboard(selectedId);
      setMsg('Nouvelle catégorie de ticket ajoutée.');
    } catch (errorAdd) {
      setErr(errorAdd.message);
    }
  }

  async function handleBannerUpload(file, onSuccess) {
    if (!file) return;
    setErr('');
    setMsg('');
    if (file.size > 10 * 1024 * 1024) {
      setErr('L’affiche ne doit pas dépasser 10 Mo.');
      return;
    }
    setUploadingBanner(true);
    const reader = new FileReader();
    reader.onerror = () => {
      setUploadingBanner(false);
      setErr('Impossible de lire le fichier image sélectionné.');
    };
    reader.onload = async () => {
      try {
        const res = await apiRequest('/api/events/upload-banner', {
          method: 'POST',
          body: { filename: file.name, dataUrl: reader.result },
        });
        await onSuccess(res.banner_url);
      } catch (e) {
        setErr(e.message);
      } finally {
        setUploadingBanner(false);
      }
    };
    reader.readAsDataURL(file);
  }

  async function handleStatusChange(status) {
    if (!currentEvent) return;
    if (status === 'cancelled' && !window.confirm('Annuler cet événement invalidera tous les tickets. Confirmer ?')) {
      return;
    }
    await apiRequest(`/api/events/${currentEvent.id}/status`, { method: 'POST', body: { status } });
    await loadMyEvents(currentEvent.id);
    await loadDashboard(currentEvent.id);
    setMsg(`Statut mis à jour : ${status}`);
  }

  async function handleDuplicate() {
    if (!currentEvent) return;
    const res = await apiRequest(`/api/events/${currentEvent.id}/duplicate`, { method: 'POST' });
    await loadMyEvents(res.event.id);
    setMsg('Événement dupliqué en brouillon.');
  }

  async function handleDownloadCsv(type) {
    const res = await fetch(`/api/dashboard/events/${selectedId}/export?type=${type}`, {
      headers: { Authorization: `Bearer ${getToken()}` },
    });
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `export-${type}-${selectedId}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  async function handleAddPromo(e) {
    e.preventDefault();
    await apiRequest(`/api/events/${selectedId}/promos`, { method: 'POST', body: promoForm });
    setPromoForm({ code: '', discount_type: 'percent', discount_value: 15, max_uses: 50 });
    await loadDashboard(selectedId);
    setMsg('Code promo ajouté.');
  }

  async function handleAddSession(e) {
    e.preventDefault();
    await apiRequest(`/api/events/${selectedId}/sessions`, {
      method: 'POST',
      body: {
        ...sessionForm,
        start_at: sessionForm.start_at ? new Date(sessionForm.start_at).toISOString() : currentEvent.start_at,
        end_at: sessionForm.end_at ? new Date(sessionForm.end_at).toISOString() : currentEvent.end_at,
      },
    });
    setSessionForm({ title: '', speaker: '', room: '', start_at: '', end_at: '' });
    await loadMyEvents(selectedId);
    setMsg('Session ajoutée au programme.');
  }

  async function handleAddTeam(e) {
    e.preventDefault();
    await apiRequest(`/api/events/${selectedId}/team`, { method: 'POST', body: teamForm });
    setTeamForm({ email: '', name: '', role: 'scanner' });
    await loadDashboard(selectedId);
    setMsg('Membre ajouté à l’équipe.');
  }

  async function handleBroadcast(e) {
    e.preventDefault();
    const res = await apiRequest(`/api/dashboard/events/${selectedId}/broadcast`, {
      method: 'POST',
      body: broadcastForm,
    });
    setBroadcastForm({ subject: '', body: '' });
    setMsg(`Message groupé envoyé à ${res.sentCount} participant(s).`);
  }

  async function handleApproveOrder(orderId) {
    await apiRequest(`/api/orders/${orderId}/approve`, { method: 'POST' });
    await loadDashboard(selectedId);
    setMsg('Inscription validée.');
  }

  async function handleInvalidateTicket(ticketId) {
    await apiRequest(`/api/tickets/${ticketId}/invalidate`, { method: 'POST', body: { reason: 'Invalidation organisateur' } });
    await loadDashboard(selectedId);
  }

  return (
    <div className="grid" style={{ gap: '1rem' }}>
      <div className="between responsive-stack-xs">
        <h1 style={{ margin: 0 }}>Espace Organisateur</h1>
        <button type="button" className="btn btn-coral" onClick={() => setShowCreate(!showCreate)}>
          <Plus size={16} /> Créer un événement
        </button>
      </div>

      {err && <div className="alert alert-error">{err}</div>}
      {msg && <div className="alert alert-success">{msg}</div>}

      {showCreate && (
        <form className="card" onSubmit={handleCreateEvent}>
          <h2 style={{ marginTop: 0 }}>Nouvel événement</h2>
          <div className="grid grid-2">
            <div className="field">
              <label className="label">Titre *</label>
              <input className="input" required value={newEvent.title} onChange={(e) => setNewEvent({ ...newEvent, title: e.target.value })} />
            </div>
            <div className="field">
              <label className="label">Catégorie</label>
              <select className="select" value={newEvent.category} onChange={(e) => setNewEvent({ ...newEvent, category: e.target.value })}>
                <option>Conférence</option>
                <option>Concert</option>
                <option>Formation</option>
                <option>Séminaire</option>
                <option>Soirée</option>
                <option>Associatif</option>
              </select>
            </div>
            <div className="field">
              <label className="label">Début *</label>
              <input type="datetime-local" className="input" required value={newEvent.start_at} onChange={(e) => setNewEvent({ ...newEvent, start_at: e.target.value })} />
            </div>
            <div className="field">
              <label className="label">Fin *</label>
              <input type="datetime-local" className="input" required value={newEvent.end_at} onChange={(e) => setNewEvent({ ...newEvent, end_at: e.target.value })} />
            </div>
            <div className="field">
              <label className="label">Lieu *</label>
              <input className="input" required value={newEvent.location_name} onChange={(e) => setNewEvent({ ...newEvent, location_name: e.target.value })} />
            </div>
            <div className="field">
              <label className="label">Adresse</label>
              <input className="input" value={newEvent.address} onChange={(e) => setNewEvent({ ...newEvent, address: e.target.value })} />
            </div>
            <div className="field">
              <label className="label">Capacité globale (somme des tickets)</label>
              <input
                type="number"
                className="input"
                disabled
                value={newEvent.ticketTypes.reduce((s, t) => s + Math.max(0, Number(t.quantity_total || 0)), 0)}
              />
              <span className="muted" style={{ fontSize: '0.76rem' }}>
                Synchronisée automatiquement avec les places de chaque catégorie ci-dessous.
              </span>
            </div>
            <div className="field">
              <label className="label">Visibilité</label>
              <select className="select" value={newEvent.visibility} onChange={(e) => setNewEvent({ ...newEvent, visibility: e.target.value })}>
                <option value="public">Public</option>
                <option value="private">Privé (lien/code)</option>
                <option value="invite_only">Liste d’invités</option>
              </select>
            </div>
          </div>

          {/* Multi-category Ticket Builder */}
          <div style={{ margin: '0.5rem 0 1rem', padding: '1rem', borderRadius: 12, background: 'var(--bg)', border: '1px solid var(--border)' }}>
            <div className="between" style={{ marginBottom: '0.85rem' }}>
              <div>
                <h3 style={{ margin: 0, fontSize: '1.02rem' }}>
                  <Ticket size={16} style={{ verticalAlign: '-2px', marginRight: 6 }} />
                  Catégories de billets ({newEvent.ticketTypes.length})
                </h3>
                <span className="muted" style={{ fontSize: '0.8rem' }}>
                  Ajoutez autant de catégories que vous souhaitez (Standard, VIP, VVIP…). Chaque gamme possède son propre design.
                </span>
              </div>
              <div className="row responsive-stack-xs">
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() =>
                    setNewEvent((prev) => ({
                      ...prev,
                      max_capacity: 630,
                      ticketTypes: [
                        createTicketCategory('standard', { name: 'Standard', price_cents: 50000, quantity_total: 500 }),
                        createTicketCategory('vip', { name: 'VIP', price_cents: 150000, quantity_total: 100 }),
                        createTicketCategory('vvip', { name: 'VVIP', price_cents: 300000, quantity_total: 30 }),
                      ],
                    }))
                  }
                >
                  Pack Standard / VIP / VVIP
                </button>
                <button
                  type="button"
                  className="btn btn-blue btn-sm"
                  onClick={() =>
                    setNewEvent((prev) => ({
                      ...prev,
                      ticketTypes: [...prev.ticketTypes, createTicketCategory('vip')],
                    }))
                  }
                >
                  <Plus size={14} /> Ajouter une catégorie
                </button>
              </div>
            </div>

            <div className="grid" style={{ gap: '0.85rem' }}>
              {newEvent.ticketTypes.map((tt, idx) => (
                <div
                  key={idx}
                  className={`card tier-select-card--${tt.tier}`}
                  style={{ padding: '0.95rem', boxShadow: 'none' }}
                >
                  <div className="between" style={{ marginBottom: '0.65rem' }}>
                    <span className={`tier-badge tier-badge--${tt.tier}`}>
                      {TICKET_TIERS[tt.tier]?.badge || '🎫 Standard'}
                    </span>
                    {newEvent.ticketTypes.length > 1 && (
                      <button
                        type="button"
                        className="btn btn-danger btn-sm"
                        onClick={() =>
                          setNewEvent((prev) => ({
                            ...prev,
                            ticketTypes: prev.ticketTypes.filter((_, i) => i !== idx),
                          }))
                        }
                      >
                        <Trash2 size={13} /> Retirer
                      </button>
                    )}
                  </div>

                  <div className="grid grid-4">
                    <div className="field" style={{ marginBottom: '0.5rem' }}>
                      <label className="label">Gamme (design ticket)</label>
                      <select
                        className="select"
                        value={tt.tier}
                        onChange={(e) => {
                          const nextTier = e.target.value;
                          const meta = TICKET_TIERS[nextTier] || TICKET_TIERS.standard;
                          setNewEvent((prev) => {
                            const copy = [...prev.ticketTypes];
                            const current = copy[idx];
                            const wasDefaultName = Object.values(TICKET_TIERS).some((m) => m.defaultName === current.name);
                            const wasDefaultDesc = Object.values(TICKET_TIERS).some((m) => m.defaultDescription === current.description);
                            copy[idx] = {
                              ...current,
                              tier: nextTier,
                              name: wasDefaultName ? meta.defaultName : current.name,
                              description: wasDefaultDesc ? meta.defaultDescription : current.description,
                              perksText: meta.defaultPerks.join('\n'),
                            };
                            return { ...prev, ticketTypes: copy };
                          });
                        }}
                      >
                        <option value="standard">🎫 Standard (Simple &amp; élégant)</option>
                        <option value="vip">⭐ VIP (Touche dorée)</option>
                        <option value="vvip">👑 VVIP (Prestige Bleu nuit / Corail)</option>
                      </select>
                    </div>
                    <div className="field" style={{ marginBottom: '0.5rem' }}>
                      <label className="label">Nom du ticket *</label>
                      <input
                        className="input"
                        required
                        value={tt.name}
                        onChange={(e) => {
                          const copy = [...newEvent.ticketTypes];
                          copy[idx] = { ...copy[idx], name: e.target.value };
                          setNewEvent({ ...newEvent, ticketTypes: copy });
                        }}
                      />
                    </div>
                    <div className="field" style={{ marginBottom: '0.5rem' }}>
                      <label className="label">Prix (GNF) — 0 si gratuit</label>
                      <input
                        type="number"
                        min={0}
                        step="100"
                        className="input"
                        value={tt.price_cents}
                        onChange={(e) => {
                          const copy = [...newEvent.ticketTypes];
                          copy[idx] = { ...copy[idx], price_cents: e.target.value };
                          setNewEvent({ ...newEvent, ticketTypes: copy });
                        }}
                      />
                    </div>
                    <div className="field" style={{ marginBottom: '0.5rem' }}>
                      <label className="label">Places disponibles *</label>
                      <input
                        type="number"
                        min={1}
                        className="input"
                        required
                        value={tt.quantity_total}
                        onChange={(e) => {
                          const copy = [...newEvent.ticketTypes];
                          copy[idx] = { ...copy[idx], quantity_total: e.target.value };
                          setNewEvent({ ...newEvent, ticketTypes: copy });
                        }}
                      />
                    </div>
                  </div>

                  <div className="grid grid-2">
                    <div className="field" style={{ marginBottom: '0.5rem' }}>
                      <label className="label">Description</label>
                      <input
                        className="input"
                        placeholder="Accès classique à l’événement..."
                        value={tt.description}
                        onChange={(e) => {
                          const copy = [...newEvent.ticketTypes];
                          copy[idx] = { ...copy[idx], description: e.target.value };
                          setNewEvent({ ...newEvent, ticketTypes: copy });
                        }}
                      />
                    </div>
                    <div className="field" style={{ marginBottom: 0 }}>
                      <label className="label">Avantages (un par ligne ou séparés par virgule)</label>
                      <textarea
                        className="textarea"
                        rows={2}
                        placeholder="Accès prioritaire, Boisson offerte..."
                        value={tt.perksText}
                        onChange={(e) => {
                          const copy = [...newEvent.ticketTypes];
                          copy[idx] = { ...copy[idx], perksText: e.target.value };
                          setNewEvent({ ...newEvent, ticketTypes: copy });
                        }}
                      />
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>
          <div className="field">
            <label className="label"><ImageIcon size={14} /> Affiche / Bannière de l’événement</label>
            <div className="grid grid-2">
              <div>
                <input
                  type="file"
                  accept="image/*"
                  className="input"
                  disabled={uploadingBanner}
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    e.target.value = '';
                    handleBannerUpload(file, (url) => {
                      setNewEvent((prev) => ({ ...prev, banner_url: url }));
                      setMsg('Affiche importée avec succès.');
                    });
                  }}
                />
                <span className="muted" style={{ fontSize: '0.78rem' }}>
                  {uploadingBanner ? 'Importation en cours...' : 'Importer une image (PNG, JPG, WebP — max 10 Mo)'}
                </span>
              </div>
              <div>
                <input
                  type="text"
                  className="input"
                  placeholder="Ou coller un lien d’image (https://...)"
                  value={newEvent.banner_url}
                  onChange={(e) => setNewEvent({ ...newEvent, banner_url: e.target.value })}
                />
                <span className="muted" style={{ fontSize: '0.78rem' }}>URL directe ou chemin d’affiche</span>
              </div>
            </div>
            {newEvent.banner_url && (
              <div style={{ marginTop: '0.6rem' }}>
                <ClickablePoster
                  src={newEvent.banner_url}
                  alt={newEvent.title || 'Aperçu de l’affiche'}
                  showHint={false}
                  imgStyle={{ maxHeight: 160, maxWidth: '100%', width: 'auto', height: 'auto', borderRadius: 10, border: '1px solid var(--border)', objectFit: 'cover' }}
                  onOpen={setActivePoster}
                />
                <div>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    style={{ marginTop: '0.35rem' }}
                    onClick={() => setNewEvent({ ...newEvent, banner_url: '' })}
                  >
                    Retirer l’affiche
                  </button>
                </div>
              </div>
            )}
          </div>
          <div className="field">
            <label className="label">Description</label>
            <textarea className="textarea" rows={3} value={newEvent.description} onChange={(e) => setNewEvent({ ...newEvent, description: e.target.value })} />
          </div>
          <label className="row" style={{ marginBottom: '0.85rem' }}>
            <input
              type="checkbox"
              checked={newEvent.require_manual_approval}
              onChange={(e) => setNewEvent({ ...newEvent, require_manual_approval: e.target.checked })}
            />
            Validation manuelle des inscriptions requise
          </label>
          <div className="row responsive-stack-xs">
            <button type="submit" className="btn btn-primary">Publier l’événement</button>
            <button type="button" className="btn btn-secondary" onClick={() => setShowCreate(false)}>Fermer</button>
          </div>
        </form>
      )}

      {events.length > 0 && currentEvent && (
        <>
          <div className="card">
            <div className="between" style={{ marginBottom: '0.85rem' }}>
              <h2 style={{ margin: 0, fontSize: '1.08rem' }}>Mes événements ({events.length})</h2>
              <span className="muted" style={{ fontSize: '0.82rem' }}>
                Cliquez sur un événement pour afficher et gérer son tableau de bord
              </span>
            </div>
            <div className="grid grid-3" style={{ gap: '0.75rem' }}>
              {events.map((ev) => {
                const isSelected = ev.id === selectedId;
                return (
                  <button
                    key={ev.id}
                    type="button"
                    onClick={() => setSelectedId(ev.id)}
                    style={{
                      width: '100%',
                      minWidth: 0,
                      textAlign: 'left',
                      padding: '0.85rem',
                      borderRadius: 11,
                      border: isSelected ? '2px solid var(--blue-modern)' : '1px solid var(--border)',
                      background: isSelected ? 'var(--blue-modern-soft)' : 'var(--surface)',
                      cursor: 'pointer',
                      fontFamily: 'inherit',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: '0.4rem',
                    }}
                  >
                    <div className="between" style={{ width: '100%' }}>
                      <strong style={{ fontSize: '0.96rem', color: 'var(--text)' }}>{ev.title}</strong>
                      <StatusBadge status={ev.status} />
                    </div>
                    <div className="muted" style={{ fontSize: '0.8rem', display: 'flex', flexDirection: 'column', gap: 2 }}>
                      <span className="meta-item" style={{ gap: 5 }}><Calendar size={12} /> <span>{formatDate(ev.start_at)}</span></span>
                      <span className="meta-item" style={{ gap: 5 }}><MapPin size={12} /> <span>{ev.location_name}</span></span>
                      <span>Places occupées : {ev.used_capacity} / {ev.max_capacity}</span>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="card">
            <div className="between">
              <div className="row responsive-stack-xs" style={{ flex: '1 1 260px', minWidth: 0 }}>
                <select
                  className="select"
                  style={{ flex: '1 1 220px', minWidth: 0, maxWidth: '100%' }}
                  value={selectedId}
                  onChange={(e) => setSelectedId(e.target.value)}
                >
                  {events.map((ev) => (
                    <option key={ev.id} value={ev.id}>{ev.title} ({ev.status})</option>
                  ))}
                </select>
                <div className="row">
                  <StatusBadge status={currentEvent.status} />
                  <Link to={`/events/${currentEvent.id}`} className="btn btn-secondary btn-sm">
                    <ExternalLink size={14} /> Voir page publique
                  </Link>
                </div>
              </div>
              <div className="row">
                <label className="btn btn-secondary btn-sm" style={{ cursor: 'pointer' }}>
                  <ImageIcon size={14} /> {uploadingBanner ? 'Envoi...' : 'Changer l’affiche'}
                  <input
                    type="file"
                    accept="image/*"
                    style={{ display: 'none' }}
                    disabled={uploadingBanner}
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      e.target.value = '';
                      handleBannerUpload(file, async (url) => {
                        await apiRequest(`/api/events/${currentEvent.id}`, {
                          method: 'PATCH',
                          body: { banner_url: url },
                        });
                        await loadMyEvents(currentEvent.id);
                        setMsg('Affiche de l’événement mise à jour.');
                      });
                    }}
                  />
                </label>
                <button type="button" className="btn btn-secondary btn-sm" onClick={() => loadDashboard(selectedId)}>
                  <RefreshCw size={14} /> Actualiser
                </button>
                <button type="button" className="btn btn-secondary btn-sm" onClick={handleDuplicate}>
                  <Copy size={14} /> Dupliquer
                </button>
                {currentEvent.status !== 'published' && (
                  <button type="button" className="btn btn-success btn-sm" onClick={() => handleStatusChange('published')}>
                    Publier
                  </button>
                )}
                {currentEvent.status === 'published' && (
                  <button type="button" className="btn btn-secondary btn-sm" onClick={() => handleStatusChange('unpublished')}>
                    Dépublier
                  </button>
                )}
                {currentEvent.status !== 'cancelled' && (
                  <button type="button" className="btn btn-danger btn-sm" onClick={() => handleStatusChange('cancelled')}>
                    Annuler
                  </button>
                )}
              </div>
            </div>
            {currentEvent.banner_url && (
              <div className="row" style={{ marginTop: '0.75rem', paddingTop: '0.75rem', borderTop: '1px solid var(--border)' }}>
                <ClickablePoster
                  src={currentEvent.banner_url}
                  alt={currentEvent.title}
                  showHint={false}
                  imgStyle={{ height: 64, width: 110, objectFit: 'cover', borderRadius: 8, border: '1px solid var(--border)' }}
                  onOpen={setActivePoster}
                />
                <span className="muted">Affiche actuelle de l’événement (cliquer pour agrandir)</span>
              </div>
            )}
          </div>

          {dash && (
            <>
              <div className="grid kpi-grid">
                <div className="card kpi-card">
                  <span className="muted">Inscriptions / Vendus</span>
                  <span className="kpi-value">{dash.kpis.soldCount} / {dash.kpis.maxCapacity}</span>
                  <span className="muted">Remplissage : {dash.kpis.fillRate}%</span>
                </div>
                <div className="card kpi-card">
                  <span className="muted">Présents (scannés)</span>
                  <span className="kpi-value" style={{ color: 'var(--success)' }}>{dash.kpis.checkedInCount}</span>
                  <span className="muted">Absents restants : {dash.kpis.absentCount}</span>
                </div>
                <div className="card kpi-card">
                  <span className="muted">Revenus confirmés</span>
                  <span className="kpi-value">{formatMoney(dash.kpis.revenueCents)}</span>
                  <span className="muted">{dash.kpis.paidOrdersCount} commande(s) payée(s)</span>
                </div>
                <div className="card kpi-card">
                  <span className="muted">En attente / Waitlist</span>
                  <span className="kpi-value">{dash.kpis.pendingCount} / {dash.kpis.waitlistCount}</span>
                  <span className="muted">Annulés : {dash.kpis.cancelledCount}</span>
                </div>
              </div>

              <div className="tabs">
                {[
                  { id: 'overview', label: 'Vue d’ensemble' },
                  { id: 'tickets', label: 'Catégories de tickets' },
                  { id: 'attendees', label: 'Participants & Exports' },
                  { id: 'orders', label: 'Commandes' },
                  { id: 'promos', label: 'Codes promo' },
                  { id: 'sessions', label: 'Programme' },
                  { id: 'team', label: 'Équipe' },
                  { id: 'broadcast', label: 'Messages groupés' },
                ].map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    className={`tab ${tab === t.id ? 'active' : ''}`}
                    onClick={() => setTab(t.id)}
                  >
                    {t.label}
                  </button>
                ))}
              </div>

              {tab === 'overview' && (
                <div className="grid grid-2">
                  <div className="card">
                    <h3 style={{ marginTop: 0 }}>Répartition par type de ticket</h3>
                    {dash.byType.map((bt) => {
                      const pct = bt.quantity_total > 0 ? Math.round((bt.quantity_sold / bt.quantity_total) * 100) : 0;
                      return (
                        <div key={bt.id} style={{ marginBottom: '0.75rem' }}>
                          <div className="between" style={{ fontSize: '0.9rem' }}>
                            <strong>{bt.name}</strong>
                            <span>{bt.quantity_sold} / {bt.quantity_total} ({formatMoney(bt.revenue_cents)})</span>
                          </div>
                          <div style={{ height: 8, background: 'var(--bg)', borderRadius: 99, overflow: 'hidden', marginTop: 4 }}>
                            <div style={{ width: `${pct}%`, height: '100%', background: 'var(--blue-modern)' }} />
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  <div className="card">
                    <h3 style={{ marginTop: 0 }}>Derniers scans à l’entrée</h3>
                    {dash.recentScans.length === 0 ? (
                      <p className="muted">Aucun scan enregistré pour l’instant.</p>
                    ) : (
                      <div className="table-wrap">
                        <table className="responsive-table">
                          <thead>
                            <tr><th>Participant</th><th>Résultat</th><th>Point</th><th>Heure</th></tr>
                          </thead>
                          <tbody>
                            {dash.recentScans.slice(0, 8).map((s) => (
                              <tr key={s.id}>
                                <td data-label="Participant">{s.attendee_name || '-'}</td>
                                <td data-label="Résultat"><StatusBadge status={s.result} /></td>
                                <td data-label="Point">{s.entry_point}</td>
                                <td data-label="Heure">{formatDate(s.scanned_at)}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                </div>
              )}

              {tab === 'tickets' && (
                <div className="grid grid-2">
                  <form className="card" onSubmit={handleAddTicketCategory}>
                    <h3 style={{ marginTop: 0 }}>Ajouter une catégorie de ticket</h3>
                    <div className="grid grid-2">
                      <div className="field">
                        <label className="label">Gamme (design)</label>
                        <select
                          className="select"
                          value={newTicketTypeForm.tier}
                          onChange={(e) => {
                            const tier = e.target.value;
                            const meta = TICKET_TIERS[tier] || TICKET_TIERS.standard;
                            setNewTicketTypeForm((prev) => ({
                              ...prev,
                              tier,
                              name: meta.defaultName,
                              description: meta.defaultDescription,
                              perksText: meta.defaultPerks.join('\n'),
                            }));
                          }}
                        >
                          <option value="standard">🎫 Standard</option>
                          <option value="vip">⭐ VIP (Doré)</option>
                          <option value="vvip">👑 VVIP (Bleu nuit / Corail)</option>
                        </select>
                      </div>
                      <div className="field">
                        <label className="label">Nom du ticket *</label>
                        <input
                          className="input"
                          required
                          value={newTicketTypeForm.name}
                          onChange={(e) => setNewTicketTypeForm({ ...newTicketTypeForm, name: e.target.value })}
                        />
                      </div>
                      <div className="field">
                        <label className="label">Prix (GNF)</label>
                        <input
                          type="number"
                          min={0}
                          step="100"
                          className="input"
                          value={newTicketTypeForm.price_cents}
                          onChange={(e) => setNewTicketTypeForm({ ...newTicketTypeForm, price_cents: e.target.value })}
                        />
                      </div>
                      <div className="field">
                        <label className="label">Places disponibles *</label>
                        <input
                          type="number"
                          min={1}
                          className="input"
                          required
                          value={newTicketTypeForm.quantity_total}
                          onChange={(e) => setNewTicketTypeForm({ ...newTicketTypeForm, quantity_total: e.target.value })}
                        />
                      </div>
                    </div>
                    <div className="field">
                      <label className="label">Description</label>
                      <input
                        className="input"
                        value={newTicketTypeForm.description}
                        onChange={(e) => setNewTicketTypeForm({ ...newTicketTypeForm, description: e.target.value })}
                      />
                    </div>
                    <div className="field">
                      <label className="label">Avantages (un par ligne ou virgule)</label>
                      <textarea
                        className="textarea"
                        rows={2}
                        value={newTicketTypeForm.perksText}
                        onChange={(e) => setNewTicketTypeForm({ ...newTicketTypeForm, perksText: e.target.value })}
                      />
                    </div>
                    <button type="submit" className="btn btn-primary">
                      <Plus size={15} /> Ajouter la catégorie
                    </button>
                  </form>

                  <div className="card">
                    <div className="between" style={{ marginBottom: '0.75rem' }}>
                      <h3 style={{ margin: 0 }}>Catégories configurées ({currentEvent.ticket_types?.length || 0})</h3>
                      <span className="badge badge-info">Capacité globale : {currentEvent.max_capacity} places</span>
                    </div>
                    <div className="grid" style={{ gap: '0.75rem' }}>
                      {(currentEvent.ticket_types || []).map((tt) => (
                        <div
                          key={tt.id}
                          style={{ padding: '0.85rem', borderRadius: 10, border: '1px solid var(--border)' }}
                        >
                          <div className="between">
                            <div className="row">
                              <span className={`tier-badge tier-badge--${tt.tier || 'standard'}`}>
                                {TICKET_TIERS[tt.tier]?.badge || '🎫 Standard'}
                              </span>
                              <strong>{tt.name}</strong>
                            </div>
                            <strong>{formatMoney(tt.price_cents)}</strong>
                          </div>
                          {tt.description && <p className="muted" style={{ margin: '0.35rem 0', fontSize: '0.84rem' }}>{tt.description}</p>}
                          {tt.perks && tt.perks.length > 0 && (
                            <ul className="tier-perks-list muted">
                              {tt.perks.map((p, i) => <li key={i}>• {p}</li>)}
                            </ul>
                          )}
                          <div className="between" style={{ marginTop: '0.55rem', paddingTop: '0.5rem', borderTop: '1px solid var(--border)' }}>
                            <span className="muted" style={{ fontSize: '0.78rem' }}>
                              Vendus : {tt.quantity_sold} / {tt.quantity_total} ({tt.available} restant(s))
                            </span>
                            {editingTtId === tt.id ? (
                              <div className="row" style={{ gap: '0.35rem' }}>
                                <input
                                  type="number"
                                  min={Math.max(1, tt.quantity_sold + tt.quantity_reserved)}
                                  className="input"
                                  style={{ width: 90, padding: '0.35rem 0.5rem' }}
                                  value={editingTtQty}
                                  onChange={(e) => setEditingTtQty(e.target.value)}
                                />
                                <button
                                  type="button"
                                  className="btn btn-primary btn-sm"
                                  onClick={async () => {
                                    await handleUpdateTicketSeats(tt.id, Number(editingTtQty));
                                    setEditingTtId(null);
                                  }}
                                >
                                  OK
                                </button>
                                <button
                                  type="button"
                                  className="btn btn-secondary btn-sm"
                                  onClick={() => setEditingTtId(null)}
                                >
                                  Annuler
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                className="btn btn-secondary btn-sm"
                                onClick={() => {
                                  setEditingTtId(tt.id);
                                  setEditingTtQty(String(tt.quantity_total));
                                }}
                              >
                                Modifier places
                              </button>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              )}

              {tab === 'attendees' && (
                <div className="card">
                  <div className="between responsive-stack-xs" style={{ marginBottom: '0.85rem' }}>
                    <h3 style={{ margin: 0 }}>Participants ({dash.attendees.length})</h3>
                    <div className="row responsive-stack-xs">
                      <button type="button" className="btn btn-secondary btn-sm" onClick={() => handleDownloadCsv('attendees')}>
                        <Download size={14} /> CSV Inscrits
                      </button>
                      <button type="button" className="btn btn-secondary btn-sm" onClick={() => handleDownloadCsv('scans')}>
                        <Download size={14} /> CSV Présences
                      </button>
                      <button type="button" className="btn btn-secondary btn-sm" onClick={() => handleDownloadCsv('payments')}>
                        <Download size={14} /> CSV Paiements
                      </button>
                    </div>
                  </div>
                  <div className="table-wrap">
                    <table className="responsive-table">
                      <thead>
                        <tr><th>Billet</th><th>Participant</th><th>Type</th><th>Statut</th><th>Actions</th></tr>
                      </thead>
                      <tbody>
                        {dash.attendees.map((a) => (
                          <tr key={a.id}>
                            <td data-label="Billet"><code>{a.ticket_number}</code></td>
                            <td data-label="Participant">
                              <div>
                                <div>{a.attendee_name}</div>
                                <div className="muted" style={{ fontSize: '0.8rem' }}>{a.attendee_email || a.attendee_phone || '-'}</div>
                              </div>
                            </td>
                            <td data-label="Type">{a.ticket_type_name}</td>
                            <td data-label="Statut"><StatusBadge status={a.status} /></td>
                            <td data-label="Actions">
                              {a.status === 'valid' && (
                                <button
                                  type="button"
                                  className="btn btn-danger btn-sm"
                                  onClick={() => handleInvalidateTicket(a.id)}
                                >
                                  <Ban size={13} /> Invalider
                                </button>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {tab === 'orders' && (
                <div className="card">
                  <h3 style={{ marginTop: 0 }}>Commandes</h3>
                  <div className="table-wrap">
                    <table className="responsive-table">
                      <thead>
                        <tr><th>N°</th><th>Acheteur</th><th>Total</th><th>Méthode</th><th>Statut</th><th>Action</th></tr>
                      </thead>
                      <tbody>
                        {dash.orders.map((o) => (
                          <tr key={o.id}>
                            <td data-label="N°"><code>{o.order_number}</code></td>
                            <td data-label="Acheteur">{o.buyer_name} ({o.buyer_email})</td>
                            <td data-label="Total">{formatMoney(o.total_cents, o.currency)}</td>
                            <td data-label="Méthode">{o.payment_method}</td>
                            <td data-label="Statut"><StatusBadge status={o.status} /></td>
                            <td data-label="Action">
                              {o.status === 'pending_approval' && (
                                <button type="button" className="btn btn-success btn-sm" onClick={() => handleApproveOrder(o.id)}>
                                  <CheckCircle size={14} /> Approuver
                                </button>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {tab === 'promos' && (
                <div className="grid grid-2">
                  <form className="card" onSubmit={handleAddPromo}>
                    <h3 style={{ marginTop: 0 }}>Créer un code promo</h3>
                    <div className="field">
                      <label className="label">Code *</label>
                      <input className="input" required value={promoForm.code} onChange={(e) => setPromoForm({ ...promoForm, code: e.target.value.toUpperCase() })} />
                    </div>
                    <div className="grid grid-2">
                      <div className="field">
                        <label className="label">Type</label>
                        <select className="select" value={promoForm.discount_type} onChange={(e) => setPromoForm({ ...promoForm, discount_type: e.target.value })}>
                          <option value="percent">Pourcentage (%)</option>
                          <option value="fixed">Montant fixe (GNF)</option>
                        </select>
                      </div>
                      <div className="field">
                        <label className="label">Valeur</label>
                        <input type="number" className="input" value={promoForm.discount_value} onChange={(e) => setPromoForm({ ...promoForm, discount_value: Number(e.target.value) })} />
                      </div>
                    </div>
                    <button type="submit" className="btn btn-primary">Ajouter</button>
                  </form>
                  <div className="card">
                    <h3 style={{ marginTop: 0 }}>Codes existants</h3>
                    {promos.map((p) => (
                      <div key={p.id} className="between" style={{ padding: '0.5rem 0', borderBottom: '1px solid var(--border)' }}>
                        <strong><code>{p.code}</code></strong>
                        <span className="row" style={{ gap: '0.45rem' }}>
                          <span className="badge badge-coral">
                            {p.discount_type === 'percent' ? `-${p.discount_value}%` : `-${formatMoney(p.discount_value)}`}
                          </span>
                          <span className="muted">{p.used_count}/{p.max_uses}</span>
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {tab === 'sessions' && (
                <div className="grid grid-2">
                  <form className="card" onSubmit={handleAddSession}>
                    <h3 style={{ marginTop: 0 }}>Ajouter une session</h3>
                    <div className="field">
                      <label className="label">Titre *</label>
                      <input className="input" required value={sessionForm.title} onChange={(e) => setSessionForm({ ...sessionForm, title: e.target.value })} />
                    </div>
                    <div className="field">
                      <label className="label">Intervenant</label>
                      <input className="input" value={sessionForm.speaker} onChange={(e) => setSessionForm({ ...sessionForm, speaker: e.target.value })} />
                    </div>
                    <div className="field">
                      <label className="label">Salle</label>
                      <input className="input" value={sessionForm.room} onChange={(e) => setSessionForm({ ...sessionForm, room: e.target.value })} />
                    </div>
                    <button type="submit" className="btn btn-primary">Ajouter au programme</button>
                  </form>
                  <div className="card">
                    <h3 style={{ marginTop: 0 }}>Programme ({currentEvent.sessions?.length || 0})</h3>
                    {(currentEvent.sessions || []).map((s) => (
                      <div key={s.id} style={{ padding: '0.5rem 0', borderBottom: '1px solid var(--border)' }}>
                        <strong>{s.title}</strong>
                        <div className="muted">{s.speaker} · {s.room}</div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {tab === 'team' && (
                <div className="grid grid-2">
                  <form className="card" onSubmit={handleAddTeam}>
                    <h3 style={{ marginTop: 0 }}>Inviter un membre</h3>
                    <div className="field">
                      <label className="label">E-mail *</label>
                      <input type="email" className="input" required value={teamForm.email} onChange={(e) => setTeamForm({ ...teamForm, email: e.target.value })} />
                    </div>
                    <div className="field">
                      <label className="label">Nom</label>
                      <input className="input" value={teamForm.name} onChange={(e) => setTeamForm({ ...teamForm, name: e.target.value })} />
                    </div>
                    <div className="field">
                      <label className="label">Rôle</label>
                      <select className="select" value={teamForm.role} onChange={(e) => setTeamForm({ ...teamForm, role: e.target.value })}>
                        <option value="scanner">Agent de billetterie (Scanner &amp; Encaissement)</option>
                        <option value="co_organizer">Co-organisateur</option>
                      </select>
                    </div>
                    <button type="submit" className="btn btn-primary"><Users size={15} /> Ajouter</button>
                  </form>
                  <div className="card">
                    <h3 style={{ marginTop: 0 }}>Équipe actuelle</h3>
                    {team.map((m) => (
                      <div key={m.id} className="between" style={{ padding: '0.5rem 0', borderBottom: '1px solid var(--border)' }}>
                        <div style={{ minWidth: 0 }}>
                          <strong>{m.name}</strong>
                          <div className="muted" style={{ overflowWrap: 'anywhere' }}>{m.email}</div>
                        </div>
                        <span className="badge badge-info">{m.role}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {tab === 'broadcast' && (
                <form className="card" onSubmit={handleBroadcast}>
                  <h3 style={{ marginTop: 0 }}>Envoyer un message groupé aux inscrits</h3>
                  <div className="field">
                    <label className="label">Objet *</label>
                    <input className="input" required value={broadcastForm.subject} onChange={(e) => setBroadcastForm({ ...broadcastForm, subject: e.target.value })} />
                  </div>
                  <div className="field">
                    <label className="label">Message *</label>
                    <textarea className="textarea" rows={4} required value={broadcastForm.body} onChange={(e) => setBroadcastForm({ ...broadcastForm, body: e.target.value })} />
                  </div>
                  <button type="submit" className="btn btn-primary"><Send size={15} /> Envoyer aux participants</button>
                </form>
              )}
            </>
          )}
        </>
      )}

      <PosterModal
        src={activePoster?.src}
        title={activePoster?.title}
        onClose={() => setActivePoster(null)}
      />
    </div>
  );
}
