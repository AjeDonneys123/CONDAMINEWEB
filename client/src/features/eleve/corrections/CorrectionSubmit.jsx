import React, { useMemo, useState } from 'react';

export default function CorrectionSubmit({ user }) {
  const [title, setTitle] = useState('');
  const [files, setFiles] = useState([]);
  const [sending, setSending] = useState(false);
  const [message, setMessage] = useState('');
  const previews = useMemo(() => files.map((file) => ({ file, url: URL.createObjectURL(file) })), [files]);

  const selectFiles = (event) => {
    setMessage('');
    setFiles(Array.from(event.target.files || []).slice(0, 6));
  };

  const submit = async () => {
    const studentId = String(user?._id || user?.id || '').trim();
    if (!studentId || files.length === 0) {
      setMessage('Prends au moins une photo de ta correction.');
      return;
    }
    setSending(true);
    setMessage('');
    try {
      const body = new FormData();
      body.append('studentId', studentId);
      body.append('title', title.trim() || 'Correction de devoir');
      files.forEach((file) => body.append('files', file));
      const response = await fetch('/api/eleve/control-recovery/submit-correction', { method: 'POST', body });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || 'Envoi impossible');
      setTitle('');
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
        <label className="block text-xs font-black uppercase tracking-wider text-slate-500">Nom du devoir</label>
        <input value={title} onChange={(event) => setTitle(event.target.value)} placeholder="Ex. Contrôle chapitre 2" className="mt-2 w-full rounded-2xl border-2 border-slate-200 p-4 font-bold text-slate-900 outline-none focus:border-blue-500" />

        <label className="mt-5 flex min-h-28 cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-dashed border-blue-300 bg-blue-50 p-5 text-center text-blue-700">
          <span className="text-3xl">📷</span>
          <strong className="mt-2">Prendre ou choisir des photos</strong>
          <small className="mt-1 font-bold text-blue-500">6 pages maximum</small>
          <input type="file" accept="image/*" capture="environment" multiple onChange={selectFiles} className="hidden" />
        </label>

        {previews.length > 0 && <div className="mt-4 grid grid-cols-3 gap-2">{previews.map(({ file, url }, index) => <img key={`${file.name}-${index}`} src={url} alt={`Correction ${index + 1}`} className="aspect-square w-full rounded-xl border object-cover" />)}</div>}
        {message && <p className={`mt-4 rounded-xl p-3 text-center text-sm font-black ${message.includes('✓') ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-800'}`}>{message}</p>}
        <button type="button" disabled={sending || files.length === 0} onClick={submit} className="mt-5 w-full rounded-2xl bg-blue-600 p-4 font-black text-white shadow-lg disabled:cursor-not-allowed disabled:bg-slate-300">
          {sending ? 'ENVOI EN COURS…' : 'ENVOYER AU PROFESSEUR'}
        </button>
      </div>
    </section>
  );
}
