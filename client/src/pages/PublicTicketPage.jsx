import React, { useEffect, useState } from 'react';
import { useParams, Link } from 'react-router-dom';
import { Calendar, Clock, MapPin, ShieldCheck, Gift, User, Download, ArrowLeft } from 'lucide-react';
import { apiRequest, formatDate } from '../api/client.js';
import TicketCard from '../components/TicketCard.jsx';
import PosterModal, { ClickablePoster } from '../components/PosterModal.jsx';

export default function PublicTicketPage() {
  const { shareToken } = useParams();
  const [ticket, setTicket] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [activePoster, setActivePoster] = useState(null);

  useEffect(() => {
    setLoading(true);
    setError('');
    apiRequest(`/api/tickets/share/${encodeURIComponent(shareToken)}`)
      .then((data) => setTicket(data.ticket))
      .catch((err) => setError(err.message))
      .finally(() => setLoading(false));
  }, [shareToken]);

  if (loading) {
    return <p className="muted">Chargement de votre billet sécurisé...</p>;
  }

  if (error || !ticket) {
    return (
      <div className="card" style={{ maxWidth: 560, margin: '2rem auto', textAlign: 'center' }}>
        <h1 style={{ marginTop: 0 }}>Billet introuvable</h1>
        <div className="alert alert-error">{error || 'Ce lien de billet est invalide ou expiré.'}</div>
        <Link to="/" className="btn btn-primary btn-sm">
          <ArrowLeft size={15} /> Retour à l’accueil
        </Link>
      </div>
    );
  }

  const pdfUrl = `/api/tickets/share/${encodeURIComponent(shareToken)}/pdf`;

  return (
    <div className="grid" style={{ maxWidth: 820, margin: '0 auto', gap: '1.25rem' }}>
      <div className="card" style={{ padding: '1rem 1.25rem' }}>
        <div className="between responsive-stack-xs">
          <div className="row">
            {ticket.is_gift ? (
              <span className="badge badge-info">
                <Gift size={13} /> Offert par {ticket.buyer_name}
              </span>
            ) : (
              <span className="badge badge-info">
                <User size={13} /> Billet nominatif
              </span>
            )}
            <span className="badge badge-success">
              <ShieldCheck size={13} /> Accès sécurisé sans compte (lecture seule)
            </span>
          </div>
          {['valid', 'used'].includes(ticket.status) && (
            <a href={pdfUrl} className="btn btn-primary btn-sm">
              <Download size={14} /> Télécharger PDF
            </a>
          )}
        </div>
      </div>

      <TicketCard
        ticket={ticket}
        pdfUrl={pdfUrl}
        showActions={true}
        showShareTools={false}
        canTransfer={false}
      />

      <div className="card" style={{ padding: 0, overflow: 'hidden' }}>
        {ticket.banner_url && (
          <ClickablePoster
            src={ticket.banner_url}
            alt={ticket.event_title}
            className="public-ticket-banner"
            onOpen={setActivePoster}
          />
        )}
        <div style={{ padding: '1.25rem' }}>
          <div className="row" style={{ marginBottom: '0.5rem' }}>
            <span className="badge badge-info">{ticket.event_category}</span>
            <span className="badge badge-neutral">Organisé par {ticket.organizer_name}</span>
          </div>
          <h2 style={{ margin: '0 0 0.5rem' }}>Informations sur l’événement</h2>
          {ticket.event_description && (
            <p style={{ marginTop: 0, color: 'var(--text-muted)' }}>{ticket.event_description}</p>
          )}
          <div className="grid grid-3 muted" style={{ fontSize: '0.88rem' }}>
            <div className="meta-item"><Calendar size={15} /> <span>Début : {formatDate(ticket.event_start_at)}</span></div>
            <div className="meta-item"><Clock size={15} /> <span>Fin : {formatDate(ticket.event_end_at)}</span></div>
            <div className="meta-item">
              <MapPin size={15} /> <span>{ticket.location_name}{ticket.address ? ` (${ticket.address})` : ''}</span>
            </div>
          </div>
        </div>
      </div>

      {ticket.sessions && ticket.sessions.length > 0 && (
        <div className="card">
          <h3 style={{ marginTop: 0 }}>Programme de l’événement</h3>
          <div className="grid" style={{ gap: '0.6rem' }}>
            {ticket.sessions.map((s) => (
              <div key={s.id} style={{ padding: '0.75rem', borderRadius: 10, background: 'var(--bg)', border: '1px solid var(--border)' }}>
                <div className="between responsive-stack-xs">
                  <strong>{s.title}</strong>
                  <span className="badge badge-info">{s.room || 'Salle principale'}</span>
                </div>
                <div className="muted" style={{ fontSize: '0.84rem' }}>
                  {formatDate(s.start_at)} {s.speaker ? `— ${s.speaker}` : ''}
                </div>
              </div>
            ))}
          </div>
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
