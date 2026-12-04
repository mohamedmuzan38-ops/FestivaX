import pg from 'pg';
import { config } from './config.js';

const { Pool, types } = pg;

// Parseurs globaux pour assurer une compatibilité propre avec JavaScript et le frontend :
// - INT8 (OID 20 : COUNT, SUM) -> entier JS (évite la concaténation de chaînes)
// - TIMESTAMPTZ (OID 1184) & TIMESTAMP (OID 1114) -> chaîne ISO UTC standard
// - NUMERIC (OID 1700) -> nombre flottant JS
types.setTypeParser(20, (val) => (val === null ? null : parseInt(val, 10)));
types.setTypeParser(1700, (val) => (val === null ? null : parseFloat(val)));
types.setTypeParser(1184, (val) => (val === null ? null : new Date(val).toISOString()));
types.setTypeParser(1114, (val) => (val === null ? null : new Date(val.replace(' ', 'T') + 'Z').toISOString()));

const isServerless = Boolean(process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME);

if (!config.databaseUrl) {
  console.warn('[FestivaX] Attention : DATABASE_URL est vide. Configurez-la dans server/.env ou dans Vercel Environment Variables.');
}

export const postgresPool = new Pool({
  connectionString: config.databaseUrl || undefined,
  ssl: config.databaseUrl
    ? {
        rejectUnauthorized: false,
      }
    : undefined,
  max: isServerless ? 3 : 10,
  idleTimeoutMillis: 30_000,
  connectionTimeoutMillis: 15_000,
});

export async function testPostgresConnection() {
  try {
    const result = await postgresPool.query('SELECT NOW() AS now');
    console.log('Connexion Supabase réussie !');
    console.log('Heure du serveur :', result.rows[0].now);
  } catch (error) {
    console.error('Erreur de connexion Supabase :');
    console.error(error);
  }
}
