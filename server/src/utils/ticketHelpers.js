export function compactPhone(phone) {
  return String(phone || '').replace(/[\s-]+/g, '').trim();
}

export const ATTENDEE_IS_REGISTERED_SQL = `
  (
    COALESCE(t.attendee_user_id, '') <> ''
    OR EXISTS (
      SELECT 1 FROM users u_reg
      WHERE u_reg.status = 'active'
        AND (
          (COALESCE(t.attendee_email, '') <> '' AND LOWER(u_reg.email) = LOWER(t.attendee_email))
          OR (
            COALESCE(t.attendee_phone, '') <> ''
            AND REPLACE(REPLACE(COALESCE(u_reg.phone, ''), ' ', ''), '-', '') = REPLACE(REPLACE(t.attendee_phone, ' ', ''), '-', '')
          )
        )
    )
  ) AS attendee_is_registered
`;

export function parseTicketRow(row) {
  if (!row) return row;
  let perks = [];
  try {
    perks = JSON.parse(row.ticket_perks_json || '[]');
  } catch {
    perks = [];
  }
  const isActive = ['valid', 'used'].includes(row.status);
  return {
    ...row,
    qr_token: isActive ? row.qr_token : null,
    ticket_tier: row.ticket_tier || 'standard',
    ticket_perks: Array.isArray(perks) ? perks : [],
    attendee_user_id: row.attendee_user_id || null,
    attributed_at: row.attributed_at || null,
    attendee_is_registered: Boolean(row.attendee_is_registered),
  };
}

export async function findRegisteredUserForAttendee(db, { email = '', phone = '' } = {}) {
  const normalizedEmail = String(email || '').trim().toLowerCase();
  const phoneCompact = compactPhone(phone);

  if (normalizedEmail) {
    const byEmail = await db.queryOne(
      "SELECT id, name, email, phone FROM users WHERE LOWER(email) = $1 AND status = 'active'",
      [normalizedEmail]
    );
    if (byEmail) return byEmail;
  }

  if (phoneCompact) {
    const byPhone = await db.queryOne(
      `
        SELECT id, name, email, phone
        FROM users
        WHERE status = 'active'
          AND COALESCE(phone, '') <> ''
          AND REPLACE(REPLACE(phone, ' ', ''), '-', '') = $1
      `,
      [phoneCompact]
    );
    if (byPhone) return byPhone;
  }

  return null;
}

export function isTicketBeneficiary(ticket, user) {
  if (!ticket || !user) return false;
  if (ticket.attendee_user_id) {
    return ticket.attendee_user_id === user.id;
  }
  const userEmail = String(user.email || '').trim().toLowerCase();
  const ticketEmail = String(ticket.attendee_email || '').trim().toLowerCase();
  if (userEmail && ticketEmail && userEmail === ticketEmail) {
    return true;
  }
  const userPhone = compactPhone(user.phone);
  const ticketPhone = compactPhone(ticket.attendee_phone);
  return Boolean(userPhone && ticketPhone && userPhone === ticketPhone);
}
