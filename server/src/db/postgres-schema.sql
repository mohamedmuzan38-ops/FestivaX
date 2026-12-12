-- Schéma PostgreSQL (Supabase) pour FestivaX
-- Script idempotent (CREATE TABLE IF NOT EXISTS / CREATE INDEX IF NOT EXISTS) :
-- aucune table ou donnée existante n'est supprimée.

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  phone TEXT,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'participant',
  status TEXT NOT NULL DEFAULT 'active',
  email_verified INTEGER NOT NULL DEFAULT 1,
  verification_code TEXT,
  reset_token TEXT,
  reset_expires_at TIMESTAMPTZ,
  consent_gdpr INTEGER NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS organizations (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS organization_members (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role TEXT NOT NULL DEFAULT 'scanner',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (organization_id, user_id)
);

CREATE TABLE IF NOT EXISTS events (
  id TEXT PRIMARY KEY,
  organization_id TEXT REFERENCES organizations(id) ON DELETE SET NULL,
  organizer_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL DEFAULT 'Conférence',
  start_at TIMESTAMPTZ NOT NULL,
  end_at TIMESTAMPTZ NOT NULL,
  location_name TEXT NOT NULL,
  address TEXT NOT NULL DEFAULT '',
  latitude DOUBLE PRECISION,
  longitude DOUBLE PRECISION,
  banner_url TEXT,
  contact_email TEXT,
  contact_phone TEXT,
  max_capacity INTEGER NOT NULL DEFAULT 100,
  registration_deadline TIMESTAMPTZ,
  status TEXT NOT NULL DEFAULT 'draft',
  visibility TEXT NOT NULL DEFAULT 'public',
  private_code TEXT,
  allowed_emails_json TEXT NOT NULL DEFAULT '[]',
  require_manual_approval INTEGER NOT NULL DEFAULT 0,
  refund_policy TEXT NOT NULL DEFAULT 'Remboursement intégral jusqu''à 48h avant l''événement.',
  custom_fields_json TEXT NOT NULL DEFAULT '[]',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS event_sessions (
  id TEXT PRIMARY KEY,
  event_id TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  speaker TEXT DEFAULT '',
  description TEXT DEFAULT '',
  start_at TIMESTAMPTZ NOT NULL,
  end_at TIMESTAMPTZ NOT NULL,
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
  sale_start_at TIMESTAMPTZ,
  sale_end_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS promo_codes (
  id TEXT PRIMARY KEY,
  event_id TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  code TEXT NOT NULL,
  discount_type TEXT NOT NULL DEFAULT 'percent',
  discount_value INTEGER NOT NULL DEFAULT 10,
  max_uses INTEGER NOT NULL DEFAULT 100,
  used_count INTEGER NOT NULL DEFAULT 0,
  valid_until TIMESTAMPTZ,
  active INTEGER NOT NULL DEFAULT 1,
  UNIQUE (event_id, code)
);

CREATE TABLE IF NOT EXISTS orders (
  id TEXT PRIMARY KEY,
  order_number TEXT NOT NULL UNIQUE,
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
  payment_method TEXT NOT NULL DEFAULT 'mobile_money',
  payment_channel TEXT DEFAULT '',
  payment_operator TEXT DEFAULT '',
  payer_phone TEXT DEFAULT '',
  payment_reference TEXT DEFAULT '',
  paid_at TIMESTAMPTZ,
  reserved_until TIMESTAMPTZ,
  custom_answers_json TEXT NOT NULL DEFAULT '{}',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS tickets (
  id TEXT PRIMARY KEY,
  ticket_number TEXT NOT NULL UNIQUE,
  order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  event_id TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  ticket_type_id TEXT NOT NULL REFERENCES ticket_types(id) ON DELETE CASCADE,
  attendee_name TEXT NOT NULL,
  attendee_email TEXT NOT NULL,
  attendee_phone TEXT DEFAULT '',
  attendee_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  attributed_at TIMESTAMPTZ,
  custom_answers_json TEXT NOT NULL DEFAULT '{}',
  qr_token TEXT NOT NULL UNIQUE,
  share_token TEXT,
  is_gift INTEGER NOT NULL DEFAULT 0,
  delivery_channel TEXT NOT NULL DEFAULT 'email',
  status TEXT NOT NULL DEFAULT 'reserved',
  scanned_at TIMESTAMPTZ,
  scanned_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  entry_point TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS payments (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  provider TEXT NOT NULL DEFAULT 'onsite-agent',
  reference TEXT NOT NULL UNIQUE,
  external_reference TEXT DEFAULT '',
  method TEXT NOT NULL DEFAULT 'mobile_money',
  channel TEXT DEFAULT 'online_mobile_money',
  operator TEXT DEFAULT '',
  payer_phone TEXT DEFAULT '',
  agent_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  agent_name TEXT DEFAULT '',
  verified_via TEXT DEFAULT '',
  raw_payload_json TEXT NOT NULL DEFAULT '{}',
  amount_cents INTEGER NOT NULL DEFAULT 0,
  currency TEXT NOT NULL DEFAULT 'GNF',
  status TEXT NOT NULL DEFAULT 'pending',
  receipt_number TEXT,
  paid_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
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
  scanned_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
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
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  notified_at TIMESTAMPTZ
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
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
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
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS disputes (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  reason TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open',
  resolution_note TEXT DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  resolved_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS platform_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

-- Index applicatifs
CREATE INDEX IF NOT EXISTS idx_events_status ON events (status, visibility);
CREATE INDEX IF NOT EXISTS idx_tickets_event ON tickets (event_id, status);
CREATE INDEX IF NOT EXISTS idx_tickets_qr ON tickets (qr_token);
CREATE INDEX IF NOT EXISTS idx_orders_status ON orders (status, reserved_until);
CREATE INDEX IF NOT EXISTS idx_scans_event ON scans (event_id, scanned_at);
CREATE UNIQUE INDEX IF NOT EXISTS idx_tickets_share_token ON tickets (share_token);

-- Index sur les clés étrangères
CREATE INDEX IF NOT EXISTS idx_organizations_owner ON organizations (owner_id);
CREATE INDEX IF NOT EXISTS idx_events_organizer ON events (organizer_id);
CREATE INDEX IF NOT EXISTS idx_events_organization ON events (organization_id);
CREATE INDEX IF NOT EXISTS idx_event_sessions_event ON event_sessions (event_id);
CREATE INDEX IF NOT EXISTS idx_ticket_types_event ON ticket_types (event_id);
CREATE INDEX IF NOT EXISTS idx_orders_event ON orders (event_id);
CREATE INDEX IF NOT EXISTS idx_orders_user ON orders (user_id);
CREATE INDEX IF NOT EXISTS idx_tickets_order ON tickets (order_id);
CREATE INDEX IF NOT EXISTS idx_tickets_attendee_user ON tickets (attendee_user_id);
CREATE INDEX IF NOT EXISTS idx_tickets_type ON tickets (ticket_type_id);
CREATE INDEX IF NOT EXISTS idx_payments_order ON payments (order_id);
CREATE INDEX IF NOT EXISTS idx_payments_agent ON payments (agent_id);
CREATE INDEX IF NOT EXISTS idx_payments_channel ON payments (channel, status);
CREATE UNIQUE INDEX IF NOT EXISTS idx_payments_ext_ref ON payments (external_reference) WHERE COALESCE(external_reference, '') <> '';
CREATE INDEX IF NOT EXISTS idx_scans_ticket ON scans (ticket_id);
CREATE INDEX IF NOT EXISTS idx_waitlist_event ON waitlist (event_id);
CREATE INDEX IF NOT EXISTS idx_notifications_event ON notifications (event_id);
CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications (user_id);
CREATE INDEX IF NOT EXISTS idx_disputes_order ON disputes (order_id);
