import { generateId } from '../utils/crypto.js';

export async function logAudit(
  db,
  { actorId = null, actorEmail = null, action, targetType = null, targetId = null, details = {}, ipAddress = '' }
) {
  await db.execute(
    `
      INSERT INTO audit_logs (id, actor_id, actor_email, action, target_type, target_id, details_json, ip_address)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
    `,
    [
      generateId('aud'),
      actorId,
      actorEmail,
      action,
      targetType,
      targetId,
      JSON.stringify(details),
      ipAddress,
    ]
  );
}
