import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { closeDb, getDb, setTestSchema } from '../src/db/database.js';
import { createApp } from '../src/index.js';
import { releaseExpiredReservations } from '../src/services/reservationService.js';

let server;
let baseUrl;
let db;
let testSchema;

async function api(path, { method = 'GET', body, token } = {}) {
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const contentType = res.headers.get('content-type') || '';
  if (contentType.includes('application/json')) {
    return { status: res.status, data: await res.json() };
  }
  const buf = Buffer.from(await res.arrayBuffer());
  return { status: res.status, buffer: buf, headers: res.headers };
}

test.before(async () => {
  process.env.NODE_ENV = 'test';
  testSchema = `festivax_test_${Date.now()}`;
  await getDb().exec(`CREATE SCHEMA IF NOT EXISTS "${testSchema}"`);
  setTestSchema(testSchema);
  db = getDb();
  const app = await createApp({ skipSeed: false });
  server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  baseUrl = `http://127.0.0.1:${port}`;
});

test.after(async () => {
  if (server) {
    await new Promise((resolve) => server.close(resolve));
  }
  try {
    setTestSchema(null);
    if (testSchema) {
      await getDb().exec(`DROP SCHEMA IF EXISTS "${testSchema}" CASCADE`);
    }
  } finally {
    await closeDb();
  }
});

test('Auth, RBAC, création événement, réservation groupée, paiement et PDF', async () => {
  const orgaLogin = await api('/api/auth/login', {
    method: 'POST',
    body: { email: 'orga@evt.local', password: 'Orga123!' },
  });
  assert.equal(orgaLogin.status, 200);
  const orgaToken = orgaLogin.data.token;

  const partLogin = await api('/api/auth/login', {
    method: 'POST',
    body: { email: 'participant@evt.local', password: 'Part123!' },
  });
  assert.equal(partLogin.status, 200);
  const partToken = partLogin.data.token;

  // Un participant ne peut pas accéder au panneau admin
  const forbiddenAdmin = await api('/api/admin/overview', { token: partToken });
  assert.equal(forbiddenAdmin.status, 403);

  // Création d'un événement limité à 2 places
  const createEv = await api('/api/events', {
    method: 'POST',
    token: orgaToken,
    body: {
      title: 'Conférence Test Capacité',
      start_at: new Date(Date.now() + 86400_000).toISOString(),
      end_at: new Date(Date.now() + 90000_000).toISOString(),
      location_name: 'Paris',
      max_capacity: 2,
      status: 'published',
      ticket_types: [{ name: 'Standard', category: 'paid', price_cents: 100000, quantity_total: 2 }],
    },
  });
  assert.equal(createEv.status, 201);
  const eventId = createEv.data.event.id;
  const ttId = createEv.data.event.ticket_types[0].id;

  // Code promo -50%
  const promoRes = await api(`/api/events/${eventId}/promos`, {
    method: 'POST',
    token: orgaToken,
    body: { code: 'HALF50', discount_type: 'percent', discount_value: 50, max_uses: 5 },
  });
  assert.equal(promoRes.status, 201);

  // Inscription invité de 2 personnes (atteint la capacité max)
  const reserveRes = await api('/api/orders/reserve', {
    method: 'POST',
    body: {
      eventId,
      buyerName: 'Invité Test',
      buyerEmail: 'invite@test.local',
      promoCode: 'HALF50',
      items: [
        {
          ticketTypeId: ttId,
          attendees: [
            { name: 'Alice Dupont', email: 'alice@test.local' },
            { name: 'Bob Martin', email: 'bob@test.local' },
          ],
        },
      ],
    },
  });
  assert.equal(reserveRes.status, 201);
  assert.equal(reserveRes.data.order.currency, 'GNF');
  assert.equal(reserveRes.data.order.total_cents, 100000); // 2 * 100000 * 50%
  assert.equal(reserveRes.data.tickets.length, 2);

  // Anti-survente : une 3e place doit échouer (409)
  const oversell = await api('/api/orders/reserve', {
    method: 'POST',
    body: {
      eventId,
      buyerName: 'Troisième',
      buyerEmail: 'trois@test.local',
      items: [{ ticketTypeId: ttId, quantity: 1 }],
    },
  });
  assert.equal(oversell.status, 409);

  // Paiement et génération PDF
  const payRes = await api(`/api/orders/${reserveRes.data.order.id}/pay`, {
    method: 'POST',
    body: { method: 'card' },
  });
  assert.equal(payRes.status, 200);
  assert.equal(payRes.data.order.status, 'paid');
  assert.equal(payRes.data.tickets[0].status, 'valid');

  const pdfRes = await api(`/api/tickets/${payRes.data.tickets[0].id}/pdf`);
  assert.equal(pdfRes.status, 200);
  assert.equal(pdfRes.buffer.slice(0, 5).toString(), '%PDF-');
});

test('Sécurité QR HMAC, anti-double-scan, mauvais événement, transfert et mode hors-ligne', async () => {
  const scannerLogin = await api('/api/auth/login', {
    method: 'POST',
    body: { email: 'scanner@evt.local', password: 'Scan123!' },
  });
  const scannerToken = scannerLogin.data.token;

  const partLogin = await api('/api/auth/login', {
    method: 'POST',
    body: { email: 'participant@evt.local', password: 'Part123!' },
  });
  const partToken = partLogin.data.token;

  const myTickets = await api('/api/tickets/mine', { token: partToken });
  const summitTicket = myTickets.data.tickets.find((t) => t.event_id === 'evt_tech_summit');
  assert.ok(summitTicket);

  // 1. QR falsifié
  const forged = await api('/api/scan', {
    method: 'POST',
    token: scannerToken,
    body: { eventId: 'evt_tech_summit', qrToken: 'EVT1.fake.evt_tech_summit.123.deadbeef' },
  });
  assert.equal(forged.data.result, 'invalid');

  // 2. Mauvais événement
  const wrongEv = await api('/api/scan', {
    method: 'POST',
    token: scannerToken,
    body: { eventId: 'evt_nuits_electro', qrToken: summitTicket.qr_token },
  });
  assert.equal(wrongEv.data.result, 'wrong_event');

  // 3. Transfert de billet : l'ancien QR token est révoqué !
  const oldQr = summitTicket.qr_token;
  const transferRes = await api(`/api/tickets/${summitTicket.id}/transfer`, {
    method: 'POST',
    token: partToken,
    body: { attendeeName: 'Karim Nouveau', attendeeEmail: 'karim@evt.local' },
  });
  assert.equal(transferRes.status, 200);
  const newQr = transferRes.data.ticket.qr_token;
  assert.notEqual(newQr, oldQr);

  const scanOld = await api('/api/scan', {
    method: 'POST',
    token: scannerToken,
    body: { eventId: 'evt_tech_summit', qrToken: oldQr },
  });
  assert.equal(scanOld.data.result, 'invalid');

  // 4. Pack hors-ligne téléchargé avant le scan en ligne
  const bundle = await api('/api/scan/events/evt_tech_summit/offline-bundle', { token: scannerToken });
  assert.equal(bundle.status, 200);
  assert.ok(bundle.data.tickets.some((t) => t.qr_token === newQr));

  // 5. Premier scan valide, deuxième scan refusé (already_used)
  const firstScan = await api('/api/scan', {
    method: 'POST',
    token: scannerToken,
    body: { eventId: 'evt_tech_summit', qrToken: newQr, entryPoint: 'Porte A' },
  });
  assert.equal(firstScan.data.result, 'valid');

  const secondScan = await api('/api/scan', {
    method: 'POST',
    token: scannerToken,
    body: { eventId: 'evt_tech_summit', qrToken: newQr, entryPoint: 'Porte B' },
  });
  assert.equal(secondScan.data.result, 'already_used');

  // 6. Sync hors-ligne sur un ticket déjà scanné en ligne -> conflit détecté
  const syncRes = await api('/api/scan/events/evt_tech_summit/offline-sync', {
    method: 'POST',
    token: scannerToken,
    body: {
      scans: [{ clientScanId: 'off_conflict_1', qrToken: newQr, entryPoint: 'Offline Gate', scannedAt: new Date().toISOString() }],
    },
  });
  assert.equal(syncRes.data.syncedCount, 0);
  assert.equal(syncRes.data.conflictCount, 1);
  assert.equal(syncRes.data.conflicts[0].result, 'already_used');
});

test('Expiration réservation 10 min, liste d’attente, dashboard et export CSV', async () => {
  const orgaLogin = await api('/api/auth/login', {
    method: 'POST',
    body: { email: 'orga@evt.local', password: 'Orga123!' },
  });
  const orgaToken = orgaLogin.data.token;

  const createEv = await api('/api/events', {
    method: 'POST',
    token: orgaToken,
    body: {
      title: 'Événement Expiration & Waitlist',
      start_at: new Date(Date.now() + 86400_000).toISOString(),
      end_at: new Date(Date.now() + 90000_000).toISOString(),
      location_name: 'Lyon',
      max_capacity: 1,
      status: 'published',
      ticket_types: [{ name: 'Unique', category: 'paid', price_cents: 1500, quantity_total: 1 }],
    },
  });
  const eventId = createEv.data.event.id;
  const ttId = createEv.data.event.ticket_types[0].id;

  const res1 = await api('/api/orders/reserve', {
    method: 'POST',
    body: { eventId, buyerName: 'Lent', buyerEmail: 'lent@test.local', items: [{ ticketTypeId: ttId, quantity: 1 }] },
  });
  assert.equal(res1.status, 201);

  // Inscription liste d'attente pendant que l'événement est complet
  const wl = await api('/api/orders/waitlist', {
    method: 'POST',
    body: { eventId, ticketTypeId: ttId, name: 'Attente', email: 'attente@test.local' },
  });
  assert.equal(wl.status, 201);

  // Simuler expiration de la réservation
  await db.execute("UPDATE orders SET reserved_until = '2020-01-01T00:00:00.000Z' WHERE id = $1", [res1.data.order.id]);
  const released = await releaseExpiredReservations(db, eventId);
  assert.equal(released, 1);

  const wlRow = await db.queryOne('SELECT status FROM waitlist WHERE id = $1', [wl.data.entry.id]);
  assert.equal(wlRow.status, 'notified');

  // La place libérée peut être réservée à nouveau
  const res2 = await api('/api/orders/reserve', {
    method: 'POST',
    body: { eventId, buyerName: 'Attente', buyerEmail: 'attente@test.local', items: [{ ticketTypeId: ttId, quantity: 1 }] },
  });
  assert.equal(res2.status, 201);

  // Dashboard & Export CSV
  const dash = await api(`/api/dashboard/events/${eventId}`, { token: orgaToken });
  assert.equal(dash.status, 200);
  const csv = await api(`/api/dashboard/events/${eventId}/export?type=attendees`, { token: orgaToken });
  assert.equal(csv.status, 200);
  assert.ok(csv.buffer.toString('utf8').includes('Attente'));
});

test('Administration : modération et suppression définitive d’un événement', async () => {
  const adminLogin = await api('/api/auth/login', {
    method: 'POST',
    body: { email: 'admin@evt.local', password: 'Admin123!' },
  });
  assert.equal(adminLogin.status, 200);
  const adminToken = adminLogin.data.token;

  const orgaLogin = await api('/api/auth/login', {
    method: 'POST',
    body: { email: 'orga@evt.local', password: 'Orga123!' },
  });
  const orgaToken = orgaLogin.data.token;

  const createEv = await api('/api/events', {
    method: 'POST',
    token: orgaToken,
    body: {
      title: 'Événement À Supprimer Admin',
      start_at: new Date(Date.now() + 86400_000).toISOString(),
      end_at: new Date(Date.now() + 90000_000).toISOString(),
      location_name: 'Conakry',
      max_capacity: 50,
      status: 'published',
    },
  });
  assert.equal(createEv.status, 201);
  const eventId = createEv.data.event.id;

  // Un organisateur ne peut pas appeler DELETE /api/admin/events/:id
  const forbiddenDel = await api(`/api/admin/events/${eventId}`, {
    method: 'DELETE',
    token: orgaToken,
  });
  assert.equal(forbiddenDel.status, 403);

  // L'admin peut modérer puis supprimer définitivement l'événement
  const modRes = await api(`/api/admin/events/${eventId}`, {
    method: 'PATCH',
    token: adminToken,
    body: { status: 'unpublished' },
  });
  assert.equal(modRes.status, 200);

  const delRes = await api(`/api/admin/events/${eventId}`, {
    method: 'DELETE',
    token: adminToken,
  });
  assert.equal(delRes.status, 200);
  assert.equal(delRes.data.deleted, true);

  const checkEv = await api(`/api/events/${eventId}`);
  assert.equal(checkEv.status, 404);
});

test('Upload d’affiche événement (PNG) et association à un événement', async () => {
  const orgaLogin = await api('/api/auth/login', {
    method: 'POST',
    body: { email: 'orga@evt.local', password: 'Orga123!' },
  });
  const orgaToken = orgaLogin.data.token;

  // Petit PNG 1x1 valide en base64
  const tinyPng = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
  const up = await api('/api/events/upload-banner', {
    method: 'POST',
    token: orgaToken,
    body: { filename: 'affiche.png', dataUrl: tinyPng },
  });
  assert.equal(up.status, 201);
  assert.ok(up.data.banner_url.startsWith('/uploads/banner_'));

  const ev = await api('/api/events', {
    method: 'POST',
    token: orgaToken,
    body: {
      title: 'Événement avec affiche',
      start_at: new Date(Date.now() + 86400_000).toISOString(),
      end_at: new Date(Date.now() + 90000_000).toISOString(),
      location_name: 'Conakry',
      banner_url: up.data.banner_url,
      status: 'published',
    },
  });
  assert.equal(ev.status, 201);
  assert.equal(ev.data.event.banner_url, up.data.banner_url);
});

test('Catégories Standard, VIP et VVIP avec avantages, disponibilité, QR unique et PDF', async () => {
  const orgaLogin = await api('/api/auth/login', {
    method: 'POST',
    body: { email: 'orga@evt.local', password: 'Orga123!' },
  });
  const orgaToken = orgaLogin.data.token;

  const createEv = await api('/api/events', {
    method: 'POST',
    token: orgaToken,
    body: {
      title: 'Concert Live Conakry',
      start_at: new Date(Date.now() + 10 * 86400_000).toISOString(),
      end_at: new Date(Date.now() + 10 * 86400_000 + 14400_000).toISOString(),
      location_name: 'Esplanade du Palais du Peuple',
      max_capacity: 630,
      status: 'published',
      ticket_types: [
        {
          name: 'Standard',
          tier: 'standard',
          description: 'Accès classique à l’événement',
          perks: ['Accès général'],
          price_cents: 50000,
          quantity_total: 500,
        },
        {
          name: 'VIP',
          tier: 'vip',
          description: 'Accès privilégié avec des avantages supplémentaires',
          perks: ['Entrée coupe-file', 'Zone VIP'],
          price_cents: 150000,
          quantity_total: 100,
        },
        {
          name: 'VVIP',
          tier: 'vvip',
          description: 'Accès exclusif avec des privilèges premium',
          perks: ['Backstage', 'Cocktail premium'],
          price_cents: 300000,
          quantity_total: 30,
        },
      ],
    },
  });
  assert.equal(createEv.status, 201);
  const tts = createEv.data.event.ticket_types;
  assert.equal(tts.length, 3);
  assert.deepEqual(tts.map((t) => t.tier), ['standard', 'vip', 'vvip']);
  assert.deepEqual(tts[2].perks, ['Backstage', 'Cocktail premium']);

  // Réservation combinée Standard + VIP + VVIP
  const reserve = await api('/api/orders/reserve', {
    method: 'POST',
    body: {
      eventId: createEv.data.event.id,
      buyerName: 'Mamadou Diallo',
      buyerEmail: 'mamadou@test.gn',
      buyerPhone: '+224 620 11 22 33',
      items: [
        { ticketTypeId: tts[0].id, attendees: [{ name: 'Mamadou Diallo', email: 'mamadou@test.gn' }] },
        { ticketTypeId: tts[1].id, attendees: [{ name: 'Aissatou Barry', email: 'aissatou@test.gn' }] },
        { ticketTypeId: tts[2].id, attendees: [{ name: 'Ibrahima Sow', email: 'ibrahima@test.gn' }] },
      ],
    },
  });
  assert.equal(reserve.status, 201);
  assert.equal(reserve.data.tickets.length, 3);
  const uniqueQr = new Set(reserve.data.tickets.map((t) => t.qr_token));
  assert.equal(uniqueQr.size, 3);

  const pay = await api(`/api/orders/${reserve.data.order.id}/pay`, {
    method: 'POST',
    body: { method: 'mobile_money' },
  });
  assert.equal(pay.status, 200);

  const orderView = await api(`/api/orders/${reserve.data.order.id}`);
  assert.equal(orderView.status, 200);
  assert.deepEqual(orderView.data.tickets.map((t) => t.ticket_tier).sort(), ['standard', 'vip', 'vvip']);

  // PDF du ticket VVIP valide
  const vvipTicket = orderView.data.tickets.find((t) => t.ticket_tier === 'vvip');
  const pdfRes = await api(`/api/tickets/${vvipTicket.id}/pdf`);
  assert.equal(pdfRes.status, 200);
  assert.equal(pdfRes.headers.get('content-type'), 'application/pdf');

  // Ajout et modification d'une catégorie synchronisent max_capacity
  const addTt = await api(`/api/events/${createEv.data.event.id}/ticket-types`, {
    method: 'POST',
    token: orgaToken,
    body: { name: 'Early VIP', tier: 'vip', price_cents: 120000, quantity_total: 20 },
  });
  assert.equal(addTt.status, 201);
  const afterAdd = await api(`/api/events/${createEv.data.event.id}`);
  assert.equal(afterAdd.data.event.max_capacity, 650);

  const patchTt = await api(`/api/events/${createEv.data.event.id}/ticket-types/${addTt.data.ticketType.id}`, {
    method: 'PATCH',
    token: orgaToken,
    body: { quantity_total: 50 },
  });
  assert.equal(patchTt.status, 200);
  const afterPatch = await api(`/api/events/${createEv.data.event.id}`);
  assert.equal(afterPatch.data.event.max_capacity, 680);
});

test('Achat pour un tiers (sans compte, e-mail facultatif), achat mixte, lien sécurisé et PDF', async () => {
  const orgaLogin = await api('/api/auth/login', {
    method: 'POST',
    body: { email: 'orga@evt.local', password: 'Orga123!' },
  });
  const orgaToken = orgaLogin.data.token;

  const partLogin = await api('/api/auth/login', {
    method: 'POST',
    body: { email: 'participant@evt.local', password: 'Part123!' },
  });
  const partToken = partLogin.data.token;

  const createEv = await api('/api/events', {
    method: 'POST',
    token: orgaToken,
    body: {
      title: 'Concert VIP Conakry',
      start_at: new Date(Date.now() + 5 * 86400_000).toISOString(),
      end_at: new Date(Date.now() + 5 * 86400_000 + 10800_000).toISOString(),
      location_name: 'Palais du Peuple',
      status: 'published',
      ticket_types: [
        { name: 'Standard', tier: 'standard', price_cents: 50000, quantity_total: 10 },
        { name: 'VIP', tier: 'vip', price_cents: 150000, quantity_total: 10 },
      ],
    },
  });
  assert.equal(createEv.status, 201);
  const stdTt = createEv.data.event.ticket_types.find((t) => t.tier === 'standard');
  const vipTt = createEv.data.event.ticket_types.find((t) => t.tier === 'vip');

  // Mohamed réserve 1 Standard pour lui-même + 1 VIP pour Amadou (e-mail facultatif omis, téléphone fourni)
  const reserve = await api('/api/orders/reserve', {
    method: 'POST',
    token: partToken,
    body: {
      eventId: createEv.data.event.id,
      buyerName: 'Mohamed Camara',
      buyerEmail: 'participant@evt.local',
      buyerPhone: '+224 620 00 00 01',
      items: [
        {
          ticketTypeId: stdTt.id,
          attendees: [{ isGift: false, name: 'Mohamed Camara', email: 'participant@evt.local', phone: '+224 620 00 00 01' }],
        },
        {
          ticketTypeId: vipTt.id,
          attendees: [{ isGift: true, name: 'Amadou Bah', email: '', phone: '+224 622 33 44 55', deliveryChannel: 'whatsapp' }],
        },
      ],
    },
  });
  assert.equal(reserve.status, 201);
  assert.equal(reserve.data.tickets.length, 2);

  // Avant paiement, le lien sécurisé ne doit pas exposer de QR code actif ni permettre le PDF
  const giftTicketBeforePay = reserve.data.tickets.find((t) => t.is_gift === 1);
  assert.ok(giftTicketBeforePay.share_token);
  const sharedBeforePay = await api(`/api/tickets/share/${giftTicketBeforePay.share_token}`);
  assert.equal(sharedBeforePay.status, 200);
  assert.equal(sharedBeforePay.data.ticket.qr_token, null);
  const pdfBeforePay = await api(`/api/tickets/share/${giftTicketBeforePay.share_token}/pdf`);
  assert.equal(pdfBeforePay.status, 403);

  // Paiement par Mohamed
  const pay = await api(`/api/orders/${reserve.data.order.id}/pay`, {
    method: 'POST',
    token: partToken,
    body: { method: 'mobile_money' },
  });
  assert.equal(pay.status, 200);
  assert.equal(pay.data.deliveries.length, 2);
  assert.ok(pay.data.deliveries.every((d) => d.ticketLink.includes('/ticket/')));

  const resend = await api(`/api/tickets/${giftTicketBeforePay.id}/resend`, {
    method: 'POST',
    token: partToken,
  });
  assert.equal(resend.status, 200);
  assert.equal(resend.data.sent, true);
  assert.ok(resend.data.delivery.ticketLink.includes(`/ticket/${giftTicketBeforePay.share_token}`));

  // Vérification en base : billet personnel vs bénéficiaire non inscrit vs bénéficiaire inscrit
  const orderAfterPay = await api(`/api/orders/${reserve.data.order.id}`, { token: partToken });
  assert.equal(orderAfterPay.status, 200);
  const selfTicket = orderAfterPay.data.tickets.find((t) => t.is_gift === 0);
  const guestGiftTicket = orderAfterPay.data.tickets.find((t) => t.is_gift === 1);
  assert.equal(selfTicket.attendee_is_registered, true);
  assert.equal(guestGiftTicket.attendee_is_registered, false);

  const giftForOrga = await api('/api/orders/reserve', {
    method: 'POST',
    token: partToken,
    body: {
      eventId: createEv.data.event.id,
      buyerName: 'Mohamed Camara',
      buyerEmail: 'participant@evt.local',
      buyerPhone: '+224 620 00 00 01',
      items: [
        {
          ticketTypeId: stdTt.id,
          attendees: [{ isGift: true, name: 'Organisateur Démo', email: 'orga@evt.local', phone: '' }],
        },
      ],
    },
  });
  assert.equal(giftForOrga.status, 201);
  const orgaOrderView = await api(`/api/orders/${giftForOrga.data.order.id}`, { token: partToken });
  assert.equal(orgaOrderView.data.tickets[0].attendee_is_registered, true);

  // Amadou (sans compte) consulte son billet VIP via le lien sécurisé
  const sharedAfterPay = await api(`/api/tickets/share/${giftTicketBeforePay.share_token}`);
  assert.equal(sharedAfterPay.status, 200);
  assert.equal(sharedAfterPay.data.ticket.attendee_name, 'Amadou Bah');
  assert.equal(sharedAfterPay.data.ticket.attendee_phone, '+224 622 33 44 55');
  assert.equal(sharedAfterPay.data.ticket.attendee_email, '');
  assert.equal(sharedAfterPay.data.ticket.buyer_name, 'Mohamed Camara');
  assert.equal(sharedAfterPay.data.ticket.ticket_tier, 'vip');
  assert.ok(sharedAfterPay.data.ticket.qr_token);

  // Téléchargement PDF sans compte via le lien sécurisé
  const pdfAfterPay = await api(`/api/tickets/share/${giftTicketBeforePay.share_token}/pdf`);
  assert.equal(pdfAfterPay.status, 200);
  assert.equal(pdfAfterPay.headers.get('content-type'), 'application/pdf');

  // Un scan valide le billet d'Amadou une seule fois
  const scan1 = await api('/api/scan', {
    method: 'POST',
    token: orgaToken,
    body: { eventId: createEv.data.event.id, qrToken: sharedAfterPay.data.ticket.qr_token },
  });
  assert.equal(scan1.status, 200);
  assert.equal(scan1.data.result, 'valid');
  assert.equal(scan1.data.ticket.attendee_name, 'Amadou Bah');

  const scan2 = await api('/api/scan', {
    method: 'POST',
    token: orgaToken,
    body: { eventId: createEv.data.event.id, qrToken: sharedAfterPay.data.ticket.qr_token },
  });
  assert.equal(scan2.data.result, 'already_used');
});

test('Validation stricte du numéro guinéen (+224, 9 chiffres commençant par 6)', async () => {
  const uniqueEmail = `guinee-${Date.now()}@test.local`;

  // Refus des numéros incomplets ou non conformes à l'inscription
  for (const invalidPhone of ['', '612', '+224 612', '520 11 22 33', '620 11 22 33 99', '0620112233']) {
    const badReg = await api('/api/auth/register', {
      method: 'POST',
      body: {
        name: 'Test Guinée',
        email: uniqueEmail,
        phone: invalidPhone,
        password: 'password123',
      },
    });
    assert.equal(badReg.status, 400, `Le numéro "${invalidPhone}" aurait dû être refusé`);
  }

  // Inscription acceptée avec un numéro guinéen à 9 chiffres commençant par 6
  const goodReg = await api('/api/auth/register', {
    method: 'POST',
    body: {
      name: 'Mariama Diallo',
      email: uniqueEmail,
      phone: '620123456',
      password: 'password123',
    },
  });
  assert.equal(goodReg.status, 201);
  assert.equal(goodReg.data.user.phone, '+224 620 12 34 56');
  const userToken = goodReg.data.token;

  // Connexion bloquée si on saisit un numéro incomplet (ex: 612)
  const badLogin = await api('/api/auth/login', {
    method: 'POST',
    body: { email: '612', password: 'password123' },
  });
  assert.equal(badLogin.status, 400);

  // Connexion acceptée avec les 9 chiffres locaux ou avec +224
  const loginLocal = await api('/api/auth/login', {
    method: 'POST',
    body: { email: '620123456', password: 'password123' },
  });
  assert.equal(loginLocal.status, 200);

  const loginIntl = await api('/api/auth/login', {
    method: 'POST',
    body: { email: '+224 620 12 34 56', password: 'password123' },
  });
  assert.equal(loginIntl.status, 200);

  // Mise à jour profil : refuse 612, accepte et formate un numéro valide
  const badPatch = await api('/api/auth/me', {
    method: 'PATCH',
    token: userToken,
    body: { name: 'Mariama Diallo', phone: '+224 612' },
  });
  assert.equal(badPatch.status, 400);

  const goodPatch = await api('/api/auth/me', {
    method: 'PATCH',
    token: userToken,
    body: { name: 'Mariama Diallo', phone: '621000001' },
  });
  assert.equal(goodPatch.status, 200);
  assert.equal(goodPatch.data.user.phone, '+224 621 00 00 01');

  // Réservation refusée si buyerPhone ou phone du bénéficiaire est incomplet
  const badOrder = await api('/api/orders/reserve', {
    method: 'POST',
    token: userToken,
    body: {
      eventId: 'evt-future-conf',
      buyerName: 'Mariama Diallo',
      buyerEmail: uniqueEmail,
      buyerPhone: '+224 612',
      items: [{ ticketTypeId: 'tt-future-std', quantity: 1 }],
    },
  });
  assert.equal(badOrder.status, 400);
});
