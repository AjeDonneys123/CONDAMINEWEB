import React, { useEffect, useRef, useState } from 'react';

const prepareImage = (file) => new Promise((resolve, reject) => {
  if (!file?.type?.startsWith('image/')) return reject(new Error('Ce fichier n’est pas une image.'));
  const reader = new FileReader();
  reader.onerror = () => reject(new Error('Image illisible.'));
  reader.onload = () => {
    const image = new Image();
    image.onerror = () => reject(new Error('Image illisible.'));
    image.onload = () => {
      const scale = Math.min(1, 1600 / Math.max(image.width, image.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(image.width * scale));
      canvas.height = Math.max(1, Math.round(image.height * scale));
      canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
      resolve(canvas.toDataURL('image/jpeg', 0.84));
    };
    image.src = reader.result;
  };
  reader.readAsDataURL(file);
});

export default function ProfAiChat({ user, className = '' }) {
  const [messages, setMessages] = useState([]);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [images, setImages] = useState([]);
  const [status, setStatus] = useState({ configured: false, model: '' });
  const [internetSearch, setInternetSearch] = useState(false);
  const bottomRef = useRef(null);
  const fileRef = useRef(null);

  useEffect(() => {
    fetch('/api/prof/ai/status')
      .then((response) => response.ok ? response.json() : { configured: false })
      .then(setStatus)
      .catch(() => setStatus({ configured: false, model: '' }));
  }, []);

  useEffect(() => { bottomRef.current?.scrollIntoView({ behavior: 'smooth' }); }, [messages, sending]);

  const addImages = async (files) => {
    if (internetSearch) return;
    const available = Math.max(0, 3 - images.length);
    if (!available) return;
    const prepared = await Promise.all(Array.from(files || []).slice(0, available).map(prepareImage));
    setImages((current) => [...current, ...prepared].slice(0, 3));
  };

  const handlePaste = (event) => {
    if (internetSearch) return;
    const pasted = Array.from(event.clipboardData?.items || [])
      .filter((item) => item.type.startsWith('image/'))
      .map((item) => item.getAsFile())
      .filter(Boolean);
    if (!pasted.length) return;
    event.preventDefault();
    void addImages(pasted);
  };

  const send = async () => {
    const message = input.trim();
    if ((!message && !images.length) || sending) return;
    const history = messages.map(({ role, content }) => ({ role, content }));
    const sentImages = images;
    const sentMessage = message || 'Analyse cette image.';
    setMessages((current) => [...current, { role: 'user', content: sentMessage, images: sentImages }]);
    setInput('');
    setImages([]);
    setSending(true);
    try {
      const response = await fetch('/api/prof/ai/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ teacherId: user?._id || user?.id, className, message: sentMessage, images: sentImages, history, internetSearch })
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || 'Albert API indisponible.');
      setMessages((current) => [...current, { role: 'assistant', content: data.answer, internetSearch: data.internetSearch }]);
    } catch (error) {
      setMessages((current) => [...current, { role: 'error', content: error.message }]);
    } finally {
      setSending(false);
    }
  };

  return <section onPaste={handlePaste} className="mx-auto flex min-h-[620px] max-w-5xl flex-col overflow-hidden rounded-3xl border-2 border-cyan-100 bg-slate-50 shadow-sm">
    <header className="flex flex-wrap items-center justify-between gap-3 border-b bg-white p-5">
      <div><h1 className="text-2xl font-black text-slate-900">🤖 Chat IA professeur</h1><p className="mt-1 text-sm font-bold text-slate-500">Teste Albert pour préparer un cours, une consigne ou une activité{className ? ` · ${className}` : ''}.</p></div>
      <div className="flex flex-wrap items-center gap-2"><button type="button" onClick={() => setInternetSearch((current) => !current)} disabled={!status.internetConfigured || images.length > 0} className={`rounded-full px-4 py-2 text-xs font-black transition ${internetSearch ? 'bg-blue-700 text-white shadow-md' : 'border border-blue-200 bg-blue-50 text-blue-800'} disabled:cursor-not-allowed disabled:opacity-40`} title={status.internetConfigured ? 'Chercher sur Internet et afficher les sources' : 'La recherche Internet n’est pas configurée'}>{internetSearch ? '🌐 Internet activé' : '🌐 Rechercher sur Internet'}</button><span className={`rounded-full px-3 py-2 text-xs font-black ${status.configured ? 'bg-emerald-100 text-emerald-800' : 'bg-rose-100 text-rose-700'}`}>{status.configured ? `● Albert connecté · ${status.model}` : '● Albert non configuré'}</span></div>
    </header>
    <div className="flex-1 space-y-4 overflow-y-auto p-4 md:p-6">
      {messages.length === 0 && <div className="mx-auto mt-16 max-w-xl rounded-3xl border-2 border-dashed border-cyan-200 bg-white p-8 text-center"><div className="text-5xl">💬</div><h2 className="mt-3 text-xl font-black text-slate-800">Albert est prêt</h2><p className="mt-2 text-sm font-bold text-slate-500">Exemple : « Prépare trois questions progressives sur ce chapitre pour des élèves de {className || 'ma classe'}. »</p></div>}
      {messages.map((item, index) => <div key={index} className={`flex ${item.role === 'user' ? 'justify-end' : 'justify-start'}`}><div className={`max-w-[88%] whitespace-pre-wrap rounded-2xl px-4 py-3 text-sm font-semibold leading-6 shadow-sm ${item.role === 'user' ? 'bg-cyan-700 text-white' : item.role === 'error' ? 'border border-rose-200 bg-rose-50 text-rose-700' : 'border border-slate-200 bg-white text-slate-800'}`}>{item.internetSearch && <div className="mb-2 text-xs font-black uppercase tracking-wide text-blue-700">🌐 Réponse recherchée sur Internet</div>}{item.images?.length > 0 && <div className="mb-2 flex flex-wrap gap-2">{item.images.map((image, imageIndex) => <img key={imageIndex} src={image} alt="Pièce jointe" className="h-28 max-w-48 rounded-xl object-cover" />)}</div>}{String(item.content || '').split(/(https?:\/\/[^\s]+)/g).map((part, partIndex) => /^https?:\/\//.test(part) ? <a key={partIndex} href={part} target="_blank" rel="noreferrer" className="break-all text-blue-700 underline">{part}</a> : part)}</div></div>)}
      {sending && <div className="text-sm font-black text-cyan-700 animate-pulse">Albert réfléchit…</div>}
      <div ref={bottomRef} />
    </div>
    <footer className="border-t bg-white p-4">
      {images.length > 0 && <div className="mb-3 flex flex-wrap gap-2">{images.map((image, index) => <div key={index} className="relative"><img src={image} alt="À envoyer" className="h-24 w-24 rounded-xl border-2 border-cyan-200 object-cover" /><button type="button" onClick={() => setImages((current) => current.filter((_, itemIndex) => itemIndex !== index))} className="absolute -right-2 -top-2 h-7 w-7 rounded-full bg-rose-600 font-black text-white">×</button></div>)}</div>}
      <div className="flex items-end gap-3">
        <input ref={fileRef} type="file" accept="image/*" multiple className="hidden" onChange={(event) => { void addImages(event.target.files); event.target.value = ''; }} />
        <button type="button" onClick={() => fileRef.current?.click()} disabled={sending || internetSearch || images.length >= 3} className="min-h-[76px] rounded-2xl border-2 border-cyan-200 bg-cyan-50 px-4 text-2xl disabled:opacity-40" title={internetSearch ? 'Désactive la recherche Internet pour joindre une image' : 'Ajouter une image'}>📷</button>
        <textarea value={input} onChange={(event) => setInput(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); void send(); } }} rows={3} placeholder="Écris ton message ou colle une image…" className="min-h-[76px] flex-1 resize-none rounded-2xl border-2 border-slate-200 p-3 text-base font-semibold outline-none focus:border-cyan-500" />
        <button type="button" onClick={() => void send()} disabled={(!input.trim() && !images.length) || sending || (internetSearch ? !status.internetConfigured : !status.configured)} className={`min-h-[76px] rounded-2xl px-6 font-black text-white disabled:cursor-not-allowed disabled:opacity-40 ${internetSearch ? 'bg-blue-700' : 'bg-cyan-700'}`}>{internetSearch ? 'Rechercher ➜' : 'Envoyer ➜'}</button>
      </div>
      <p className="mt-2 text-xs font-bold text-slate-400">{internetSearch ? 'La réponse utilisera une recherche Internet et affichera les sources consultées.' : 'Colle une capture avec Ctrl/Cmd + V ou importe jusqu’à 3 images.'}</p>
    </footer>
  </section>;
}
