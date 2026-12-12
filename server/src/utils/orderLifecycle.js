import { generateQrToken } from './crypto.js';
import { findRegisteredUserForAttendee } from './ticketHelpers.js';
import { notifyWaitlistIfAvailable, sendNotification } from '../services/notificationService.js';
import { logAudit } from '../services/auditService.js';

export async function resolveBeneficiaryForTicket(db, ticket, order) {
  if (
    !ticket.is_gift &&
    order.user_id &&
    (!ticket.attendee_email ||
      ticket.attendee_email.toLowerCase() === String(order.buyer_email || '').toLowerCase())
  ) {
    const owner = await db.queryOne(
      "SELECT id, name, email, phone FROM users WHERE id = $1 AND status = 'active'",
      [order.user_id]
    );
    if (owner) return owner;
  }
  return findRegisteredUserForAttendee(db, {
    email: ticket.attendee_email,
    phone: ticket.attendee_phone,
  });
}

/**
 * Passe les billets en statut valid (Approuvé), bascule les places de reserved -> sold,
 * génère/vérifie un QR code unique, attribue chaque billet à son bénéficiaire
 * et envoie les notifications + trace d'audit.
 */
export async function confirmOrderTicketsAndAttribute(
  tx,
  order,
  event,
  { actorId = null, actorEmail = '', releaseReservedStock = true } = {}
) {
  const tickets = await tx.queryAll('SELECT * FROM tickets WHERE order_id = $1', [order.id]);
  const attributions = [];
  let ownCount = 0;

  for (const t of tickets) {
    if (releaseReservedStock && ['reserved', 'pending'].includes(t.status)) {
      await tx.execute(
        `
          UPDATE ticket_types
          SET quantity_reserved = GREATEST(0, quantity_reserved - 1),
              quantity_sold = quantity_sold + 1
          WHERE id = $1
        `,
        [t.ticket_type_id]
      );
    }

    const beneficiaryUser = await resolveBeneficiaryForTicket(tx, t, order);
    const beneficiaryUserId = beneficiaryUser?.id || null;
    const qrToken = t.qr_token || generateQrToken(t.id, order.event_id);

    await tx.execute(
      `
        UPDATE tickets
        SET status = 'valid',
            qr_token = $1,
            attendee_user_id = $2,
            attributed_at = COALESCE(attributed_at, NOW())
        WHERE id = $3
      `,
      [qrToken, beneficiaryUserId, t.id]
    );

    const isRecipientOther = Boolean(
      t.is_gift ||
        (beneficiaryUserId && order.user_id && beneficiaryUserId !== order.user_id) ||
        (t.attendee_email &&
          order.buyer_email &&
          t.attendee_email.toLowerCase() !== order.buyer_email.toLowerCase())
    );

    if (!isRecipientOther) {
      ownCount += 1;
    } else {
      const channel = ['sms', 'whatsapp', 'email'].includes(t.delivery_channel) ? t.delivery_channel : 'email';
      const recipient = t.attendee_email || beneficiaryUser?.email || t.attendee_phone || order.buyer_email;
      await sendNotification(tx, {
        eventId: event.id,
        userId: beneficiaryUserId,
        recipientEmail: recipient,
        channel,
        type: 'ticket_gifted',
        subject: `${order.buyer_name} vous a attribué un billet pour ${event.title}`,
        body: beneficiaryUserId
          ? `Bonjour ${t.attendee_name}, votre billet ${t.ticket_number} est approuvé et rattaché à votre compte dans « Mes billets » (ou via /ticket/${t.share_token}).`
          : `Bonjour ${t.attendee_name}, votre billet ${t.ticket_number} est approuvé ! Accédez à votre QR code et PDF via votre lien sécurisé : /ticket/${t.share_token}`,
      });
    }

    attributions.push({
      ticketId: t.id,
      ticketNumber: t.ticket_number,
      attendeeName: t.attendee_name,
      attendeeUserId: beneficiaryUserId,
      isGift: Boolean(t.is_gift),
    });
  }

  await sendNotification(tx, {
    eventId: event.id,
    userId: order.user_id,
    recipientEmail: order.buyer_email,
    type: 'ticket_issued',
    subject: `Confirmation de votre commande ${order.order_number} - ${event.title}`,
    body:
      ownCount > 0
        ? `Commande ${order.order_number} payée (${tickets.length} billet(s)). Retrouvez vos billets personnels dans « Mes billets » et le récapitulatif dans « Mes commandes ».`
        : `Commande ${order.order_number} payée (${tickets.length} billet(s) attribué(s) aux bénéficiaires). Retrouvez le récapitulatif dans « Mes commandes ».`,
  });

  await logAudit(tx, {
    actorId: actorId || order.user_id || null,
    actorEmail: actorEmail || order.buyer_email,
    action: 'TICKETS_ATTRIBUTED',
    targetType: 'order',
    targetId: order.id,
    details: { orderNumber: order.order_number, attributions },
  });

  return attributions;
}

/**
 * Libère les places réservées/vendues d'une commande qui échoue ou est annulée.
 */
export async function releaseOrderInventory(tx, order, { nextOrderStatus, nextTicketStatus }) {
  const tickets = await tx.queryAll('SELECT * FROM tickets WHERE order_id = $1', [order.id]);
  const isUnpaidPendingOrder = ['reserved', 'pending_payment', 'payment_processing'].includes(order.status);

  for (const t of tickets) {
    if (t.status === 'reserved' || (t.status === 'pending' && isUnpaidPendingOrder)) {
      await tx.execute(
        'UPDATE ticket_types SET quantity_reserved = GREATEST(0, quantity_reserved - 1) WHERE id = $1',
        [t.ticket_type_id]
      );
    } else if (['valid', 'pending', 'used'].includes(t.status)) {
      await tx.execute(
        'UPDATE ticket_types SET quantity_sold = GREATEST(0, quantity_sold - 1) WHERE id = $1',
        [t.ticket_type_id]
      );
    }
  }

  if (order.promo_code_id && isUnpaidPendingOrder) {
    await tx.execute(
      'UPDATE promo_codes SET used_count = GREATEST(0, used_count - 1) WHERE id = $1',
      [order.promo_code_id]
    );
  }

  await tx.execute('UPDATE tickets SET status = $1 WHERE order_id = $2', [nextTicketStatus, order.id]);
  await tx.execute(
    'UPDATE orders SET status = $1, reserved_until = NULL, updated_at = NOW() WHERE id = $2',
    [nextOrderStatus, order.id]
  );

  await notifyWaitlistIfAvailable(tx, order.event_id);
}
