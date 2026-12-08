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
  QrCode,
} from 'lucide-react';
import QRCode from 'qrcode';
import { formatDate, getToken } from '../api/client.js';
import QRDisplay from './QRDisplay.jsx';
import StatusBadge from './StatusBadge.jsx';
import { TICKET_TIERS, resolveTicketTier } from '../utils/ticketTiers.js';
import { buildTicketShareLinks } from '../utils/shareLinks.js';

export default function TicketCard({
  ticket,
  eventTitle,
  eventStartAt,
  locationName,
  pdfUrl,
  showActions = true,
  showShareTools = true,
  canTransfer = false,
  currentUser = null,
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

  const { shareUrl, whatsappHref, smsHref } = buildTicketShareLinks(
    { ...ticket, event_title: title },
    title
  );

  const currentEmail = String(currentUser?.email || '').trim().toLowerCase();
  const currentPhoneCompact = String(currentUser?.phone || '').replace(/[\s-]+/g, '');
  const attendeeEmail = String(ticket.attendee_email || '').trim().toLowerCase();
  const attendeePhoneCompact = String(ticket.attendee_phone || '').replace(/[\s-]+/g, '');
  const isViewerAttendee = Boolean(
    currentUser &&
      ((currentEmail && attendeeEmail && currentEmail === attendeeEmail) ||
        (currentPhoneCompact && attendeePhoneCompact && currentPhoneCompact === attendeePhoneCompact))
  );
  const offeredByOther = Boolean(
    ticket.buyer_name &&
      (ticket.is_gift ||
        (currentEmail &&
          ticket.buyer_email &&
          ticket.buyer_email.toLowerCase() !== currentEmail))
  );
  const showBeneficiaryBox =
    showShareTools &&
    Boolean(ticket.is_gift) &&
    ticket.status === 'valid' &&
    !isViewerAttendee;

  const TierIcon = tier === 'vvip' ? Crown : tier === 'vip' ? Star : Ticket;

  async function handleDownloadPdf(e) {
    const token = getToken();
    if (!token || pdfUrl) return;
    e.preventDefault();
    try {
      const res = await fetch(resolvedPdfUrl, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) throw new Error('Téléchargement impossible');
      const blob = await res.blob();
      const blobUrl = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = blobUrl;
      link.download = `ticket-${ticket.ticket_number || 'billet'}.pdf`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(blobUrl);
    } catch {
      window.open(resolvedPdfUrl, '_blank', 'noreferrer');
    }
  }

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

  async function handleDownloadQrPng() {
    if (!ticket.qr_token) return;
    try {
      const url = await QRCode.toDataURL(ticket.qr_token, {
        width: 512,
        margin: 2,
        errorCorrectionLevel: 'M',
      });
      const link = document.createElement('a');
      link.href = url;
      link.download = `qr-${ticket.ticket_number || 'billet'}.png`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
    } catch {
      // Fallback silencieux si le navigateur bloque le téléchargement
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
            {offeredByOther && (
              <span className="badge" style={{ background: 'rgba(255,255,255,0.2)', color: '#fff' }}>
                <Gift size={12} /> Offert par {ticket.buyer_name}
              </span>
            )}
            <StatusBadge status={ticket.status} />
          </div>
        </div>
        <h3 className="ticket-tier-title">{title}</h3>
        {(startAt || location) && (
          <div className="ticket-tier-meta">
            {startAt && (
              <span className="meta-item" style={{ gap: '0.35rem' }}>
                <Calendar size={13} /> <span>{formatDate(startAt)}</span>
              </span>
            )}
            {location && (
              <span className="meta-item" style={{ gap: '0.35rem' }}>
                <MapPin size={13} /> <span>{location}</span>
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

      {/* Secure Share Bar for Gift Beneficiaries Only */}
      {showBeneficiaryBox && !ticket.attendee_is_registered && ticket.share_token && (
        <div className="ticket-tier-share">
          <div className="between" style={{ marginBottom: '0.45rem' }}>
            <span style={{ fontSize: '0.77rem', fontWeight: 600 }}>
              Lien sécurisé du bénéficiaire (sans compte)
            </span>
            <a
              href={`/ticket/${ticket.share_token}`}
              target="_blank"
              rel="noreferrer"
              style={{ fontSize: '0.76rem', fontWeight: 600, color: tier === 'vvip' ? '#FF8A7E' : 'var(--coral-dark)', display: 'inline-flex', alignItems: 'center', gap: 3 }}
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

      {showBeneficiaryBox && ticket.attendee_is_registered && (
        <div className="ticket-tier-share">
          <span style={{ fontSize: '0.8rem', fontWeight: 600 }}>
            Bénéficiaire inscrit(e) sur Guinévent — le billet est disponible directement dans son espace « Mes billets ».
          </span>
        </div>
      )}

      {/* Perforated Divider */}
      <div className="ticket-tier-perf" />

      {/* Footer Actions */}
      {showActions && (
        <div className="ticket-tier-foot">
          <div className="row">
            {['valid', 'used'].includes(ticket.status) && ticket.qr_token && (
              <a href={resolvedPdfUrl} onClick={handleDownloadPdf} className="btn btn-primary btn-sm">
                <Download size={14} /> Télécharger PDF
              </a>
            )}
            {['valid', 'used'].includes(ticket.status) && ticket.qr_token && (
              <button type="button" className="btn btn-secondary btn-sm" onClick={handleDownloadQrPng}>
                <QrCode size={14} /> QR PNG
              </button>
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
