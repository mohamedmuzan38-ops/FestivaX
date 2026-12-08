import express from 'express';
import { getDb, withTransaction } from '../db/database.js';
import { generateId, hashPassword, signJwt, verifyPassword } from '../utils/crypto.js';
import { requireAuth, createRateLimiter } from '../middleware/auth.js';
import { logAudit } from '../services/auditService.js';
import { sendNotification } from '../services/notificationService.js';
import { validateGuineaPhone } from '../utils/phone.js';
import { compactPhone } from '../utils/ticketHelpers.js';

const router = express.Router();
const authLimiter = createRateLimiter({ windowMs: 60_000, max: 30 });

router.post('/register', authLimiter, async (req, res) => {
  const { name, email, phone = '', password, role = 'participant', organizationName, consentGdpr = true } = req.body || {};
  if (!name || !email || !password) {
    return res.status(400).json({ error: 'Nom, e-mail et mot de passe requis.' });
  }
  const phoneCheck = validateGuineaPhone(phone, {
    required: true,
    requiredMessage: 'Un numéro de téléphone guinéen valide (9 chiffres commençant par 6) est obligatoire.',
  });
  if (!phoneCheck.valid) {
    return res.status(400).json({ error: phoneCheck.error });
  }
  if (String(password).length < 6) {
    return res.status(400).json({ error: 'Le mot de passe doit contenir au moins 6 caractères.' });
  }
  const allowedRoles = ['participant', 'organizer'];
  const assignedRole = allowedRoles.includes(role) ? role : 'participant';

  const db = getDb();
  const normalizedEmail = String(email).trim().toLowerCase();
  const existing = await db.queryOne('SELECT id FROM users WHERE email = $1', [normalizedEmail]);
  if (existing) {
    return res.status(409).json({ error: 'Un compte existe déjà avec cet e-mail.' });
  }

  const userId = generateId('usr');
  const verificationCode = String(Math.floor(100000 + Math.random() * 900000));

  await withTransaction(db, async (tx) => {
    await tx.execute(
      `
        INSERT INTO users (id, name, email, phone, password_hash, role, status, email_verified, verification_code, consent_gdpr)
        VALUES ($1, $2, $3, $4, $5, $6, 'active', 1, $7, $8)
      `,
      [
        userId,
        String(name).trim(),
        normalizedEmail,
        phoneCheck.normalized,
        hashPassword(password),
        assignedRole,
        verificationCode,
        consentGdpr ? 1 : 0,
      ]
    );

    if (assignedRole === 'organizer') {
      await tx.execute(
        'INSERT INTO organizations (id, name, owner_id) VALUES ($1, $2, $3)',
        [generateId('org'), (organizationName || `Organisation de ${name}`).trim(), userId]
      );
    }

    // Rattache d'éventuels billets déjà émis à cet e-mail ou numéro guinéen
    const registeredPhoneCompact = compactPhone(phoneCheck.normalized);
    await tx.execute(
      `
        UPDATE tickets
        SET attendee_user_id = $1,
            attributed_at = COALESCE(attributed_at, NOW())
        WHERE attendee_user_id IS NULL
          AND (
            (COALESCE(attendee_email, '') <> '' AND LOWER(attendee_email) = $2)
            OR ($3 <> '' AND COALESCE(attendee_phone, '') <> '' AND REPLACE(REPLACE(attendee_phone, ' ', ''), '-', '') = $3)
          )
      `,
      [userId, normalizedEmail, registeredPhoneCompact]
    );

    await sendNotification(tx, {
      userId,
      recipientEmail: normalizedEmail,
      type: 'account_verification',
      subject: 'Bienvenue sur FestivaX - Vérification de votre compte',
      body: `Bonjour ${name}, votre code de vérification est : ${verificationCode}.`,
    });

    await logAudit(tx, {
      actorId: userId,
      actorEmail: normalizedEmail,
      action: 'USER_REGISTERED',
      targetType: 'user',
      targetId: userId,
      details: { role: assignedRole },
      ipAddress: req.ip,
    });
  });

  const user = await db.queryOne(
    'SELECT id, name, email, phone, role, status, email_verified FROM users WHERE id = $1',
    [userId]
  );
  const token = signJwt({ sub: user.id, role: user.role });
  res.status(201).json({ token, user, verificationCode });
});

router.post('/verify', async (req, res) => {
  const { email, code } = req.body || {};
  if (!email || !code) {
    return res.status(400).json({ error: 'E-mail et code requis.' });
  }
  const db = getDb();
  const user = await db.queryOne(
    'SELECT id, verification_code FROM users WHERE email = $1',
    [String(email).trim().toLowerCase()]
  );
  if (!user || user.verification_code !== String(code).trim()) {
    return res.status(400).json({ error: 'Code de vérification invalide.' });
  }
  await db.execute(
    'UPDATE users SET email_verified = 1, verification_code = NULL WHERE id = $1',
    [user.id]
  );
  res.json({ verified: true });
});

router.post('/login', authLimiter, async (req, res) => {
  const { email, password } = req.body || {};
  if (!email || !password) {
    return res.status(400).json({ error: 'Identifiant et mot de passe requis.' });
  }
  const db = getDb();
  const rawIdentifier = String(email).trim();
  let user;
  if (rawIdentifier.includes('@')) {
    user = await db.queryOne('SELECT * FROM users WHERE LOWER(email) = $1', [
      rawIdentifier.toLowerCase(),
    ]);
  } else {
    const phoneCheck = validateGuineaPhone(rawIdentifier, { required: true });
    if (!phoneCheck.valid) {
      return res.status(400).json({ error: phoneCheck.error });
    }
    user = await db.queryOne(
      "SELECT * FROM users WHERE phone = $1 OR REPLACE(REPLACE(phone, ' ', ''), '-', '') IN ($2, $3)",
      [phoneCheck.normalized, `+224${phoneCheck.digits}`, phoneCheck.digits]
    );
  }
  if (!user || !verifyPassword(password, user.password_hash)) {
    return res.status(401).json({ error: 'Identifiants incorrects.' });
  }
  if (user.status !== 'active') {
    return res.status(403).json({ error: 'Compte suspendu. Contactez un administrateur.' });
  }

  const token = signJwt({ sub: user.id, role: user.role });
  await logAudit(db, {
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

router.post('/forgot-password', authLimiter, async (req, res) => {
  const { email } = req.body || {};
  if (!email) return res.status(400).json({ error: 'E-mail requis.' });
  const db = getDb();
  const user = await db.queryOne(
    'SELECT id, name, email FROM users WHERE email = $1',
    [String(email).trim().toLowerCase()]
  );
  if (user) {
    const resetToken = generateId('rst');
    const expires = new Date(Date.now() + 30 * 60_000).toISOString();
    await db.execute(
      'UPDATE users SET reset_token = $1, reset_expires_at = $2 WHERE id = $3',
      [resetToken, expires, user.id]
    );
    await sendNotification(db, {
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

router.post('/reset-password', authLimiter, async (req, res) => {
  const { token, newPassword } = req.body || {};
  if (!token || !newPassword || String(newPassword).length < 6) {
    return res.status(400).json({ error: 'Jeton valide et nouveau mot de passe (6+ caractères) requis.' });
  }
  const db = getDb();
  const user = await db.queryOne(
    'SELECT id, email, reset_expires_at FROM users WHERE reset_token = $1',
    [String(token).trim()]
  );
  if (!user || !user.reset_expires_at || new Date(user.reset_expires_at) < new Date()) {
    return res.status(400).json({ error: 'Jeton de réinitialisation invalide ou expiré.' });
  }
  await db.execute(
    'UPDATE users SET password_hash = $1, reset_token = NULL, reset_expires_at = NULL WHERE id = $2',
    [hashPassword(newPassword), user.id]
  );
  await logAudit(db, {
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

router.patch('/me', requireAuth, async (req, res) => {
  const { name, phone } = req.body || {};
  let normalizedPhone = null;
  if (phone !== undefined) {
    const phoneCheck = validateGuineaPhone(phone, {
      required: false,
      existingPhone: req.user.phone || '',
    });
    if (!phoneCheck.valid) {
      return res.status(400).json({ error: phoneCheck.error });
    }
    normalizedPhone = phoneCheck.normalized;
  }
  const db = getDb();
  await db.execute(
    'UPDATE users SET name = COALESCE($1, name), phone = COALESCE($2, phone) WHERE id = $3',
    [name ? String(name).trim() : null, normalizedPhone, req.user.id]
  );
  const updated = await db.queryOne(
    'SELECT id, name, email, phone, role, status, email_verified FROM users WHERE id = $1',
    [req.user.id]
  );
  res.json({ user: updated });
});

router.get('/gdpr-export', requireAuth, async (req, res) => {
  const db = getDb();
  const user = await db.queryOne(
    'SELECT id, name, email, phone, role, status, created_at FROM users WHERE id = $1',
    [req.user.id]
  );
  const orders = await db.queryAll('SELECT * FROM orders WHERE user_id = $1', [req.user.id]);
  const tickets = await db.queryAll(
    `
      SELECT t.* FROM tickets t
      JOIN orders o ON o.id = t.order_id
      WHERE o.user_id = $1 OR t.attendee_email = $2
    `,
    [req.user.id, req.user.email]
  );
  res.json({ exportedAt: new Date().toISOString(), user, orders, tickets });
});

router.delete('/gdpr-delete', requireAuth, async (req, res) => {
  const db = getDb();
  const anonEmail = `deleted_${req.user.id}@anonymized.local`;
  await withTransaction(db, async (tx) => {
    await tx.execute(
      `
        UPDATE users SET name = 'Compte Supprimé', email = $1, phone = '', status = 'suspended' WHERE id = $2
      `,
      [anonEmail, req.user.id]
    );
    await logAudit(tx, {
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
