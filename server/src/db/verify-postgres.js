import { postgresPool } from '../postgres.js';

const EXPECTED_TABLES = [
  'users',
  'organizations',
  'organization_members',
  'events',
  'event_sessions',
  'ticket_types',
  'promo_codes',
  'orders',
  'tickets',
  'payments',
  'scans',
  'waitlist',
  'notifications',
  'audit_logs',
  'disputes',
  'platform_settings',
];

/**
 * Vérifie en lecture seule la présence des 16 tables, leurs colonnes,
 * clés étrangères, contraintes, index et nombres de lignes dans Supabase PostgreSQL.
 */
async function verifyPostgres() {
  const client = await postgresPool.connect();

  try {
    const tablesRes = await client.query(`
      SELECT tablename
      FROM pg_tables
      WHERE schemaname = 'public'
      ORDER BY tablename
    `);
    const pgTables = tablesRes.rows.map((r) => r.tablename);

    const colsRes = await client.query(`
      SELECT table_name, column_name
      FROM information_schema.columns
      WHERE table_schema = 'public'
      ORDER BY table_name, ordinal_position
    `);
    const pgColsByTable = {};
    for (const row of colsRes.rows) {
      if (!pgColsByTable[row.table_name]) pgColsByTable[row.table_name] = [];
      pgColsByTable[row.table_name].push(row.column_name);
    }

    const fkRes = await client.query(`
      SELECT
        tc.table_name AS source_table,
        kcu.column_name AS source_column,
        ccu.table_name AS target_table,
        ccu.column_name AS target_column,
        rc.delete_rule
      FROM information_schema.table_constraints AS tc
      JOIN information_schema.key_column_usage AS kcu
        ON tc.constraint_name = kcu.constraint_name
        AND tc.table_schema = kcu.table_schema
      JOIN information_schema.constraint_column_usage AS ccu
        ON ccu.constraint_name = tc.constraint_name
        AND ccu.table_schema = tc.table_schema
      JOIN information_schema.referential_constraints AS rc
        ON rc.constraint_name = tc.constraint_name
        AND rc.constraint_schema = tc.constraint_schema
      WHERE tc.constraint_type = 'FOREIGN KEY'
        AND tc.table_schema = 'public'
      ORDER BY tc.table_name, kcu.column_name
    `);

    const constraintsRes = await client.query(`
      SELECT table_name, constraint_name, constraint_type
      FROM information_schema.table_constraints
      WHERE table_schema = 'public'
        AND constraint_type IN ('PRIMARY KEY', 'UNIQUE')
      ORDER BY table_name, constraint_type, constraint_name
    `);

    const indexesRes = await client.query(`
      SELECT tablename, indexname
      FROM pg_indexes
      WHERE schemaname = 'public'
      ORDER BY tablename, indexname
    `);

    const missingTables = EXPECTED_TABLES.filter((t) => !pgTables.includes(t));
    const tableReport = [];

    for (const table of EXPECTED_TABLES) {
      const pgCols = pgColsByTable[table] || [];
      let pgCount = null;
      if (pgTables.includes(table)) {
        const countRes = await client.query(`SELECT COUNT(*)::int AS c FROM public.${table}`);
        pgCount = countRes.rows[0].c;
      }
      tableReport.push({
        table,
        existsInPostgres: pgTables.includes(table),
        columnCount: pgCols.length,
        rows: pgCount,
      });
    }

    console.log(
      JSON.stringify(
        {
          pgTableCount: pgTables.length,
          missingTables,
          tableReport,
          foreignKeyCount: fkRes.rows.length,
          pkAndUniqueCount: constraintsRes.rows.length,
          indexCount: indexesRes.rows.length,
        },
        null,
        2
      )
    );

    if (missingTables.length > 0) {
      process.exitCode = 1;
    }
  } finally {
    client.release();
    await postgresPool.end();
  }
}

verifyPostgres();
