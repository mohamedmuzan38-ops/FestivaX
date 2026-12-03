import { getDb, withTransaction } from './database.js';
import { generateId, generateQrToken, generateShareToken, generateTicketNumber, hashPassword } from '../utils/crypto.js';

export function seedIfEmpty(db = getDb()) {
  const userCount = db.prepare('SELECT COUNT(*) AS cnt FROM users').get().cnt;
  if (userCount > 0) return false;

  withTransaction(db, () => {
    const adminId = 'usr_admin_demo';
    const orgaId = 'usr_orga_demo';
    const scannerId = 'usr_scanner_demo';
    const partId = 'usr_part_demo';
    const orgId = 'org_demo_1';

    const insertUser = db.prepare(`
      INSERT INTO users (id, name, email, phone, password_hash, role, status, email_verified)
      VALUES (?, ?, ?, ?, ?, ?, 'active', 1)
    `);

    insertUser.run(adminId, 'Administrateur FestivaX', 'admin@evt.local', '+33 6 00 00 00 01', hashPassword('Admin123!'), 'admin');
    insertUser.run(orgaId, 'Claire Martin (Organisatrice)', 'orga@evt.local', '+33 6 11 22 33 44', hashPassword('Orga123!'), 'organizer');
    insertUser.run(scannerId, 'Lucas Bernard (Contrôleur)', 'scanner@evt.local', '+33 6 55 66 77 88', hashPassword('Scan123!'), 'scanner');
    insertUser.run(partId, 'Amira Benali', 'participant@evt.local', '+33 6 99 88 77 66', hashPassword('Part123!'), 'participant');

    db.prepare('INSERT INTO organizations (id, name, owner_id) VALUES (?, ?, ?)').run(
      orgId,
      'FestivaX Studio Events',
      orgaId
    );
    db.prepare('INSERT INTO organization_members (id, organization_id, user_id, role) VALUES (?, ?, ?, ?)').run(
      generateId('mem'),
      orgId,
      scannerId,
      'scanner'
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

    db.prepare(`
      INSERT INTO events (
        id, organization_id, organizer_id, title, description, category,
        start_at, end_at, location_name, address, banner_url, contact_email,
        max_capacity, status, visibility, custom_fields_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'published', 'public', ?)
    `).run(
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
      ])
    );

    db.prepare(`
      INSERT INTO events (
        id, organization_id, organizer_id, title, description, category,
        start_at, end_at, location_name, address, banner_url, contact_email,
        max_capacity, status, visibility, custom_fields_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'published', 'public', '[]')
    `).run(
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
      500
    );

    db.prepare(`
      INSERT INTO events (
        id, organization_id, organizer_id, title, description, category,
        start_at, end_at, location_name, address, banner_url, contact_email,
        max_capacity, status, visibility, custom_fields_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'published', 'public', '[]')
    `).run(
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
      40
    );

    // Sessions pour Tech Summit
    db.prepare(`
      INSERT INTO event_sessions (id, event_id, title, speaker, description, start_at, end_at, room)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      generateId('ses'),
      evt1,
      'Keynote d’ouverture : Architectures Résilientes',
      'Dr. Sophie Laurent',
      'Retour d’expérience sur la haute disponibilité à grande échelle.',
      in15Days,
      new Date(new Date(in15Days).getTime() + 5400_000).toISOString(),
      'Amphithéâtre A'
    );
    db.prepare(`
      INSERT INTO event_sessions (id, event_id, title, speaker, description, start_at, end_at, room)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      generateId('ses'),
      evt1,
      'Sécurité des API & Signatures Cryptographiques',
      'Marc Lefèvre',
      'Bonnes pratiques HMAC, JWT et contrôle d’accès zéro confiance.',
      new Date(new Date(in15Days).getTime() + 7200_000).toISOString(),
      new Date(new Date(in15Days).getTime() + 10800_000).toISOString(),
      'Salle B2'
    );

    // Types de tickets
    const tt1Early = 'tt_tech_early';
    const tt1Std = 'tt_tech_std';
    const tt1Vip = 'tt_tech_vip';
    db.prepare(`
      INSERT INTO ticket_types (id, event_id, name, category, tier, description, perks_json, price_cents, quantity_total, quantity_sold)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      tt1Early,
      evt1,
      'Early Bird',
      'early_bird',
      'standard',
      'Accès classique à l’événement à tarif préférentiel',
      JSON.stringify(['Accès complet aux conférences', 'Badge participant']),
      150000,
      80,
      1
    );
    db.prepare(`
      INSERT INTO ticket_types (id, event_id, name, category, tier, description, perks_json, price_cents, quantity_total, quantity_sold)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      tt1Std,
      evt1,
      'Pass Conférence Standard',
      'paid',
      'standard',
      'Accès classique à l’événement',
      JSON.stringify(['Accès complet aux conférences', 'Pauses café incluses']),
      250000,
      170,
      0
    );
    db.prepare(`
      INSERT INTO ticket_types (id, event_id, name, category, tier, description, perks_json, price_cents, quantity_total, quantity_sold)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      tt1Vip,
      evt1,
      'Pass VIP Backstage',
      'vip',
      'vip',
      'Accès privilégié avec des avantages supplémentaires',
      JSON.stringify(['Accès coupe-file', 'Carré VIP & déjeuner intervenants', 'Replay HD inclus']),
      500000,
      50,
      0
    );

    db.prepare(`
      INSERT INTO ticket_types (id, event_id, name, category, tier, description, perks_json, price_cents, quantity_total, quantity_sold)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      'tt_electro_fosse',
      evt2,
      'Standard Fosse',
      'paid',
      'standard',
      'Accès classique à l’événement',
      JSON.stringify(['Accès fosse principale', 'Bar & restauration sur place']),
      100000,
      350,
      0
    );
    db.prepare(`
      INSERT INTO ticket_types (id, event_id, name, category, tier, description, perks_json, price_cents, quantity_total, quantity_sold)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      'tt_electro_vip',
      evt2,
      'Carré VIP Mezzanine',
      'vip',
      'vip',
      'Accès privilégié avec des avantages supplémentaires',
      JSON.stringify(['Entrée prioritaire', 'Vue panoramique mezzanine', 'Bar VIP dédié']),
      250000,
      100,
      0
    );
    db.prepare(`
      INSERT INTO ticket_types (id, event_id, name, category, tier, description, perks_json, price_cents, quantity_total, quantity_sold)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      'tt_electro_vvip',
      evt2,
      'Pass VVIP Prestige',
      'vip',
      'vvip',
      'Accès exclusif avec des privilèges premium',
      JSON.stringify(['Salon privé Backstage', 'Service conciergerie & accueil personnalisé', 'Boissons & cocktail offerts']),
      450000,
      50,
      0
    );

    db.prepare(`
      INSERT INTO ticket_types (id, event_id, name, category, tier, description, perks_json, price_cents, quantity_total, quantity_sold)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      'tt_atelier_free',
      evt3,
      'Inscription Gratuite',
      'free',
      'standard',
      'Accès classique à l’atelier sur inscription',
      JSON.stringify(['Support de formation inclus', 'Certificat de participation']),
      0,
      40,
      1
    );

    // Code promo
    db.prepare(`
      INSERT INTO promo_codes (id, event_id, code, discount_type, discount_value, max_uses, active)
      VALUES (?, ?, 'EVT20', 'percent', 20, 50, 1)
    `).run(generateId('prm'), evt1);

    // Commande et ticket valide pour le participant de démo
    const ord1 = 'ord_demo_1';
    db.prepare(`
      INSERT INTO orders (
        id, order_number, event_id, user_id, buyer_name, buyer_email, buyer_phone,
        is_guest, subtotal_cents, fee_cents, total_cents, currency, status, payment_method
      ) VALUES (?, 'CMD-DEMO0001', ?, ?, 'Amira Benali', 'participant@evt.local', '+33 6 99 88 77 66', 0, 150000, 7500, 150000, 'GNF', 'paid', 'card')
    `).run(ord1, evt1, partId);

    db.prepare(`
      INSERT INTO payments (id, order_id, provider, reference, method, amount_cents, currency, status, receipt_number)
      VALUES (?, ?, 'evt-pay-sim', 'TX-DEMO0001', 'card', 150000, 'GNF', 'paid', 'REC-2026-DEMO01')
    `).run(generateId('pay'), ord1);

    const tkt1 = 'tkt_demo_1';
    db.prepare(`
      INSERT INTO tickets (
        id, ticket_number, order_id, event_id, ticket_type_id,
        attendee_name, attendee_email, attendee_phone, qr_token, share_token, status
      ) VALUES (?, 'EVT-2026-0001', ?, ?, ?, 'Amira Benali', 'participant@evt.local', '+33 6 99 88 77 66', ?, ?, 'valid')
    `).run(tkt1, ord1, evt1, tt1Early, generateQrToken(tkt1, evt1), generateShareToken());

    const ord2 = 'ord_demo_2';
    db.prepare(`
      INSERT INTO orders (
        id, order_number, event_id, user_id, buyer_name, buyer_email, buyer_phone,
        is_guest, subtotal_cents, fee_cents, total_cents, currency, status, payment_method
      ) VALUES (?, 'CMD-DEMO0002', ?, ?, 'Amira Benali', 'participant@evt.local', '+33 6 99 88 77 66', 0, 0, 0, 0, 'GNF', 'paid', 'free')
    `).run(ord2, evt3, partId);

    const tkt2 = 'tkt_demo_2';
    db.prepare(`
      INSERT INTO tickets (
        id, ticket_number, order_id, event_id, ticket_type_id,
        attendee_name, attendee_email, attendee_phone, qr_token, share_token, status
      ) VALUES (?, 'EVT-2026-0002', ?, ?, 'tt_atelier_free', 'Amira Benali', 'participant@evt.local', '+33 6 99 88 77 66', ?, ?, 'valid')
    `).run(tkt2, ord2, evt3, generateQrToken(tkt2, evt3), generateShareToken());
  });

  return true;
}

if (process.argv[1] && process.argv[1].endsWith('seed.js')) {
  const seeded = seedIfEmpty();
  console.log(seeded ? 'Base initialisée avec les données de démonstration.' : 'La base contient déjà des données.');
}
