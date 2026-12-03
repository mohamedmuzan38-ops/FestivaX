import { withTransaction } from '../db/database.js';
import { notifyWaitlistIfAvailable } from './notificationService.js';

/**
 * Libère les réservations temporaires expirées (> 10 minutes) et décrémente quantity_reserved.
 */
export function releaseExpiredReservations(db, eventId = null) {
  return withTransaction(db, () => {
    const nowIso = new Date().toISOString();
    let sql = `
      SELECT id, event_id, promo_code_id FROM orders
      WHERE status = 'reserved' AND reserved_until IS NOT NULL AND reserved_until < ?
    `;
    const params = [nowIso];
    if (eventId) {
      sql += ' AND event_id = ?';
      params.push(eventId);
    }

    const expiredOrders = db.prepare(sql).all(...params);
    if (expiredOrders.length === 0) return 0;

    const impactedEvents = new Set();

    for (const order of expiredOrders) {
      const ticketCounts = db.prepare(`
        SELECT ticket_type_id, COUNT(*) AS cnt
        FROM tickets
        WHERE order_id = ? AND status = 'reserved'
        GROUP BY ticket_type_id
      `).all(order.id);

      for (const tc of ticketCounts) {
        db.prepare(`
          UPDATE ticket_types
          SET quantity_reserved = MAX(0, quantity_reserved - ?)
          WHERE id = ?
        `).run(tc.cnt, tc.ticket_type_id);
      }

      if (order.promo_code_id) {
        db.prepare(`
          UPDATE promo_codes
          SET used_count = MAX(0, used_count - 1)
          WHERE id = ?
        `).run(order.promo_code_id);
      }

      db.prepare(`
        UPDATE tickets SET status = 'cancelled' WHERE order_id = ? AND status = 'reserved'
      `).run(order.id);

      db.prepare(`
        UPDATE orders SET status = 'expired', updated_at = datetime('now') WHERE id = ?
      `).run(order.id);

      impactedEvents.add(order.event_id);
    }

    for (const evId of impactedEvents) {
      notifyWaitlistIfAvailable(db, evId);
    }

    return expiredOrders.length;
  });
}
