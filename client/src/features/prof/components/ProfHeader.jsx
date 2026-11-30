import React, { useState, useEffect } from 'react';
import DatabaseViewer from './DatabaseViewer';
import DriveViewer from './DriveViewer';
import DidakbotKeyModal from './DidakbotKeyModal';

export default function ProfHeader({ user, onLogout, activeTerm = 1, onTermChange }) {
  const [showDB, setShowDB] = useState(false);
  const [showDrive, setShowDrive] = useState(false);
  const [showDidakbotModal, setShowDidakbotModal] = useState(false);
  const billingUrl = 'https://console.cloud.google.com/billing/01D3D4-5D92C6-3C6900/payment?project=condamine-483523';
  const [drive, setDrive] = useState({ loading: true, ok: false, email: '' });
  const [aiUsage, setAiUsage] = useState({
    loading: true,
    remainingPct: 100,
    remainingUsd: 0,
    spentUsd: 0,
    budgetUsd: 0,
    promptTokens: 0,
    candidateTokens: 0,
    totalTokens: 0,
    remainingInputTokensEstimate: 0,
    measurement: 'estimated_local',
    googleCloudConfigured: false,
    googleCloudError: '',
    guardBlocked: false,
    guardWarning: false
  });

  const checkDrive = async () => {
    if (!user?.isDeveloper) {
      setDrive({ loading: false, ok: false, email: '' });
      return;
    }
    try {
      const userId = user.id || user._id;
      const res = await fetch(`/api/admin/drive-check?userId=${encodeURIComponent(userId || '')}`);
      const data = await res.json();
      setDrive({ loading: false, ok: data.ok, email: data.email });
    } catch (e) { setDrive({ loading: false, ok: false }); }
  };

  const loadAiUsage = async () => {
    if (!user?.isDeveloper) {
      setAiUsage((prev) => ({ ...prev, loading: false }));
      return;
    }
    try {
      const userId = user.id || user._id;
      const res = await fetch(`/api/admin/ai-usage?userId=${encodeURIComponent(userId || '')}&teacherId=${encodeURIComponent(userId || '')}`);
      const data = await res.json();
      const freeTier = data?.freeTier || {};
      const centralDay = data?.day?.central || {};
      const estimates = data?.estimates || {};
      const guard = data?.guard || {};
      setAiUsage({
        loading: false,
        remainingPct: Number(freeTier.remainingPct || 0),
        remainingUsd: Number(freeTier.remainingUsd || 0),
        spentUsd: Number(freeTier.spentUsd || 0),
        budgetUsd: Number(freeTier.budgetUsd || 0),
        promptTokens: Number(centralDay.promptTokens || freeTier.promptTokens || 0),
        candidateTokens: Number(centralDay.candidateTokens || freeTier.candidateTokens || 0),
        totalTokens: Number(centralDay.totalTokens || freeTier.totalTokens || 0),
        remainingInputTokensEstimate: Number(estimates.remainingInputTokensFlashLite || 0),
        measurement: String(freeTier.measurement || 'estimated_local'),
        googleCloudConfigured: Boolean(freeTier.googleCloudConfigured),
        googleCloudError: String(freeTier.googleCloudError || ''),
        guardBlocked: Boolean(guard.blocked),
        guardWarning: Boolean(guard.warning)
      });
    } catch (e) {
      setAiUsage((prev) => ({ ...prev, loading: false }));
    }
  };

  useEffect(() => {
    checkDrive();
    loadAiUsage();
    if (!user?.isDeveloper) return undefined;
    const timer = setInterval(loadAiUsage, 10000);
    return () => clearInterval(timer);
  }, [user?.id, user?._id, user?.isDeveloper]);

  const aiToneClass = aiUsage.remainingPct > 60
    ? 'bg-emerald-600'
    : aiUsage.remainingPct > 25
      ? 'bg-amber-500'
      : 'bg-red-600';
  const aiLabel = aiUsage.loading
    ? 'IA...'
    : `IA ${Math.round(aiUsage.remainingPct)}%`;
  const aiTitle = aiUsage.loading
    ? 'Chargement de la consommation IA...'
    : `Ressource IA restante aujourd'hui: ${aiUsage.remainingUsd.toFixed(4)}$ / ${aiUsage.budgetUsd.toFixed(2)}$ | Dépensé aujourd'hui: ${aiUsage.spentUsd.toFixed(6)}$ | Tokens envoyés aujourd'hui: ${aiUsage.promptTokens.toLocaleString('fr-FR')} | Tokens reçus aujourd'hui: ${aiUsage.candidateTokens.toLocaleString('fr-FR')} | Total tokens aujourd'hui: ${aiUsage.totalTokens.toLocaleString('fr-FR')} | Estimation tokens restants (flash-lite input): ${aiUsage.remainingInputTokensEstimate.toLocaleString('fr-FR')} | Source: estimation locale par tokens${aiUsage.guardBlocked ? ' | BLOQUÉ: quota gratuit atteint' : aiUsage.guardWarning ? ' | ALERTE: quota presque atteint' : ''}`;

  const handlePasswordReset = async () => {
    const nextPassword = window.prompt("Nouveau mot de passe ?");
    if (!nextPassword) return;
    const confirmPassword = window.prompt("Confirme le nouveau mot de passe.");
    if (!confirmPassword) return;
    try {
      const userId = user.id || user._id;
      const res = await fetch('/api/auth/password/reset-self', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId, password: nextPassword, confirmPassword })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.message || 'Réinitialisation impossible.');
      alert(data?.message || 'Mot de passe mis à jour.');
    } catch (e) {
      alert(e.message || 'Réinitialisation impossible.');
    }
  };

  const openBillingPopup = () => {
    const width = 1180;
    const height = 820;
    const left = Math.max(0, Math.round((window.screen?.width || width) / 2 - width / 2));
    const top = Math.max(0, Math.round((window.screen?.height || height) / 2 - height / 2));
    const popup = window.open(
      billingUrl,
      'condamine-google-billing',
      `popup=yes,width=${width},height=${height},left=${left},top=${top},resizable=yes,scrollbars=yes`
    );
    if (!popup) {
      window.open(billingUrl, '_blank', 'noopener,noreferrer');
      return;
    }
    popup.focus();
  };

  return (
    <>
        {/* --- VERSION BUREAU (Classe 'desktop-only-header' gérée par CSS strict) --- */}
        <div className="desktop-only-header p-8 pb-4 justify-between items-center bg-white border-b hidden md:flex">
          <div className="text-left">
            <div className="flex items-center gap-4">
              <h2 className="text-2xl font-black text-red-600 uppercase">{user.firstName} {user.lastName}</h2>
              <div className="flex rounded-xl bg-slate-100 p-1" role="group" aria-label="Trimestre global">
                {[1, 2, 3].map((term) => <button key={term} type="button" onClick={() => onTermChange?.(term)} className={`rounded-lg px-3 py-1.5 text-[11px] font-black transition ${Number(activeTerm) === term ? 'bg-indigo-600 text-white shadow' : 'text-slate-500 hover:bg-white'}`}>T{term}</button>)}
              </div>
            </div>
            <div className="flex items-center gap-2 mt-1">
              <div className={`w-3 h-3 rounded-full ${drive.ok ? 'bg-emerald-500' : 'bg-red-500'}`}></div>
              <span className="text-[10px] font-black uppercase text-slate-400">
                {drive.ok ? `PRO : ${drive.email}` : 'Drive Déconnecté'}
              </span>
            </div>
          </div>
          <div className="flex gap-3">
            <a
              href="/condaweb-slides-bridge.zip?v=1.0.79"
              download="condaweb-slides-bridge.zip"
              title="Télécharger CondaWeb Bridge pour Google Slides et Pronote (notes et appréciations)"
              className="bg-indigo-600 text-white px-4 py-2 rounded-2xl font-black text-[10px] uppercase shadow-lg hover:scale-105 transition-transform"
            >🧩 EXTENSION</a>
            <button
              type="button"
              onClick={() => setShowDidakbotModal(true)}
              title="Conserver et afficher la clé de mes chatbots Didak'bot 3"
              className="bg-cyan-600 hover:bg-cyan-700 text-white px-4 py-2 rounded-2xl font-black text-[10px] uppercase shadow-lg hover:scale-105 transition-transform flex items-center gap-1.5"
            >
              <span>🤖</span>
              <span>CLÉ CHATBOTS</span>
            </button>
            <button onClick={handlePasswordReset} className="bg-amber-50 text-amber-700 px-4 py-2 rounded-2xl font-black text-[10px] uppercase border border-amber-200">
              RÉCUPÉRER MON MOT DE PASSE
            </button>
            {user?.isDeveloper && (
              <>
                <button title={aiTitle} className={`${aiToneClass} text-white px-4 py-2 rounded-2xl font-black text-[10px] uppercase shadow-lg`}>
                  {aiLabel}
                </button>
                <button onClick={openBillingPopup} className="bg-violet-700 text-white px-4 py-2 rounded-2xl font-black text-[10px] uppercase shadow-lg hover:scale-105 transition-transform">💸 COÛTS</button>
                <button onClick={() => setShowDrive(true)} className="bg-cyan-600 text-white px-4 py-2 rounded-2xl font-black text-[10px] uppercase shadow-lg hover:scale-105 transition-transform">☁️ DRIVE</button>
                <button onClick={() => setShowDB(true)} className="bg-slate-900 text-white px-4 py-2 rounded-2xl font-black text-[10px] uppercase hover:scale-105 transition-transform">📊 BDD</button>
              </>
            )}
            <button onClick={onLogout} className="bg-white text-slate-300 px-4 py-2 rounded-2xl font-bold border text-[10px] hover:text-red-500">✕</button>
          </div>
        </div>

        {/* --- VERSION MOBILE (Classe 'mobile-only-header') --- */}
        <div className="mobile-only-header items-center justify-between p-3 bg-white border-b shadow-sm sticky top-0 z-50 md:hidden flex">
            {/* GAUCHE : IDENTITÉ */}
            <div className="flex items-center gap-2 overflow-hidden">
                <div className={`w-2 h-2 shrink-0 rounded-full ${drive.ok ? 'bg-emerald-500' : 'bg-red-500'}`}></div>
                <span className="font-black text-red-600 text-xs uppercase truncate">
                    {user.firstName} {user.lastName}
                </span>
                <div className="flex rounded-lg bg-slate-100 p-0.5">{[1, 2, 3].map((term) => <button key={term} type="button" onClick={() => onTermChange?.(term)} className={`rounded-md px-1.5 py-1 text-[8px] font-black ${Number(activeTerm) === term ? 'bg-indigo-600 text-white' : 'text-slate-500'}`}>T{term}</button>)}</div>
            </div>

            {/* DROITE : ACTIONS COMPACTES */}
            <div className="flex items-center gap-2 shrink-0">
                <a
                  href="/condaweb-slides-bridge.zip?v=1.0.79"
                  download="condaweb-slides-bridge.zip"
                  title="Télécharger CondaWeb Bridge pour Google Slides et Pronote (notes et appréciations)"
                  className="bg-indigo-600 text-white px-2 py-1 rounded-lg font-black text-[8px] uppercase"
                >🧩 EXT</a>
                <button
                  type="button"
                  onClick={() => setShowDidakbotModal(true)}
                  className="bg-cyan-600 text-white px-2 py-1 rounded-lg font-black text-[8px] uppercase"
                >
                  🤖 BOTS
                </button>
                <button onClick={handlePasswordReset} className="bg-amber-50 text-amber-700 px-2 py-1 rounded-lg font-black text-[8px] uppercase border border-amber-200">
                  MDP
                </button>
                {user?.isDeveloper && (
                  <>
                    <button title={aiTitle} className={`${aiToneClass} text-white px-2 py-1 rounded-lg font-black text-[8px] uppercase`}>
                      {aiLabel}
                    </button>
                    <button onClick={openBillingPopup} className="bg-violet-700 text-white px-2 py-1 rounded-lg font-black text-[8px] uppercase">💸 COÛTS</button>
                    <button onClick={() => setShowDrive(true)} className="bg-cyan-600 text-white px-2 py-1 rounded-lg font-black text-[8px] uppercase">☁️ DRIVE</button>
                    <button onClick={() => setShowDB(true)} className="bg-slate-900 text-white px-2 py-1 rounded-lg font-black text-[8px] uppercase">📊 BDD</button>
                  </>
                )}
                <button onClick={onLogout} className="w-6 h-6 flex items-center justify-center bg-slate-100 text-slate-400 rounded-full font-bold text-xs ml-1 border border-slate-200">✕</button>
            </div>
        </div>
      
        {/* MODALES */}
        {showDB && user?.isDeveloper && <DatabaseViewer user={user} onClose={() => setShowDB(false)} />}
        {showDrive && user?.isDeveloper && <DriveViewer user={user} onClose={() => setShowDrive(false)} />}
        {showDidakbotModal && (
          <DidakbotKeyModal
            user={user}
            onClose={() => setShowDidakbotModal(false)}
            onKeyUpdated={(newKey, keys) => {
              if (user) user.didakbotKey = newKey;
              if (user) user.didakbotKeys = keys;
            }}
          />
        )}
    </>
  );
}
