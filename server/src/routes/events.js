import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { getDb, withTransaction } from '../db/database.js';
import { generateId, hashPassword } from '../utils/crypto.js';
import { getEventAccess, optionalAuth, requireAuth, requireRole } from '../middleware/auth.js';
import { releaseExpiredReservations } from '../services/reservationService.js';
import { logAudit } from '../services/auditService.js';
import { sendNotification } from '../services/notificationService.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const uploadsDir = path.resolve(__dirname, '..', '..', 'uploads');

const router = express.Router();

router.post('/upload-banner', requireAuth, requireRole('organizer', 'admin'), (req, res) => {
  const { dataUrl } = req.body || {};
  if (!dataUrl || typeof dataUrl !== 'string') {
    return res.status(400).json({ error: 'Image requise.' });
  }
  const match = dataUrl.match(/^data:image\/([a-zA-Z0-9+.-]+);base64,([\s\S]+)$/);
  if (!match) {
    return res.status(400).json({ error: 'Format d’image non supporté.' });
  }
  const rawSubtype = match[1].toLowerCase();
  const extMap = {
    png: 'png',
    jpeg: 'jpg',
    jpg: 'jpg',
    pjpeg: 'jpg',
    webp: 'webp',
    gif: 'gif',
    avif: 'avif',
    bmp: 'bmp',
    'svg+xml': 'svg',
  };
  const ext = extMap[rawSubtype];
  if (!ext) {
    return res.status(400).json({ error: `Format d’image non supporté (${rawSubtype}).` });
  }
  const cleanBase64 = match[2].replace(/\s+/g, '');
  const buffer = Buffer.from(cleanBase64, 'base64');
  if (buffer.length === 0) {
    return res.status(400).json({ error: 'Fichier image vide ou invalide.' });
  }
  if (buffer.length > 10 * 1024 * 1024) {
    return res.status(400).json({ error: 'Image trop volumineuse (maximum 10 Mo).' });
  }
  const isServerless = Boolean(process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME);
  if (isServerless) {
    return res.status(201).json({ banner_url: dataUrl });
  }
  fs.mkdirSync(uploadsDir, { recursive: true });
  const filename = `banner_${generateId()}.${ext}`;
  fs.writeFileSync(path.join(uploadsDir, filename), buffer);
  res.status(201).json({ banner_url: `/uploads/${filename}` });
});

function normalizeTicketTier(tier, name = '', category = '') {
  const t = String(tier || '').trim().toLowerCase();
  if (t === 'standard' || t === 'vip' || t === 'vvip') return t;
  const label = `${name} ${category}`.toLowerCase();
  if (label.includes('vvip')) return 'vvip';
  if (label.includes('vip')) return 'vip';
  return 'standard';
}

function serializePerks(perks) {
  if (Array.isArray(perks)) {
    return JSON.stringify(perks.map((p) => String(p).trim()).filter(Boolean));
  }
  if (typeof perks === 'string') {
    return JSON.stringify(
      perks
        .split(/\r?\n|,/)
        .map((p) => p.trim())
        .filter(Boolean)
    );
  }
  return '[]';
}

function parsePerks(perksJson) {
  try {
    const parsed = JSON.parse(perksJson || '[]');
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

async function enrichEvent(db, event, includeHidden = false) {
  if (!event) return null;
  const rawTicketTypes = await db.queryAll(
    'SELECT * FROM ticket_types WHERE event_id = $1 ORDER BY price_cents ASC',
    [event.id]
  );
  const ticketTypes = rawTicketTypes.map((tt) => ({
    ...tt,
    tier: normalizeTicketTier(tt.tier, tt.name, tt.category),
    perks: parsePerks(tt.perks_json),
    available: Math.max(0, tt.quantity_total - tt.quantity_sold - tt.quantity_reserved),
  }));

  const sessions = await db.queryAll(
    'SELECT * FROM event_sessions WHERE event_id = $1 ORDER BY start_at ASC',
    [event.id]
  );

  const usedCapacity = ticketTypes.reduce((acc, t) => acc + t.quantity_sold + t.quantity_reserved, 0);
  const remainingCapacity = Math.max(0, event.max_capacity - usedCapacity);

  const organizer = await db.queryOne('SELECT id, name, email FROM users WHERE id = $1', [event.organizer_id]);

  const result = {
    ...event,
    custom_fields: JSON.parse(event.custom_fields_json || '[]'),
    allowed_emails: includeHidden ? JSON.parse(event.allowed_emails_json || '[]') : undefined,
    organizer_name: organizer?.name || 'Organisateur',
    ticket_types: ticketTypes,
    sessions,
    used_capacity: usedCapacity,
    remaining_capacity: remainingCapacity,
  };
  if (!includeHidden) {
    delete result.private_code;
    delete result.allowed_emails_json;
  }
  return result;
}

router.get('/', optionalAuth, async (req, res) => {
  const db = getDb();
  await releaseExpiredReservations(db);

  const { q = '', category = '', location = '', priceType = '', dateFrom = '', dateTo = '' } = req.query;
  let sql = `
    SELECT e.*, u.name AS organizer_name,
      (SELECT MIN(price_cents)::int FROM ticket_types tt WHERE tt.event_id = e.id) AS min_price_cents,
      (SELECT COALESCE(SUM(quantity_sold + quantity_reserved), 0)::int FROM ticket_types tt WHERE tt.event_id = e.id) AS used_capacity
    FROM events e
    JOIN users u ON u.id = e.organizer_id
    WHERE e.status = 'published' AND e.visibility = 'public'
  `;
  const params = [];
  let idx = 1;

  if (q) {
    const p1 = idx++;
    const p2 = idx++;
    const p3 = idx++;
    sql += ` AND (LOWER(e.title) LIKE $${p1} OR LOWER(e.description) LIKE $${p2} OR LOWER(e.location_name) LIKE $${p3})`;
    const pattern = `%${String(q).toLowerCase()}%`;
    params.push(pattern, pattern, pattern);
  }
  if (category) {
    sql += ` AND e.category = $${idx++}`;
    params.push(category);
  }
  if (location) {
    const p1 = idx++;
    const p2 = idx++;
    sql += ` AND (LOWER(e.location_name) LIKE $${p1} OR LOWER(e.address) LIKE $${p2})`;
    const locPat = `%${String(location).toLowerCase()}%`;
    params.push(locPat, locPat);
  }
  if (dateFrom) {
    sql += ` AND e.start_at >= $${idx++}`;
    params.push(dateFrom);
  }
  if (dateTo) {
    sql += ` AND e.start_at <= $${idx++}`;
    params.push(dateTo);
  }

  sql += ' ORDER BY e.start_at ASC';
  let events = await db.queryAll(sql, params);

  if (priceType === 'free') {
    events = events.filter((e) => (e.min_price_cents ?? 0) === 0);
  } else if (priceType === 'paid') {
    events = events.filter((e) => (e.min_price_cents ?? 0) > 0);
  }

  res.json({
    events: events.map((e) => ({
      ...e,
      remaining_capacity: Math.max(0, e.max_capacity - (e.used_capacity || 0)),
      custom_fields: JSON.parse(e.custom_fields_json || '[]'),
    })),
  });
});

router.get('/mine', requireAuth, async (req, res) => {
  const db = getDb();
  await releaseExpiredReservations(db);
  let events;
  if (req.user.role === 'admin') {
    events = await db.queryAll('SELECT * FROM events ORDER BY created_at DESC');
  } else {
    events = await db.queryAll(
      `
        SELECT DISTINCT e.* FROM events e
        LEFT JOIN organization_members om ON om.organization_id = e.organization_id AND om.user_id = $1
        WHERE e.organizer_id = $1 OR om.user_id = $1
        ORDER BY e.created_at DESC
      `,
      [req.user.id]
    );
  }
  const enriched = await Promise.all(events.map((e) => enrichEvent(db, e, true)));
  res.json({ events: enriched });
});

router.get('/:id', optionalAuth, async (req, res) => {
  const db = getDb();
  await releaseExpiredReservations(db, req.params.id);
  const event = await db.queryOne('SELECT * FROM events WHERE id = $1', [req.params.id]);
  if (!event) return res.status(404).json({ error: 'Événement introuvable.' });

  const access = await getEventAccess(db, event.id, req.user);
  const isStaff = access.isCoOrganizer || access.isScanner || access.isAdmin;

  if (!isStaff && event.status !== 'published') {
    return res.status(404).json({ error: 'Événement non disponible.' });
  }
  if (!isStaff && event.visibility === 'private') {
    const code = req.query.code || '';
    if (event.private_code && code !== event.private_code) {
      return res.status(403).json({ error: 'Événement privé. Code d’accès invalide.', requiresCode: true });
    }
  }
  if (!isStaff && event.visibility === 'invite_only') {
    const allowed = JSON.parse(event.allowed_emails_json || '[]').map((x) => x.toLowerCase());
    if (!req.user || !allowed.includes(req.user.email.toLowerCase())) {
      return res.status(403).json({ error: 'Événement réservé aux personnes invitées.' });
    }
  }

  res.json({ event: await enrichEvent(db, event, isStaff) });
});

router.post('/', requireAuth, requireRole('organizer', 'admin'), async (req, res) => {
  const db = getDb();
  const body = req.body || {};
  if (!body.title || !body.start_at || !body.end_at || !body.location_name) {
    return res.status(400).json({ error: 'Titre, dates et lieu sont obligatoires.' });
  }

  let org = await db.queryOne('SELECT id FROM organizations WHERE owner_id = $1', [req.user.id]);
  if (!org) {
    const orgId = generateId('org');
    await db.execute(
      'INSERT INTO organizations (id, name, owner_id) VALUES ($1, $2, $3)',
      [orgId, `Organisation de ${req.user.name}`, req.user.id]
    );
    org = { id: orgId };
  }

  const eventId = generateId('evt');
  const status = body.status === 'published' ? 'published' : 'draft';
  const ticketTypes = Array.isArray(body.ticket_types) && body.ticket_types.length > 0
    ? body.ticket_types
    : [{ name: 'Standard', category: 'free', price_cents: 0, quantity_total: Number(body.max_capacity || 100) }];
  const syncedMaxCapacity = ticketTypes.reduce((sum, tt) => sum + Math.max(1, Number(tt.quantity_total || 50)), 0);

  await withTransaction(db, async (tx) => {
    await tx.execute(
      `
        INSERT INTO events (
          id, organization_id, organizer_id, title, description, category,
          start_at, end_at, location_name, address, banner_url, contact_email, contact_phone,
          max_capacity, registration_deadline, status, visibility, private_code, allowed_emails_json,
          require_manual_approval, refund_policy, custom_fields_json
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22)
      `,
      [
        eventId,
        org.id,
        req.user.id,
        String(body.title).trim(),
        body.description || '',
        body.category || 'Conférence',
        body.start_at,
        body.end_at,
        String(body.location_name).trim(),
        body.address || '',
        body.banner_url || '',
        body.contact_email || req.user.email,
        body.contact_phone || req.user.phone || '',
        syncedMaxCapacity,
        body.registration_deadline || null,
        status,
        body.visibility || 'public',
        body.private_code || null,
        JSON.stringify(body.allowed_emails || []),
        body.require_manual_approval ? 1 : 0,
        body.refund_policy || "Remboursement intégral jusqu'à 48h avant l'événement.",
        JSON.stringify(body.custom_fields || []),
      ]
    );

    for (const tt of ticketTypes) {
      const normalizedTier = normalizeTicketTier(tt.tier, tt.name, tt.category);
      await tx.execute(
        `
          INSERT INTO ticket_types (id, event_id, name, category, tier, description, perks_json, price_cents, quantity_total, sale_start_at, sale_end_at)
          VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
        `,
        [
          generateId('tt'),
          eventId,
          String(tt.name || 'Standard').trim(),
          tt.category || (Number(tt.price_cents || 0) > 0 ? 'paid' : 'free'),
          normalizedTier,
          tt.description || '',
          serializePerks(tt.perks ?? tt.perks_json),
          Number(tt.price_cents || 0),
          Math.max(1, Number(tt.quantity_total || 50)),
          tt.sale_start_at || null,
          tt.sale_end_at || null,
        ]
      );
    }

    if (Array.isArray(body.sessions)) {
      for (const s of body.sessions) {
        if (!s.title) continue;
        await tx.execute(
          `
            INSERT INTO event_sessions (id, event_id, title, speaker, description, start_at, end_at, room)
            VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
          `,
          [
            generateId('ses'),
            eventId,
            s.title,
            s.speaker || '',
            s.description || '',
            s.start_at || body.start_at,
            s.end_at || body.end_at,
            s.room || '',
          ]
        );
      }
    }

    await logAudit(tx, {
      actorId: req.user.id,
      actorEmail: req.user.email,
      action: 'EVENT_CREATED',
      targetType: 'event',
      targetId: eventId,
      details: { title: body.title, status },
      ipAddress: req.ip,
    });
  });

  const created = await db.queryOne('SELECT * FROM events WHERE id = $1', [eventId]);
  res.status(201).json({ event: await enrichEvent(db, created, true) });
});

router.patch('/:id', requireAuth, async (req, res) => {
  const db = getDb();
  const access = await getEventAccess(db, req.params.id, req.user);
  if (access.notFound) return res.status(404).json({ error: 'Événement introuvable.' });
  if (!access.isCoOrganizer) return res.status(403).json({ error: 'Accès refusé.' });

  const body = req.body || {};
  const current = await db.queryOne('SELECT * FROM events WHERE id = $1', [req.params.id]);

  await db.execute(
    `
      UPDATE events SET
        title = $1, description = $2, category = $3, start_at = $4, end_at = $5,
        location_name = $6, address = $7, banner_url = $8, contact_email = $9, contact_phone = $10,
        max_capacity = $11, registration_deadline = $12, visibility = $13, private_code = $14,
        allowed_emails_json = $15, require_manual_approval = $16, refund_policy = $17,
        custom_fields_json = $18, updated_at = NOW()
      WHERE id = $19
    `,
    [
      body.title ?? current.title,
      body.description ?? current.description,
      body.category ?? current.category,
      body.start_at ?? current.start_at,
      body.end_at ?? current.end_at,
      body.location_name ?? current.location_name,
      body.address ?? current.address,
      body.banner_url ?? current.banner_url,
      body.contact_email ?? current.contact_email,
      body.contact_phone ?? current.contact_phone,
      body.max_capacity !== undefined ? Number(body.max_capacity) : current.max_capacity,
      body.registration_deadline !== undefined ? body.registration_deadline : current.registration_deadline,
      body.visibility ?? current.visibility,
      body.private_code !== undefined ? body.private_code : current.private_code,
      body.allowed_emails ? JSON.stringify(body.allowed_emails) : current.allowed_emails_json,
      body.require_manual_approval !== undefined ? (body.require_manual_approval ? 1 : 0) : current.require_manual_approval,
      body.refund_policy ?? current.refund_policy,
      body.custom_fields ? JSON.stringify(body.custom_fields) : current.custom_fields_json,
      req.params.id,
    ]
  );

  const updated = await db.queryOne('SELECT * FROM events WHERE id = $1', [req.params.id]);
  res.json({ event: await enrichEvent(db, updated, true) });
});

router.post('/:id/duplicate', requireAuth, async (req, res) => {
  const db = getDb();
  const access = await getEventAccess(db, req.params.id, req.user);
  if (access.notFound) return res.status(404).json({ error: 'Événement introuvable.' });
  if (!access.isCoOrganizer) return res.status(403).json({ error: 'Accès refusé.' });

  const source = await db.queryOne('SELECT * FROM events WHERE id = $1', [req.params.id]);
  const newId = generateId('evt');

  await withTransaction(db, async (tx) => {
    await tx.execute(
      `
        INSERT INTO events (
          id, organization_id, organizer_id, title, description, category,
          start_at, end_at, location_name, address, banner_url, contact_email, contact_phone,
          max_capacity, registration_deadline, status, visibility, private_code, allowed_emails_json,
          require_manual_approval, refund_policy, custom_fields_json
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, 'draft', $16, $17, $18, $19, $20, $21)
      `,
      [
        newId,
        source.organization_id,
        req.user.id,
        `${source.title} (Copie)`,
        source.description,
        source.category,
        source.start_at,
        source.end_at,
        source.location_name,
        source.address,
        source.banner_url,
        source.contact_email,
        source.contact_phone,
        source.max_capacity,
        source.registration_deadline,
        source.visibility,
        source.private_code,
        source.allowed_emails_json,
        source.require_manual_approval,
        source.refund_policy,
        source.custom_fields_json,
      ]
    );

    const tts = await tx.queryAll('SELECT * FROM ticket_types WHERE event_id = $1', [source.id]);
    for (const tt of tts) {
      await tx.execute(
        `
          INSERT INTO ticket_types (id, event_id, name, category, tier, description, perks_json, price_cents, quantity_total, sale_start_at, sale_end_at)
          VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
        `,
        [
          generateId('tt'),
          newId,
          tt.name,
          tt.category,
          normalizeTicketTier(tt.tier, tt.name, tt.category),
          tt.description,
          tt.perks_json || '[]',
          tt.price_cents,
          tt.quantity_total,
          tt.sale_start_at,
          tt.sale_end_at,
        ]
      );
    }

    const sessions = await tx.queryAll('SELECT * FROM event_sessions WHERE event_id = $1', [source.id]);
    for (const s of sessions) {
      await tx.execute(
        `
          INSERT INTO event_sessions (id, event_id, title, speaker, description, start_at, end_at, room)
          VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
        `,
        [generateId('ses'), newId, s.title, s.speaker, s.description, s.start_at, s.end_at, s.room]
      );
    }
  });

  const created = await db.queryOne('SELECT * FROM events WHERE id = $1', [newId]);
  res.status(201).json({ event: await enrichEvent(db, created, true) });
});

router.post('/:id/status', requireAuth, async (req, res) => {
  const { status } = req.body || {};
  if (!['draft', 'published', 'unpublished', 'cancelled'].includes(status)) {
    return res.status(400).json({ error: 'Statut invalide.' });
  }
  const db = getDb();
  const access = await getEventAccess(db, req.params.id, req.user);
  if (access.notFound) return res.status(404).json({ error: 'Événement introuvable.' });
  if (!access.isCoOrganizer) return res.status(403).json({ error: 'Accès refusé.' });

  const event = await db.queryOne('SELECT * FROM events WHERE id = $1', [req.params.id]);

  await withTransaction(db, async (tx) => {
    await tx.execute(
      'UPDATE events SET status = $1, updated_at = NOW() WHERE id = $2',
      [status, req.params.id]
    );

    if (status === 'cancelled') {
      const attendees = await tx.queryAll(
        "SELECT DISTINCT attendee_email, attendee_name FROM tickets WHERE event_id = $1 AND status IN ('valid', 'reserved', 'pending')",
        [req.params.id]
      );

      await tx.execute(
        "UPDATE tickets SET status = 'cancelled' WHERE event_id = $1 AND status IN ('valid', 'reserved', 'pending')",
        [req.params.id]
      );
      await tx.execute(
        "UPDATE orders SET status = 'cancelled', updated_at = NOW() WHERE event_id = $1 AND status IN ('reserved', 'pending_approval', 'paid')",
        [req.params.id]
      );

      for (const att of attendees) {
        await sendNotification(tx, {
          eventId: req.params.id,
          recipientEmail: att.attendee_email,
          type: 'event_cancelled',
          subject: `Annulation : ${event.title}`,
          body: `Bonjour ${att.attendee_name}, l'événement "${event.title}" a été annulé. Votre billet a été invalidé conformément aux conditions.`,
        });
      }
    }

    await logAudit(tx, {
      actorId: req.user.id,
      actorEmail: req.user.email,
      action: 'EVENT_STATUS_CHANGED',
      targetType: 'event',
      targetId: req.params.id,
      details: { from: event.status, to: status },
      ipAddress: req.ip,
    });
  });

  const updated = await db.queryOne('SELECT * FROM events WHERE id = $1', [req.params.id]);
  res.json({ event: await enrichEvent(db, updated, true) });
});

router.post('/:id/ticket-types', requireAuth, async (req, res) => {
  const db = getDb();
  const access = await getEventAccess(db, req.params.id, req.user);
  if (access.notFound) return res.status(404).json({ error: 'Événement introuvable.' });
  if (!access.isCoOrganizer) return res.status(403).json({ error: 'Accès refusé.' });

  const { name, category = 'paid', tier = 'standard', description = '', perks = [], price_cents = 0, quantity_total = 50, sale_start_at = null, sale_end_at = null } = req.body || {};
  if (!name) return res.status(400).json({ error: 'Nom du type de ticket requis.' });

  const id = generateId('tt');
  const normalizedTier = normalizeTicketTier(tier, name, category);
  const qtyTotal = Math.max(1, Number(quantity_total || 1));

  await withTransaction(db, async (tx) => {
    await tx.execute(
      `
        INSERT INTO ticket_types (id, event_id, name, category, tier, description, perks_json, price_cents, quantity_total, sale_start_at, sale_end_at)
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
      `,
      [id, req.params.id, String(name).trim(), category, normalizedTier, description, serializePerks(perks), Number(price_cents), qtyTotal, sale_start_at, sale_end_at]
    );

    await tx.execute(
      `
        UPDATE events
        SET max_capacity = (SELECT COALESCE(SUM(quantity_total), 0)::int FROM ticket_types WHERE event_id = $1),
            updated_at = NOW()
        WHERE id = $1
      `,
      [req.params.id]
    );
  });

  const created = await db.queryOne('SELECT * FROM ticket_types WHERE id = $1', [id]);
  res.status(201).json({
    ticketType: {
      ...created,
      tier: normalizeTicketTier(created.tier, created.name, created.category),
      perks: parsePerks(created.perks_json),
      available: Math.max(0, created.quantity_total - created.quantity_sold - created.quantity_reserved),
    },
  });
});

router.patch('/:id/ticket-types/:ttId', requireAuth, async (req, res) => {
  const db = getDb();
  const access = await getEventAccess(db, req.params.id, req.user);
  if (access.notFound) return res.status(404).json({ error: 'Événement introuvable.' });
  if (!access.isCoOrganizer) return res.status(403).json({ error: 'Accès refusé.' });

  const existing = await db.queryOne(
    'SELECT * FROM ticket_types WHERE id = $1 AND event_id = $2',
    [req.params.ttId, req.params.id]
  );
  if (!existing) return res.status(404).json({ error: 'Catégorie de ticket introuvable.' });

  const body = req.body || {};
  const minQty = existing.quantity_sold + existing.quantity_reserved;
  const nextQty = body.quantity_total !== undefined ? Number(body.quantity_total) : existing.quantity_total;
  if (!Number.isFinite(nextQty) || nextQty < minQty || nextQty < 1) {
    return res.status(400).json({ error: `Le nombre de places ne peut pas être inférieur aux places déjà réservées/vendues (${minQty}).` });
  }

  const nextName = body.name !== undefined ? String(body.name).trim() : existing.name;
  const nextTier = body.tier !== undefined ? normalizeTicketTier(body.tier, nextName, existing.category) : existing.tier;
  const nextPrice = body.price_cents !== undefined ? Math.max(0, Number(body.price_cents)) : existing.price_cents;
  const nextDesc = body.description !== undefined ? body.description : existing.description;
  const nextPerksJson = body.perks !== undefined ? serializePerks(body.perks) : existing.perks_json;

  await withTransaction(db, async (tx) => {
    await tx.execute(
      `
        UPDATE ticket_types
        SET name = $1, tier = $2, price_cents = $3, quantity_total = $4, description = $5, perks_json = $6
        WHERE id = $7 AND event_id = $8
      `,
      [nextName, nextTier, nextPrice, nextQty, nextDesc, nextPerksJson, req.params.ttId, req.params.id]
    );

    await tx.execute(
      `
        UPDATE events
        SET max_capacity = (SELECT COALESCE(SUM(quantity_total), 0)::int FROM ticket_types WHERE event_id = $1),
            updated_at = NOW()
        WHERE id = $1
      `,
      [req.params.id]
    );
  });

  const updated = await db.queryOne('SELECT * FROM ticket_types WHERE id = $1', [req.params.ttId]);
  res.json({
    ticketType: {
      ...updated,
      tier: normalizeTicketTier(updated.tier, updated.name, updated.category),
      perks: parsePerks(updated.perks_json),
      available: Math.max(0, updated.quantity_total - updated.quantity_sold - updated.quantity_reserved),
    },
  });
});

router.post('/:id/sessions', requireAuth, async (req, res) => {
  const db = getDb();
  const access = await getEventAccess(db, req.params.id, req.user);
  if (access.notFound) return res.status(404).json({ error: 'Événement introuvable.' });
  if (!access.isCoOrganizer) return res.status(403).json({ error: 'Accès refusé.' });

  const { title, speaker = '', description = '', start_at, end_at, room = '' } = req.body || {};
  if (!title || !start_at || !end_at) return res.status(400).json({ error: 'Titre et horaires requis.' });

  const id = generateId('ses');
  await db.execute(
    `
      INSERT INTO event_sessions (id, event_id, title, speaker, description, start_at, end_at, room)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
    `,
    [id, req.params.id, title, speaker, description, start_at, end_at, room]
  );

  const session = await db.queryOne('SELECT * FROM event_sessions WHERE id = $1', [id]);
  res.status(201).json({ session });
});

router.delete('/:id/sessions/:sessionId', requireAuth, async (req, res) => {
  const db = getDb();
  const access = await getEventAccess(db, req.params.id, req.user);
  if (access.notFound) return res.status(404).json({ error: 'Événement introuvable.' });
  if (!access.isCoOrganizer) return res.status(403).json({ error: 'Accès refusé.' });
  await db.execute('DELETE FROM event_sessions WHERE id = $1 AND event_id = $2', [req.params.sessionId, req.params.id]);
  res.json({ deleted: true });
});

router.get('/:id/promos', requireAuth, async (req, res) => {
  const db = getDb();
  const access = await getEventAccess(db, req.params.id, req.user);
  if (access.notFound) return res.status(404).json({ error: 'Événement introuvable.' });
  if (!access.isCoOrganizer) return res.status(403).json({ error: 'Accès refusé.' });
  const promos = await db.queryAll('SELECT * FROM promo_codes WHERE event_id = $1', [req.params.id]);
  res.json({ promos });
});

router.post('/:id/promos', requireAuth, async (req, res) => {
  const db = getDb();
  const access = await getEventAccess(db, req.params.id, req.user);
  if (access.notFound) return res.status(404).json({ error: 'Événement introuvable.' });
  if (!access.isCoOrganizer) return res.status(403).json({ error: 'Accès refusé.' });

  const { code, discount_type = 'percent', discount_value = 10, max_uses = 100, valid_until = null } = req.body || {};
  if (!code) return res.status(400).json({ error: 'Code promo requis.' });
  const id = generateId('prm');
  try {
    await db.execute(
      `
        INSERT INTO promo_codes (id, event_id, code, discount_type, discount_value, max_uses, valid_until, active)
        VALUES ($1, $2, $3, $4, $5, $6, $7, 1)
      `,
      [id, req.params.id, String(code).trim().toUpperCase(), discount_type, Number(discount_value), Number(max_uses), valid_until]
    );
  } catch (err) {
    if (err?.code === '23505') {
      return res.status(409).json({ error: 'Ce code promo existe déjà pour cet événement.' });
    }
    throw err;
  }
  const promo = await db.queryOne('SELECT * FROM promo_codes WHERE id = $1', [id]);
  res.status(201).json({ promo });
});

router.get('/:id/team', requireAuth, async (req, res) => {
  const db = getDb();
  const access = await getEventAccess(db, req.params.id, req.user);
  if (access.notFound) return res.status(404).json({ error: 'Événement introuvable.' });
  if (!access.isCoOrganizer) return res.status(403).json({ error: 'Accès refusé.' });

  const event = await db.queryOne('SELECT organization_id FROM events WHERE id = $1', [req.params.id]);
  const members = event.organization_id
    ? await db.queryAll(
        `
          SELECT om.id, om.role, u.id AS user_id, u.name, u.email
          FROM organization_members om
          JOIN users u ON u.id = om.user_id
          WHERE om.organization_id = $1
        `,
        [event.organization_id]
      )
    : [];
  res.json({ members });
});

router.post('/:id/team', requireAuth, async (req, res) => {
  const db = getDb();
  const access = await getEventAccess(db, req.params.id, req.user);
  if (access.notFound) return res.status(404).json({ error: 'Événement introuvable.' });
  if (!access.isCoOrganizer) return res.status(403).json({ error: 'Accès refusé.' });

  const { email, name, role = 'scanner', password = 'ScannerPassword123!' } = req.body || {};
  if (!email || !['co_organizer', 'scanner'].includes(role)) {
    return res.status(400).json({ error: 'E-mail et rôle valide (co_organizer ou scanner) requis.' });
  }

  const event = await db.queryOne('SELECT organization_id FROM events WHERE id = $1', [req.params.id]);
  const normalizedEmail = String(email).trim().toLowerCase();

  const member = await withTransaction(db, async (tx) => {
    let user = await tx.queryOne('SELECT id, name, email, role FROM users WHERE email = $1', [normalizedEmail]);
    if (!user) {
      const userId = generateId('usr');
      await tx.execute(
        `
          INSERT INTO users (id, name, email, password_hash, role, status, email_verified)
          VALUES ($1, $2, $3, $4, $5, 'active', 1)
        `,
        [userId, name || normalizedEmail.split('@')[0], normalizedEmail, hashPassword(password), role === 'co_organizer' ? 'organizer' : 'scanner']
      );
      user = await tx.queryOne('SELECT id, name, email, role FROM users WHERE id = $1', [userId]);
    }

    const memberId = generateId('mem');
    await tx.execute(
      `
        INSERT INTO organization_members (id, organization_id, user_id, role)
        VALUES ($1, $2, $3, $4)
        ON CONFLICT (organization_id, user_id) DO UPDATE SET role = EXCLUDED.role
      `,
      [memberId, event.organization_id, user.id, role]
    );

    await logAudit(tx, {
      actorId: req.user.id,
      actorEmail: req.user.email,
      action: 'TEAM_MEMBER_ADDED',
      targetType: 'event',
      targetId: req.params.id,
      details: { memberEmail: normalizedEmail, role },
      ipAddress: req.ip,
    });

    return { id: memberId, user_id: user.id, name: user.name, email: user.email, role };
  });

  res.status(201).json({ member });
});

router.delete('/:id/team/:memberId', requireAuth, async (req, res) => {
  const db = getDb();
  const access = await getEventAccess(db, req.params.id, req.user);
  if (access.notFound) return res.status(404).json({ error: 'Événement introuvable.' });
  if (!access.isCoOrganizer) return res.status(403).json({ error: 'Accès refusé.' });
  await db.execute('DELETE FROM organization_members WHERE id = $1', [req.params.memberId]);
  res.json({ deleted: true });
});

export default router;
