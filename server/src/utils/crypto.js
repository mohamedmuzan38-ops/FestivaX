import crypto from 'node:crypto';
import { config } from '../config.js';

export function generateId(prefix = '') {
  const raw = crypto.randomUUID().replace(/-/g, '');
  return prefix ? `${prefix}_${raw.slice(0, 16)}` : raw;
}

export function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password, storedHash) {
  if (!storedHash || !storedHash.includes(':')) return false;
  const [salt, keyHex] = storedHash.split(':');
  const keyBuf = Buffer.from(keyHex, 'hex');
  const derivedBuf = crypto.scryptSync(password, salt, 64);
  if (keyBuf.length !== derivedBuf.length) return false;
  return crypto.timingSafeEqual(keyBuf, derivedBuf);
}

function base64UrlEncode(input) {
  return Buffer.from(input).toString('base64url');
}

function base64UrlDecode(input) {
  return Buffer.from(input, 'base64url').toString('utf8');
}

export function signJwt(payload, expiresInSeconds = config.jwtTtlSeconds) {
  const header = base64UrlEncode(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const now = Math.floor(Date.now() / 1000);
  const body = base64UrlEncode(
    JSON.stringify({
      ...payload,
      iat: now,
      exp: now + expiresInSeconds,
    })
  );
  const signature = crypto
    .createHmac('sha256', config.jwtSecret)
    .update(`${header}.${body}`)
    .digest('base64url');
  return `${header}.${body}.${signature}`;
}

export function verifyJwt(token) {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [header, body, sig] = parts;
  const expectedSig = crypto
    .createHmac('sha256', config.jwtSecret)
    .update(`${header}.${body}`)
    .digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expectedBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
    return null;
  }
  try {
    const decoded = JSON.parse(base64UrlDecode(body));
    if (decoded.exp && decoded.exp < Math.floor(Date.now() / 1000)) {
      return null;
    }
    return decoded;
  } catch {
    return null;
  }
}

export function generateTicketNumber() {
  const rand = crypto.randomBytes(4).toString('hex').toUpperCase();
  return `EVT-${rand.slice(0, 4)}-${rand.slice(4, 8)}`;
}

export function generateShareToken() {
  return crypto.randomBytes(24).toString('base64url');
}

/**
 * Génère un jeton QR non devinable signé cryptographiquement (HMAC-SHA256).
 * Format : EVT1.<ticketId>.<eventId>.<nonce>.<signatureHex>
 */
export function generateQrToken(ticketId, eventId) {
  const nonce = crypto.randomBytes(12).toString('hex');
  const payload = `${ticketId}.${eventId}.${nonce}`;
  const sig = crypto
    .createHmac('sha256', config.qrHmacSecret)
    .update(payload)
    .digest('hex')
    .slice(0, 32);
  return `EVT1.${payload}.${sig}`;
}

export function verifyQrToken(token) {
  if (!token || typeof token !== 'string') {
    return { validSignature: false };
  }
  const parts = token.trim().split('.');
  if (parts.length !== 5 || parts[0] !== 'EVT1') {
    return { validSignature: false };
  }
  const [, ticketId, eventId, nonce, sig] = parts;
  const payload = `${ticketId}.${eventId}.${nonce}`;
  const expectedSig = crypto
    .createHmac('sha256', config.qrHmacSecret)
    .update(payload)
    .digest('hex')
    .slice(0, 32);
  const sigBuf = Buffer.from(sig);
  const expectedBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
    return { validSignature: false };
  }
  return { validSignature: true, ticketId, eventId, nonce };
}
