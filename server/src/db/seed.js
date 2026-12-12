import { closeDb, getDb, initSchema, withTransaction } from './database.js';
import { generateId, generateQrToken, generateShareToken, hashPassword } from '../utils/crypto.js';

export async function seedIfEmpty(db = getDb()) {
  await initSchema();
  const row = await db.queryOne('SELECT COUNT(*)::int AS cnt FROM users');
  if ((row?.cnt || 0) > 0) return false;

  await withTransaction(db, async (tx) => {
    const adminId = 'usr_admin_demo';
    const orgaId = 'usr_orga_demo';
    const scannerId = 'usr_scanner_demo';
    const partId = 'usr_part_demo';
    const orgId = 'org_demo_1';

    const insertUserSql = `
      INSERT INTO users (id, name, email, phone, password_hash, role, status, email_verified)
      VALUES ($1, $2, $3, $4, $5, $6, 'active', 1)
    `;

    await tx.execute(insertUserSql, [adminId, 'Administrateur FestivaX', 'admin@evt.local', '+33 6 00 00 00 01', hashPassword('Admin123!'), 'admin']);
    await tx.execute(insertUserSql, [orgaId, 'Claire Martin (Organisatrice)', 'orga@evt.local', '+33 6 11 22 33 44', hashPassword('Orga123!'), 'organizer']);
    await tx.execute(insertUserSql, [scannerId, 'Lucas Bernard (Contrôleur)', 'scanner@evt.local', '+33 6 55 66 77 88', hashPassword('Scan123!'), 'scanner']);
    await tx.execute(insertUserSql, [partId, 'Amira Benali', 'participant@evt.local', '+33 6 99 88 77 66', hashPassword('Part123!'), 'participant']);

    await tx.execute('INSERT INTO organizations (id, name, owner_id) VALUES ($1, $2, $3)', [
      orgId,
      'FestivaX Studio Events',
      orgaId,
    ]);
    await tx.execute(
      'INSERT INTO organization_members (id, organization_id, user_id, role) VALUES ($1, $2, $3, $4)',
      [generateId('mem'), orgId, scannerId, 'scanner']
    );

    const in15Days = new Date(Date.now() + 15 * 86400_000).toISOString();
    const in15DaysEnd = new Date(Date.now() + 15 * 86400_000 + 8 * 3600_000).toISOString();
    const in30Days = new Date(Date.now() + 30 * 86400_000).toISOString();
    const in30DaysEnd = new Date(Date.now() + 30 * 86400_000 + 6 * 3600_000).toISOString();
    const in7Days = new Date(Date.now() + 7 * 86400_000).toISOString();
    const in7DaysEnd = new Date(Date.now() + 7 * 86400_000 + 3 * 3600_000).toISOString();

    const evt1 = 'evt_tech_summit';
    const evt2 = 'evt_nuits_electro';
    const evt3 = 'evt_atelier_ia';

    await tx.execute(
      `
        INSERT INTO events (
          id, organization_id, organizer_id, title, description, category,
          start_at, end_at, location_name, address, banner_url, contact_email,
          max_capacity, status, visibility, custom_fields_json
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, 'published', 'public', $14)
      `,
      [
        evt1,
        orgId,
        orgaId,
        'Tech Summit Paris 2027',
        'La grande conférence annuelle dédiée au Cloud, à l’IA appliquée et à la Cybersécurité. Keynotes, ateliers pratiques et networking.',
        'Conférence',
        in15Days,
        in15DaysEnd,
        'Palais des Congrès - Porte Maillot',
        '2 Place de la Porte Maillot, 75017 Paris',
        'https://images.unsplash.com/photo-1540575467063-178a50c2df87?auto=format&fit=crop&w=1200&q=80',
        'contact@evt.local',
        300,
        JSON.stringify([
          { id: 'company', label: 'Entreprise / Organisation', required: true },
          { id: 'diet', label: 'Préférence alimentaire', required: false },
        ]),
      ]
    );

    await tx.execute(
      `
        INSERT INTO events (
          id, organization_id, organizer_id, title, description, category,
          start_at, end_at, location_name, address, banner_url, contact_email,
          max_capacity, status, visibility, custom_fields_json
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, 'published', 'public', '[]')
      `,
      [
        evt2,
        orgId,
        orgaId,
        'Festival Nuits Électro Lyon',
        'Une soirée immersive avec 6 artistes internationaux, scénographie laser et son spatialisé.',
        'Concert',
        in30Days,
        in30DaysEnd,
        'Halle Tony Garnier',
        '20 Place Docteurs Charles et Christophe Mérieux, 69007 Lyon',
        'https://images.unsplash.com/photo-1470229722913-7c0e2dbbafd3?auto=format&fit=crop&w=1200&q=80',
        'contact@evt.local',
        500,
      ]
    );

    await tx.execute(
      `
        INSERT INTO events (
          id, organization_id, organizer_id, title, description, category,
          start_at, end_at, location_name, address, banner_url, contact_email,
          max_capacity, status, visibility, custom_fields_json
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, 'published', 'public', '[]')
      `,
      [
        evt3,
        orgId,
        orgaId,
        'Atelier Product Design & IA',
        'Session pratique de 3 heures pour concevoir des interfaces accessibles et rapides en équipe produit.',
        'Formation',
        in7Days,
        in7DaysEnd,
        'Campus Numérique Station F',
        '5 Parvis Alan Turing, 75013 Paris',
        'https://images.unsplash.com/photo-1515187029135-18ee286d815b?auto=format&fit=crop&w=1200&q=80',
        'contact@evt.local',
        40,
      ]
    );

    // Sessions pour Tech Summit
    const sesSql = `
      INSERT INTO event_sessions (id, event_id, title, speaker, description, start_at, end_at, room)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
    `;
    await tx.execute(sesSql, [
      generateId('ses'),
      evt1,
      'Keynote d’ouverture : Architectures Résilientes',
      'Dr. Sophie Laurent',
      'Retour d’expérience sur la haute disponibilité à grande échelle.',
      in15Days,
      new Date(new Date(in15Days).getTime() + 5400_000).toISOString(),
      'Amphithéâtre A',
    ]);
    await tx.execute(sesSql, [
      generateId('ses'),
      evt1,
      'Sécurité des API & Signatures Cryptographiques',
      'Marc Lefèvre',
      'Bonnes pratiques HMAC, JWT et contrôle d’accès zéro confiance.',
      new Date(new Date(in15Days).getTime() + 7200_000).toISOString(),
      new Date(new Date(in15Days).getTime() + 10800_000).toISOString(),
      'Salle B2',
    ]);

    // Types de tickets
    const ttSql = `
      INSERT INTO ticket_types (id, event_id, name, category, tier, description, perks_json, price_cents, quantity_total, quantity_sold)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
    `;
    const tt1Early = 'tt_tech_early';
    await tx.execute(ttSql, [
      tt1Early, evt1, 'Early Bird', 'early_bird', 'standard',
      'Accès classique à l’événement à tarif préférentiel',
      JSON.stringify(['Accès complet aux conférences', 'Badge participant']),
      150000, 80, 1,
    ]);
    await tx.execute(ttSql, [
      'tt_tech_std', evt1, 'Pass Conférence Standard', 'paid', 'standard',
      'Accès classique à l’événement',
      JSON.stringify(['Accès complet aux conférences', 'Pauses café incluses']),
      250000, 170, 0,
    ]);
    await tx.execute(ttSql, [
      'tt_tech_vip', evt1, 'Pass VIP Backstage', 'vip', 'vip',
      'Accès privilégié avec des avantages supplémentaires',
      JSON.stringify(['Accès coupe-file', 'Carré VIP & déjeuner intervenants', 'Replay HD inclus']),
      500000, 50, 0,
    ]);
    await tx.execute(ttSql, [
      'tt_electro_fosse', evt2, 'Standard Fosse', 'paid', 'standard',
      'Accès classique à l’événement',
      JSON.stringify(['Accès fosse principale', 'Bar & restauration sur place']),
      100000, 350, 0,
    ]);
    await tx.execute(ttSql, [
      'tt_electro_vip', evt2, 'Carré VIP Mezzanine', 'vip', 'vip',
      'Accès privilégié avec des avantages supplémentaires',
      JSON.stringify(['Entrée prioritaire', 'Vue panoramique mezzanine', 'Bar VIP dédié']),
      250000, 100, 0,
    ]);
    await tx.execute(ttSql, [
      'tt_electro_vvip', evt2, 'Pass VVIP Prestige', 'vip', 'vvip',
      'Accès exclusif avec des privilèges premium',
      JSON.stringify(['Salon privé Backstage', 'Service conciergerie & accueil personnalisé', 'Boissons & cocktail offerts']),
      450000, 50, 0,
    ]);
    await tx.execute(ttSql, [
      'tt_atelier_free', evt3, 'Inscription Gratuite', 'free', 'standard',
      'Accès classique à l’atelier sur inscription',
      JSON.stringify(['Support de formation inclus', 'Certificat de participation']),
      0, 40, 1,
    ]);

    // Code promo
    await tx.execute(
      `
        INSERT INTO promo_codes (id, event_id, code, discount_type, discount_value, max_uses, active)
        VALUES ($1, $2, 'EVT20', 'percent', 20, 50, 1)
      `,
      [generateId('prm'), evt1]
    );

    // Commandes et tickets de démonstration
    const ord1 = 'ord_demo_1';
    await tx.execute(
      `
        INSERT INTO orders (
          id, order_number, event_id, user_id, buyer_name, buyer_email, buyer_phone,
          is_guest, subtotal_cents, fee_cents, total_cents, currency, status,
          payment_method, payment_channel, payment_operator, payment_reference, paid_at
        ) VALUES ($1, 'CMD-DEMO0001', $2, $3, 'Amira Benali', 'participant@evt.local', '+33 6 99 88 77 66', 0, 150000, 7500, 150000, 'GNF', 'paid', 'mobile_money', 'online_mobile_money', 'orange_money', 'TX-DEMO0001', NOW())
      `,
      [ord1, evt1, partId]
    );

    await tx.execute(
      `
        INSERT INTO payments (
          id, order_id, provider, reference, external_reference, method, channel, operator,
          verified_via, amount_cents, currency, status, receipt_number, paid_at
        )
        VALUES ($1, $2, 'orange_money', 'TX-DEMO0001', 'OM-DEMO0001', 'mobile_money', 'online_mobile_money', 'orange_money', 'webhook_hmac', 150000, 'GNF', 'paid', 'REC-2026-DEMO01', NOW())
      `,
      [generateId('pay'), ord1]
    );

    const tkt1 = 'tkt_demo_1';
    await tx.execute(
      `
        INSERT INTO tickets (
          id, ticket_number, order_id, event_id, ticket_type_id,
          attendee_name, attendee_email, attendee_phone, attendee_user_id, attributed_at, qr_token, share_token, status
        ) VALUES ($1, 'EVT-2026-0001', $2, $3, $4, 'Amira Benali', 'participant@evt.local', '+33 6 99 88 77 66', $5, NOW(), $6, $7, 'valid')
      `,
      [tkt1, ord1, evt1, tt1Early, partId, generateQrToken(tkt1, evt1), generateShareToken()]
    );

    const ord2 = 'ord_demo_2';
    await tx.execute(
      `
        INSERT INTO orders (
          id, order_number, event_id, user_id, buyer_name, buyer_email, buyer_phone,
          is_guest, subtotal_cents, fee_cents, total_cents, currency, status, payment_method
        ) VALUES ($1, 'CMD-DEMO0002', $2, $3, 'Amira Benali', 'participant@evt.local', '+33 6 99 88 77 66', 0, 0, 0, 0, 'GNF', 'paid', 'free')
      `,
      [ord2, evt3, partId]
    );

    const tkt2 = 'tkt_demo_2';
    await tx.execute(
      `
        INSERT INTO tickets (
          id, ticket_number, order_id, event_id, ticket_type_id,
          attendee_name, attendee_email, attendee_phone, attendee_user_id, attributed_at, qr_token, share_token, status
        ) VALUES ($1, 'EVT-2026-0002', $2, $3, 'tt_atelier_free', 'Amira Benali', 'participant@evt.local', '+33 6 99 88 77 66', $4, NOW(), $5, $6, 'valid')
      `,
      [tkt2, ord2, evt3, partId, generateQrToken(tkt2, evt3), generateShareToken()]
    );
  });

  return true;
}

if (process.argv[1] && process.argv[1].endsWith('seed.js')) {
  try {
    const seeded = await seedIfEmpty();
    console.log(seeded ? 'Base PostgreSQL initialisée avec les données de démonstration.' : 'La base PostgreSQL contient déjà des données.');
  } finally {
    await closeDb();
  }
}
