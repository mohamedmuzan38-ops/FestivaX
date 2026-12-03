export const TICKET_TIERS = {
  standard: {
    id: 'standard',
    label: 'Standard',
    badge: '🎫 Standard',
    defaultName: 'Standard',
    defaultDescription: 'Accès classique à l’événement',
    defaultPerks: ['Accès général à l’événement', 'Billet QR nominatif sécurisé'],
  },
  vip: {
    id: 'vip',
    label: 'VIP',
    badge: '⭐ VIP',
    defaultName: 'VIP',
    defaultDescription: 'Accès privilégié avec des avantages supplémentaires',
    defaultPerks: ['Entrée prioritaire coupe-file', 'Accès zone VIP privilégiée', 'Rafraîchissement offert'],
  },
  vvip: {
    id: 'vvip',
    label: 'VVIP',
    badge: '👑 VVIP',
    defaultName: 'VVIP',
    defaultDescription: 'Accès exclusif avec des privilèges premium',
    defaultPerks: ['Accès carré exclusif & backstage', 'Accueil personnalisé & conciergerie', 'Service boissons & cocktail premium'],
  },
};

export function resolveTicketTier(tier, name = '', category = '') {
  const t = String(tier || '').toLowerCase();
  if (t === 'standard' || t === 'vip' || t === 'vvip') return t;
  const label = `${name} ${category}`.toLowerCase();
  if (label.includes('vvip')) return 'vvip';
  if (label.includes('vip')) return 'vip';
  return 'standard';
}
