import { generateId } from '../utils/crypto.js';
import { sendRealEmail, sendRealSms, sendRealWhatsapp } from './deliveryService.js';

export async function sendNotification(
  db,
  { eventId = null, userId = null, recipientEmail, channel = 'email', type, subject, body, dispatchExternal = true }
) {
  const id = generateId('ntf');
  await db.execute(
    `
      INSERT INTO notifications (id, event_id, user_id, recipient_email, channel, type, subject, body, status)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'sent')
    `,
    [id, eventId, userId, recipientEmail, channel, type, subject, body]
  );

  // Évite d'appeler un fournisseur externe depuis l'intérieur d'une transaction SQL non encore validée
  if (dispatchExternal && !db?._isTx && process.env.NODE_ENV !== 'test') {
    if (channel === 'email' && String(recipientEmail || '').includes('@')) {
      void sendRealEmail({ to: recipientEmail, subject, text: body }).catch(() => {});
    } else if (channel === 'sms' && recipientEmail) {
      void sendRealSms({ to: recipientEmail, message: body }).catch(() => {});
    } else if (channel === 'whatsapp' && recipientEmail) {
      void sendRealWhatsapp({ to: recipientEmail, message: body }).catch(() => {});
    }
  }

  return id;
}

export async function notifyWaitlistIfAvailable(db, eventId, ticketTypeId = null) {
  const event = await db.queryOne(
    'SELECT id, title, max_capacity, status FROM events WHERE id = $1',
    [eventId]
  );
  if (!event || event.status !== 'published') return 0;

  const totals = await db.queryOne(
    `
      SELECT COALESCE(SUM(quantity_sold + quantity_reserved), 0)::int AS used
      FROM ticket_types WHERE event_id = $1
    `,
    [eventId]
  );

  const remainingEvent = event.max_capacity - (totals?.used || 0);
  if (remainingEvent <= 0) return 0;

  let query = `
    SELECT w.* FROM waitlist w
    WHERE w.event_id = $1 AND w.status = 'waiting'
  `;
  const params = [eventId];
  if (ticketTypeId) {
    query += ' AND (w.ticket_type_id = $2 OR w.ticket_type_id IS NULL)';
    params.push(ticketTypeId);
  }
  query += ' ORDER BY w.created_at ASC LIMIT 5';

  const entries = await db.queryAll(query, params);
  let notifiedCount = 0;

  for (const entry of entries) {
    if (entry.ticket_type_id) {
      const tt = await db.queryOne(
        'SELECT quantity_total, quantity_sold, quantity_reserved FROM ticket_types WHERE id = $1',
        [entry.ticket_type_id]
      );
      if (!tt || tt.quantity_total - tt.quantity_sold - tt.quantity_reserved < entry.quantity) {
        continue;
      }
    }
    await db.execute(
      "UPDATE waitlist SET status = 'notified', notified_at = NOW() WHERE id = $1",
      [entry.id]
    );

    await sendNotification(db, {
      eventId,
      recipientEmail: entry.email,
      type: 'waitlist_available',
      subject: `Place disponible : ${event.title}`,
      body: `Bonne nouvelle ${entry.name} ! Une place vient de se libérer pour "${event.title}". Vous pouvez finaliser votre inscription dès maintenant.`,
    });
    notifiedCount += 1;
  }

  return notifiedCount;
}
