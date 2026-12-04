import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { postgresPool } from '../postgres.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const schemaPath = path.join(__dirname, 'postgres-schema.sql');

/**
 * Exécute le script SQL de création des 16 tables, contraintes et index dans Supabase PostgreSQL.
 * N'insère et ne supprime aucune donnée.
 */
async function setupPostgresSchema() {
  const sql = fs.readFileSync(schemaPath, 'utf8');
  const client = await postgresPool.connect();

  try {
    await client.query('BEGIN');
    await client.query(sql);
    await client.query('COMMIT');
    console.log('Schéma PostgreSQL appliqué avec succès (16 tables, contraintes et index créés/vérifiés).');
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('Échec lors de la création du schéma PostgreSQL :', err.message);
    process.exitCode = 1;
  } finally {
    client.release();
    await postgresPool.end();
  }
}

setupPostgresSchema();
