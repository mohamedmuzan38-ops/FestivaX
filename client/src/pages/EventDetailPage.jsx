import React, { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { Calendar, MapPin, Clock, Tag, Users, CheckCircle, Check, Crown, Star, Ticket, Gift, User } from 'lucide-react';
import { apiRequest, formatDate, formatMoney } from '../api/client.js';
import { useAuth } from '../context/AuthContext.jsx';
import PhoneInput from '../components/PhoneInput.jsx';
import { validateGuineaPhone } from '../utils/phone.js';
import PosterModal, { ClickablePoster } from '../components/PosterModal.jsx';
import { TICKET_TIERS, resolveTicketTier } from '../utils/ticketTiers.js';

export default function EventDetailPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { user } = useAuth();

  const [event, setEvent] = useState(null);
  const [error, setError] = useState('');
  const [requiresCode, setRequiresCode] = useState(false);
  const [privateCode, setPrivateCode] = useState('');
  const [quantities, setQuantities] = useState({});
  const [buyerName, setBuyerName] = useState('');
  const [buyerEmail, setBuyerEmail] = useState('');
  const [buyerPhone, setBuyerPhone] = useState('');
  const [promoCode, setPromoCode] = useState('');
  const [customAnswers, setCustomAnswers] = useState({});
  const [ticketHolders, setTicketHolders] = useState([]);
  const [submitting, setSubmitting] = useState(false);

  const [waitlistMsg, setWaitlistMsg] = useState('');
  const [activePoster, setActivePoster] = useState(null);

  useEffect(() => {
    if (user) {
      setBuyerName((n) => n || user.name);
      setBuyerEmail((e) => e || user.email);
      setBuyerPhone((p) => p || user.phone || '');
    }
  }, [user]);

  async function loadEvent(codeParam = '') {
    setError('');
    try {
      const qs = codeParam ? `?code=${encodeURIComponent(codeParam)}` : '';
      const data = await apiRequest(`/api/events/${id}${qs}`);
      setEvent(data.event);
      setRequiresCode(false);
    } catch (err) {
      if (err.data?.requiresCode) {
        setRequiresCode(true);
      }
      setError(err.message);
    }
  }

  useEffect(() => {
    loadEvent();
  }, [id]);

  // Synchroniser chaque billet sélectionné (Pour moi / Pour quelqu'un d'autre)
  useEffect(() => {
    if (!event) return;
    const flatSlots = [];
    for (const tt of event.ticket_types) {
      const qty = Number(quantities[tt.id] || 0);
      for (let i = 0; i < qty; i += 1) {
        flatSlots.push({
          key: `${tt.id}_${i}`,
          ticketTypeId: tt.id,
          ticketTypeName: tt.name,
          ticketTier: resolveTicketTier(tt.tier, tt.name, tt.category),
        });
      }
    }

    setTicketHolders((prev) => {
      const prevByKey = new Map(prev.map((p) => [p.key, p]));
      return flatSlots.map((slot, idx) => {
        const existing = prevByKey.get(slot.key);
        if (existing) {
          return { ...existing, ticketTypeName: slot.ticketTypeName, ticketTier: slot.ticketTier };
        }
        return {
          ...slot,
          mode: idx === 0 ? 'self' : 'other',
          name: '',
          email: '',
          phone: '',
          deliveryChannel: 'whatsapp',
        };
      });
    });
  }, [quantities, event]);

  if (requiresCode) {
    return (
      <div className="card" style={{ maxWidth: 460, margin: '2rem auto' }}>
        <h2>Événement privé</h2>
        <p className="muted">Saisissez le code d’invitation pour accéder à cet événement.</p>
        {error && <div className="alert alert-error">{error}</div>}
        <div className="field">
          <label className="label">Code d’accès</label>
          <input className="input" value={privateCode} onChange={(e) => setPrivateCode(e.target.value)} />
        </div>
        <button type="button" className="btn btn-primary" onClick={() => loadEvent(privateCode)}>
          Accéder
        </button>
      </div>
    );
  }

  if (!event) {
    return error ? <div className="alert alert-error">{error}</div> : <p className="muted">Chargement...</p>;
  }

  const totalSelected = Object.values(quantities).reduce((a, b) => a + Number(b || 0), 0);
  const estimatedSubtotal = event.ticket_types.reduce(
    (sum, tt) => sum + Number(quantities[tt.id] || 0) * tt.price_cents,
    0
  );

  async function handleReserve(e) {
    e.preventDefault();
    setError('');
    if (totalSelected === 0) {
      setError('Sélectionnez au moins un ticket.');
      return;
    }

    const buyerPhoneCheck = validateGuineaPhone(buyerPhone, {
      required: false,
      existingPhone: user?.phone || '',
    });
    if (!buyerPhoneCheck.valid) {
      setError(buyerPhoneCheck.error);
      return;
    }

    for (const holder of ticketHolders) {
      if (holder.mode === 'other') {
        if (!holder.name.trim()) {
          setError(`Renseignez le nom et prénom du bénéficiaire pour "${holder.ticketTypeName}".`);
          return;
        }
        if (!holder.phone.trim() && !holder.email.trim()) {
          setError(`Renseignez le téléphone (ou l’e-mail) du bénéficiaire "${holder.name}".`);
          return;
        }
        if (holder.phone.trim()) {
          const holderPhoneCheck = validateGuineaPhone(holder.phone, { required: false });
          if (!holderPhoneCheck.valid) {
            setError(`Bénéficiaire "${holder.name}" : ${holderPhoneCheck.error}`);
            return;
          }
        }
      }
    }

    const groupedByType = new Map();
    for (const holder of ticketHolders) {
      if (!groupedByType.has(holder.ticketTypeId)) {
        groupedByType.set(holder.ticketTypeId, []);
      }
      groupedByType.get(holder.ticketTypeId).push(
        holder.mode === 'other'
          ? {
              isGift: true,
              name: holder.name.trim(),
              email: holder.email.trim(),
              phone: holder.phone.trim(),
              deliveryChannel: holder.deliveryChannel || 'whatsapp',
              customAnswers,
            }
          : {
              isGift: false,
              name: buyerName.trim(),
              email: buyerEmail.trim(),
              phone: buyerPhone.trim(),
              customAnswers,
            }
      );
    }

    const items = Array.from(groupedByType.entries()).map(([ticketTypeId, attendees]) => ({
      ticketTypeId,
      attendees,
    }));

    setSubmitting(true);
    try {
      const res = await apiRequest('/api/orders/reserve', {
        method: 'POST',
        body: {
          eventId: event.id,
          items,
          buyerName,
          buyerEmail,
          buyerPhone,
          promoCode,
          customAnswers,
        },
      });
      navigate(`/checkout/${res.order.id}`);
    } catch (err) {
      setError(err.message);
    } finally {
      setSubmitting(false);
    }
  }

  async function handleJoinWaitlist() {
    setError('');
    setWaitlistMsg('');
    if (!buyerName || !buyerEmail) {
      setError('Renseignez votre nom et e-mail pour rejoindre la liste d’attente.');
      return;
    }
    const phoneCheck = validateGuineaPhone(buyerPhone, {
      required: false,
      existingPhone: user?.phone || '',
    });
    if (!phoneCheck.valid) {
      setError(phoneCheck.error);
      return;
    }
    try {
      await apiRequest('/api/orders/waitlist', {
        method: 'POST',
        body: { eventId: event.id, name: buyerName, email: buyerEmail, phone: phoneCheck.normalized, quantity: 1 },
      });
      setWaitlistMsg('Vous êtes inscrit(e) sur la liste d’attente. Vous serez notifié(e) dès qu’une place se libère.');
    } catch (err) {
      setError(err.message);
    }
  }

  return (
    <div className="grid" style={{ gap: '1.25rem' }}>
      <div className="card" style={{ padding: 0, overflow: 'hidden' }}>
        {event.banner_url && (
          <ClickablePoster
            src={event.banner_url}
            alt={event.title}
            className="event-detail-banner"
            onOpen={setActivePoster}
          />
        )}
        <div style={{ padding: '1.25rem' }}>
          <div className="row" style={{ marginBottom: '0.5rem' }}>
            <span className="badge badge-info">{event.category}</span>
            <span className="badge badge-neutral">Organisé par {event.organizer_name}</span>
            {event.require_manual_approval === 1 && (
              <span className="badge badge-warning">Validation manuelle par l’organisateur</span>
            )}
          </div>
          <h1 style={{ margin: '0 0 0.65rem' }}>{event.title}</h1>
          <p style={{ marginTop: 0 }}>{event.description}</p>
          <div className="grid grid-3 muted">
            <div className="meta-item"><Calendar size={16} /> <span>Début : {formatDate(event.start_at)}</span></div>
            <div className="meta-item"><Clock size={16} /> <span>Fin : {formatDate(event.end_at)}</span></div>
            <div className="meta-item"><MapPin size={16} /> <span>{event.location_name} {event.address ? `(${event.address})` : ''}</span></div>
          </div>
          <div className="meta-item muted" style={{ marginTop: '0.5rem' }}>
            <Users size={16} /> <span>Places restantes : <strong>{event.remaining_capacity}</strong> / {event.max_capacity}</span>
          </div>
        </div>
      </div>

      {event.sessions && event.sessions.length > 0 && (
        <section className="card">
          <h2 style={{ marginTop: 0 }}>Programme &amp; Sessions</h2>
          <div className="grid">
            {event.sessions.map((s) => (
              <div key={s.id} style={{ padding: '0.75rem', borderRadius: 10, background: 'var(--surface-alt)' }}>
                <div className="between">
                  <strong>{s.title}</strong>
                  <span className="badge badge-info">{s.room || 'Salle principale'}</span>
                </div>
                <div className="muted" style={{ fontSize: '0.84rem' }}>
                  {formatDate(s.start_at)} — {s.speaker && `Intervenant : ${s.speaker}`}
                </div>
                {s.description && <p style={{ margin: '0.35rem 0 0', fontSize: '0.9rem' }}>{s.description}</p>}
              </div>
            ))}
          </div>
        </section>
      )}

      <form className="card" onSubmit={handleReserve}>
        <h2 style={{ marginTop: 0 }}>Choisir vos billets</h2>
        {error && <div className="alert alert-error">{error}</div>}
        {waitlistMsg && <div className="alert alert-success">{waitlistMsg}</div>}

        <div className="tier-select-grid">
          {event.ticket_types.map((tt) => {
            const tier = resolveTicketTier(tt.tier, tt.name, tt.category);
            const tierMeta = TICKET_TIERS[tier] || TICKET_TIERS.standard;
            const TierIcon = tier === 'vvip' ? Crown : tier === 'vip' ? Star : Ticket;
            const qty = Number(quantities[tt.id] || 0);
            const now = new Date();
            const notStarted = tt.sale_start_at && new Date(tt.sale_start_at) > now;
            const ended = tt.sale_end_at && new Date(tt.sale_end_at) < now;
            const soldOut = tt.available <= 0;
            const unavailable = notStarted || ended || soldOut;
            const maxAllowed = Math.min(10, tt.available);
            const perks = Array.isArray(tt.perks) ? tt.perks : [];

            return (
              <div
                key={tt.id}
                className={`tier-select-card tier-select-card--${tier} ${qty > 0 ? 'tier-select-card--selected' : ''}`}
              >
                <div>
                  <div className="between" style={{ marginBottom: '0.5rem' }}>
                    <span className={`tier-badge tier-badge--${tier}`}>
                      <TierIcon size={13} /> {tierMeta.label}
                    </span>
                    <strong style={{ fontSize: '1.1rem' }}>{formatMoney(tt.price_cents)}</strong>
                  </div>

                  <h3 style={{ margin: '0.2rem 0 0.35rem', fontSize: '1.08rem' }}>{tt.name}</h3>
                  <p className="muted" style={{ margin: '0 0 0.5rem', fontSize: '0.85rem' }}>
                    {tt.description || tierMeta.defaultDescription}
                  </p>

                  {perks.length > 0 && (
                    <ul className="tier-perks-list">
                      {perks.map((perk, idx) => (
                        <li key={idx}>
                          <Check size={13} style={{ color: tier === 'vvip' ? '#FF8A7E' : tier === 'vip' ? '#d97706' : 'var(--success)', flexShrink: 0 }} />
                          <span>{perk}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>

                <div>
                  <div className="muted" style={{ fontSize: '0.78rem', marginBottom: '0.55rem' }}>
                    {soldOut
                      ? 'Épuisé'
                      : notStarted
                        ? `Disponible dès le ${formatDate(tt.sale_start_at)}`
                        : ended
                          ? 'Ventes terminées'
                          : `${tt.available} place(s) disponible(s)`}
                    {!notStarted && !ended && tt.sale_end_at && (
                      <div>Jusqu’au {formatDate(tt.sale_end_at)}</div>
                    )}
                  </div>

                  <div className="between">
                    <span className="muted" style={{ fontSize: '0.82rem' }}>Quantité</span>
                    <div className="tier-qty-stepper">
                      <button
                        type="button"
                        className="tier-qty-btn"
                        aria-label={`Retirer ${tt.name}`}
                        disabled={unavailable || qty <= 0}
                        onClick={() => setQuantities({ ...quantities, [tt.id]: Math.max(0, qty - 1) })}
                      >
                        −
                      </button>
                      <input
                        type="number"
                        min={0}
                        max={maxAllowed}
                        disabled={unavailable}
                        className="input"
                        style={{ width: 58, textAlign: 'center', padding: '0.35rem 0.25rem' }}
                        aria-label={`Quantité ${tt.name}`}
                        value={qty}
                        onChange={(e) =>
                          setQuantities({
                            ...quantities,
                            [tt.id]: Math.min(maxAllowed, Math.max(0, Number(e.target.value))),
                          })
                        }
                      />
                      <button
                        type="button"
                        className="tier-qty-btn"
                        aria-label={`Ajouter ${tt.name}`}
                        disabled={unavailable || qty >= maxAllowed}
                        onClick={() => setQuantities({ ...quantities, [tt.id]: Math.min(maxAllowed, qty + 1) })}
                      >
                        +
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>

        <div style={{ padding: '0.95rem', borderRadius: 12, background: 'var(--bg)', border: '1px solid var(--border)', marginBottom: '1rem' }}>
          <h3 style={{ margin: '0 0 0.75rem', fontSize: '0.98rem' }}>
            Informations de l’acheteur (payeur)
          </h3>
          <div className="grid grid-2">
            <div className="field" style={{ marginBottom: '0.5rem' }}>
              <label className="label">Votre nom complet *</label>
              <input className="input" required value={buyerName} onChange={(e) => setBuyerName(e.target.value)} />
            </div>
            <div className="field" style={{ marginBottom: '0.5rem' }}>
              <label className="label">Votre e-mail * {!user && '(mode invité sans compte)'}</label>
              <input type="email" className="input" required value={buyerEmail} onChange={(e) => setBuyerEmail(e.target.value)} />
            </div>
            <div className="field" style={{ marginBottom: 0 }}>
              <label className="label">Votre téléphone</label>
              <PhoneInput value={buyerPhone} onChange={setBuyerPhone} />
            </div>
            <div className="field" style={{ marginBottom: 0 }}>
              <label className="label"><Tag size={14} style={{ color: 'var(--coral)', verticalAlign: '-2px' }} /> Code promo (optionnel)</label>
              <input
                className="input"
                placeholder="Ex: EVT20"
                value={promoCode}
                onChange={(e) => setPromoCode(e.target.value.toUpperCase())}
              />
            </div>
          </div>
        </div>

        {event.custom_fields && event.custom_fields.length > 0 && (
          <div style={{ marginTop: '0.5rem', marginBottom: '1rem' }}>
            <h3 style={{ fontSize: '1rem' }}>Informations complémentaires</h3>
            <div className="grid grid-2">
              {event.custom_fields.map((cf) => (
                <div key={cf.id} className="field">
                  <label className="label">{cf.label} {cf.required ? '*' : ''}</label>
                  <input
                    className="input"
                    required={Boolean(cf.required)}
                    value={customAnswers[cf.id] || ''}
                    onChange={(e) => setCustomAnswers({ ...customAnswers, [cf.id]: e.target.value })}
                  />
                </div>
              ))}
            </div>
          </div>
        )}

        {ticketHolders.length > 0 && (
          <div style={{ marginBottom: '1.1rem', padding: '1rem', background: 'var(--bg)', borderRadius: 12, border: '1px solid var(--border)' }}>
            <div className="between" style={{ marginBottom: '0.85rem' }}>
              <div>
                <h3 style={{ margin: 0, fontSize: '1rem' }}>
                  Attribution des billets ({ticketHolders.length})
                </h3>
                <span className="muted" style={{ fontSize: '0.82rem' }}>
                  Choisissez pour chaque ticket : <strong>Pour moi</strong> ou <strong>Pour quelqu’un d’autre</strong> (sans compte requis).
                </span>
              </div>
              {ticketHolders.length > 1 && (
                <div className="row responsive-stack-xs">
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => setTicketHolders((prev) => prev.map((h) => ({ ...h, mode: 'self' })))}
                  >
                    Tous pour moi
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => setTicketHolders((prev) => prev.map((h) => ({ ...h, mode: 'other' })))}
                  >
                    Tous pour des proches
                  </button>
                </div>
              )}
            </div>

            <div className="grid grid-2">
              {ticketHolders.map((holder, idx) => (
                <div key={holder.key} className="card" style={{ padding: '0.9rem', boxShadow: 'none' }}>
                  <div className="between" style={{ marginBottom: '0.6rem' }}>
                    <div className="row">
                      <strong style={{ fontSize: '0.9rem' }}>Billet #{idx + 1}</strong>
                      <span className={`tier-badge tier-badge--${holder.ticketTier}`}>
                        {holder.ticketTypeName}
                      </span>
                    </div>
                  </div>

                  <div className="row responsive-stack-xs" style={{ marginBottom: '0.75rem' }}>
                    <button
                      type="button"
                      className={`btn btn-sm ${holder.mode === 'self' ? 'btn-primary' : 'btn-secondary'}`}
                      style={{ flex: 1 }}
                      onClick={() => {
                        const copy = [...ticketHolders];
                        copy[idx] = { ...copy[idx], mode: 'self' };
                        setTicketHolders(copy);
                      }}
                    >
                      <User size={14} /> Pour moi
                    </button>
                    <button
                      type="button"
                      className={`btn btn-sm ${holder.mode === 'other' ? 'btn-primary' : 'btn-secondary'}`}
                      style={{ flex: 1 }}
                      onClick={() => {
                        const copy = [...ticketHolders];
                        copy[idx] = { ...copy[idx], mode: 'other' };
                        setTicketHolders(copy);
                      }}
                    >
                      <Gift size={14} /> Pour quelqu’un d’autre
                    </button>
                  </div>

                  {holder.mode === 'self' ? (
                    <div style={{ padding: '0.65rem 0.75rem', borderRadius: 9, background: 'var(--bg)', border: '1px solid var(--border)', fontSize: '0.84rem' }}>
                      <div><strong>Titulaire :</strong> {buyerName || 'Acheteur'}</div>
                      <div className="muted">{buyerEmail || 'Votre adresse e-mail'} {buyerPhone ? `· ${buyerPhone}` : ''}</div>
                    </div>
                  ) : (
                    <div className="grid" style={{ gap: '0.55rem' }}>
                      <div>
                        <label className="label">Nom et prénom du bénéficiaire *</label>
                        <input
                          className="input"
                          required
                          placeholder="Ex. Amadou Diallo"
                          value={holder.name}
                          onChange={(e) => {
                            const copy = [...ticketHolders];
                            copy[idx] = { ...copy[idx], name: e.target.value };
                            setTicketHolders(copy);
                          }}
                        />
                      </div>
                      <div>
                        <label className="label">Numéro de téléphone du bénéficiaire *</label>
                        <PhoneInput
                          value={holder.phone}
                          onChange={(val) => {
                            const copy = [...ticketHolders];
                            copy[idx] = { ...copy[idx], phone: val };
                            setTicketHolders(copy);
                          }}
                        />
                      </div>
                      <div>
                        <label className="label">Adresse e-mail (facultative)</label>
                        <input
                          type="email"
                          className="input"
                          placeholder="amadou@exemple.com (optionnel)"
                          value={holder.email}
                          onChange={(e) => {
                            const copy = [...ticketHolders];
                            copy[idx] = { ...copy[idx], email: e.target.value };
                            setTicketHolders(copy);
                          }}
                        />
                      </div>
                      <div>
                        <label className="label">Envoi du billet</label>
                        <select
                          className="select"
                          value={holder.deliveryChannel}
                          onChange={(e) => {
                            const copy = [...ticketHolders];
                            copy[idx] = { ...copy[idx], deliveryChannel: e.target.value };
                            setTicketHolders(copy);
                          }}
                        >
                          <option value="whatsapp">WhatsApp</option>
                          <option value="sms">SMS</option>
                          <option value="email">E-mail</option>
                        </select>
                      </div>
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}

        <div className="between responsive-stack-xs" style={{ paddingTop: '0.75rem', borderTop: '1px solid var(--border)' }}>
          <div>
            <div className="muted">Total estimé ({totalSelected} billet(s))</div>
            <strong style={{ fontSize: '1.25rem' }}>{formatMoney(estimatedSubtotal)}</strong>
          </div>
          {event.remaining_capacity <= 0 ? (
            <button type="button" className="btn btn-secondary" onClick={handleJoinWaitlist}>
              Rejoindre la liste d’attente
            </button>
          ) : (
            <button type="submit" className="btn btn-coral" disabled={submitting}>
              <CheckCircle size={17} />
              {submitting ? 'Réservation...' : 'Réserver & Continuer'}
            </button>
          )}
        </div>
        <p className="muted" style={{ marginBottom: 0, marginTop: '0.65rem', fontSize: '0.82rem' }}>
          Politique d’annulation : {event.refund_policy}
        </p>
      </form>

      <PosterModal
        src={activePoster?.src}
        title={activePoster?.title}
        onClose={() => setActivePoster(null)}
      />
    </div>
  );
}
