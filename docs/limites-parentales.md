# Temps d’accès par élève

Dans **Prof → Élèves → fiche de l’élève → Temps d’accès à CondaWeb**, le professeur enregistre une réponse reçue de la famille : **sans accès**, **temps limité** (nombre entier de minutes par jour), ou **sans limite**. Un choix non renseigné est distinct d’un accord « sans limite » ; il n’ajoute aucune restriction. Aucun mail, aucune note et aucun point ne sont modifiés. L’alternative papier conserve les mêmes points.

Le serveur réserve de courts intervalles d’utilisation pour le compte de l’élève. Deux fenêtres ouvertes au même moment utilisent le même intervalle. Un onglet masqué ne demande plus de temps. Le dernier intervalle réservé peut représenter jusqu’à huit secondes à la fermeture. Le plafond repart à minuit heure de Quito. Une session limitée sans autorisation valable ne peut pas continuer hors ligne.

Quand le temps est écoulé, l’interface met l’espace élève en pause, rend les commandes inaccessibles et déclenche la sauvegarde habituelle de l’éditeur de rédaction. La page reste montée pour ne pas effacer le texte en cours. Cela ne crée pas de sauvegarde pour les activités qui n’en ont pas déjà.

## Avant publication

- Cette branche dépend de l’authentification sécurisée de la PR #5. Configurer `PROGRESS_AUTH_SECRET` côté Render avant publication. Un élève à accès limité doit ouvrir une session via son compte Google du lycée ; les sessions antérieures sans preuve de connexion doivent être renouvelées.
- En environnement de test, saisir 1 minute pour un élève fictif. Ouvrir le même compte sur deux appareils et constater que le plafond ne double pas et que les deux espaces se mettent en pause. Vérifier un brouillon, la reprise, l’effet d’un passage à « sans accès » ou « sans limite », et le refus d’un professeur hors de la classe.
- Le compteur couvre l’espace élève connecté de CondaWeb. Ce n’est ni un contrôle parental de l’appareil ni une barrière pour les contenus publics. Les anciennes routes ne sont pas toutes liées à cette session sécurisée ; ne pas présenter ce pilote comme un verrou inviolable.
