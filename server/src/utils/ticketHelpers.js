export const ATTENDEE_IS_REGISTERED_SQL = `
  EXISTS (
    SELECT 1 FROM users u_reg
    WHERE u_reg.status = 'active'
      AND (
        (COALESCE(t.attendee_email, '') <> '' AND LOWER(u_reg.email) = LOWER(t.attendee_email))
        OR (
          COALESCE(t.attendee_phone, '') <> ''
          AND REPLACE(REPLACE(COALESCE(u_reg.phone, ''), ' ', ''), '-', '') = REPLACE(REPLACE(t.attendee_phone, ' ', ''), '-', '')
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
  return {
    ...row,
    ticket_tier: row.ticket_tier || 'standard',
    ticket_perks: Array.isArray(perks) ? perks : [],
    attendee_is_registered: Boolean(row.attendee_is_registered),
  };
}
