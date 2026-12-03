import React from 'react';

const STATUS_MAP = {
  valid: { label: 'Valide', cls: 'badge-success' },
  paid: { label: 'Payé', cls: 'badge-success' },
  published: { label: 'Publié', cls: 'badge-success' },
  active: { label: 'Actif', cls: 'badge-success' },
  approved: { label: 'Approuvé', cls: 'badge-success' },
  used: { label: 'Utilisé', cls: 'badge-info' },
  reserved: { label: 'Réservé', cls: 'badge-warning' },
  pending: { label: 'En attente', cls: 'badge-warning' },
  pending_approval: { label: 'Validation requise', cls: 'badge-warning' },
  draft: { label: 'Brouillon', cls: 'badge-neutral' },
  unpublished: { label: 'Dépublié', cls: 'badge-neutral' },
  open: { label: 'Ouvert', cls: 'badge-warning' },
  cancelled: { label: 'Annulé', cls: 'badge-danger' },
  invalidated: { label: 'Invalidé', cls: 'badge-danger' },
  refunded: { label: 'Remboursé', cls: 'badge-danger' },
  expired: { label: 'Expiré', cls: 'badge-danger' },
  suspended: { label: 'Suspendu', cls: 'badge-danger' },
  rejected: { label: 'Rejeté', cls: 'badge-danger' },
};

export default function StatusBadge({ status }) {
  const entry = STATUS_MAP[status] || { label: status || '-', cls: 'badge-neutral' };
  return <span className={`badge ${entry.cls}`}>{entry.label}</span>;
}
