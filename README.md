# FestivaX — Application de gestion d’événements, inscriptions & tickets QR

Implémentation complète (v1) basée sur le [cahier des charges](docs/cahier-des-charges.md).

## Fonctionnalités incluses
- **Découverte & inscriptions** : recherche et filtres multi-critères (catégorie, lieu, tarif), inscription avec ou sans compte (mode invité), tickets groupés nominatifs, formulaires configurables, codes promo, liste d’attente automatique.
- **Réservation & paiement** : verrouillage temporaire de 10 minutes avec libération automatique, paiement simulé (Carte bancaire, Mobile Money, Sur place), reçus et annulations/remboursements.
- **Tickets QR sécurisés** : jetons signés cryptographiquement (`HMAC-SHA256`), téléchargement en PDF (`pdfkit`), renvoi par notification, transfert de titulaire avec révocation de l’ancien QR code.
- **Contrôle d’accès (Scanner)** : interface mobile-first utilisable d’une main, scan caméra (`html5-qrcode`) + saisie manuelle + recherche de participant, retours visuels et sonores, verrouillage atomique anti-double-scan, mode hors-ligne avec synchronisation et gestion des conflits.
- **Espace organisateur** : création, duplication, publication/dépublication/annulation, sessions/programme, gestion d’équipe (co-organisateurs, scanners), suivi en temps réel, exports CSV (inscrits, présences, paiements), messages groupés.
- **Administration & RGPD** : gestion utilisateurs/événements, paramètres plateforme (commission, TVA, devise, langue), gestion des litiges, journal d’audit, export/suppression RGPD.

## Démarrage rapide

```powershell
# 1. Construire le frontend (génère client/dist)
npm.cmd --prefix client run build

# 2. Démarrer le serveur (API + Frontend sur http://localhost:4000)
npm.cmd --prefix server start
```

## Tests automatisés

```powershell
npm.cmd --prefix server test
```

## Comptes de démonstration pré-chargés
| Rôle | E-mail | Mot de passe |
|---|---|---|
| Participant | `participant@evt.local` | `Part123!` |
| Organisateur | `orga@evt.local` | `Orga123!` |
| Agent de contrôle (Scanner) | `scanner@evt.local` | `Scan123!` |
| Administrateur | `admin@evt.local` | `Admin123!` |
