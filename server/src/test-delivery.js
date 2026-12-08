import { config } from './config.js';
import {
  getDeliveryStatusSummary,
  sendRealEmail,
  verifySmtpConnection,
} from './services/deliveryService.js';

const summary = getDeliveryStatusSummary();
console.log('État de la configuration d’envoi (server/.env) :');
console.log(JSON.stringify(summary, null, 2));

if (summary.emailProvider === 'smtp') {
  const verify = await verifySmtpConnection();
  if (verify.ok) {
    console.log(`Connexion SMTP réussie (${verify.host}:${verify.port}, utilisateur ${verify.user}).`);
  } else {
    console.error(`Échec de connexion SMTP : ${verify.reason}`);
    process.exitCode = 1;
  }
}

const targetEmail = process.argv[2];
if (targetEmail) {
  if (summary.emailProvider === 'none') {
    console.error('Aucun fournisseur e-mail actif. Remplissez SMTP_USER/SMTP_PASS ou RESEND_API_KEY dans server/.env.');
    process.exitCode = 1;
  } else {
    const res = await sendRealEmail({
      to: targetEmail,
      subject: 'Test d’envoi Guinévent',
      text: `Ceci est un test réussi depuis Guinévent (${config.publicAppUrl}).`,
    });
    console.log('Résultat test e-mail :', res);
    if (!res.delivered) process.exitCode = 1;
  }
}
