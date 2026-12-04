import { withTransaction } from '../db/database.js';
import { notifyWaitlistIfAvailable } from './notificationService.js';

/**
 * Libère les réservations temporaires expirées (> 10 minutes) et décrémente quantity_reserved.
 */
export async function releaseExpiredReservations(db, eventId = null) {
  return withTransaction(db, async (tx) => {
    const nowIso = new Date().toISOString();
    let sql = `
      SELECT id, event_id, promo_code_id FROM orders
      WHERE status = 'reserved' AND reserved_until IS NOT NULL AND reserved_until < $1
    `;
    const params = [nowIso];
    if (eventId) {
      sql += ' AND event_id = $2';
      params.push(eventId);
    }

    const expiredOrders = await tx.queryAll(sql, params);
    if (expiredOrders.length === 0) return 0;

    const impactedEvents = new Set();

    for (const order of expiredOrders) {
      const ticketCounts = await tx.queryAll(
        `
          SELECT ticket_type_id, COUNT(*)::int AS cnt
          FROM tickets
          WHERE order_id = $1 AND status = 'reserved'
          GROUP BY ticket_type_id
        `,
        [order.id]
      );

      for (const tc of ticketCounts) {
        await tx.execute(
          `
            UPDATE ticket_types
            SET quantity_reserved = GREATEST(0, quantity_reserved - $1)
            WHERE id = $2
          `,
          [tc.cnt, tc.ticket_type_id]
        );
      }

      if (order.promo_code_id) {
        await tx.execute(
          `
            UPDATE promo_codes
            SET used_count = GREATEST(0, used_count - 1)
            WHERE id = $1
          `,
          [order.promo_code_id]
        );
      }

      await tx.execute(
        "UPDATE tickets SET status = 'cancelled' WHERE order_id = $1 AND status = 'reserved'",
        [order.id]
      );

      await tx.execute(
        "UPDATE orders SET status = 'expired', updated_at = NOW() WHERE id = $1",
        [order.id]
      );

      impactedEvents.add(order.event_id);
    }

    for (const evId of impactedEvents) {
      await notifyWaitlistIfAvailable(tx, evId);
    }

    return expiredOrders.length;
  });
}
