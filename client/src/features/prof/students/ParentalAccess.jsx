import React, { useEffect, useState } from 'react';

const choices = [
  { value: 'blocked', label: 'Sans accès' },
  { value: 'limited', label: 'Temps limité' },
  { value: 'unlimited', label: 'Sans limite' },
];
const validMode = (mode) => choices.some((choice) => mode === choice.value);

function validMinutes(value) {
  return /^\d{1,4}$/.test(value) && Number(value) >= 1 && Number(value) <= 1440;
}

async function readPolicy(response) {
  if (response.status === 401) throw new Error('Reconnecte-toi avec Google pour modifier l’accès.');
  if (response.status === 403 || response.status === 404) throw new Error('Tu ne peux pas gérer l’accès de cet élève.');
  if (response.status === 409) throw new Error('Le choix a changé. Recharge la fiche avant de réessayer.');
  if (response.status === 503) throw new Error('Le réglage du temps est indisponible pour l’instant.');
  if (!response.ok) throw new Error('Impossible de récupérer ou d’enregistrer le choix.');
  const data = await response.json();
  if (!validMode(data.mode) || typeof data.configured !== 'boolean'
      || (data.mode === 'limited' && !validMinutes(String(data.minutesPerDay)))) {
    throw new Error('Le serveur n’a pas confirmé le réglage.');
  }
  return data;
}

const savedLabel = (policy) => policy.configured
  ? policy.mode === 'limited' ? `${policy.minutesPerDay} min par jour`
    : choices.find(({ value }) => value === policy.mode)?.label
  : 'Pas encore renseigné';

export default function ParentalAccess({ studentId, token }) {
  const [saved, setSaved] = useState(null);
  const [mode, setMode] = useState('');
  const [minutes, setMinutes] = useState('5');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [reloadCount, setReloadCount] = useState(0);
  const [loadError, setLoadError] = useState(false);
  const path = `/api/prof/parental-access/${encodeURIComponent(studentId)}`;

  const apply = (policy) => {
    setSaved(policy);
    setMode(policy.configured ? policy.mode : '');
    setMinutes(policy.mode === 'limited' ? String(policy.minutesPerDay) : '5');
  };

  useEffect(() => {
    setSaved(null);
    setError('');
    setLoadError(false);
    setNotice('');
    if (!token) return undefined;
    const controller = new AbortController();
    fetch(path, {
      signal: controller.signal, cache: 'no-store',
      headers: { Authorization: `Bearer ${token}` },
    }).then(readPolicy).then((policy) => {
      if (!controller.signal.aborted) apply(policy);
    }).catch((exception) => {
      if (!controller.signal.aborted) {
        setError(exception.message);
        setLoadError(true);
      }
    });
    return () => controller.abort();
  }, [path, token, reloadCount]);

  const isValid = validMode(mode) && (mode !== 'limited' || validMinutes(minutes));
  const changed = saved && (!saved.configured || saved.mode !== mode
    || (mode === 'limited' && saved.minutesPerDay !== Number(minutes)));
  const save = async (event) => {
    event.preventDefault();
    if (!isValid || !changed || busy || !token) return;
    setBusy(true);
    setNotice('');
    setError('');
    try {
      const response = await fetch(path, {
        method: 'PATCH',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode, minutesPerDay: mode === 'limited' ? Number(minutes) : null }),
      });
      const policy = await readPolicy(response);
      if (!policy.configured || policy.mode !== mode
          || (mode === 'limited' && policy.minutesPerDay !== Number(minutes))) {
        throw new Error('Le serveur n’a pas confirmé ce choix. Recharge la fiche pour le vérifier.');
      }
      apply(policy);
      setNotice('Choix enregistré.');
    } catch (exception) {
      setError(exception.message || 'Enregistrement impossible.');
      setLoadError(true);
    } finally {
      setBusy(false);
    }
  };

  return <section className="mt-4 rounded-xl border border-slate-200 bg-white p-4" aria-label="Temps d’accès à CondaWeb">
    <h2 className="font-bold">Temps d’accès à CondaWeb</h2>
    <p className="mt-1 text-sm text-slate-600">Reporte ici le choix communiqué par la famille. Aucun mail n’est envoyé. Le travail sur papier donne les mêmes points.</p>
    {!token ? <p role="status" className="mt-2 text-sm">Reconnecte-toi avec Google pour gérer l’accès.</p>
      : !saved && !loadError ? <p role="status" className="mt-2 text-sm">Chargement du réglage…</p>
      : saved && <form onSubmit={save} className="mt-3">
        <p className="text-sm text-slate-700"><strong>Actuellement :</strong> {savedLabel(saved)}</p>
        <fieldset disabled={busy || loadError} className="my-2 flex flex-wrap gap-x-4 gap-y-2 text-sm">
          <legend className="sr-only">Choix de la famille</legend>
          {choices.map(({ value, label }) => <label className="inline-flex items-center gap-2" key={value}>
            <input type="radio" name="parental-access-mode" value={value} checked={mode === value}
              onChange={() => { setMode(value); setNotice(''); }} />{label}
          </label>)}
        </fieldset>
        {mode === 'limited' && <div className="mt-3">
          <label className="block text-sm font-semibold">Minutes par jour
            <input type="number" min="1" max="1440" step="1" required inputMode="numeric" disabled={busy || loadError}
              className="ml-2 w-24 rounded-lg border border-slate-300 p-2" value={minutes}
              onChange={(event) => { setMinutes(event.target.value); setNotice(''); }} />
          </label>
          <p className="mt-1 text-xs text-slate-600">C’est un plafond de temps actif, pas un temps minimum.</p>
        </div>}
        <button type="submit" disabled={!isValid || !changed || busy || loadError}
          className="mt-3 rounded-lg bg-indigo-700 px-3 py-2 text-sm font-bold text-white focus-visible:ring-2 focus-visible:ring-indigo-500 disabled:opacity-50">
          {busy ? 'Enregistrement…' : 'Enregistrer le choix'}
        </button>
        {notice && <p role="status" className="mt-2 text-sm font-semibold text-emerald-800">{notice}</p>}
      </form>}
    {error && <div><p role="alert" className="mt-2 text-sm font-semibold text-red-700">{error}</p>
      <button type="button" className="mt-2 text-sm font-bold text-indigo-800 underline" onClick={() => setReloadCount((count) => count + 1)}>Recharger le réglage</button>
    </div>}
  </section>;
}
