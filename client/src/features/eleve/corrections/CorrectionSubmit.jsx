import React, { useEffect, useMemo, useState } from 'react';
import PhotoCorrectionPilot from './PhotoCorrectionPilot';

const CURRENT_TERM = 2;

const PhotoPicker = ({ files, onChange, label }) => {
  const previews = useMemo(() => files.map((file) => ({ file, url: URL.createObjectURL(file) })), [files]);
  useEffect(() => () => previews.forEach(({ url }) => URL.revokeObjectURL(url)), [previews]);
  return <>
    <label className="mt-5 flex min-h-32 cursor-pointer flex-col items-center justify-center rounded-3xl border-2 border-dashed border-indigo-300 bg-indigo-50 p-5 text-center text-indigo-800 shadow-inner">
      <span className="text-4xl">📷</span><strong className="mt-2 text-lg">{label}</strong><small className="mt-1 font-bold text-indigo-500">Photo nette · page entière · 6 pages maximum</small>
      <input type="file" accept="image/*" capture="environment" multiple onChange={(event) => onChange(Array.from(event.target.files || []).slice(0, 6))} className="hidden" />
    </label>
    {previews.length > 0 && <div className="mt-4 grid grid-cols-3 gap-2">{previews.map(({ file, url }, index) => <img key={`${file.name}-${index}`} src={url} alt={`Page ${index + 1}`} className="aspect-square w-full rounded-xl border object-cover" />)}</div>}
  </>;
};

export default function CorrectionSubmit({ user }) {
  const studentId = String(user?._id || user?.id || '').trim();
  const [mode, setMode] = useState('');
  const [assignmentKey, setAssignmentKey] = useState('');
  const [assignments, setAssignments] = useState([]);
  const [loadingAssignments, setLoadingAssignments] = useState(true);
  const [correctionFiles, setCorrectionFiles] = useState([]);
  const [sending, setSending] = useState(false);
  const [result, setResult] = useState(null);
  const [chapter, setChapter] = useState('');
  const [trainingSubject, setTrainingSubject] = useState(null);
  const [trainingFiles, setTrainingFiles] = useState([]);
  const [generating, setGenerating] = useState(false);
  const [trainingPoints, setTrainingPoints] = useState(Math.max(0, Math.min(3, Number(user?.rqpTrainingPoints || 0))));

  useEffect(() => {
    if (!studentId) return;
    setLoadingAssignments(true);
    fetch(`/api/eleve/control-recovery/correction-options/${studentId}?term=${CURRENT_TERM}`)
      .then((response) => response.json().then((data) => ({ ok: response.ok, data })))
      .then(({ ok, data }) => { if (!ok) throw new Error(data.error || 'Impossible de charger les devoirs'); setAssignments(Array.isArray(data.options) ? data.options : []); })
      .catch((error) => setResult({ ok: false, message: error.message || 'Impossible de charger les devoirs' }))
      .finally(() => setLoadingAssignments(false));
  }, [studentId]);

  const submitCorrection = async () => {
    if (!studentId || !assignmentKey || correctionFiles.length === 0) { setResult({ ok: false, message: !assignmentKey ? 'Choisis d’abord le devoir corrigé.' : 'Prends au moins une photo de ta correction.' }); return; }
    setSending(true); setResult(null);
    try {
      const body = new FormData(); body.append('studentId', studentId); body.append('assignmentKey', assignmentKey); body.append('term', String(CURRENT_TERM)); correctionFiles.forEach((file) => body.append('files', file));
      const response = await fetch('/api/eleve/control-recovery/submit-correction', { method: 'POST', body });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || 'Envoi impossible');
      setResult({ ok: data.validated, message: data.message, advice: data.advice, bonus: data.bonusAwarded ? 0.5 : 0 });
      if (data.validated) { setAssignmentKey(''); setCorrectionFiles([]); }
    } catch (error) { setResult({ ok: false, message: error.message || 'Envoi impossible' }); } finally { setSending(false); }
  };

  const generateTraining = async () => {
    if (chapter.trim().length < 3) { setResult({ ok: false, message: 'Écris le nom du chapitre sur lequel tu veux t’entraîner.' }); return; }
    setGenerating(true); setResult(null);
    try {
      const response = await fetch('/api/eleve/control-recovery/rqp-training/generate', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ studentId, chapter: chapter.trim() }) });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || 'Sujet impossible à générer');
      setTrainingSubject({ ...data, methodTips: data.methodTips || data.methodtips || [] }); setTrainingFiles([]);
    } catch (error) { setResult({ ok: false, message: error.message || 'Sujet impossible à générer' }); } finally { setGenerating(false); }
  };

  const submitTraining = async () => {
    if (!trainingSubject?.subject || trainingFiles.length === 0) { setResult({ ok: false, message: 'Prends une photo de ta rédaction manuscrite.' }); return; }
    setSending(true); setResult(null);
    try {
      const body = new FormData(); body.append('studentId', studentId); body.append('chapter', chapter.trim()); body.append('subject', trainingSubject.subject); trainingFiles.forEach((file) => body.append('files', file));
      const response = await fetch('/api/eleve/control-recovery/rqp-training/submit', { method: 'POST', body });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || 'Correction impossible');
      setTrainingPoints(Number(data.rqpTrainingPoints || trainingPoints)); setResult({ ok: data.validated, message: data.message, advice: data.advice, score: data.score, bonus: data.bonusAwarded ? 1 : 0 });
      if (data.validated) setTrainingFiles([]);
    } catch (error) { setResult({ ok: false, message: error.message || 'Correction impossible' }); } finally { setSending(false); }
  };

  const ResultCard = () => result && <div className={`mt-5 rounded-3xl border-2 p-5 ${result.ok ? 'border-emerald-300 bg-emerald-50 text-emerald-950' : 'border-amber-300 bg-amber-50 text-amber-950'}`}>
    <div className="text-3xl">{result.ok ? '🎉' : '📝'}</div><p className="mt-2 text-lg font-black">{result.message}</p>
    {result.score != null && <p className="mt-2 font-black">Évaluation : {result.score}/20</p>}
    {result.bonus > 0 && <p className="mt-3 rounded-2xl bg-white/80 p-3 text-center text-xl font-black">+{String(result.bonus).replace('.', ',')} point{result.bonus > 1 ? 's' : ''} gagné !</p>}
    {Array.isArray(result.advice) && result.advice.length > 0 && <ul className="mt-3 list-disc space-y-1 pl-5 font-bold">{result.advice.map((advice, index) => <li key={index}>{advice}</li>)}</ul>}
  </div>;

  return <section className="mx-auto max-w-3xl px-4 pb-32 pt-3">
    <div className="overflow-hidden rounded-[30px] bg-gradient-to-br from-indigo-800 via-blue-700 to-cyan-500 p-6 text-white shadow-xl"><div className="text-4xl">✍️</div><h1 className="mt-3 text-3xl font-black">Corriger et progresser</h1><p className="mt-2 font-bold text-blue-100">Choisis ce que tu veux faire. L’IA lit ton travail manuscrit et te donne un retour précis.</p></div>
    <div className="mt-5 grid gap-4 sm:grid-cols-2">
      <button type="button" onClick={() => { setMode('correction'); setResult(null); }} className={`rounded-[28px] border-4 p-6 text-left shadow-lg transition ${mode === 'correction' ? 'border-blue-600 bg-blue-600 text-white' : 'border-blue-200 bg-white text-slate-900'}`}><span className="text-4xl">📸</span><strong className="mt-3 block text-xl">Envoyer ma correction</strong><small className="mt-2 block font-bold opacity-80">Fais valider la correction d’un devoir et gagne +0,5.</small></button>
      <button type="button" onClick={() => { setMode('training'); setResult(null); }} className={`rounded-[28px] border-4 p-6 text-left shadow-lg transition ${mode === 'training' ? 'border-fuchsia-600 bg-fuchsia-600 text-white' : 'border-fuchsia-200 bg-white text-slate-900'}`}><span className="text-4xl">🏆</span><strong className="mt-3 block text-xl">Entraînement rédaction</strong><small className="mt-2 block font-bold opacity-80">RQP ou rédaction adaptée à ta classe · jusqu’à 3 points.</small></button>
    </div>
    {mode === 'correction' && <div className="mt-5 rounded-[28px] border-2 border-slate-200 bg-white p-5 shadow-sm"><h2 className="text-2xl font-black text-slate-900">Envoyer une correction</h2><label className="mt-5 block text-xs font-black uppercase tracking-wider text-slate-500">Devoir corrigé · T{CURRENT_TERM}</label><select value={assignmentKey} onChange={(event) => setAssignmentKey(event.target.value)} disabled={loadingAssignments || assignments.length === 0} className="mt-2 w-full rounded-2xl border-2 border-slate-200 bg-white p-4 font-bold text-slate-900 outline-none focus:border-blue-500 disabled:text-slate-400"><option value="">{loadingAssignments ? 'Chargement des devoirs…' : assignments.length === 0 ? 'Aucun devoir attribué ce trimestre' : 'Choisis ton devoir'}</option>{assignments.map((assignment) => <option key={assignment.key} value={assignment.key}>{assignment.title}</option>)}</select><PhotoPicker files={correctionFiles} onChange={setCorrectionFiles} label="Photographier ma correction" /><ResultCard /><button type="button" disabled={sending || !assignmentKey || correctionFiles.length === 0} onClick={submitCorrection} className="mt-5 w-full rounded-2xl bg-blue-600 p-4 text-lg font-black text-white shadow-lg disabled:cursor-not-allowed disabled:bg-slate-300">{sending ? 'L’IA VÉRIFIE TON TRAVAIL…' : 'ENVOYER MA CORRECTION'}</button></div>}
    {mode === 'training' && <div className="mt-5 rounded-[28px] border-2 border-fuchsia-200 bg-white p-5 shadow-sm"><div className="flex items-center justify-between gap-3"><h2 className="text-2xl font-black text-slate-900">Rédaction / RQP</h2><span className="rounded-full bg-fuchsia-100 px-4 py-2 text-sm font-black text-fuchsia-800">{trainingPoints}/3 points</span></div><p className="mt-2 font-bold text-slate-600">Sur quel chapitre veux-tu t’entraîner ?</p><input value={chapter} onChange={(event) => setChapter(event.target.value)} placeholder="Ex. La Révolution française" className="mt-3 w-full rounded-2xl border-2 border-fuchsia-200 p-4 text-lg font-bold outline-none focus:border-fuchsia-500" /><button type="button" disabled={generating || chapter.trim().length < 3} onClick={generateTraining} className="mt-3 w-full rounded-2xl bg-fuchsia-600 p-4 font-black text-white disabled:bg-slate-300">{generating ? 'CRÉATION DU SUJET…' : 'CRÉER MON SUJET'}</button>
      {trainingSubject && <article className="mt-5 rounded-3xl border-2 border-fuchsia-300 bg-fuchsia-50 p-5"><div className="text-xs font-black uppercase tracking-widest text-fuchsia-700">{trainingSubject.kind === 'redaction' ? 'Rédaction adaptée à ta classe' : 'RQP type brevet'}</div><h3 className="mt-2 text-2xl font-black text-slate-900">{trainingSubject.title}</h3><p className="mt-3 whitespace-pre-wrap text-lg font-bold leading-relaxed text-slate-800">{trainingSubject.subject}</p>{Array.isArray(trainingSubject.methodTips) && <ul className="mt-4 list-disc space-y-1 pl-5 font-bold text-fuchsia-900">{trainingSubject.methodTips.map((tip, index) => <li key={index}>{tip}</li>)}</ul>}<PhotoPicker files={trainingFiles} onChange={setTrainingFiles} label="Photographier ma rédaction manuscrite" /><button type="button" disabled={sending || trainingFiles.length === 0} onClick={submitTraining} className="mt-5 w-full rounded-2xl bg-emerald-600 p-4 text-lg font-black text-white shadow-lg disabled:bg-slate-300">{sending ? 'L’IA CORRIGE TA COPIE…' : 'ENVOYER À LA CORRECTION IA'}</button></article>}<ResultCard />
    </div>}
    {import.meta.env.VITE_CONDA_PHOTO_PILOT === 'true' && <PhotoCorrectionPilot PhotoPicker={PhotoPicker} />}
  </section>;
}
