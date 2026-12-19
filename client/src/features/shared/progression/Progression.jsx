import React, { useCallback, useEffect, useState } from 'react';

const poles = [
  { id: 'knowledge', title: 'Connaissances', subtitle: 'Les notions et repères retenus.' },
  { id: 'skill', title: 'Compétences', subtitle: 'Ce que l’élève sait faire avec ses connaissances.' },
];
const tags = {
  pending: ['À vérifier', 'bg-amber-100 text-amber-900'],
  confirmed: ['Confirmé par le professeur', 'bg-emerald-100 text-emerald-900'],
  contested: ['Contesté · à revoir', 'bg-slate-100 text-slate-800'],
  withdrawn: ['Retiré', 'bg-slate-100 text-slate-700'],
};
const button = 'rounded-lg border border-indigo-200 bg-white px-3 py-2 text-sm font-bold text-indigo-800 disabled:opacity-50 focus-visible:ring-2 focus-visible:ring-indigo-500';
const activeButton = 'rounded-lg bg-indigo-700 px-3 py-2 text-sm font-bold text-white disabled:opacity-50 focus-visible:ring-2 focus-visible:ring-indigo-500';

function safeCopyUrl(input) {
  if (typeof input !== 'string' || !input.startsWith('/') || input.startsWith('//') || input.includes('\\')) return '';
  return input;
}

function DiagnosticCard({ item, isTeacher, onAction }) {
  const [contesting, setContesting] = useState(false);
  const [feedback, setFeedback] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const { evidence = {} } = item;
  const evidenceLocation = [evidence.assignment || evidence.sourceLabel, evidence.question, evidence.page && `Page ${evidence.page}`, evidence.line && `Transcription, ligne ${evidence.line}`].filter(Boolean).join(' · ');
  const copyUrl = safeCopyUrl(evidence.copyUrl || evidence.url);
  const [status, style] = tags[item.status] || tags.pending;
  const isStrength = item.kind === 'strength' || item.finding === 'strength' || item.isStrength === true;
  const canConfirm = item.status === 'pending';
  const canContest = canConfirm || item.status === 'confirmed' || item.status === 'contested';

  const apply = async (action) => {
    setBusy(true);
    setError('');
    try {
      await onAction(item._id, action, feedback.trim());
      setContesting(false);
      setFeedback('');
    } catch (exception) {
      setError(exception.message);
    } finally {
      setBusy(false);
    }
  };

  return <article className={`rounded-2xl border bg-white p-4 ${item.status === 'confirmed' && !isStrength ? 'border-rose-200' : 'border-slate-200'}`}>
    <div className="flex flex-wrap items-center gap-2">
      <h3 className="text-base font-extrabold text-slate-900">{item.label}</h3>
      {isTeacher && <span className={`rounded-full px-2 py-1 text-xs font-bold ${style}`}>{status}</span>}
      <span className={`rounded-full px-2 py-1 text-xs font-bold ${isStrength ? 'bg-emerald-50 text-emerald-900' : 'bg-rose-50 text-rose-900'}`}>{isStrength ? 'Point fort' : 'À retravailler'}</span>
    </div>
    <p className="mt-2 break-words text-sm text-slate-800">{item.observation}</p>
    <details className="mt-3 rounded-xl border border-slate-200 bg-slate-50 p-3">
      <summary className="cursor-pointer text-sm font-bold text-indigo-800">{isTeacher ? 'Voir la justification' : 'Voir ma réponse'}</summary>
      {evidenceLocation && <p className="mt-2 break-words text-xs font-bold text-slate-600">{evidenceLocation}</p>}
      {evidence.quote && <blockquote className="mt-2 whitespace-pre-wrap break-words border-l-2 border-indigo-400 pl-2 text-sm text-slate-800">{evidence.quote}</blockquote>}
      {!evidenceLocation && !evidence.quote && <p className="mt-2 text-sm text-slate-600">Aucun extrait fourni.</p>}
      {copyUrl && <a href={copyUrl} target="_blank" rel="noreferrer" className="mt-2 inline-block text-sm font-bold text-indigo-800 underline">Ouvrir la copie</a>}
    </details>
    {item.objective && <p className="mt-3 break-words text-sm text-slate-800"><strong>Prochain objectif :</strong> {item.objective}</p>}
    {isTeacher && item.previousObservation && <details className="mt-3 rounded-lg border border-slate-200 p-3 text-sm">
      <summary className="cursor-pointer font-bold">Comparer avec le constat précédent</summary>
      <div className="mt-2 grid gap-2 sm:grid-cols-2">
        <div><strong>Précédent</strong><p>{item.previousObservation}</p></div>
        <div><strong>Proposé</strong><p>{item.observation}</p></div>
      </div>
    </details>}
    {isTeacher && item.teacherFeedback && <p className="mt-2 break-words text-sm text-slate-700"><strong>Remarque du professeur :</strong> {item.teacherFeedback}</p>}
    {isTeacher && (canConfirm || canContest) && <div className="mt-3 flex flex-wrap gap-2">
      {canConfirm && <button type="button" className={activeButton} disabled={busy} onClick={() => apply('confirm')}>Confirmer</button>}
      {canContest && <button type="button" className={button} disabled={busy} aria-expanded={contesting} onClick={() => setContesting(!contesting)}>Contester</button>}
    </div>}
    {isTeacher && contesting && canContest && <form className="mt-3" onSubmit={(event) => { event.preventDefault(); if (!busy && feedback.trim()) apply('contest'); }}>
      <label className="block text-sm font-bold">Qu’est-ce qui manque ou a été mal interprété ?
        <textarea autoFocus required maxLength={1000} rows={3} className="mt-1 block w-full rounded-lg border border-slate-300 p-2 text-sm font-normal" value={feedback} onChange={(event) => setFeedback(event.target.value)} />
      </label>
      <p className="mt-1 text-xs text-slate-600">Indique l’élément précis sans ajouter de donnée personnelle inutile.</p>
      <button className={activeButton + ' mt-2'} type="submit" disabled={busy || !feedback.trim()}>{busy ? 'En cours…' : 'Demander une révision'}</button>
    </form>}
    {busy && !contesting && <p role="status" className="mt-2 text-sm">Mise à jour…</p>}
    {error && <p role="alert" className="mt-2 text-sm font-bold text-rose-800">{error}</p>}
  </article>;
}

export default function Progression({ studentId, token, isTeacher = false, demo = false }) {
  const [view, setView] = useState('knowledge');
  const [rows, setRows] = useState(null);
  const [error, setError] = useState('');
  const basePath = isTeacher ? '/api/prof/progression' : '/api/eleve/progression';
  const path = isTeacher ? `${basePath}?studentId=${encodeURIComponent(studentId)}` : basePath;
  const fetchRows = useCallback(async (signal) => {
    const res = await fetch(path, { signal, cache: 'no-store', headers: { Authorization: `Bearer ${token}` } });
    if (res.status === 401) throw new Error('Reconnecte-toi avec Google pour accéder à la progression.');
    if (res.status === 403 || res.status === 404) throw new Error('Tu n’as pas accès à cette progression.');
    if (!res.ok) throw new Error('La progression n’a pas pu être chargée. Réessaie.');
    const data = await res.json();
    if (!Array.isArray(data.diagnostics)) throw new Error('Réponse de progression indisponible.');
    if (!signal?.aborted) setRows(isTeacher ? data.diagnostics : data.diagnostics.filter((row) => row.status === 'confirmed'));
  }, [isTeacher, path, token]);

  useEffect(() => {
    if (demo || !token) return;
    const controller = new AbortController();
    setRows(null);
    setError('');
    const refresh = () => fetchRows(controller.signal).then(() => setError('')).catch((exception) => {
      if (!controller.signal.aborted) { setRows(null); setError(exception.message); }
    });
    refresh();
    window.addEventListener('focus', refresh);
    return () => { controller.abort(); window.removeEventListener('focus', refresh); };
  }, [demo, fetchRows, token]);

  const onAction = async (id, action, feedback) => {
    const res = await fetch(`${basePath}/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ action, feedback: action === 'contest' ? feedback : undefined }),
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      if (res.status === 409 || res.status === 502) await fetchRows();
      throw new Error(data.error || 'La mise à jour a échoué. Réessaie.');
    }
    await fetchRows();
  };

  const pole = poles.find(({ id }) => id === view);
  const visible = rows?.filter((item) => item.category === view) || [];
  return <section className="mx-auto my-5 max-w-5xl rounded-2xl border border-slate-200 bg-white p-4 text-slate-900 md:p-6">
    <h2 className="text-xl font-black">{isTeacher ? 'Diagnostics des corrections' : 'Ma progression'}</h2>
    <p className="mt-1 text-sm text-slate-600">{isTeacher
      ? 'Après correction, vérifie chaque proposition et la preuve associée. Cela ne change pas la note.'
      : 'Retrouve les constats que ton professeur a vérifiés et ce qu’il te reste à travailler.'}</p>
    <div className="mt-4 flex flex-wrap gap-2" aria-label="Pôles de progression">
      {poles.map(({ id, title }) => <button type="button" key={id} onClick={() => setView(id)} aria-pressed={view === id} className={view === id ? activeButton : button}>{title}</button>)}
    </div>
    <p className="mt-3 text-sm text-slate-600">{isTeacher ? pole.subtitle : view === 'knowledge' ? 'Ce que tu as retenu.' : 'Ce que tu sais faire avec ce que tu as appris.'}</p>
    {demo ? <p className="mt-3 text-sm">Aucun diagnostic en mode visiteur.</p>
      : !token ? <p role="status" className="mt-3 text-sm">Reconnecte-toi avec Google pour accéder à cette progression.</p>
      : error ? <div className="mt-3"><p role="alert" className="text-sm font-bold text-rose-800">{error}</p><button type="button" className={button + ' mt-2'} onClick={() => fetchRows().then(() => setError('')).catch((exception) => setError(exception.message))}>Réessayer</button></div>
      : !rows ? <p role="status" className="mt-3 text-sm">Chargement de la progression…</p>
      : !visible.length ? <p className="mt-3 text-sm font-semibold">{isTeacher ? 'Aucun diagnostic observé dans ce pôle.' : 'Pas encore évalué ou confirmé par ton professeur.'}</p>
      : <div className="mt-3 grid gap-3 lg:grid-cols-2">{visible.map((item) => <DiagnosticCard key={item._id} item={item} isTeacher={isTeacher} onAction={onAction} />)}</div>}
  </section>;
}
