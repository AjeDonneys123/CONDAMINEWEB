import React, { useState } from 'react';

export default function PhotoCorrectionPilot({ PhotoPicker }) {
  const [files, setFiles] = useState([]);
  const [code, setCode] = useState('');
  const [sending, setSending] = useState(false);
  const [message, setMessage] = useState('');

  async function send(event) {
    event.preventDefault();
    if (!code.trim() || files.length === 0 || sending) return;
    if (files.some((file) => file.size > 5 * 1024 * 1024)) {
      setMessage('Chaque photo doit faire 5 Mo maximum.');
      return;
    }
    setSending(true);
    setMessage('');
    try {
      const body = new FormData();
      files.forEach((file) => body.append('files', file));
      const response = await fetch('/api/eleve/photo-correction-pilot/submit', {
        method: 'POST', body, headers: { Authorization: `Bearer ${code.trim()}` },
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data.id) throw new Error(data.error || 'Le dépôt n’a pas pu être confirmé.');
      setFiles([]);
      setCode('');
      setMessage(data.notified
        ? 'Copie fictive déposée dans Drive. Alerte envoyée sur Gmail.'
        : 'Copie fictive déposée dans Drive, mais l’envoi Gmail n’a pas été confirmé.');
    } catch (error) {
      setMessage(error.message || 'Envoi impossible.');
    } finally {
      setSending(false);
    }
  }

  return <form onSubmit={send} className="mt-5 rounded-3xl border-2 border-indigo-200 bg-white p-5">
    <h2 className="text-xl font-black text-slate-900">Dépôt photo pilote</h2>
    <p className="mt-2 text-sm text-slate-700">Copie fictive uniquement, sans nom d’élève. Aucune note n’est modifiée.</p>
    <label className="mt-4 block font-bold text-slate-800">
      Code du pilote
      <input type="password" autoComplete="off" value={code} maxLength={128} onChange={(event) => setCode(event.target.value)}
        className="mt-1 block w-full rounded-xl border border-slate-400 p-3" />
    </label>
    <PhotoPicker files={files} onChange={setFiles} label="Photographier une copie fictive" />
    <button type="submit" disabled={sending || !code.trim() || !files.length}
      className="mt-4 w-full rounded-xl bg-indigo-800 p-3 font-bold text-white disabled:bg-slate-500">
      {sending ? 'Envoi en cours…' : 'Envoyer la copie fictive'}
    </button>
    <p role="status" className="mt-2 text-sm text-slate-800">{message}</p>
  </form>;
}
