import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { closeDb, getDb, setTestSchema } from '../src/db/database.js';
import { createApp } from '../src/index.js';
import { config } from '../src/config.js';
import { computeWebhookSignature } from '../src/services/paymentProviderService.js';

let server;
let baseUrl;
let db;
let testSchema;
let mockProviderServer;
let mockProviderBaseUrl;
let mockVerifyBehavior = { status: 'PENDING' };

const SAVED_CONFIG = {
  paymentWebhookSecret: config.paymentWebhookSecret,
  orangeMoneyInitiateUrl: config.orangeMoneyInitiateUrl,
  orangeMoneyVerifyUrl: config.orangeMoneyVerifyUrl,
  orangeMoneyClientId: config.orangeMoneyClientId,
  orangeMoneyClientSecret: config.orangeMoneyClientSecret,
};

async function api(path, { method = 'GET', body, token, headers = {} } = {}) {
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...headers,
    },
    ...(body ? { body: typeof body === 'string' ? body : JSON.stringify(body) } : {}),
  });
  const contentType = res.headers.get('content-type') || '';
  if (contentType.includes('application/json')) {
    return { status: res.status, data: await res.json() };
  }
  return { status: res.status, buffer: Buffer.from(await res.arrayBuffer()) };
}

test.before(async () => {
  process.env.NODE_ENV = 'test';
  testSchema = `festivax_paytest_${Date.now()}`;
  await getDb().exec(`CREATE SCHEMA IF NOT EXISTS "${testSchema}"`);
  setTestSchema(testSchema);
  db = getDb();

  // Démarre une passerelle HTTP locale simulant un vrai fournisseur Mobile Money (initiate + verify)
  mockProviderServer = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const bodyText = Buffer.concat(chunks).toString('utf8');
    let parsed = {};
    try {
      parsed = bodyText ? JSON.parse(bodyText) : {};
    } catch {
      parsed = {};
    }

    res.setHeader('Content-Type', 'application/json');
    const urlObj = new URL(req.url, mockProviderBaseUrl);
    if (urlObj.pathname === '/initiate' && req.method === 'POST') {
      const refVal = parsed.order_id || parsed.reference || 'MOCKREF';
      res.end(
        JSON.stringify({
          pay_token: `OM-GW-${refVal}`,
          payment_url: `${mockProviderBaseUrl}/pay/${refVal}`,
          ussd: `Validez *144# réf ${refVal}`,
        })
      );
      return;
    }

    if (urlObj.pathname === '/verify' && (req.method === 'GET' || req.method === 'POST')) {
      const verifyPayload = {
        reference: urlObj.searchParams.get('reference') || parsed.reference || '',
        externalReference: urlObj.searchParams.get('externalReference') || parsed.externalReference || '',
      };
      res.end(
        JSON.stringify(
          typeof mockVerifyBehavior === 'function' ? mockVerifyBehavior(verifyPayload) : mockVerifyBehavior
        )
      );
      return;
    }

    res.statusCode = 404;
    res.end(JSON.stringify({ error: 'Not found' }));
  });

  await new Promise((resolve) => mockProviderServer.listen(0, '127.0.0.1', resolve));
  mockProviderBaseUrl = `http://127.0.0.1:${mockProviderServer.address().port}`;

  const app = await createApp({ skipSeed: false });
  server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

test.after(async () => {
  Object.assign(config, SAVED_CONFIG);
  if (mockProviderServer) {
    await new Promise((resolve) => mockProviderServer.close(resolve));
  }
  if (server) {
    await new Promise((resolve) => server.close(resolve));
  }
  await closeDb();
});

test('1. Mobile Money non connecté signale honnêtement l’état et refuse toute simulation', async () => {
  Object.assign(config, {
    paymentWebhookSecret: '',
    orangeMoneyInitiateUrl: '',
    orangeMoneyVerifyUrl: '',
    orangeMoneyClientId: '',
    orangeMoneyClientSecret: '',
  });

  const cfgRes = await api('/api/payments/config');
  assert.equal(cfgRes.status, 200);
  assert.equal(cfgRes.data.hasRealOnlineProvider, false);
  assert.equal(cfgRes.data.onsiteEnabled, true);
  assert.ok(cfgRes.data.onsiteMethods.includes('Espèces'));

  const login = await api('/api/auth/login', {
    method: 'POST',
    body: { email: 'participant@evt.local', password: 'Part123!' },
  });
  const token = login.data.token;

  const evRes = await api('/api/events');
  const ev = evRes.data.events.find((e) => e.id === 'evt_tech_summit');
  const detail = await api(`/api/events/${ev.id}`);
  const tt = detail.data.event.ticket_types.find((t) => t.price_cents > 0);

  const reserve = await api('/api/orders/reserve', {
    method: 'POST',
    token,
    body: {
      eventId: ev.id,
      buyerName: 'Client Mobile',
      buyerEmail: 'participant@evt.local',
      buyerPhone: '+224 620 11 22 33',
      items: [{ ticketTypeId: tt.id, attendees: [{ name: 'Client Mobile', email: 'participant@evt.local' }] }],
    },
  });
  assert.equal(reserve.status, 201);
  assert.equal(reserve.data.tickets[0].qr_token, null);

  // Tenter Mobile Money sans clés API configurées -> 503 honnête
  const initBlocked = await api('/api/payments/mobile-money/initiate', {
    method: 'POST',
    token,
    body: { orderId: reserve.data.order.id, operator: 'orange_money', payerPhone: '+224 620 11 22 33' },
  });
  assert.equal(initBlocked.status, 503);

  // Commande reste réservée sans approbation ni QR
  const checkOrder = await api(`/api/orders/${reserve.data.order.id}`, { token });
  assert.equal(checkOrder.data.order.status, 'reserved');
  assert.equal(checkOrder.data.tickets[0].qr_token, null);
});

test('2. Paiement Mobile Money avec webhook HMAC sécurisé, anti-fraude, attribution Mohamed/Ibrahima et API verify', async () => {
  config.paymentWebhookSecret = 'whsec_test_guinee_event';
  config.orangeMoneyInitiateUrl = `${mockProviderBaseUrl}/initiate`;
  config.orangeMoneyVerifyUrl = `${mockProviderBaseUrl}/verify`;
  config.orangeMoneyClientId = 'om_client_test';
  config.orangeMoneyClientSecret = 'om_secret_test';

  const cfgRes = await api('/api/payments/config');
  assert.equal(cfgRes.data.hasRealOnlineProvider, true);
  assert.equal(cfgRes.data.onlineProviders.find((p) => p.id === 'orange_money').enabled, true);

  const suffix = Date.now();
  const mohamedEmail = `momo.pay.${suffix}@test.gn`;
  const ibrahimaEmail = `ibra.pay.${suffix}@test.gn`;

  const mohamedReg = await api('/api/auth/register', {
    method: 'POST',
    body: { name: 'Mohamed Sylla', email: mohamedEmail, phone: '+224 621 40 50 60', password: 'Password123!' },
  });
  const mohamedToken = mohamedReg.data.token;

  const ibrahimaReg = await api('/api/auth/register', {
    method: 'POST',
    body: { name: 'Ibrahima Bah', email: ibrahimaEmail, phone: '+224 622 40 50 60', password: 'Password123!' },
  });
  const ibrahimaToken = ibrahimaReg.data.token;
  const ibrahimaId = ibrahimaReg.data.user.id;

  const orgaLogin = await api('/api/auth/login', {
    method: 'POST',
    body: { email: 'orga@evt.local', password: 'Orga123!' },
  });
  const orgaToken = orgaLogin.data.token;

  const createEv = await api('/api/events', {
    method: 'POST',
    token: orgaToken,
    body: {
      title: 'Gala Guinée-Event Paiements',
      start_at: new Date(Date.now() + 86400_000).toISOString(),
      end_at: new Date(Date.now() + 90000_000).toISOString(),
      location_name: 'Kaloum Conakry',
      status: 'published',
      ticket_types: [
        { name: 'Standard', tier: 'standard', price_cents: 60000, quantity_total: 10 },
        { name: 'VIP', tier: 'vip', price_cents: 140000, quantity_total: 5 },
      ],
    },
  });
  const ev = createEv.data.event;
  const stdTt = ev.ticket_types.find((t) => t.tier === 'standard');
  const vipTt = ev.ticket_types.find((t) => t.tier === 'vip');

  // Mohamed achète 1 billet pour lui et 1 pour Ibrahima (total = 200000)
  const reserveRes = await api('/api/orders/reserve', {
    method: 'POST',
    token: mohamedToken,
    body: {
      eventId: ev.id,
      buyerName: 'Mohamed Sylla',
      buyerEmail: mohamedEmail,
      buyerPhone: '+224 621 40 50 60',
      items: [
        { ticketTypeId: stdTt.id, attendees: [{ isGift: false, name: 'Mohamed Sylla', email: mohamedEmail }] },
        { ticketTypeId: vipTt.id, attendees: [{ isGift: true, name: 'Ibrahima Bah', email: ibrahimaEmail }] },
      ],
    },
  });
  assert.equal(reserveRes.status, 201);
  const orderId = reserveRes.data.order.id;

  const initRes = await api('/api/payments/mobile-money/initiate', {
    method: 'POST',
    token: mohamedToken,
    body: { orderId, operator: 'orange_money', payerPhone: '+224 621 40 50 60' },
  });
  assert.equal(initRes.status, 200);
  assert.equal(initRes.data.order.status, 'payment_processing');
  const ref = initRes.data.reference;
  const extRef = initRes.data.externalReference;
  assert.ok(extRef.startsWith('OM-GW-'));

  // 1) Webhook sans signature valide -> 401
  const badSig = await api('/api/payments/webhook/orange_money', {
    method: 'POST',
    headers: { 'X-Webhook-Signature': 'forged_signature' },
    body: { reference: ref, externalReference: extRef, status: 'SUCCESS', amount: 200000, currency: 'GNF' },
  });
  assert.equal(badSig.status, 401);

  // 2) Webhook signé avec mauvais montant -> 400
  const wrongAmtBody = JSON.stringify({
    reference: ref,
    externalReference: extRef,
    status: 'SUCCESS',
    amount: 50000,
    currency: 'GNF',
  });
  const wrongAmtRes = await api('/api/payments/webhook/orange_money', {
    method: 'POST',
    headers: { 'X-Webhook-Signature': computeWebhookSignature(wrongAmtBody, config.paymentWebhookSecret) },
    body: wrongAmtBody,
  });
  assert.equal(wrongAmtRes.status, 400);

  // 3) Webhook signé légitime avec montant exact -> 200 payé + attribution + QR uniques
  const validBody = JSON.stringify({
    reference: ref,
    externalReference: extRef,
    status: 'SUCCESS',
    amount: 200000,
    currency: 'GNF',
  });
  const validSig = computeWebhookSignature(validBody, config.paymentWebhookSecret);
  const okWebhook = await api('/api/payments/webhook/orange_money', {
    method: 'POST',
    headers: { 'X-Webhook-Signature': validSig },
    body: validBody,
  });
  assert.equal(okWebhook.status, 200);
  assert.equal(okWebhook.data.orderStatus, 'paid');
  assert.equal(okWebhook.data.alreadyProcessed, false);

  // 4) Replay du webhook (double confirmation) -> idempotent sans erreur ni doublon
  const replayWebhook = await api('/api/payments/webhook/orange_money', {
    method: 'POST',
    headers: { 'X-Webhook-Signature': validSig },
    body: validBody,
  });
  assert.equal(replayWebhook.status, 200);
  assert.equal(replayWebhook.data.alreadyProcessed, true);

  // Vérification Mes billets / Mes commandes
  const momoTickets = await api('/api/tickets/mine', { token: mohamedToken });
  assert.equal(momoTickets.data.tickets.length, 1);
  assert.equal(momoTickets.data.tickets[0].attendee_name, 'Mohamed Sylla');
  assert.ok(momoTickets.data.tickets[0].qr_token);

  const ibraTickets = await api('/api/tickets/mine', { token: ibrahimaToken });
  assert.equal(ibraTickets.data.tickets.length, 1);
  assert.equal(ibraTickets.data.tickets[0].attendee_name, 'Ibrahima Bah');
  assert.equal(ibraTickets.data.tickets[0].attendee_user_id, ibrahimaId);
  assert.ok(ibraTickets.data.tickets[0].qr_token);

  // Deuxième commande testant /verify API + échec webhook libérant le stock
  const r2 = await api('/api/orders/reserve', {
    method: 'POST',
    token: mohamedToken,
    body: {
      eventId: ev.id,
      buyerName: 'Mohamed Sylla',
      buyerEmail: mohamedEmail,
      items: [{ ticketTypeId: vipTt.id, attendees: [{ isGift: false, name: 'Mohamed Sylla', email: mohamedEmail }] }],
    },
  });
  const init2 = await api('/api/payments/mobile-money/initiate', {
    method: 'POST',
    token: mohamedToken,
    body: { orderId: r2.data.order.id, operator: 'orange_money', payerPhone: '+224 621 40 50 60' },
  });
  assert.equal(init2.status, 200);

  mockVerifyBehavior = (parsed) => ({
    status: 'SUCCESS',
    amount: 140000,
    currency: 'GNF',
    externalReference: `${parsed.externalReference}-VER`,
  });
  const verifyRes = await api(`/api/payments/mobile-money/${r2.data.order.id}/verify`, {
    method: 'POST',
    token: mohamedToken,
    body: {},
  });
  assert.equal(verifyRes.status, 200);
  assert.equal(verifyRes.data.verified, true);
  assert.equal(verifyRes.data.order.status, 'paid');

  // Stock vendu VIP = 2 (Ibrahima + r2), puis 3e commande en webhook FAILED doit rendre le stock
  const r3 = await api('/api/orders/reserve', {
    method: 'POST',
    token: mohamedToken,
    body: {
      eventId: ev.id,
      buyerName: 'Mohamed Sylla',
      buyerEmail: mohamedEmail,
      items: [{ ticketTypeId: vipTt.id, attendees: [{ isGift: false, name: 'Mohamed Sylla', email: mohamedEmail }] }],
    },
  });
  const init3 = await api('/api/payments/mobile-money/initiate', {
    method: 'POST',
    token: mohamedToken,
    body: { orderId: r3.data.order.id, operator: 'orange_money', payerPhone: '+224 621 40 50 60' },
  });
  const failBody = JSON.stringify({
    reference: init3.data.reference,
    externalReference: init3.data.externalReference,
    status: 'FAILED',
  });
  const failWebhook = await api('/api/payments/webhook/orange_money', {
    method: 'POST',
    headers: { 'X-Webhook-Signature': computeWebhookSignature(failBody, config.paymentWebhookSecret) },
    body: failBody,
  });
  assert.equal(failWebhook.status, 200);
  assert.equal(failWebhook.data.status, 'failed');
  const vipAfterFail = await db.queryOne('SELECT quantity_reserved, quantity_sold FROM ticket_types WHERE id = $1', [vipTt.id]);
  assert.equal(Number(vipAfterFail.quantity_reserved), 0);
  assert.equal(Number(vipAfterFail.quantity_sold), 2);
});

test('3. Paiement sur place : réservations en attente, sécurité agent, confirmation, traçabilité et espace admin', async () => {
  const adminLogin = await api('/api/auth/login', {
    method: 'POST',
    body: { email: 'admin@evt.local', password: 'Admin123!' },
  });
  const adminToken = adminLogin.data.token;

  const orgaLogin = await api('/api/auth/login', {
    method: 'POST',
    body: { email: 'orga@evt.local', password: 'Orga123!' },
  });
  const orgaToken = orgaLogin.data.token;

  const scannerLogin = await api('/api/auth/login', {
    method: 'POST',
    body: { email: 'scanner@evt.local', password: 'Scan123!' },
  });
  const scannerToken = scannerLogin.data.token;

  // Admin configure un moyen de paiement sur place supplémentaire ('Wave')
  const putSet = await api('/api/admin/settings', {
    method: 'PUT',
    token: adminToken,
    body: { onsite_payment_methods: 'Espèces, Orange Money, MTN Mobile Money, Wave' },
  });
  assert.equal(putSet.status, 200);
  const cfg = await api('/api/payments/config');
  assert.ok(cfg.data.onsiteMethods.includes('Wave'));

  // Création d'un événement sous une nouvelle organisation, avec ajout de scanner@evt.local
  const evRes = await api('/api/events', {
    method: 'POST',
    token: orgaToken,
    body: {
      title: 'Concert Guichet Kaloum',
      start_at: new Date(Date.now() + 86400_000).toISOString(),
      end_at: new Date(Date.now() + 90000_000).toISOString(),
      location_name: 'Esplanade Kaloum',
      status: 'published',
      ticket_types: [
        { name: 'Fosse', tier: 'standard', price_cents: 45000, quantity_total: 20 },
      ],
    },
  });
  const ev = evRes.data.event;
  await api(`/api/dashboard/events/${ev.id}/team`, {
    method: 'POST',
    token: orgaToken,
    body: { email: 'scanner@evt.local', name: 'Agent Kiosk', role: 'scanner' },
  });
  const tt = ev.ticket_types[0];

  const suffix = Date.now();
  const buyerReg = await api('/api/auth/register', {
    method: 'POST',
    body: { name: 'Fanta Camara', email: `fanta.sp.${suffix}@test.gn`, phone: '+224 624 10 20 30', password: 'Password123!' },
  });
  const buyerToken = buyerReg.data.token;

  const friendReg = await api('/api/auth/register', {
    method: 'POST',
    body: { name: 'Alpha Diallo', email: `alpha.sp.${suffix}@test.gn`, phone: '+224 625 10 20 30', password: 'Password123!' },
  });
  const friendToken = friendReg.data.token;

  const reserve = await api('/api/orders/reserve', {
    method: 'POST',
    token: buyerToken,
    body: {
      eventId: ev.id,
      buyerName: 'Fanta Camara',
      buyerEmail: `fanta.sp.${suffix}@test.gn`,
      buyerPhone: '+224 624 10 20 30',
      items: [
        {
          ticketTypeId: tt.id,
          attendees: [
            { isGift: false, name: 'Fanta Camara', email: `fanta.sp.${suffix}@test.gn` },
            { isGift: true, name: 'Alpha Diallo', email: `alpha.sp.${suffix}@test.gn` },
          ],
        },
      ],
    },
  });
  assert.equal(reserve.status, 201);
  const orderId = reserve.data.order.id;
  const orderNumber = reserve.data.order.order_number;

  // Sélection paiement sur place -> pending_payment, AUCUN QR activé, PDF refusé
  const selectOnsite = await api('/api/payments/onsite/select', {
    method: 'POST',
    token: buyerToken,
    body: { orderId },
  });
  assert.equal(selectOnsite.status, 200);
  assert.equal(selectOnsite.data.order.status, 'pending_payment');

  const ticketsBefore = await api('/api/tickets/mine', { token: buyerToken });
  assert.equal(ticketsBefore.data.tickets.length, 0);

  const rawTicketId = reserve.data.tickets[0].id;
  const pdfBlocked = await api(`/api/tickets/${rawTicketId}/pdf`, { token: buyerToken });
  assert.equal(pdfBlocked.status, 403);

  // Participant ordinaire NE PEUT PAS confirmer un paiement sur place (403)
  const forbiddenConfirm = await api(`/api/payments/onsite/${orderId}/confirm`, {
    method: 'POST',
    token: buyerToken,
    body: { onsiteMethod: 'Espèces' },
  });
  assert.equal(forbiddenConfirm.status, 403);

  // L'agent de billetterie retrouve la réservation via référence
  const pendingSearch = await api(`/api/payments/onsite/pending?q=${encodeURIComponent(orderNumber)}`, {
    token: scannerToken,
  });
  assert.equal(pendingSearch.status, 200);
  assert.equal(pendingSearch.data.orders.length, 1);
  assert.equal(pendingSearch.data.orders[0].buyer_name, 'Fanta Camara');
  assert.equal(pendingSearch.data.orders[0].items_summary[0].quantity, 2);
  assert.equal(pendingSearch.data.orders[0].total_cents, 90000);

  // L'agent encaisse avec le moyen personnalisé ('Wave') + référence
  const agentConfirm = await api(`/api/payments/onsite/${orderId}/confirm`, {
    method: 'POST',
    token: scannerToken,
    body: { onsiteMethod: 'Wave', transactionReference: `WV-${suffix}` },
  });
  assert.equal(agentConfirm.status, 200);
  assert.equal(agentConfirm.data.order.status, 'paid');
  assert.equal(agentConfirm.data.payment.operator, 'Wave');
  assert.equal(agentConfirm.data.payment.external_reference, `WV-${suffix}`);
  assert.ok(agentConfirm.data.payment.agent_id);
  assert.ok(agentConfirm.data.payment.agent_name);

  // Double validation bloquée (409)
  const doubleConfirm = await api(`/api/payments/onsite/${orderId}/confirm`, {
    method: 'POST',
    token: scannerToken,
    body: { onsiteMethod: 'Espèces' },
  });
  assert.equal(doubleConfirm.status, 409);

  // Attribution automatique vers Fanta & Alpha + QR uniques actifs + Scan unique
  const fantaTickets = await api('/api/tickets/mine', { token: buyerToken });
  const alphaTickets = await api('/api/tickets/mine', { token: friendToken });
  assert.equal(fantaTickets.data.tickets.length, 1);
  assert.equal(alphaTickets.data.tickets.length, 1);
  assert.notEqual(fantaTickets.data.tickets[0].qr_token, alphaTickets.data.tickets[0].qr_token);

  const scanValid = await api('/api/scan', {
    method: 'POST',
    token: scannerToken,
    body: { eventId: ev.id, qrToken: alphaTickets.data.tickets[0].qr_token },
  });
  assert.equal(scanValid.data.result, 'valid');
  const scanDup = await api('/api/scan', {
    method: 'POST',
    token: scannerToken,
    body: { eventId: ev.id, qrToken: alphaTickets.data.tickets[0].qr_token },
  });
  assert.equal(scanDup.data.result, 'already_used');

  // Espace Administrateur : filtres par événement / mode / date, agent identifié et stats
  const adminPayments = await api(
    `/api/admin/payments?channel=onsite&eventId=${encodeURIComponent(ev.id)}`,
    { token: adminToken }
  );
  assert.equal(adminPayments.status, 200);
  assert.equal(adminPayments.data.summary.onsiteRevenueCents, 90000);
  assert.equal(adminPayments.data.summary.onsiteCount, 1);
  assert.equal(adminPayments.data.payments[0].external_reference, `WV-${suffix}`);
  assert.ok(adminPayments.data.payments[0].resolved_agent_name);
  assert.equal(adminPayments.data.byAgent[0].total_collected_cents, 90000);
  assert.equal(adminPayments.data.byEvent[0].tickets_sold, 2);
});
