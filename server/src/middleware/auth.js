import { verifyJwt } from '../utils/crypto.js';
import { getDb } from '../db/database.js';

export async function optionalAuth(req, _res, next) {
  try {
    const header = req.headers.authorization || '';
    if (header.startsWith('Bearer ')) {
      const token = header.slice(7).trim();
      const decoded = verifyJwt(token);
      if (decoded?.sub) {
        const db = getDb();
        const user = await db.queryOne(
          'SELECT id, name, email, phone, role, status, email_verified FROM users WHERE id = $1',
          [decoded.sub]
        );
        if (user && user.status === 'active') {
          req.user = user;
        }
      }
    }
    next();
  } catch (err) {
    next(err);
  }
}

export async function requireAuth(req, res, next) {
  try {
    const header = req.headers.authorization || '';
    if (!header.startsWith('Bearer ')) {
      return res.status(401).json({ error: 'Authentification requise.' });
    }
    const token = header.slice(7).trim();
    const decoded = verifyJwt(token);
    if (!decoded?.sub) {
      return res.status(401).json({ error: 'Session expirée ou jeton invalide.' });
    }
    const db = getDb();
    const user = await db.queryOne(
      'SELECT id, name, email, phone, role, status, email_verified FROM users WHERE id = $1',
      [decoded.sub]
    );
    if (!user) {
      return res.status(401).json({ error: 'Utilisateur introuvable.' });
    }
    if (user.status !== 'active') {
      return res.status(403).json({ error: 'Compte suspendu.' });
    }
    req.user = user;
    next();
  } catch (err) {
    next(err);
  }
}

export function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({ error: 'Authentification requise.' });
    }
    if (!roles.includes(req.user.role)) {
      return res.status(403).json({ error: 'Accès refusé pour ce rôle.' });
    }
    next();
  };
}

export async function getEventAccess(db, eventId, user) {
  if (!user) return { isOwner: false, isCoOrganizer: false, isScanner: false, isAdmin: false };
  if (user.role === 'admin') {
    return { isOwner: true, isCoOrganizer: true, isScanner: true, isAdmin: true };
  }
  const event = await db.queryOne('SELECT id, organizer_id, organization_id FROM events WHERE id = $1', [eventId]);
  if (!event) return { notFound: true };
  const isOwner = event.organizer_id === user.id;
  let memberRole = null;
  if (event.organization_id) {
    const member = await db.queryOne(
      'SELECT role FROM organization_members WHERE organization_id = $1 AND user_id = $2',
      [event.organization_id, user.id]
    );
    memberRole = member?.role || null;
  }
  return {
    isOwner,
    isCoOrganizer: isOwner || memberRole === 'co_organizer',
    isScanner: isOwner || memberRole === 'co_organizer' || memberRole === 'scanner',
    isAdmin: false,
  };
}

const buckets = new Map();

export function createRateLimiter({ windowMs = 60_000, max = 120 } = {}) {
  return (req, res, next) => {
    if (process.env.NODE_ENV === 'test') return next();
    const key = `${req.ip}:${req.baseUrl || ''}`;
    const now = Date.now();
    let entry = buckets.get(key);
    if (!entry || now > entry.resetAt) {
      entry = { count: 0, resetAt: now + windowMs };
      buckets.set(key, entry);
    }
    entry.count += 1;
    if (entry.count > max) {
      return res.status(429).json({ error: 'Trop de requêtes. Veuillez réessayer dans un instant.' });
    }
    next();
  };
}
