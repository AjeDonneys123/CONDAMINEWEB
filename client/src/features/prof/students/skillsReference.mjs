export const scales = ['Non observé', 'À travailler', 'En cours', 'Acquis'];

export const competencies = [
  ['time', 'Se repérer dans le temps', 'Placer et ordonner des événements sur une frise.', 'Situer un fait dans une période et le relier à un autre.', 'Expliquer une rupture ou une continuité avec des repères précis.'],
  ['space', 'Se repérer dans l’espace', 'Localiser un lieu et le situer par rapport à un repère.', 'Décrire un espace et passer d’une échelle à l’autre.', 'Expliquer une organisation spatiale à plusieurs échelles.'],
  ['reason', 'Raisonner et justifier', 'Justifier une réponse simple avec un exemple.', 'Relier une cause et une conséquence avec un exemple précis.', 'Construire une réponse argumentée et nuancer une explication.'],
  ['digital', 'S’informer dans le numérique', 'Trouver une information et nommer sa source.', 'Choisir une source pertinente et identifier son auteur.', 'Vérifier une affirmation en croisant des sources et en justifier la fiabilité.'],
  ['sources', 'Analyser un document', 'Identifier le document et relever une information utile.', 'Citer un passage précis et expliquer ce qu’il montre.', 'Confronter deux sources et dire ce que chacune permet d’affirmer.'],
  ['languages', 'Écrire, s’exprimer, représenter', 'Décrire en quelques phrases ou compléter une légende.', 'Rédiger un paragraphe organisé ou construire un croquis simple.', 'Rédiger un développement structuré ou réaliser un croquis argumenté.'],
  ['collab', 'Coopérer et mutualiser', 'Tenir son rôle dans un travail guidé.', 'Répartir les tâches et mettre en commun les résultats.', 'Organiser le travail du groupe et expliquer les choix collectifs.'],
];

export const baseLevel = (value) => {
  const match = String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().match(/^([653])/);
  return match?.[1] || '';
};

export function criteriaFor(level) {
  const col = { 6: 2, 5: 3, 3: 4 }[level];
  return competencies.map(([id, label, ...criteria]) => ({ id, label, detail: col ? criteria[col - 2] : '' }));
}

export function readProfile(value, context) {
  if (!value || value.version !== 1 || value.classId !== context.classId || value.studentId !== context.studentId) {
    throw new Error('Ce fichier ne correspond pas à cet élève dans cette classe.');
  }
  if (!value.skills || typeof value.skills !== 'object' || Array.isArray(value.skills)) throw new Error('Fichier de suivi invalide.');
  const skills = {};
  for (const [id] of competencies) {
    const row = Object.hasOwn(value.skills, id) ? value.skills[id] : null;
    if (!row) continue;
    if (!Number.isInteger(row.step) || row.step < 1 || row.step > 3 || typeof row.evidence !== 'string' || !row.evidence.trim() || row.evidence.length > 250) {
      throw new Error('Une appréciation du fichier est invalide.');
    }
    skills[id] = { step: row.step, evidence: row.evidence.trim() };
  }
  if (typeof value.knowledge !== 'string' || value.knowledge.length > 600) throw new Error('Le bilan des connaissances est invalide.');
  return { skills, knowledge: value.knowledge };
}
