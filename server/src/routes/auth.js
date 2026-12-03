import express from 'express';
import { getDb, withTransaction } from '../db/database.js';
import { generateId, hashPassword, signJwt, verifyPassword } from '../utils/crypto.js';
import { requireAuth, createRateLimiter } from '../middleware/auth.js';
import { logAudit } from '../services/auditService.js';
import { sendNotification } from '../services/notificationService.js';

const router = express.Router();
const authLimiter = createRateLimiter({ windowMs: 60_000, max: 30 });

router.post('/register', authLimiter, (req, res) => {
  const { name, email, phone = '', password, role = 'participant', organizationName, consentGdpr = true } = req.body || {};
  if (!name || !email || !password) {
    return res.status(400).json({ error: 'Nom, e-mail et mot de passe requis.' });
  }
  if (String(password).length < 6) {
    return res.status(400).json({ error: 'Le mot de passe doit contenir au moins 6 caractères.' });
  }
  const allowedRoles = ['participant', 'organizer'];
  const assignedRole = allowedRoles.includes(role) ? role : 'participant';

  const db = getDb();
  const normalizedEmail = String(email).trim().toLowerCase();
  const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(normalizedEmail);
  if (existing) {
    return res.status(409).json({ error: 'Un compte existe déjà avec cet e-mail.' });
  }

  const userId = generateId('usr');
  const verificationCode = String(Math.floor(100000 + Math.random() * 900000));

  withTransaction(db, () => {
    db.prepare(`
      INSERT INTO users (id, name, email, phone, password_hash, role, status, email_verified, verification_code, consent_gdpr)
      VALUES (?, ?, ?, ?, ?, ?, 'active', 1, ?, ?)
    `).run(userId, String(name).trim(), normalizedEmail, String(phone).trim(), hashPassword(password), assignedRole, verificationCode, consentGdpr ? 1 : 0);

    if (assignedRole === 'organizer') {
      db.prepare(`
        INSERT INTO organizations (id, name, owner_id)
        VALUES (?, ?, ?)
      `).run(generateId('org'), (organizationName || `Organisation de ${name}`).trim(), userId);
    }

    sendNotification(db, {
      userId,
      recipientEmail: normalizedEmail,
      type: 'account_verification',
      subject: 'Bienvenue sur FestivaX - Vérification de votre compte',
      body: `Bonjour ${name}, votre code de vérification est : ${verificationCode}.`,
    });

    logAudit(db, {
      actorId: userId,
      actorEmail: normalizedEmail,
      action: 'USER_REGISTERED',
      targetType: 'user',
      targetId: userId,
      details: { role: assignedRole },
      ipAddress: req.ip,
    });
  });

  const user = db.prepare('SELECT id, name, email, phone, role, status, email_verified FROM users WHERE id = ?').get(userId);
  const token = signJwt({ sub: user.id, role: user.role });
  res.status(201).json({ token, user, verificationCode });
});

router.post('/verify', (req, res) => {
  const { email, code } = req.body || {};
  if (!email || !code) {
    return res.status(400).json({ error: 'E-mail et code requis.' });
  }
  const db = getDb();
  const user = db.prepare('SELECT id, verification_code FROM users WHERE email = ?').get(String(email).trim().toLowerCase());
  if (!user || user.verification_code !== String(code).trim()) {
    return res.status(400).json({ error: 'Code de vérification invalide.' });
  }
  db.prepare('UPDATE users SET email_verified = 1, verification_code = NULL WHERE id = ?').run(user.id);
  res.json({ verified: true });
});

router.post('/login', authLimiter, (req, res) => {
  const { email, password } = req.body || {};
  if (!email || !password) {
    return res.status(400).json({ error: 'Identifiant et mot de passe requis.' });
  }
  const db = getDb();
  const identifier = String(email).trim().toLowerCase();
  const user = db
    .prepare('SELECT * FROM users WHERE LOWER(email) = ? OR phone = ?')
    .get(identifier, String(email).trim());
  if (!user || !verifyPassword(password, user.password_hash)) {
    return res.status(401).json({ error: 'Identifiants incorrects.' });
  }
  if (user.status !== 'active') {
    return res.status(403).json({ error: 'Compte suspendu. Contactez un administrateur.' });
  }

  const token = signJwt({ sub: user.id, role: user.role });
  logAudit(db, {
    actorId: user.id,
    actorEmail: user.email,
    action: 'USER_LOGIN',
    targetType: 'user',
    targetId: user.id,
    ipAddress: req.ip,
  });

  res.json({
    token,
    user: {
      id: user.id,
      name: user.name,
      email: user.email,
      phone: user.phone,
      role: user.role,
      status: user.status,
      email_verified: user.email_verified,
    },
  });
});

router.post('/forgot-password', authLimiter, (req, res) => {
  const { email } = req.body || {};
  if (!email) return res.status(400).json({ error: 'E-mail requis.' });
  const db = getDb();
  const user = db.prepare('SELECT id, name, email FROM users WHERE email = ?').get(String(email).trim().toLowerCase());
  if (user) {
    const resetToken = generateId('rst');
    const expires = new Date(Date.now() + 30 * 60_000).toISOString();
    db.prepare('UPDATE users SET reset_token = ?, reset_expires_at = ? WHERE id = ?').run(resetToken, expires, user.id);
    sendNotification(db, {
      userId: user.id,
      recipientEmail: user.email,
      type: 'password_reset',
      subject: 'Réinitialisation de votre mot de passe',
      body: `Code de réinitialisation (valide 30 min) : ${resetToken}`,
    });
    return res.json({ message: 'Si ce compte existe, un code de réinitialisation a été envoyé.', resetTokenHint: resetToken });
  }
  res.json({ message: 'Si ce compte existe, un code de réinitialisation a été envoyé.' });
});

router.post('/reset-password', authLimiter, (req, res) => {
  const { token, newPassword } = req.body || {};
  if (!token || !newPassword || String(newPassword).length < 6) {
    return res.status(400).json({ error: 'Jeton valide et nouveau mot de passe (6+ caractères) requis.' });
  }
  const db = getDb();
  const user = db.prepare('SELECT id, email, reset_expires_at FROM users WHERE reset_token = ?').get(String(token).trim());
  if (!user || !user.reset_expires_at || user.reset_expires_at < new Date().toISOString()) {
    return res.status(400).json({ error: 'Jeton de réinitialisation invalide ou expiré.' });
  }
  db.prepare('UPDATE users SET password_hash = ?, reset_token = NULL, reset_expires_at = NULL WHERE id = ?')
    .run(hashPassword(newPassword), user.id);
  logAudit(db, {
    actorId: user.id,
    actorEmail: user.email,
    action: 'PASSWORD_RESET',
    targetType: 'user',
    targetId: user.id,
    ipAddress: req.ip,
  });
  res.json({ message: 'Mot de passe mis à jour avec succès.' });
});

router.get('/me', requireAuth, (req, res) => {
  res.json({ user: req.user });
});

router.patch('/me', requireAuth, (req, res) => {
  const { name, phone } = req.body || {};
  const db = getDb();
  db.prepare('UPDATE users SET name = COALESCE(?, name), phone = COALESCE(?, phone) WHERE id = ?')
    .run(name ? String(name).trim() : null, phone !== undefined ? String(phone).trim() : null, req.user.id);
  const updated = db.prepare('SELECT id, name, email, phone, role, status, email_verified FROM users WHERE id = ?').get(req.user.id);
  res.json({ user: updated });
});

router.get('/gdpr-export', requireAuth, (req, res) => {
  const db = getDb();
  const user = db.prepare('SELECT id, name, email, phone, role, status, created_at FROM users WHERE id = ?').get(req.user.id);
  const orders = db.prepare('SELECT * FROM orders WHERE user_id = ?').all(req.user.id);
  const tickets = db.prepare(`
    SELECT t.* FROM tickets t
    JOIN orders o ON o.id = t.order_id
    WHERE o.user_id = ? OR t.attendee_email = ?
  `).all(req.user.id, req.user.email);
  res.json({ exportedAt: new Date().toISOString(), user, orders, tickets });
});

router.delete('/gdpr-delete', requireAuth, (req, res) => {
  const db = getDb();
  const anonEmail = `deleted_${req.user.id}@anonymized.local`;
  withTransaction(db, () => {
    db.prepare(`
      UPDATE users SET name = 'Compte Supprimé', email = ?, phone = '', status = 'suspended' WHERE id = ?
    `).run(anonEmail, req.user.id);
    logAudit(db, {
      actorId: req.user.id,
      actorEmail: req.user.email,
      action: 'GDPR_ACCOUNT_DELETED',
      targetType: 'user',
      targetId: req.user.id,
      ipAddress: req.ip,
    });
  });
  res.json({ deleted: true });
});

export default router;
