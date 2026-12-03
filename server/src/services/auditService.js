import { generateId } from '../utils/crypto.js';

export function logAudit(db, { actorId = null, actorEmail = null, action, targetType = null, targetId = null, details = {}, ipAddress = '' }) {
  db.prepare(`
    INSERT INTO audit_logs (id, actor_id, actor_email, action, target_type, target_id, details_json, ip_address)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    generateId('aud'),
    actorId,
    actorEmail,
    action,
    targetType,
    targetId,
    JSON.stringify(details),
    ipAddress
  );
}
