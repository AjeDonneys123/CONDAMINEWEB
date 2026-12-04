import React, { useEffect, useRef, useState } from 'react';

export default function ProfAiChat({ user, className = '' }) {
  const [messages, setMessages] = useState([]);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [status, setStatus] = useState({ configured: false, model: '' });
  const bottomRef = useRef(null);

  useEffect(() => {
    fetch('/api/prof/ai/status')
      .then((response) => response.ok ? response.json() : { configured: false })
      .then(setStatus)
      .catch(() => setStatus({ configured: false, model: '' }));
  }, []);

  useEffect(() => { bottomRef.current?.scrollIntoView({ behavior: 'smooth' }); }, [messages, sending]);

  const send = async () => {
    const message = input.trim();
    if (!message || sending) return;
    const history = messages.map(({ role, content }) => ({ role, content }));
    setMessages((current) => [...current, { role: 'user', content: message }]);
    setInput('');
    setSending(true);
    try {
      const response = await fetch('/api/prof/ai/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ teacherId: user?._id || user?.id, className, message, history })
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || 'Albert API indisponible.');
      setMessages((current) => [...current, { role: 'assistant', content: data.answer }]);
    } catch (error) {
      setMessages((current) => [...current, { role: 'error', content: error.message }]);
    } finally {
      setSending(false);
    }
  };

  return <section className="mx-auto flex min-h-[620px] max-w-5xl flex-col overflow-hidden rounded-3xl border-2 border-cyan-100 bg-slate-50 shadow-sm">
    <header className="flex flex-wrap items-center justify-between gap-3 border-b bg-white p-5">
      <div><h1 className="text-2xl font-black text-slate-900">🤖 Chat IA professeur</h1><p className="mt-1 text-sm font-bold text-slate-500">Teste Albert pour préparer un cours, une consigne ou une activité{className ? ` · ${className}` : ''}.</p></div>
      <span className={`rounded-full px-3 py-2 text-xs font-black ${status.configured ? 'bg-emerald-100 text-emerald-800' : 'bg-rose-100 text-rose-700'}`}>{status.configured ? `● Albert connecté · ${status.model}` : '● Albert non configuré'}</span>
    </header>
    <div className="flex-1 space-y-4 overflow-y-auto p-4 md:p-6">
      {messages.length === 0 && <div className="mx-auto mt-16 max-w-xl rounded-3xl border-2 border-dashed border-cyan-200 bg-white p-8 text-center"><div className="text-5xl">💬</div><h2 className="mt-3 text-xl font-black text-slate-800">Albert est prêt</h2><p className="mt-2 text-sm font-bold text-slate-500">Exemple : « Prépare trois questions progressives sur ce chapitre pour des élèves de {className || 'ma classe'}. »</p></div>}
      {messages.map((item, index) => <div key={index} className={`flex ${item.role === 'user' ? 'justify-end' : 'justify-start'}`}><div className={`max-w-[88%] whitespace-pre-wrap rounded-2xl px-4 py-3 text-sm font-semibold leading-6 shadow-sm ${item.role === 'user' ? 'bg-cyan-700 text-white' : item.role === 'error' ? 'border border-rose-200 bg-rose-50 text-rose-700' : 'border border-slate-200 bg-white text-slate-800'}`}>{item.content}</div></div>)}
      {sending && <div className="text-sm font-black text-cyan-700 animate-pulse">Albert réfléchit…</div>}
      <div ref={bottomRef} />
    </div>
    <footer className="border-t bg-white p-4"><div className="flex items-end gap-3"><textarea value={input} onChange={(event) => setInput(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); void send(); } }} rows={3} placeholder="Écris ton message à Albert…" className="min-h-[76px] flex-1 resize-none rounded-2xl border-2 border-slate-200 p-3 text-base font-semibold outline-none focus:border-cyan-500" /><button type="button" onClick={() => void send()} disabled={!input.trim() || sending || !status.configured} className="min-h-[76px] rounded-2xl bg-cyan-700 px-6 font-black text-white disabled:cursor-not-allowed disabled:opacity-40">Envoyer ➜</button></div></footer>
  </section>;
}
