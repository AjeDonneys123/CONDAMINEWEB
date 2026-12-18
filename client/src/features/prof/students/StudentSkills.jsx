import React, { useEffect, useState } from 'react';
import ParentalAccess from './ParentalAccess';
import Progression from '../../shared/progression/Progression';
import { baseLevel, criteriaFor, readProfile, scales } from './skillsReference.mjs';

const blank = { skills: {}, knowledge: '' };
const normalize = (value) => String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]/gi, '').toUpperCase();
const button = 'rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-bold text-indigo-800 disabled:opacity-40';

export default function StudentSkills({ classInfo, user, profiles = {}, onUpdate }) {
  const classId = String(classInfo._id);
  const isGroup = classInfo.type === 'GROUP';
  const level = baseLevel(classInfo.level) || baseLevel(classInfo.name);
  const [roster, setRoster] = useState(null);
  const [studentId, setStudentId] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [editing, setEditing] = useState(null);
  const [candidate, setCandidate] = useState(null);
  const profile = profiles[studentId] || blank;
  const validStudent = roster?.some((student) => student.id === studentId);

  useEffect(() => {
    if (isGroup) return undefined;
    const controller = new AbortController();
    fetch('/api/auth/finder-data', { signal: controller.signal, cache: 'no-store' })
      .then((response) => {
        if (!response.ok) throw new Error('Impossible de charger la liste de la classe.');
        return response.json();
      })
      .then((rows) => {
        if (!Array.isArray(rows)) throw new Error('Liste de classe indisponible.');
        setRoster(rows.filter((row) => row.type === 'student' && row.id && !row.isTestAccount
          && !/^test$/i.test(row.lastName || '') && normalize(row.className) === normalize(classInfo.name))
          .map(({ id, firstName, lastName }) => ({ id: String(id), firstName, lastName }))
          .sort((a, b) => `${a.lastName} ${a.firstName}`.localeCompare(`${b.lastName} ${b.firstName}`, 'fr')));
      })
      .catch((exception) => { if (!controller.signal.aborted) setError(exception.message); });
    return () => controller.abort();
  }, [classId, classInfo.name, isGroup]);

  const save = (next) => onUpdate((current) => ({ ...current, [studentId]: next }));
  const selectStudent = (id) => { setStudentId(id); setEditing(null); setCandidate(null); setNotice(''); };
  const saveEvidence = (event) => {
    event.preventDefault();
    if (!editing?.evidence.trim() || !validStudent || !editing.step) return;
    save({ ...profile, skills: { ...profile.skills, [editing.id]: { step: editing.step, evidence: editing.evidence.trim() } } });
    setEditing(null);
    setNotice('Observation validée pour cette session.');
  };

  const exportProfile = () => {
    if (!validStudent) return;
    const url = URL.createObjectURL(new Blob([JSON.stringify({ version: 1, classId, studentId, ...profile }, null, 2)], { type: 'application/json' }));
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = 'condaweb-suivi.json';
    anchor.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    setNotice('Fiche exportée. Conserve ce fichier dans ton espace privé.');
  };

  const loadFile = async (event) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!validStudent || !file) return;
    setCandidate(null);
    try {
      if (file.size > 20000) throw new Error('Fichier trop volumineux.');
      setCandidate({ studentId, profile: readProfile(JSON.parse(await file.text()), { classId, studentId }) });
      setNotice('Import prêt à vérifier.');
    } catch (exception) { setNotice(exception.message || 'Import impossible.'); }
  };

  return <section className="mx-auto max-w-5xl px-4 py-6 text-slate-900">
    <header className="mb-5">
      <p className="text-xs font-bold uppercase tracking-widest text-indigo-700">{classInfo.name} · Histoire-géographie</p>
      <h1 className="mt-1 text-2xl font-black md:text-3xl">Suivi des élèves</h1>
      <p className="mt-2 text-sm text-slate-600">Observe les compétences séparément des connaissances. Rien n’est déduit d’une note globale.</p>
    </header>
    {isGroup ? <p>Le suivi nominatif est disponible par classe. Pour un groupe, sélectionne la classe d’origine de l’élève.</p>
      : error ? <p role="alert">{error}</p> : roster === null ? <p role="status">Chargement de la classe…</p>
      : roster.length === 0 ? <p>Aucun élève trouvé dans cette classe.</p> : <label className="block max-w-md text-sm font-bold">Élève
        <select value={studentId} onChange={(event) => selectStudent(event.target.value)}
          className="mt-1 block w-full rounded-xl border border-slate-300 bg-white p-3">
          <option value="">Choisir un élève</option>
          {roster.map((student) => <option key={student.id} value={student.id}>{student.lastName} {student.firstName}</option>)}
        </select>
      </label>}
    {validStudent && <>
      <ParentalAccess key={`parental-${studentId}`} studentId={studentId} token={user?.progressAuthToken} />
      <Progression key={studentId} isTeacher studentId={studentId} token={user?.progressAuthToken} />
      <details className="mt-6 rounded-xl border border-slate-200 p-4">
      <summary className="cursor-pointer text-sm font-bold text-slate-800">Observations manuelles (session et import/export)</summary>
      <div className="mt-5 rounded-xl bg-indigo-50 p-3 text-sm text-indigo-900">
        Les observations restent dans cette session. Exporte la fiche pour la reprendre plus tard. Aucune note n’est envoyée ni modifiée.
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button type="button" className={button} onClick={exportProfile}>Exporter la fiche</button>
        <label className={button + ' cursor-pointer focus-within:ring-2 focus-within:ring-indigo-600'}>Importer une fiche
          <input type="file" accept=".json,application/json" aria-label="Importer une fiche" className="sr-only" onChange={loadFile} />
        </label>
        <span role="status" className="text-sm">{notice}</span>
      </div>
      {candidate?.studentId === studentId && <div className="mt-3 rounded-xl border border-indigo-200 p-3">
        <p className="text-sm font-bold">Remplacer la fiche de cet élève par cet import ?</p>
        <ul className="my-2 text-sm">{criteriaFor(level).filter(({ id }) => candidate.profile.skills[id]).map(({ id, label }) =>
          <li key={id}>{label} : {scales[candidate.profile.skills[id].step]} ({candidate.profile.skills[id].evidence})</li>)}</ul>
        {candidate.profile.knowledge && <p className="mb-2 text-sm">Connaissances : {candidate.profile.knowledge}</p>}
        <button type="button" className={button} onClick={() => { save(candidate.profile); setCandidate(null); setEditing(null); setNotice('Fiche importée.'); }}>Valider l’import</button>
        <button type="button" className={button + ' ml-2'} onClick={() => { setCandidate(null); setNotice('Import annulé.'); }}>Annuler</button>
      </div>}
      <h2 className="mb-3 mt-7 text-xl font-black">Compétences {level && `· ${level}e`}</h2>
      <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
        {criteriaFor(level).map(({ id, label, detail }) => {
          const row = profile.skills[id];
          const step = row?.step || 0;
          return <article key={id} className="rounded-xl border border-slate-200 p-4">
            <h3 className="font-bold">{label}</h3>
            {detail && <p className="mt-1 text-sm text-slate-600">{detail}</p>}
            <div className="mt-3 flex gap-1" aria-hidden="true">{[1, 2, 3].map((index) => <span key={index}
              className={`h-2 flex-1 rounded-full ${index <= step ? 'bg-indigo-600' : 'bg-slate-200'}`} />)}</div>
            <p className="mt-2 text-sm font-bold text-indigo-900">{scales[step]}</p>
            {row?.evidence && <p className="mt-1 break-words text-sm text-slate-700">{row.evidence}</p>}
            {editing?.id === id ? <form onSubmit={saveEvidence} className="mt-3 space-y-2">
              <label className="block text-sm font-semibold">Palier
                <select className="ml-2 rounded border border-slate-300 p-1" value={editing.step}
                  onChange={(event) => setEditing({ ...editing, step: Number(event.target.value) })}>
                  {scales.map((name, i) => i > 0 && <option key={name} value={i}>{name}</option>)}
                </select>
              </label>
              <label className="block text-sm font-semibold">Devoir, question et indice observé
                <input className="mt-1 w-full rounded border border-slate-300 p-2" required maxLength={250} value={editing.evidence}
                  onChange={(event) => setEditing({ ...editing, evidence: event.target.value })} />
              </label>
              <button className={button} type="submit">Valider</button>
              <button className={button + ' ml-2'} type="button" onClick={() => setEditing(null)}>Annuler</button>
            </form> : <button className={button + ' mt-3'} type="button"
              onClick={() => setEditing({ id, step: step || 1, evidence: row?.evidence || '' })}>
              {step ? 'Modifier l’observation' : 'Ajouter une observation'}
            </button>}
          </article>;
        })}
      </div>
      <label className="mt-7 block text-xl font-black">Connaissances du chapitre
        <textarea className="mt-2 block w-full rounded-xl border border-slate-300 p-3 text-sm font-normal" maxLength={600} rows={3}
          key={studentId} value={profile.knowledge} onChange={(event) => save({ ...profile, knowledge: event.target.value })}
          placeholder="Chapitre, connaissances mobilisées et notions à consolider…" />
      </label>
      </details>
    </>}
  </section>;
}
