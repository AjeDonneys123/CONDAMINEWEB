import React, { useEffect, useRef, useState } from 'react';

const BASE = '/api/eleve/scan-corrections';

function ScanPage({ id, page, credential }) {
    const [url, setUrl] = useState('');
    const [unavailable, setUnavailable] = useState(false);
    useEffect(() => {
        const abort = new AbortController();
        let objectUrl;
        setUnavailable(false);
        setUrl('');
        const [session, index] = id.split(':');
        fetch(`${BASE}/${encodeURIComponent(session)}/${encodeURIComponent(index)}/${page}`, {
            signal: abort.signal, headers: { Authorization: `Bearer ${credential}` }
        })
            .then(async (response) => {
                if (!response.ok) throw new Error();
                const blob = await response.blob();
                if (abort.signal.aborted) return;
                objectUrl = URL.createObjectURL(blob);
                setUrl(objectUrl);
            })
            .catch(() => { if (!abort.signal.aborted) setUnavailable(true); });
        return () => {
            abort.abort();
            if (objectUrl) URL.revokeObjectURL(objectUrl);
        };
    }, [id, page, credential]);
    return url
        ? <a href={url} target="_blank" rel="noopener noreferrer"><img src={url} className="block w-full rounded-xl" alt={`Page ${page + 1} de ta copie originale`} /></a>
        : <p>{unavailable ? `Page ${page + 1} indisponible.` : `Chargement de la page ${page + 1}…`}</p>;
}

export default function PrivateScanCorrections({ user }) {
    const googleButton = useRef(null);
    const [credential, setCredential] = useState('');
    const [entries, setEntries] = useState(null);
    const [error, setError] = useState('');
    const [openId, setOpenId] = useState('');
    const [showLogin, setShowLogin] = useState(false);

    useEffect(() => {
        if (!showLogin || credential || user?.isVisitorPreview) return;
        let cancelled = false;
        const abort = new AbortController();
        let script;
        let boot;
        const onScriptError = () => { if (!cancelled) setError('La connexion Google ne se charge pas.'); };
        fetch(`${BASE}/config`, { signal: abort.signal }).then(async response => {
            if (!response.ok) throw new Error();
            const { clientId } = await response.json();
            if (cancelled) return;
            if (!clientId) {
                setError('La connexion Google du lycée n’est pas configurée.');
                return;
            }
            boot = () => {
                if (cancelled || !googleButton.current || !window.google?.accounts?.id) return;
                window.google.accounts.id.initialize({
                    client_id: clientId, hd: 'condamine.edu.ec',
                    callback: (result) => {
                        if (!cancelled && result?.credential) setCredential(result.credential);
                    }
                });
                googleButton.current.replaceChildren();
                window.google.accounts.id.renderButton(googleButton.current, { theme: 'outline', size: 'large', text: 'continue_with' });
            };
            if (window.google?.accounts?.id) return boot();
            script = document.getElementById('google-identity-script');
            if (!script) {
                script = document.createElement('script');
                script.id = 'google-identity-script';
                script.src = 'https://accounts.google.com/gsi/client';
                script.async = true;
                document.head.appendChild(script);
            }
            script.addEventListener('load', boot);
            script.addEventListener('error', onScriptError);
        }).catch(() => { if (!cancelled) onScriptError(); });
        return () => {
            cancelled = true;
            abort.abort();
            if (boot) script?.removeEventListener('load', boot);
            script?.removeEventListener('error', onScriptError);
        };
    }, [showLogin, credential, user?.isVisitorPreview]);

    useEffect(() => {
        if (!credential) return;
        const abort = new AbortController();
        setError('');
        fetch(BASE, { signal: abort.signal, headers: { Authorization: `Bearer ${credential}` } })
            .then(async response => {
                const data = await response.json();
                if (!response.ok) throw new Error(data.error || 'Corrections indisponibles.');
                if (!abort.signal.aborted) setEntries(data.entries || []);
            })
            .catch(e => {
                if (abort.signal.aborted) return;
                setError(e.message);
                setCredential('');
            });
        return () => abort.abort();
    }, [credential]);

    if (user?.isVisitorPreview) return null;
    return <section className="mx-4 mb-4 rounded-3xl border-2 border-indigo-200 bg-indigo-50 p-4">
        <h2 className="m-0 text-xl font-black text-indigo-900">Mes copies corrigées</h2>
        {!showLogin && <button type="button" className="mt-3 underline" onClick={() => setShowLogin(true)}>Voir mes copies (compte Google du lycée)</button>}
        {showLogin && !credential && <div ref={googleButton} className="mt-3" />}
        {error && <p role="alert">{error}</p>}
        {credential && entries === null && <p>Chargement de tes corrections…</p>}
        {credential && entries?.length === 0 && <p>Aucune correction disponible.</p>}
        {credential && entries?.map(entry => <article key={entry.id} className="mt-3 rounded-xl bg-white p-3">
            <button type="button" className="flex w-full justify-between gap-2 text-left font-semibold"
                aria-expanded={openId === entry.id} onClick={() => setOpenId(openId === entry.id ? '' : entry.id)}>
                <span>Copie corrigée {entry.date ? new Date(entry.date).toLocaleDateString('fr-FR') : ''}</span>
                <span>{entry.score20 == null ? (entry.grade || 'Non notée') : `${entry.score20}/20`}</span>
            </button>
            {openId === entry.id && <div className="mt-3 space-y-3">
                <p className="font-semibold text-amber-800">IA expérimentale : peut se tromper.</p>
                {entry.feedback && <p className="whitespace-pre-wrap">{entry.feedback}</p>}
                {entry.questions.length > 0 && <ul className="list-disc pl-5">{entry.questions.map((feedback, i) => <li key={i}>{feedback}</li>)}</ul>}
                <h3 className="font-semibold">Ta copie originale</h3>
                {Array.from({ length: entry.pageCount }, (_, page) => <ScanPage key={page} id={entry.id} page={page} credential={credential} />)}
            </div>}
        </article>)}
    </section>;
}
