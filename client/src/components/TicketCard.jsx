import React, { useState } from 'react';
import {
  Download,
  Send,
  ArrowRightLeft,
  Calendar,
  MapPin,
  Crown,
  Star,
  Ticket,
  Check,
  Gift,
  Copy,
  MessageCircle,
  Smartphone,
  ExternalLink,
} from 'lucide-react';
import { formatDate } from '../api/client.js';
import QRDisplay from './QRDisplay.jsx';
import StatusBadge from './StatusBadge.jsx';
import { TICKET_TIERS, resolveTicketTier } from '../utils/ticketTiers.js';

export default function TicketCard({
  ticket,
  eventTitle,
  eventStartAt,
  locationName,
  pdfUrl,
  showActions = true,
  showShareTools = true,
  canTransfer = false,
  onResend,
  onTransfer,
}) {
  const [copied, setCopied] = useState(false);

  const tier = resolveTicketTier(ticket.ticket_tier, ticket.ticket_type_name);
  const tierMeta = TICKET_TIERS[tier] || TICKET_TIERS.standard;
  const perks = Array.isArray(ticket.ticket_perks) ? ticket.ticket_perks : [];

  const title = ticket.event_title || eventTitle || 'Événement';
  const startAt = ticket.event_start_at || eventStartAt;
  const location = ticket.location_name || locationName || '';
  const resolvedPdfUrl = pdfUrl || `/api/tickets/${ticket.id}/pdf`;

  const shareUrl = ticket.share_token ? `${window.location.origin}/ticket/${ticket.share_token}` : '';
  const shareText = `Bonjour ${ticket.attendee_name}, voici votre billet (${ticket.ticket_type_name}) pour "${title}" : ${shareUrl}`;
  const phoneDigits = String(ticket.attendee_phone || '').replace(/[^\d]/g, '');
  const whatsappHref = phoneDigits
    ? `https://wa.me/${phoneDigits}?text=${encodeURIComponent(shareText)}`
    : `https://wa.me/?text=${encodeURIComponent(shareText)}`;
  const smsHref = ticket.attendee_phone
    ? `sms:${ticket.attendee_phone}?body=${encodeURIComponent(shareText)}`
    : `sms:?body=${encodeURIComponent(shareText)}`;

  const TierIcon = tier === 'vvip' ? Crown : tier === 'vip' ? Star : Ticket;

  async function handleCopyLink() {
    if (!shareUrl) return;
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2200);
    } catch {
      window.prompt('Copiez ce lien sécurisé :', shareUrl);
    }
  }

  return (
    <article className={`ticket-tier-card ticket-tier-card--${tier}`}>
      {/* Header */}
      <div className="ticket-tier-head">
        <div className="between" style={{ gap: '0.5rem', marginBottom: '0.45rem' }}>
          <span className={`ticket-tier-pill ticket-tier-pill--${tier}`}>
            <TierIcon size={13} />
            {tierMeta.label} · {ticket.ticket_type_name}
          </span>
          <div className="row" style={{ gap: '0.35rem' }}>
            {Boolean(ticket.is_gift) && (
              <span className="badge" style={{ background: 'rgba(255,255,255,0.2)', color: '#fff' }}>
                <Gift size={12} /> Bénéficiaire
              </span>
            )}
            <StatusBadge status={ticket.status} />
          </div>
        </div>
        <h3 className="ticket-tier-title">{title}</h3>
        {(startAt || location) && (
          <div className="ticket-tier-meta">
            {startAt && (
              <span className="row" style={{ gap: '0.35rem' }}>
                <Calendar size={13} /> {formatDate(startAt)}
              </span>
            )}
            {location && (
              <span className="row" style={{ gap: '0.35rem' }}>
                <MapPin size={13} /> {location}
              </span>
            )}
          </div>
        )}
      </div>

      {/* Body: Attendee + Perks + QR */}
      <div className="ticket-tier-body">
        <div className="ticket-tier-info">
          <div>
            <div className="ticket-tier-caption">
              {ticket.is_gift ? 'Bénéficiaire du billet' : 'Titulaire du billet'}
            </div>
            <div className="ticket-tier-name">{ticket.attendee_name}</div>
            {ticket.attendee_phone && (
              <div className="ticket-tier-email">{ticket.attendee_phone}</div>
            )}
            {ticket.attendee_email && (
              <div className="ticket-tier-email">{ticket.attendee_email}</div>
            )}
          </div>

          <div className="ticket-tier-refs">
            {ticket.order_number && (
              <div>
                <span className="ticket-tier-caption">Réservation</span>
                <code>{ticket.order_number}</code>
              </div>
            )}
            <div>
              <span className="ticket-tier-caption">N° Billet</span>
              <code>{ticket.ticket_number}</code>
            </div>
          </div>

          {perks.length > 0 && (
            <ul className="ticket-tier-perks">
              {perks.slice(0, 3).map((perk, idx) => (
                <li key={idx}>
                  <Check size={12} /> {perk}
                </li>
              ))}
            </ul>
          )}
        </div>

        {['valid', 'used'].includes(ticket.status) && ticket.qr_token && (
          <div className="ticket-tier-qr-box">
            <QRDisplay value={ticket.qr_token} size={120} />
          </div>
        )}
      </div>

      {/* Secure Share Bar for Beneficiary */}
      {showShareTools && ticket.share_token && ticket.status === 'valid' && (
        <div
          style={{
            margin: '0 1.1rem 0.75rem',
            padding: '0.65rem 0.8rem',
            borderRadius: 10,
            background: tier === 'vvip' ? 'rgba(255,255,255,0.08)' : '#f8fafc',
            border: tier === 'vvip' ? '1px solid rgba(192,132,252,0.28)' : '1px solid var(--border)',
          }}
        >
          <div className="between" style={{ marginBottom: '0.45rem' }}>
            <span style={{ fontSize: '0.77rem', fontWeight: 600 }}>
              Lien sécurisé du bénéficiaire (sans compte)
            </span>
            <a
              href={`/ticket/${ticket.share_token}`}
              target="_blank"
              rel="noreferrer"
              style={{ fontSize: '0.76rem', fontWeight: 600, color: tier === 'vvip' ? '#c084fc' : 'var(--primary)', display: 'inline-flex', alignItems: 'center', gap: 3 }}
            >
              Ouvrir <ExternalLink size={11} />
            </a>
          </div>
          <div className="row" style={{ gap: '0.4rem' }}>
            <button type="button" className="btn btn-secondary btn-sm" onClick={handleCopyLink}>
              <Copy size={13} /> {copied ? 'Lien copié !' : 'Copier lien'}
            </button>
            <a href={whatsappHref} target="_blank" rel="noreferrer" className="btn btn-secondary btn-sm">
              <MessageCircle size={13} /> WhatsApp
            </a>
            <a href={smsHref} className="btn btn-secondary btn-sm">
              <Smartphone size={13} /> SMS
            </a>
          </div>
        </div>
      )}

      {/* Perforated Divider */}
      <div className="ticket-tier-perf" />

      {/* Footer Actions */}
      {showActions && (
        <div className="ticket-tier-foot">
          <div className="row">
            {['valid', 'used'].includes(ticket.status) && (
              <a href={resolvedPdfUrl} className="btn btn-primary btn-sm">
                <Download size={14} /> Télécharger PDF
              </a>
            )}
            {onResend && ticket.attendee_email && (
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => onResend(ticket.id)}>
                <Send size={14} /> Renvoyer e-mail
              </button>
            )}
          </div>
          {canTransfer && ticket.status === 'valid' && onTransfer && (
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => onTransfer(ticket.id)}>
              <ArrowRightLeft size={14} /> Transférer
            </button>
          )}
        </div>
      )}
    </article>
  );
}
