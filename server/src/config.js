import dotenv from 'dotenv';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..', '..');

dotenv.config({
  path: path.resolve(__dirname, '..', '.env'),
});

export const config = {
  port: Number(process.env.PORT || 4000),
  host: process.env.HOST || '0.0.0.0',

  // Base de données principale : Supabase PostgreSQL
  databaseUrl: process.env.DATABASE_URL || '',

  jwtSecret: process.env.JWT_SECRET || 'evt-dev-jwt-secret-change-in-prod-9f8e7d6c',
  qrHmacSecret: process.env.QR_HMAC_SECRET || 'evt-dev-qr-hmac-secret-change-in-prod-1a2b3c4d',
  reservationTtlMinutes: Number(process.env.RESERVATION_TTL_MINUTES || 10),
  clientOrigin: process.env.CLIENT_ORIGIN || '*',
  publicAppUrl:
    process.env.PUBLIC_APP_URL ||
    (process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : 'http://localhost:5173'),
  jwtTtlSeconds: Number(process.env.JWT_TTL_SECONDS || 60 * 60 * 24 * 7),

  // Configuration E-mail réel (SMTP ou Resend)
  smtpHost: process.env.SMTP_HOST || '',
  smtpPort: Number(process.env.SMTP_PORT || 587),
  smtpSecure: String(process.env.SMTP_SECURE || '').toLowerCase() === 'true' || Number(process.env.SMTP_PORT) === 465,
  smtpUser: process.env.SMTP_USER || '',
  smtpPass: process.env.SMTP_PASS || '',
  mailFrom: process.env.MAIL_FROM || process.env.SMTP_USER || 'no-reply@guinevent.local',
  resendApiKey: process.env.RESEND_API_KEY || '',

  // Configuration SMS / WhatsApp réel (Twilio, Meta WhatsApp Cloud API ou Webhook)
  twilioAccountSid: process.env.TWILIO_ACCOUNT_SID || '',
  twilioAuthToken: process.env.TWILIO_AUTH_TOKEN || '',
  twilioSmsFrom: process.env.TWILIO_SMS_FROM || '',
  twilioWhatsappFrom: process.env.TWILIO_WHATSAPP_FROM || '',
  whatsappToken: process.env.WHATSAPP_TOKEN || '',
  whatsappPhoneNumberId: process.env.WHATSAPP_PHONE_NUMBER_ID || '',
  smsWebhookUrl: process.env.SMS_WEBHOOK_URL || '',
  smsWebhookToken: process.env.SMS_WEBHOOK_TOKEN || '',

  // Configuration Paiements Mobile Money (aucun secret inventé : activé uniquement si renseigné dans .env)
  paymentWebhookSecret: process.env.PAYMENT_WEBHOOK_SECRET || '',
  orangeMoneyInitiateUrl: process.env.OM_INITIATE_URL || '',
  orangeMoneyVerifyUrl: process.env.OM_VERIFY_URL || '',
  orangeMoneyClientId: process.env.OM_CLIENT_ID || '',
  orangeMoneyClientSecret: process.env.OM_CLIENT_SECRET || '',
  orangeMoneyMerchantKey: process.env.OM_MERCHANT_KEY || '',
  mtnMomoInitiateUrl: process.env.MOMO_INITIATE_URL || '',
  mtnMomoVerifyUrl: process.env.MOMO_VERIFY_URL || '',
  mtnMomoApiUser: process.env.MOMO_API_USER || '',
  mtnMomoApiKey: process.env.MOMO_API_KEY || '',
  mtnMomoSubscriptionKey: process.env.MOMO_SUBSCRIPTION_KEY || '',
  mtnMomoEnv: process.env.MOMO_ENV || 'sandbox',
  momoAggregatorInitiateUrl: process.env.MOMO_AGGREGATOR_INITIATE_URL || '',
  momoAggregatorVerifyUrl: process.env.MOMO_AGGREGATOR_VERIFY_URL || '',
  momoAggregatorApiKey: process.env.MOMO_AGGREGATOR_API_KEY || '',
  momoAggregatorMerchantId: process.env.MOMO_AGGREGATOR_MERCHANT_ID || '',
};