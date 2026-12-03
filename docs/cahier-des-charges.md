# Cahier des charges – FestivaX (Gestion d’événements, inscriptions et tickets QR)

**Version :** 1.0 (Implémentation complète v1)  
**Statut :** Validé pour implémentation MVP+

## 1. Contexte et objectifs
- Réduire le temps d’inscription d’un participant à moins de 2 minutes.
- Contrôler un ticket à l’entrée en moins de 3 secondes (validation serveur < 1 seconde).
- Éliminer les doublons et la fraude (`1 ticket = 1 seule entrée valide`, jetons QR signés HMAC-SHA256).
- Fournir un suivi en temps réel des inscriptions et de la fréquentation le jour J.

## 2. Choix de mise en œuvre v1
- **Paiement en ligne** : Flux complet avec réservation temporaire de 10 minutes, paiement simulé sécurisé (Carte bancaire, Mobile Money) et enregistrement de paiement sur place/manuel par l’organisateur.
- **Inscription invité (F5)** : Activée (e-mail obligatoire, sans obligation de créer un compte).
- **Sessions / programme (F12)** : Inclus par événement.
- **Transfert de ticket (F31)** : Inclus (changement de titulaire avec réémission sécurisée du jeton QR et invalidation de l’ancien).
- **Mobile & mode hors ligne (F33, F37)** : Application web responsive *mobile-first* (PWA-ready) avec scanner caméra intégré (`html5-qrcode`), pack hors ligne téléchargeable et synchronisation avec gestion des conflits.
- **Langue & devise** : Français par défaut, devise configurable dans les paramètres d’administration (GNF — Franc guinéen par défaut, commission et TVA configurables).
