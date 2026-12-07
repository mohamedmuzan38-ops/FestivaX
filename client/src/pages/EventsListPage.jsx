import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Search, MapPin, Calendar, Users } from 'lucide-react';
import { apiRequest, formatDate, formatMoney } from '../api/client.js';
import PosterModal, { ClickablePoster } from '../components/PosterModal.jsx';

const CATEGORIES = ['', 'Conférence', 'Concert', 'Formation', 'Séminaire', 'Soirée', 'Associatif'];

export default function EventsListPage() {
  const [events, setEvents] = useState([]);
  const [loading, setLoading] = useState(true);
  const [filters, setFilters] = useState({ q: '', category: '', location: '', priceType: '' });
  const [activePoster, setActivePoster] = useState(null);

  async function loadEvents(activeFilters = filters) {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (activeFilters.q) params.set('q', activeFilters.q);
      if (activeFilters.category) params.set('category', activeFilters.category);
      if (activeFilters.location) params.set('location', activeFilters.location);
      if (activeFilters.priceType) params.set('priceType', activeFilters.priceType);
      const data = await apiRequest(`/api/events?${params.toString()}`);
      setEvents(data.events || []);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadEvents();
  }, []);

  function handleSearch(e) {
    e.preventDefault();
    loadEvents(filters);
  }

  return (
    <div>
      <section className="hero">
        <div className="between" style={{ gap: '1.25rem' }}>
          <div style={{ flex: '1 1 280px', minWidth: 0 }}>
            <h1>Découvrez les événements et réservez en moins de 2 minutes</h1>
            <p style={{ margin: 0, opacity: 0.92 }}>
              Billetterie instantanée, QR code sécurisé et contrôle d’accès rapide à l’entrée.
            </p>
          </div>
          <div
            className="hero-logo-box"
            style={{
              background: 'rgba(255, 255, 255, 0.96)',
              borderRadius: 14,
              padding: '0.6rem 1rem',
              boxShadow: '0 8px 24px rgba(15, 23, 42, 0.25)',
            }}
          >
            <img
              src="/logo-festivax.png"
              alt="FestivaX — Créez, Organisez, Partagez vos événements"
              style={{ height: 84, maxWidth: '100%', width: 'auto', display: 'block', objectFit: 'contain' }}
            />
          </div>
        </div>
      </section>

      <form className="card" style={{ marginBottom: '1.25rem' }} onSubmit={handleSearch}>
        <div className="grid grid-4">
          <div>
            <label className="label" htmlFor="filter-q">Recherche</label>
            <input
              id="filter-q"
              className="input"
              placeholder="Titre, mot-clé..."
              value={filters.q}
              onChange={(e) => setFilters({ ...filters, q: e.target.value })}
            />
          </div>
          <div>
            <label className="label" htmlFor="filter-cat">Catégorie</label>
            <select
              id="filter-cat"
              className="select"
              value={filters.category}
              onChange={(e) => setFilters({ ...filters, category: e.target.value })}
            >
              <option value="">Toutes</option>
              {CATEGORIES.filter(Boolean).map((c) => (
                <option key={c} value={c}>{c}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="label" htmlFor="filter-loc">Lieu / Ville</label>
            <input
              id="filter-loc"
              className="input"
              placeholder="Paris, Lyon..."
              value={filters.location}
              onChange={(e) => setFilters({ ...filters, location: e.target.value })}
            />
          </div>
          <div>
            <label className="label" htmlFor="filter-price">Tarif</label>
            <select
              id="filter-price"
              className="select"
              value={filters.priceType}
              onChange={(e) => setFilters({ ...filters, priceType: e.target.value })}
            >
              <option value="">Tous</option>
              <option value="free">Gratuit</option>
              <option value="paid">Payant</option>
            </select>
          </div>
        </div>
        <div className="row responsive-stack-xs" style={{ marginTop: '0.85rem', justifyContent: 'flex-end' }}>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => {
              const reset = { q: '', category: '', location: '', priceType: '' };
              setFilters(reset);
              loadEvents(reset);
            }}
          >
            Réinitialiser
          </button>
          <button type="submit" className="btn btn-primary btn-sm">
            <Search size={15} />
            Filtrer
          </button>
        </div>
      </form>

      {loading ? (
        <p className="muted">Chargement des événements...</p>
      ) : events.length === 0 ? (
        <div className="card">
          <p className="muted" style={{ margin: 0 }}>Aucun événement publié ne correspond à votre recherche.</p>
        </div>
      ) : (
        <div className="grid grid-3">
          {events.map((ev) => (
            <article key={ev.id} className="card event-card">
              {ev.banner_url ? (
                <ClickablePoster
                  src={ev.banner_url}
                  alt={ev.title}
                  className="event-banner"
                  onOpen={setActivePoster}
                />
              ) : (
                <div className="event-banner" />
              )}
              <div className="event-card-body">
                <div className="between">
                  <span className="badge badge-info">{ev.category}</span>
                  <span className={`badge ${ev.min_price_cents === 0 ? 'badge-success' : 'badge-coral'}`}>
                    {ev.min_price_cents === 0 ? 'Gratuit' : `Dès ${formatMoney(ev.min_price_cents)}`}
                  </span>
                </div>
                <h2 style={{ margin: '0.25rem 0', fontSize: '1.1rem' }}>{ev.title}</h2>
                <p className="muted" style={{ margin: 0, flex: 1 }}>
                  {ev.description.slice(0, 110)}{ev.description.length > 110 ? '...' : ''}
                </p>
                <div className="muted" style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: '0.84rem' }}>
                  <span className="meta-item"><Calendar size={14} /> <span>{formatDate(ev.start_at)}</span></span>
                  <span className="meta-item"><MapPin size={14} /> <span>{ev.location_name}</span></span>
                  <span className="meta-item"><Users size={14} /> <span>{ev.remaining_capacity} place(s) restante(s)</span></span>
                </div>
                <Link to={`/events/${ev.id}`} className="btn btn-coral" style={{ marginTop: '0.5rem' }}>
                  Voir &amp; S’inscrire
                </Link>
              </div>
            </article>
          ))}
        </div>
      )}

      <PosterModal
        src={activePoster?.src}
        title={activePoster?.title}
        onClose={() => setActivePoster(null)}
      />
    </div>
  );
}
