import dotenv from 'dotenv';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..', '..');

dotenv.config({
  path: path.resolve(__dirname, '..', '.env'),
});

export const config = {
  port: Number(process.env.PORT || 4000),
  host: process.env.HOST || '0.0.0.0',

  // Base de données principale : Supabase PostgreSQL
  databaseUrl: process.env.DATABASE_URL || '',

  jwtSecret: process.env.JWT_SECRET || 'evt-dev-jwt-secret-change-in-prod-9f8e7d6c',
  qrHmacSecret: process.env.QR_HMAC_SECRET || 'evt-dev-qr-hmac-secret-change-in-prod-1a2b3c4d',
  reservationTtlMinutes: Number(process.env.RESERVATION_TTL_MINUTES || 10),
  clientOrigin: process.env.CLIENT_ORIGIN || '*',
  jwtTtlSeconds: Number(process.env.JWT_TTL_SECONDS || 60 * 60 * 24 * 7),
};