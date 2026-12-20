# Scans prof : LightOnOCR puis correction Albert

- Les pages de la copie sont envoyées dans l’ordre au service OCR Albert, à raison d’une page par requête et de deux lectures simultanées au maximum par copie. Le modèle est `lightonai/LightOnOCR-3-4B`. La vue « Transcription fidèle » conserve le résultat OCR, sans réécriture du correcteur.
- Albert corrige ensuite le texte selon le corrigé de référence. Le modèle de correction et sa configuration `ALBERT_MODEL` ne changent pas. En l’absence de corrigé, les images du sujet peuvent servir à la correction ; les images de la copie ne sont jamais jointes à la demande de notation.
- Une page manquante, une transcription vide ou une réponse d’erreur empêche la notation. Une tentative échouée ne remplace pas une correction existante. Une copie multifeuille reste limitée à six pages ; aucun ajustement des autres fournisseurs.
- Les appels utilisent la configuration Albert existante (`ALBERT_API_KEY`, ou son alias existant, et `ALBERT_API_BASE_URL` si défini). Pas de nouveau secret. Vérifier en préproduction avec une copie fictive que le compte autorise bien le modèle publié, puis comparer le texte au scan avant de valider une note.
- Contrat : [référence Albert](https://albert.api.etalab.gouv.fr/reference#tag/OCR/operation/create_ocr_v1_ocr_post).
- Tests sans accès réseau : `node --test tests/albert-scan-ocr.test.js`.
