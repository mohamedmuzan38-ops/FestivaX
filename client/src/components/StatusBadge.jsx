import React from 'react';

const STATUS_MAP = {
  valid: { label: 'Approuvé', cls: 'badge-success' },
  paid: { label: 'Payée', cls: 'badge-success' },
  published: { label: 'Publié', cls: 'badge-success' },
  active: { label: 'Actif', cls: 'badge-success' },
  approved: { label: 'Approuvé', cls: 'badge-success' },
  used: { label: 'Utilisé', cls: 'badge-info' },
  reserved: { label: 'Réservé', cls: 'badge-warning' },
  pending: { label: 'En attente', cls: 'badge-warning' },
  pending_payment: { label: 'En attente de paiement', cls: 'badge-warning' },
  payment_processing: { label: 'Paiement en cours', cls: 'badge-info' },
  processing: { label: 'Paiement en cours', cls: 'badge-info' },
  pending_approval: { label: 'Validation requise', cls: 'badge-warning' },
  draft: { label: 'Brouillon', cls: 'badge-neutral' },
  unpublished: { label: 'Dépublié', cls: 'badge-neutral' },
  open: { label: 'Ouvert', cls: 'badge-warning' },
  failed: { label: 'Échouée', cls: 'badge-danger' },
  cancelled: { label: 'Annulée', cls: 'badge-danger' },
  invalidated: { label: 'Invalidé', cls: 'badge-danger' },
  refunded: { label: 'Remboursée', cls: 'badge-danger' },
  expired: { label: 'Expiré', cls: 'badge-danger' },
  suspended: { label: 'Suspendu', cls: 'badge-danger' },
  rejected: { label: 'Rejeté', cls: 'badge-danger' },
};

export default function StatusBadge({ status }) {
  const entry = STATUS_MAP[status] || { label: status || '-', cls: 'badge-neutral' };
  return <span className={`badge ${entry.cls}`}>{entry.label}</span>;
}
