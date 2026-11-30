import React, { useEffect, useMemo, useState } from 'react';

const CURRENT_TERM = 2;

export default function CorrectionSubmit({ user }) {
  const [assignmentKey, setAssignmentKey] = useState('');
  const [assignments, setAssignments] = useState([]);
  const [loadingAssignments, setLoadingAssignments] = useState(true);
  const [files, setFiles] = useState([]);
  const [sending, setSending] = useState(false);
  const [message, setMessage] = useState('');
  const previews = useMemo(() => files.map((file) => ({ file, url: URL.createObjectURL(file) })), [files]);

  useEffect(() => {
    const studentId = String(user?._id || user?.id || '').trim();
    if (!studentId) return;
    setLoadingAssignments(true);
    fetch(`/api/eleve/control-recovery/correction-options/${studentId}?term=${CURRENT_TERM}`)
      .then((response) => response.json().then((data) => ({ ok: response.ok, data })))
      .then(({ ok, data }) => {
        if (!ok) throw new Error(data.error || 'Impossible de charger les devoirs');
        setAssignments(Array.isArray(data.options) ? data.options : []);
      })
      .catch((error) => setMessage(error.message || 'Impossible de charger les devoirs'))
      .finally(() => setLoadingAssignments(false));
  }, [user?._id, user?.id]);

  const selectFiles = (event) => {
    setMessage('');
    setFiles(Array.from(event.target.files || []).slice(0, 6));
  };

  const submit = async () => {
    const studentId = String(user?._id || user?.id || '').trim();
    if (!studentId || !assignmentKey || files.length === 0) {
      setMessage(!assignmentKey ? 'Choisis d’abord le devoir corrigé.' : 'Prends au moins une photo de ta correction.');
      return;
    }
    setSending(true);
    setMessage('');
    try {
      const body = new FormData();
      body.append('studentId', studentId);
      body.append('assignmentKey', assignmentKey);
      body.append('term', String(CURRENT_TERM));
      files.forEach((file) => body.append('files', file));
      const response = await fetch('/api/eleve/control-recovery/submit-correction', { method: 'POST', body });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || 'Envoi impossible');
      setAssignmentKey('');
      setFiles([]);
      setMessage('Correction envoyée au professeur ✓');
    } catch (error) {
      setMessage(error.message || 'Envoi impossible');
    } finally {
      setSending(false);
    }
  };

  return (
    <section className="mx-auto max-w-xl px-4 pb-28 pt-3">
      <div className="overflow-hidden rounded-[28px] bg-gradient-to-br from-indigo-700 to-blue-500 p-6 text-white shadow-xl">
        <div className="text-4xl">📸</div>
        <h1 className="mt-3 text-2xl font-black">Envoyer ma correction</h1>
        <p className="mt-2 text-sm font-bold text-blue-100">Photographie clairement les pages corrigées de ton devoir.</p>
      </div>

      <div className="mt-5 rounded-[26px] border-2 border-slate-200 bg-white p-5 shadow-sm">
        <label className="block text-xs font-black uppercase tracking-wider text-slate-500">Devoir corrigé · T{CURRENT_TERM}</label>
        <select value={assignmentKey} onChange={(event) => setAssignmentKey(event.target.value)} disabled={loadingAssignments || assignments.length === 0} className="mt-2 w-full rounded-2xl border-2 border-slate-200 bg-white p-4 font-bold text-slate-900 outline-none focus:border-blue-500 disabled:text-slate-400">
          <option value="">{loadingAssignments ? 'Chargement des devoirs…' : assignments.length === 0 ? 'Aucun devoir attribué ce trimestre' : 'Choisis ton devoir'}</option>
          {assignments.map((assignment) => <option key={assignment.key} value={assignment.key}>{assignment.title}</option>)}
        </select>

        <label className="mt-5 flex min-h-28 cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-dashed border-blue-300 bg-blue-50 p-5 text-center text-blue-700">
          <span className="text-3xl">📷</span>
          <strong className="mt-2">Prendre ou choisir des photos</strong>
          <small className="mt-1 font-bold text-blue-500">6 pages maximum</small>
          <input type="file" accept="image/*" capture="environment" multiple onChange={selectFiles} className="hidden" />
        </label>

        {previews.length > 0 && <div className="mt-4 grid grid-cols-3 gap-2">{previews.map(({ file, url }, index) => <img key={`${file.name}-${index}`} src={url} alt={`Correction ${index + 1}`} className="aspect-square w-full rounded-xl border object-cover" />)}</div>}
        {message && <p className={`mt-4 rounded-xl p-3 text-center text-sm font-black ${message.includes('✓') ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-800'}`}>{message}</p>}
        <button type="button" disabled={sending || !assignmentKey || files.length === 0} onClick={submit} className="mt-5 w-full rounded-2xl bg-blue-600 p-4 font-black text-white shadow-lg disabled:cursor-not-allowed disabled:bg-slate-300">
          {sending ? 'ENVOI EN COURS…' : 'ENVOYER AU PROFESSEUR'}
        </button>
      </div>
    </section>
  );
}
