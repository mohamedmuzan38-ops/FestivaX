export function buildTicketShareLinks(ticket, fallbackEventTitle = 'Événement') {
  const shareUrl = ticket?.share_token
    ? `${window.location.origin}/ticket/${ticket.share_token}`
    : '';
  const title = ticket?.event_title || fallbackEventTitle;
  const shareText = `Bonjour ${ticket?.attendee_name || ''}, voici votre billet (${ticket?.ticket_type_name || 'Standard'}) pour "${title}" : ${shareUrl}`;
  const phoneDigits = String(ticket?.attendee_phone || '').replace(/[^\d]/g, '');
  const whatsappHref = phoneDigits
    ? `https://wa.me/${phoneDigits}?text=${encodeURIComponent(shareText)}`
    : `https://wa.me/?text=${encodeURIComponent(shareText)}`;
  const smsHref = ticket?.attendee_phone
    ? `sms:${ticket.attendee_phone}?body=${encodeURIComponent(shareText)}`
    : `sms:?body=${encodeURIComponent(shareText)}`;

  return { shareUrl, whatsappHref, smsHref };
}
