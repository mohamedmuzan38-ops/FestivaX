import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { postgresPool } from '../postgres.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const schemaSqlPath = path.join(__dirname, 'postgres-schema.sql');

let activeTestSchema = null;
let schemaInitializedFor = new Set();

function assertValidSchemaName(name) {
  if (!/^[a-z_][a-z0-9_]*$/.test(name)) {
    throw new Error(`Nom de schéma PostgreSQL invalide : ${name}`);
  }
}

/**
 * Permet d'isoler la suite de tests automatisés dans un schéma PostgreSQL dédié,
 * sans toucher aux données du schéma "public".
 */
export function setTestSchema(schemaName = null) {
  if (schemaName) {
    assertValidSchemaName(schemaName);
  }
  activeTestSchema = schemaName;
}

export function getActiveSchema() {
  return activeTestSchema || 'public';
}

async function applySearchPath(client, local = false) {
  if (activeTestSchema) {
    assertValidSchemaName(activeTestSchema);
    const scope = local ? 'LOCAL ' : '';
    await client.query(`SET ${scope}search_path TO "${activeTestSchema}"`);
  }
}

function createRunner(client = null) {
  const runQuery = async (sql, params = []) => {
    if (client) {
      return client.query(sql, params);
    }
    if (!activeTestSchema) {
      return postgresPool.query(sql, params);
    }
    const pooledClient = await postgresPool.connect();
    try {
      // En mode Transaction Pooler (Supabase :6543), BEGIN + SET LOCAL garantit
      // que le search_path du schéma de test reste actif sur la requête exécutée.
      await pooledClient.query('BEGIN');
      await applySearchPath(pooledClient, true);
      const res = await pooledClient.query(sql, params);
      await pooledClient.query('COMMIT');
      return res;
    } catch (err) {
      try {
        await pooledClient.query('ROLLBACK');
      } catch {
        // ignore rollback error
      }
      throw err;
    } finally {
      pooledClient.release();
    }
  };

  return {
    _isTx: Boolean(client),

    async queryOne(sql, params = []) {
      const res = await runQuery(sql, params);
      return res.rows[0] || null;
    },

    async queryAll(sql, params = []) {
      const res = await runQuery(sql, params);
      return res.rows;
    },

    async execute(sql, params = []) {
      const res = await runQuery(sql, params);
      return { rowCount: res.rowCount || 0, rows: res.rows };
    },

    async exec(sql) {
      return runQuery(sql);
    },
  };
}

export function getDb() {
  return createRunner(null);
}

/**
 * Initialise les 16 tables et les paramètres par défaut dans le schéma PostgreSQL actif.
 * Opération idempotente (CREATE TABLE IF NOT EXISTS / ON CONFLICT DO NOTHING).
 */
export async function initSchema({ force = false } = {}) {
  const schemaKey = getActiveSchema();
  if (!force && schemaInitializedFor.has(schemaKey)) {
    return;
  }

  const client = await postgresPool.connect();

  try {
    await client.query('BEGIN');
    await applySearchPath(client, true);

    if (!force) {
      const existing = await client.query("SELECT to_regclass('users') AS tbl");
      if (existing.rows[0]?.tbl) {
        // Migration idempotente pour les bases existantes (attribution bénéficiaire & paiements)
        await client.query(`
          ALTER TABLE tickets ADD COLUMN IF NOT EXISTS attendee_user_id TEXT REFERENCES users(id) ON DELETE SET NULL;
          ALTER TABLE tickets ADD COLUMN IF NOT EXISTS attributed_at TIMESTAMPTZ;
          CREATE INDEX IF NOT EXISTS idx_tickets_attendee_user ON tickets (attendee_user_id);

          ALTER TABLE orders ADD COLUMN IF NOT EXISTS payment_channel TEXT DEFAULT '';
          ALTER TABLE orders ADD COLUMN IF NOT EXISTS payment_operator TEXT DEFAULT '';
          ALTER TABLE orders ADD COLUMN IF NOT EXISTS payer_phone TEXT DEFAULT '';
          ALTER TABLE orders ADD COLUMN IF NOT EXISTS payment_reference TEXT DEFAULT '';
          ALTER TABLE orders ADD COLUMN IF NOT EXISTS paid_at TIMESTAMPTZ;

          ALTER TABLE payments ADD COLUMN IF NOT EXISTS external_reference TEXT DEFAULT '';
          ALTER TABLE payments ADD COLUMN IF NOT EXISTS channel TEXT DEFAULT 'online_mobile_money';
          UPDATE payments SET channel = 'online_mobile_money' WHERE channel = 'online';
          ALTER TABLE payments ADD COLUMN IF NOT EXISTS operator TEXT DEFAULT '';
          ALTER TABLE payments ADD COLUMN IF NOT EXISTS payer_phone TEXT DEFAULT '';
          ALTER TABLE payments ADD COLUMN IF NOT EXISTS agent_id TEXT REFERENCES users(id) ON DELETE SET NULL;
          ALTER TABLE payments ADD COLUMN IF NOT EXISTS agent_name TEXT DEFAULT '';
          ALTER TABLE payments ADD COLUMN IF NOT EXISTS verified_via TEXT DEFAULT '';
          ALTER TABLE payments ADD COLUMN IF NOT EXISTS raw_payload_json TEXT NOT NULL DEFAULT '{}';
          ALTER TABLE payments ADD COLUMN IF NOT EXISTS paid_at TIMESTAMPTZ;
          CREATE INDEX IF NOT EXISTS idx_payments_agent ON payments (agent_id);
          CREATE INDEX IF NOT EXISTS idx_payments_channel ON payments (channel, status);
          CREATE UNIQUE INDEX IF NOT EXISTS idx_payments_ext_ref ON payments (external_reference) WHERE COALESCE(external_reference, '') <> '';

          INSERT INTO platform_settings (key, value)
          VALUES ('onsite_payment_methods', 'Espèces, Orange Money, MTN Mobile Money')
          ON CONFLICT (key) DO NOTHING;

          UPDATE tickets t
          SET attendee_user_id = u.id,
              attributed_at = COALESCE(t.attributed_at, t.created_at)
          FROM users u
          WHERE t.attendee_user_id IS NULL
            AND t.status IN ('valid', 'used')
            AND u.status = 'active'
            AND (
              (COALESCE(t.attendee_email, '') <> '' AND LOWER(u.email) = LOWER(t.attendee_email))
              OR (
                COALESCE(t.attendee_phone, '') <> ''
                AND REPLACE(REPLACE(COALESCE(u.phone, ''), ' ', ''), '-', '') = REPLACE(REPLACE(t.attendee_phone, ' ', ''), '-', '')
              )
            );
        `);
        await client.query('COMMIT');
        schemaInitializedFor.add(schemaKey);
        return;
      }
    }

    const schemaSql = fs.readFileSync(schemaSqlPath, 'utf8');
    await client.query(schemaSql);

    const defaults = [
      ['commission_percent', '5'],
      ['tax_percent', '20'],
      ['currency', 'GNF'],
      ['default_language', 'fr'],
      ['onsite_payment_methods', 'Espèces, Orange Money, MTN Mobile Money'],
      ['email_confirmation_subject', 'Confirmation de votre inscription - {{event_title}}'],
    ];
    for (const [k, v] of defaults) {
      await client.query(
        'INSERT INTO platform_settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO NOTHING',
        [k, v]
      );
    }

    await client.query('COMMIT');
    schemaInitializedFor.add(schemaKey);
  } catch (err) {
    try {
      await client.query('ROLLBACK');
    } catch {
      // ignore rollback error
    }
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Exécute une fonction dans une transaction PostgreSQL dédiée.
 * Supporte `withTransaction(db, async (tx) => ...)` et `withTransaction(async (tx) => ...)`.
 * Si `db` est déjà une transaction active, utilise un SAVEPOINT.
 */
export async function withTransaction(dbOrFn, maybeFn) {
  const hasDbArg = typeof dbOrFn !== 'function';
  const db = hasDbArg ? dbOrFn : null;
  const fn = hasDbArg ? maybeFn : dbOrFn;

  if (db && db._isTx) {
    const spName = `sp_${Math.random().toString(36).slice(2, 10)}`;
    await db.exec(`SAVEPOINT ${spName}`);
    try {
      const result = await fn(db);
      await db.exec(`RELEASE SAVEPOINT ${spName}`);
      return result;
    } catch (err) {
      try {
        await db.exec(`ROLLBACK TO SAVEPOINT ${spName}`);
      } catch {
        // ignore savepoint rollback error
      }
      throw err;
    }
  }

  const client = await postgresPool.connect();
  try {
    await client.query('BEGIN');
    await applySearchPath(client, true);
    const tx = createRunner(client);
    const result = await fn(tx);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    try {
      await client.query('ROLLBACK');
    } catch {
      // ignore rollback error
    }
    throw err;
  } finally {
    client.release();
  }
}

export async function getSetting(db, key, fallback = null) {
  const runner = db || getDb();
  const row = await runner.queryOne('SELECT value FROM platform_settings WHERE key = $1', [key]);
  return row ? row.value : fallback;
}

export async function closeDb() {
  schemaInitializedFor.clear();
  await postgresPool.end();
}
