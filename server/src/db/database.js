import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import crypto from 'node:crypto';
import { config } from '../config.js';

let dbInstance = null;

export function getDb(customPath = null) {
  if (dbInstance && !customPath) return dbInstance;
  const targetPath = customPath || config.dbPath;
  if (targetPath !== ':memory:') {
    fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  }
  const db = new DatabaseSync(targetPath);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec('PRAGMA busy_timeout = 5000;');
  initSchema(db);
  if (!customPath) {
    dbInstance = db;
  }
  return db;
}

export function setDbForTest(db) {
  dbInstance = db;
}

export function initSchema(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      email TEXT UNIQUE NOT NULL,
      phone TEXT,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'participant',
      status TEXT NOT NULL DEFAULT 'active',
      email_verified INTEGER NOT NULL DEFAULT 1,
      verification_code TEXT,
      reset_token TEXT,
      reset_expires_at TEXT,
      consent_gdpr INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS organizations (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS organization_members (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      role TEXT NOT NULL DEFAULT 'scanner',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(organization_id, user_id)
    );

    CREATE TABLE IF NOT EXISTS events (
      id TEXT PRIMARY KEY,
      organization_id TEXT REFERENCES organizations(id) ON DELETE SET NULL,
      organizer_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      category TEXT NOT NULL DEFAULT 'Conférence',
      start_at TEXT NOT NULL,
      end_at TEXT NOT NULL,
      location_name TEXT NOT NULL,
      address TEXT NOT NULL DEFAULT '',
      latitude REAL,
      longitude REAL,
      banner_url TEXT,
      contact_email TEXT,
      contact_phone TEXT,
      max_capacity INTEGER NOT NULL DEFAULT 100,
      registration_deadline TEXT,
      status TEXT NOT NULL DEFAULT 'draft',
      visibility TEXT NOT NULL DEFAULT 'public',
      private_code TEXT,
      allowed_emails_json TEXT NOT NULL DEFAULT '[]',
      require_manual_approval INTEGER NOT NULL DEFAULT 0,
      refund_policy TEXT NOT NULL DEFAULT 'Remboursement intégral jusqu''à 48h avant l''événement.',
      custom_fields_json TEXT NOT NULL DEFAULT '[]',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS event_sessions (
      id TEXT PRIMARY KEY,
      event_id TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      speaker TEXT DEFAULT '',
      description TEXT DEFAULT '',
      start_at TEXT NOT NULL,
      end_at TEXT NOT NULL,
      room TEXT DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS ticket_types (
      id TEXT PRIMARY KEY,
      event_id TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT 'paid',
      tier TEXT NOT NULL DEFAULT 'standard',
      description TEXT DEFAULT '',
      perks_json TEXT NOT NULL DEFAULT '[]',
      price_cents INTEGER NOT NULL DEFAULT 0,
      quantity_total INTEGER NOT NULL DEFAULT 50,
      quantity_sold INTEGER NOT NULL DEFAULT 0,
      quantity_reserved INTEGER NOT NULL DEFAULT 0,
      sale_start_at TEXT,
      sale_end_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS promo_codes (
      id TEXT PRIMARY KEY,
      event_id TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
      code TEXT NOT NULL,
      discount_type TEXT NOT NULL DEFAULT 'percent',
      discount_value INTEGER NOT NULL DEFAULT 10,
      max_uses INTEGER NOT NULL DEFAULT 100,
      used_count INTEGER NOT NULL DEFAULT 0,
      valid_until TEXT,
      active INTEGER NOT NULL DEFAULT 1,
      UNIQUE(event_id, code)
    );

    CREATE TABLE IF NOT EXISTS orders (
      id TEXT PRIMARY KEY,
      order_number TEXT UNIQUE NOT NULL,
      event_id TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
      user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
      buyer_name TEXT NOT NULL,
      buyer_email TEXT NOT NULL,
      buyer_phone TEXT DEFAULT '',
      is_guest INTEGER NOT NULL DEFAULT 0,
      promo_code_id TEXT REFERENCES promo_codes(id) ON DELETE SET NULL,
      discount_cents INTEGER NOT NULL DEFAULT 0,
      subtotal_cents INTEGER NOT NULL DEFAULT 0,
      fee_cents INTEGER NOT NULL DEFAULT 0,
      tax_cents INTEGER NOT NULL DEFAULT 0,
      total_cents INTEGER NOT NULL DEFAULT 0,
      currency TEXT NOT NULL DEFAULT 'GNF',
      status TEXT NOT NULL DEFAULT 'reserved',
      payment_method TEXT NOT NULL DEFAULT 'card',
      reserved_until TEXT,
      custom_answers_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS tickets (
      id TEXT PRIMARY KEY,
      ticket_number TEXT UNIQUE NOT NULL,
      order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
      event_id TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
      ticket_type_id TEXT NOT NULL REFERENCES ticket_types(id) ON DELETE CASCADE,
      attendee_name TEXT NOT NULL,
      attendee_email TEXT NOT NULL,
      attendee_phone TEXT DEFAULT '',
      custom_answers_json TEXT NOT NULL DEFAULT '{}',
      qr_token TEXT UNIQUE NOT NULL,
      share_token TEXT,
      is_gift INTEGER NOT NULL DEFAULT 0,
      delivery_channel TEXT NOT NULL DEFAULT 'email',
      status TEXT NOT NULL DEFAULT 'reserved',
      scanned_at TEXT,
      scanned_by TEXT REFERENCES users(id) ON DELETE SET NULL,
      entry_point TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS payments (
      id TEXT PRIMARY KEY,
      order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
      provider TEXT NOT NULL DEFAULT 'evt-pay-sim',
      reference TEXT UNIQUE NOT NULL,
      method TEXT NOT NULL DEFAULT 'card',
      amount_cents INTEGER NOT NULL DEFAULT 0,
      currency TEXT NOT NULL DEFAULT 'GNF',
      status TEXT NOT NULL DEFAULT 'pending',
      receipt_number TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS scans (
      id TEXT PRIMARY KEY,
      ticket_id TEXT REFERENCES tickets(id) ON DELETE SET NULL,
      event_id TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
      agent_id TEXT REFERENCES users(id) ON DELETE SET NULL,
      entry_point TEXT NOT NULL DEFAULT 'Entrée Principale',
      result TEXT NOT NULL,
      offline_sync INTEGER NOT NULL DEFAULT 0,
      client_scan_id TEXT,
      scanned_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS waitlist (
      id TEXT PRIMARY KEY,
      event_id TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
      ticket_type_id TEXT REFERENCES ticket_types(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      email TEXT NOT NULL,
      phone TEXT DEFAULT '',
      quantity INTEGER NOT NULL DEFAULT 1,
      status TEXT NOT NULL DEFAULT 'waiting',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      notified_at TEXT
    );

    CREATE TABLE IF NOT EXISTS notifications (
      id TEXT PRIMARY KEY,
      event_id TEXT REFERENCES events(id) ON DELETE CASCADE,
      user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
      recipient_email TEXT NOT NULL,
      channel TEXT NOT NULL DEFAULT 'email',
      type TEXT NOT NULL,
      subject TEXT NOT NULL,
      body TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'sent',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS audit_logs (
      id TEXT PRIMARY KEY,
      actor_id TEXT,
      actor_email TEXT,
      action TEXT NOT NULL,
      target_type TEXT,
      target_id TEXT,
      details_json TEXT NOT NULL DEFAULT '{}',
      ip_address TEXT DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS disputes (
      id TEXT PRIMARY KEY,
      order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
      user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
      reason TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'open',
      resolution_note TEXT DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      resolved_at TEXT
    );

    CREATE TABLE IF NOT EXISTS platform_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_events_status ON events(status, visibility);
    CREATE INDEX IF NOT EXISTS idx_tickets_event ON tickets(event_id, status);
    CREATE INDEX IF NOT EXISTS idx_tickets_qr ON tickets(qr_token);
    CREATE INDEX IF NOT EXISTS idx_orders_status ON orders(status, reserved_until);
    CREATE INDEX IF NOT EXISTS idx_scans_event ON scans(event_id, scanned_at);
  `);

  const defaults = [
    ['commission_percent', '5'],
    ['tax_percent', '20'],
    ['currency', 'GNF'],
    ['default_language', 'fr'],
    ['email_confirmation_subject', 'Confirmation de votre inscription - {{event_title}}'],
  ];
  const insertSetting = db.prepare(
    'INSERT OR IGNORE INTO platform_settings (key, value) VALUES (?, ?)'
  );
  for (const [k, v] of defaults) {
    insertSetting.run(k, v);
  }

  // Migration idempotente pour ajouter tier et perks_json à ticket_types
  const ttCols = db.prepare('PRAGMA table_info(ticket_types)').all().map((c) => c.name);
  if (!ttCols.includes('tier')) {
    db.exec("ALTER TABLE ticket_types ADD COLUMN tier TEXT NOT NULL DEFAULT 'standard';");
  }
  if (!ttCols.includes('perks_json')) {
    db.exec("ALTER TABLE ticket_types ADD COLUMN perks_json TEXT NOT NULL DEFAULT '[]';");
  }
  db.prepare("UPDATE ticket_types SET tier = 'vvip' WHERE LOWER(name) LIKE '%vvip%' AND tier = 'standard'").run();
  db.prepare("UPDATE ticket_types SET tier = 'vip' WHERE (category = 'vip' OR LOWER(name) LIKE '%vip%') AND LOWER(name) NOT LIKE '%vvip%' AND tier = 'standard'").run();

  // Synchroniser max_capacity avec la somme des places des catégories de tickets pour les bases existantes
  const capSynced = db.prepare("SELECT value FROM platform_settings WHERE key = 'sync_max_capacity_ticket_totals_v1'").get();
  if (!capSynced) {
    db.exec(`
      UPDATE events
      SET max_capacity = (
        SELECT COALESCE(SUM(quantity_total), 0)
        FROM ticket_types
        WHERE ticket_types.event_id = events.id
      )
      WHERE EXISTS (
        SELECT 1 FROM ticket_types WHERE ticket_types.event_id = events.id
      );
    `);
    db.prepare("INSERT OR REPLACE INTO platform_settings (key, value) VALUES ('sync_max_capacity_ticket_totals_v1', '1')").run();
  }

  // Migration idempotente pour ajouter share_token, is_gift et delivery_channel à tickets
  const tktCols = db.prepare('PRAGMA table_info(tickets)').all().map((c) => c.name);
  if (!tktCols.includes('share_token')) {
    db.exec('ALTER TABLE tickets ADD COLUMN share_token TEXT;');
  }
  if (!tktCols.includes('is_gift')) {
    db.exec('ALTER TABLE tickets ADD COLUMN is_gift INTEGER NOT NULL DEFAULT 0;');
  }
  if (!tktCols.includes('delivery_channel')) {
    db.exec("ALTER TABLE tickets ADD COLUMN delivery_channel TEXT NOT NULL DEFAULT 'email';");
  }
  db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_tickets_share_token ON tickets(share_token);');
  const missingTokens = db.prepare("SELECT id FROM tickets WHERE share_token IS NULL OR share_token = ''").all();
  if (missingTokens.length > 0) {
    const updShare = db.prepare('UPDATE tickets SET share_token = ? WHERE id = ?');
    for (const row of missingTokens) {
      updShare.run(crypto.randomBytes(24).toString('base64url'), row.id);
    }
  }

  // Migration idempotente EUR -> GNF pour les bases existantes
  const migrated = db.prepare("SELECT value FROM platform_settings WHERE key = 'currency_migrated_gnf'").get();
  if (!migrated) {
    db.prepare("UPDATE platform_settings SET value = 'GNF' WHERE key = 'currency' AND value = 'EUR'").run();
    db.prepare("UPDATE ticket_types SET price_cents = 150000 WHERE id = 'tt_tech_early' AND price_cents = 4900").run();
    db.prepare("UPDATE ticket_types SET price_cents = 250000 WHERE id = 'tt_tech_std' AND price_cents = 8900").run();
    db.prepare("UPDATE ticket_types SET price_cents = 500000 WHERE id = 'tt_tech_vip' AND price_cents = 18900").run();
    db.prepare("UPDATE ticket_types SET price_cents = 100000 WHERE id = 'tt_electro_fosse' AND price_cents = 3500").run();
    db.prepare("UPDATE ticket_types SET price_cents = 250000 WHERE id = 'tt_electro_vip' AND price_cents = 7500").run();
    db.prepare("UPDATE orders SET subtotal_cents = 150000, fee_cents = 7500, total_cents = 150000, currency = 'GNF' WHERE id = 'ord_demo_1' AND currency = 'EUR'").run();
    db.prepare("UPDATE payments SET amount_cents = 150000, currency = 'GNF' WHERE order_id = 'ord_demo_1' AND currency = 'EUR'").run();
    db.prepare("UPDATE orders SET currency = 'GNF' WHERE currency = 'EUR'").run();
    db.prepare("UPDATE payments SET currency = 'GNF' WHERE currency = 'EUR'").run();
    db.prepare("INSERT OR REPLACE INTO platform_settings (key, value) VALUES ('currency_migrated_gnf', '1')").run();
  }
}

export function getSetting(db, key, fallback = null) {
  const row = db.prepare('SELECT value FROM platform_settings WHERE key = ?').get(key);
  return row ? row.value : fallback;
}

export function withTransaction(db, fn) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // ignore rollback failure
    }
    throw err;
  }
}
