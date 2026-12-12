import crypto from 'node:crypto';
import { config } from '../config.js';

export const DEFAULT_ONSITE_METHODS = ['Espèces', 'Orange Money', 'MTN Mobile Money'];

export function parseOnsiteMethods(rawSetting) {
  const raw = String(rawSetting || '').trim();
  if (!raw) return [...DEFAULT_ONSITE_METHODS];
  try {
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed) && parsed.length > 0) {
      return parsed.map((m) => String(m).trim()).filter(Boolean);
    }
  } catch {
    // Format texte séparé par des virgules
  }
  const split = raw
    .split(/[,;\n]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  return split.length > 0 ? split : [...DEFAULT_ONSITE_METHODS];
}

export function getOnlineOperatorsStatus() {
  const orangeConfigured = Boolean(
    config.orangeMoneyInitiateUrl && config.orangeMoneyClientId && config.orangeMoneyClientSecret
  );
  const mtnConfigured = Boolean(
    config.mtnMomoInitiateUrl &&
      config.mtnMomoApiUser &&
      config.mtnMomoApiKey &&
      config.mtnMomoSubscriptionKey
  );
  const aggregatorConfigured = Boolean(
    config.momoAggregatorInitiateUrl && config.momoAggregatorApiKey
  );

  const onlineProviders = [
    {
      id: 'orange_money',
      label: 'Orange Money',
      enabled: orangeConfigured,
      reason: orangeConfigured ? null : 'Clés API Orange Money non configurées (.env)',
    },
    {
      id: 'mtn_momo',
      label: 'MTN Mobile Money',
      enabled: mtnConfigured,
      reason: mtnConfigured ? null : 'Clés API MTN MoMo non configurées (.env)',
    },
  ];

  if (aggregatorConfigured) {
    onlineProviders.push({
      id: 'aggregator',
      label: 'Mobile Money (Agrégateur)',
      enabled: true,
      reason: null,
    });
  }

  return {
    onlineProviders,
    hasRealOnlineProvider: onlineProviders.some((p) => p.enabled),
    webhookConfigured: Boolean(config.paymentWebhookSecret),
  };
}

export async function getConfiguredPaymentOptions(db) {
  const row = await db.queryOne(
    "SELECT value FROM platform_settings WHERE key = 'onsite_payment_methods'"
  );
  const onsiteMethods = parseOnsiteMethods(row?.value);
  const online = getOnlineOperatorsStatus();
  return {
    ...online,
    onsiteEnabled: true,
    onsiteMethods,
  };
}

export function computeWebhookSignature(rawBody, secret = config.paymentWebhookSecret) {
  if (!secret) return '';
  return crypto.createHmac('sha256', secret).update(String(rawBody || '')).digest('hex');
}

export function verifyWebhookSignature(rawBody, signatureHeader) {
  if (!config.paymentWebhookSecret || !signatureHeader) return false;
  const cleanedSig = String(signatureHeader).replace(/^sha256=/i, '').trim();
  if (!cleanedSig) return false;
  const expected = computeWebhookSignature(rawBody, config.paymentWebhookSecret);
  const sigBuf = Buffer.from(cleanedSig);
  const expectedBuf = Buffer.from(expected);
  if (sigBuf.length !== expectedBuf.length) return false;
  return crypto.timingSafeEqual(sigBuf, expectedBuf);
}

export async function initiateProviderPayment({
  provider,
  order,
  payerPhone,
  reference,
  callbackUrl,
  returnUrl,
}) {
  const { onlineProviders } = getOnlineOperatorsStatus();
  const entry = onlineProviders.find((p) => p.id === provider);
  if (!entry || !entry.enabled) {
    return {
      ok: false,
      notConfigured: true,
      error:
        'Aucun fournisseur Mobile Money en ligne n’est connecté pour cet opérateur. Configurez les clés API dans server/.env ou choisissez le paiement sur place.',
    };
  }

  try {
    if (provider === 'orange_money') {
      const auth = Buffer.from(
        `${config.orangeMoneyClientId}:${config.orangeMoneyClientSecret}`
      ).toString('base64');
      const res = await fetch(config.orangeMoneyInitiateUrl, {
        method: 'POST',
        headers: {
          Authorization: `Basic ${auth}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          merchant_key: config.orangeMoneyMerchantKey,
          currency: order.currency,
          order_id: reference,
          amount: order.total_cents,
          customer_msisdn: payerPhone,
          notif_url: callbackUrl,
          return_url: returnUrl,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        return {
          ok: false,
          error: data.message || `Erreur Orange Money HTTP ${res.status}`,
        };
      }
      return {
        ok: true,
        externalReference:
          data.pay_token || data.txnid || data.externalReference || data.external_reference || data.reference || '',
        paymentUrl: data.payment_url || data.url || '',
        ussdInstruction: data.ussd || data.ussdInstruction || '',
        raw: data,
      };
    }

    if (provider === 'mtn_momo') {
      const res = await fetch(config.mtnMomoInitiateUrl, {
        method: 'POST',
        headers: {
          'Ocp-Apim-Subscription-Key': config.mtnMomoSubscriptionKey,
          'X-Target-Environment': config.mtnMomoEnv,
          'X-Reference-Id': reference,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          amount: String(order.total_cents),
          currency: order.currency,
          externalId: reference,
          payer: {
            partyIdType: 'MSISDN',
            partyId: payerPhone.replace(/[^\d]/g, ''),
          },
          payerMessage: `Guinévent ${order.order_number}`,
          payeeNote: `Commande ${order.order_number}`,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        return {
          ok: false,
          error: data.message || `Erreur MTN MoMo HTTP ${res.status}`,
        };
      }
      return {
        ok: true,
        externalReference: data.referenceId || data.financialTransactionId || reference,
        paymentUrl: '',
        ussdInstruction: 'Validez la demande MTN Mobile Money reçue sur votre téléphone.',
        raw: data,
      };
    }

    // Agrégateur générique configuré
    const res = await fetch(config.momoAggregatorInitiateUrl, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${config.momoAggregatorApiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        merchant_id: config.momoAggregatorMerchantId,
        reference,
        order_number: order.order_number,
        amount: order.total_cents,
        currency: order.currency,
        phone: payerPhone,
        callback_url: callbackUrl,
        return_url: returnUrl,
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      return { ok: false, error: data.message || `Erreur agrégateur HTTP ${res.status}` };
    }
    return {
      ok: true,
      externalReference: data.transaction_id || data.external_reference || '',
      paymentUrl: data.payment_url || data.checkout_url || '',
      ussdInstruction: data.instruction || '',
      raw: data,
    };
  } catch (err) {
    return { ok: false, error: `Fournisseur Mobile Money injoignable : ${err.message}` };
  }
}

export async function verifyProviderTransaction({ provider, reference, externalReference }) {
  const verifyUrl =
    provider === 'orange_money'
      ? config.orangeMoneyVerifyUrl
      : provider === 'mtn_momo'
        ? config.mtnMomoVerifyUrl
        : config.momoAggregatorVerifyUrl;

  if (!verifyUrl) {
    return {
      ok: false,
      notConfigured: true,
      error: 'URL de vérification API fournisseur non configurée (.env). Attendez la confirmation via webhook signé.',
    };
  }

  try {
    const headers = { 'Content-Type': 'application/json' };
    if (provider === 'orange_money') {
      const auth = Buffer.from(
        `${config.orangeMoneyClientId}:${config.orangeMoneyClientSecret}`
      ).toString('base64');
      headers.Authorization = `Basic ${auth}`;
    } else if (provider === 'mtn_momo') {
      headers['Ocp-Apim-Subscription-Key'] = config.mtnMomoSubscriptionKey;
      headers['X-Target-Environment'] = config.mtnMomoEnv;
    } else {
      headers.Authorization = `Bearer ${config.momoAggregatorApiKey}`;
    }

    const url = new URL(verifyUrl);
    url.searchParams.set('reference', reference || '');
    if (externalReference) url.searchParams.set('externalReference', externalReference);

    const res = await fetch(url.toString(), { method: 'GET', headers });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      return { ok: false, error: data.message || `Vérification HTTP ${res.status}` };
    }

    const rawStatus = String(data.status || '').toUpperCase();
    const mappedStatus =
      ['SUCCESS', 'SUCCESSFUL', 'PAID', 'COMPLETED'].includes(rawStatus)
        ? 'paid'
        : ['FAILED', 'REJECTED', 'EXPIRED', 'CANCELLED'].includes(rawStatus)
          ? 'failed'
          : 'pending';

    return {
      ok: true,
      status: mappedStatus,
      paidAmountCents: Number(data.amount ?? data.amount_cents ?? 0),
      currency: String(data.currency || '').toUpperCase(),
      externalReference: String(
        data.external_reference ||
          data.externalReference ||
          data.financialTransactionId ||
          data.txnid ||
          externalReference ||
          ''
      ),
      raw: data,
    };
  } catch (err) {
    return { ok: false, error: `Impossible de contacter l’API de vérification : ${err.message}` };
  }
}
