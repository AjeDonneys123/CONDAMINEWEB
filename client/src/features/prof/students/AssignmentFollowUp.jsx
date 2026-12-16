import React, { useEffect, useState } from 'react';
import { assignmentRows, followUpSummary } from './followUpSummary.mjs';

async function readRows(path, signal) {
  const response = await fetch(path, { cache: 'no-store', signal });
  if (!response.ok) throw new Error('Données indisponibles.');
  const rows = await response.json();
  if (!Array.isArray(rows)) throw new Error('Données indisponibles.');
  return rows;
}

export default function AssignmentFollowUp({ studentId, teacherId, classId, className, term = 1 }) {
  const [result, setResult] = useState(null);
  useEffect(() => {
    setResult(null);
    if (!teacherId || !studentId) return undefined;
    const controller = new AbortController();
    const scope = { studentId, teacherId, term: String(term) };
    Promise.allSettled([
      readRows(`/api/homework/follow-up?${new URLSearchParams({ ...scope, className })}`, controller.signal),
      readRows(`/api/scans/sessions?${new URLSearchParams({ ...scope, classId, summaryOnly: '1' })}`, controller.signal),
    ]).then(([homework, scans]) => {
      if (controller.signal.aborted) return;
      setResult({
        rows: assignmentRows(homework.value || [], scans.value || [], studentId),
        missing: [homework.status === 'rejected' && 'devoirs en ligne', scans.status === 'rejected' && 'copies scannées'].filter(Boolean),
      });
    });
    return () => controller.abort();
  }, [studentId, teacherId, classId, className, term]);

  return <section className="mt-5 rounded-xl border border-indigo-200 bg-indigo-50 p-4" aria-labelledby="assignment-follow-up">
    <h2 className="font-black text-indigo-900" id="assignment-follow-up">Prochain pas par devoir</h2>
    <p className="mt-1 text-xs text-indigo-800">Pistes d’exercice à vérifier, à partir des retours déjà enregistrés.</p>
    {!teacherId ? <p className="mt-2 text-sm">Compte professeur non identifié.</p>
      : !result ? <p className="mt-2 text-sm" role="status">Chargement des devoirs…</p>
      : <>
        {result.missing.length > 0 && <p className="mt-2 text-sm text-amber-900" role="status">Indisponible : {result.missing.join(', ')}.</p>}
        {result.rows.length === 0 && result.missing.length < 2 && <p className="mt-2 text-sm">Aucun devoir trouvé dans les sources disponibles pour ce trimestre.</p>}
        {result.rows.length > 0 && <ul className="mt-3 space-y-3">
          {result.rows.map((assignment) => {
            const suggestion = followUpSummary(assignment.correction);
            return <li key={assignment.key} className="break-words rounded-lg bg-white p-3 text-sm">
              <div className="font-bold">{assignment.title || 'Devoir'} <span className="text-xs font-normal text-slate-600">· {assignment.source}</span></div>
              {suggestion ? <p className="mt-1"><strong>À travailler :</strong> {suggestion.weakness} <strong>Mini-exercice :</strong> {suggestion.exercise}</p>
                : <p className="mt-1 text-slate-600">Pas de difficulté précise documentée. Aucun exercice proposé.</p>}
            </li>;
          })}
        </ul>}
      </>}
  </section>;
}
