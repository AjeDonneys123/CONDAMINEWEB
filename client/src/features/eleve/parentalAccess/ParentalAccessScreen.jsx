import React, { useEffect, useRef } from 'react';

const messages = {
  checking: ['Vérification de l’accès…', 'Un instant, CondaWeb vérifie ton accès.'],
  login: ['Connexion à renouveler', 'Reconnecte-toi avec ton compte Google du lycée pour vérifier ton accès.'],
  blocked: ['Accès désactivé', 'Le choix enregistré pour ta famille est de ne pas utiliser CondaWeb.'],
  dailyLimit: ['Temps du jour terminé', 'Tu pourras revenir demain, à l’heure de Quito.'],
  paused: ['Activité en pause', 'Reprends quand tu veux utiliser le temps qu’il te reste.'],
  offline: ['Vérification indisponible', 'Vérifie ta connexion puis réessaie. Le compteur est commun à tous tes appareils.']
};

export function UsageBadge({ seconds }) {
  const minutes = Math.floor(seconds / 60);
  const remainder = String(seconds % 60).padStart(2, '0');
  return <div className="parental-usage" aria-label="Temps CondaWeb restant aujourd’hui">
    Temps restant aujourd’hui : <strong>{minutes}:{remainder}</strong>
  </div>;
}

export default function ParentalAccessScreen({ access, onLogout, onBackToProf }) {
  const [title, description] = messages[access.state] || messages.checking;
  const optional = ['blocked', 'dailyLimit'].includes(access.state);
  const heading = useRef(null);
  useEffect(() => { heading.current?.focus({ preventScroll: true }); }, [access.state]);
  return <section className="parental-gate" role="dialog" aria-modal="true" aria-labelledby="parental-gate-title">
    <div className="parental-gate-card">
      <h1 id="parental-gate-title" tabIndex={-1} ref={heading}>{title}</h1>
      <p>{description}</p>
      {optional && <p>Tu peux faire le travail de révision sur papier et obtenir les mêmes points.</p>}
      {['offline', 'paused'].includes(access.state) && <button type="button" onClick={access.resume}>{access.state === 'paused' ? 'Reprendre' : 'Réessayer'}</button>}
      {access.state !== 'checking' && <button type="button" onClick={onLogout}>{access.state === 'login' ? 'Retour à la connexion' : 'Se déconnecter'}</button>}
      {onBackToProf && <button type="button" onClick={onBackToProf}>Retour à l’aperçu prof</button>}
    </div>
  </section>;
}
