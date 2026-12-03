import PDFDocument from 'pdfkit';
import QRCode from 'qrcode';

const PDF_THEMES = {
  standard: {
    headerBg: '#1e1b4b',
    accentBar: '#4338ca',
    badgeBg: '#eef2ff',
    badgeText: '#3730a3',
    badgeLabel: 'STANDARD',
    qrBorder: '#cbd5e1',
  },
  vip: {
    headerBg: '#291b06',
    accentBar: '#d97706',
    badgeBg: '#fef3c7',
    badgeText: '#92400e',
    badgeLabel: 'VIP PASS',
    qrBorder: '#d97706',
  },
  vvip: {
    headerBg: '#0c0618',
    accentBar: '#7c3aed',
    badgeBg: '#ede9fe',
    badgeText: '#5b21b6',
    badgeLabel: 'VVIP EXCLUSIVE',
    qrBorder: '#7c3aed',
  },
};

export async function generateTicketPdfBuffer(ticketData) {
  const tier = ['standard', 'vip', 'vvip'].includes(ticketData.ticket_tier)
    ? ticketData.ticket_tier
    : 'standard';
  const theme = PDF_THEMES[tier];

  const qrDataUrl = await QRCode.toDataURL(ticketData.qr_token, {
    width: 220,
    margin: 1,
    errorCorrectionLevel: 'M',
  });
  const qrBuffer = Buffer.from(qrDataUrl.split(',')[1], 'base64');

  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A5', margin: 28 });
    const chunks = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    // En-tête adapté à la gamme du ticket (Standard / VIP / VVIP)
    doc.rect(0, 0, doc.page.width, 92).fill(theme.headerBg);
    doc.rect(0, 88, doc.page.width, 4).fill(theme.accentBar);

    doc.fillColor('#ffffff').fontSize(10).text('BILLET ÉLECTRONIQUE OFFICIEL', 28, 20);
    doc.fontSize(16).text(ticketData.event_title, 28, 38, { width: doc.page.width - 160, ellipsis: true });

    // Badge catégorie en haut à droite
    doc.roundedRect(doc.page.width - 126, 20, 98, 22, 11).fill(theme.badgeBg);
    doc.fillColor(theme.badgeText).fontSize(8.5).text(theme.badgeLabel, doc.page.width - 126, 27, {
      width: 98,
      align: 'center',
    });

    doc.fillColor('#111827');
    let y = 110;

    const addField = (label, value) => {
      doc.fontSize(8.5).fillColor('#6b7280').text(label.toUpperCase(), 28, y);
      doc.fontSize(11).fillColor('#111827').text(value || '-', 28, y + 11, { width: 225 });
      y += 33;
    };

    addField('Participant', ticketData.attendee_name);
    addField('Catégorie de ticket', `${ticketData.ticket_type_name} (${theme.badgeLabel})`);
    addField('Date et heure', new Date(ticketData.event_start_at).toLocaleString('fr-FR'));
    addField('Lieu', `${ticketData.location_name}${ticketData.address ? ' - ' + ticketData.address : ''}`);
    addField('Numéro de ticket', ticketData.ticket_number);
    addField('Statut', ticketData.status.toUpperCase());

    const perks = Array.isArray(ticketData.ticket_perks) ? ticketData.ticket_perks : [];
    if (perks.length > 0) {
      doc.fontSize(8.5).fillColor('#6b7280').text('AVANTAGES INCLUS', 28, y);
      doc.fontSize(9).fillColor('#1f2937').text(perks.slice(0, 3).map((p) => `• ${p}`).join('   '), 28, y + 12, {
        width: doc.page.width - 56,
      });
    }

    // QR Code à droite
    doc.roundedRect(doc.page.width - 178, 110, 150, 175, 10).lineWidth(1.5).strokeColor(theme.qrBorder).stroke();
    doc.image(qrBuffer, doc.page.width - 168, 120, { width: 130, height: 130 });
    doc.fontSize(8).fillColor('#4b5563').text(ticketData.ticket_number, doc.page.width - 168, 256, {
      width: 130,
      align: 'center',
    });

    // Pied de page
    doc
      .fontSize(8)
      .fillColor('#6b7280')
      .text(
        'Présentez ce QR code à l’entrée. Chaque billet est unique et valable pour une seule entrée.',
        28,
        doc.page.height - 42,
        { width: doc.page.width - 56, align: 'center' }
      );

    doc.end();
  });
}
