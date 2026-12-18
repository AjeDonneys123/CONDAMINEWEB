// @signatures: EleveHeader, record
import React, { useEffect, useMemo, useState } from 'react';
import './EleveHeader.css';
import InstallAppButton from '../../shared/InstallAppButton';

export default function EleveHeader({ user, onLogout, onBackToProf, activeTab, onTabChange, hidePunishmentAlert = false }) {
  const isJean = user.firstName === 'Jean' && user.lastName === 'Vuillet';
  const [nowMs, setNowMs] = useState(Date.now());
  const classKey = String(user.currentClass || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toUpperCase();
  const condaTutorCode = useMemo(() => {
    const raw = String(user?._id || user?.id || '').replace(/[^a-f0-9]/gi, '').slice(-8);
    if (!raw) return '';
    return String((parseInt(raw, 16) % 900000) + 100000);
  }, [user?._id, user?.id]);
  const trainingTabLabel = /^3/.test(classKey)
    ? '🎓 DNB'
    : /^(2|2DE|SECONDE)/.test(classKey)
      ? '🧠 ENTRAÎNEMENT'
      : '🧠 ENTRAÎNEMENT';
  const hasDilMode = user?.isDil === true || user?.isVisitorPreview === true;
  const connectionCount = useMemo(() => {
    const fromServer = Math.floor(Number(user?.connectionDaysCount) || 0);
    if (fromServer > 0) return fromServer;
    if (typeof window === 'undefined') return 1;
    try {
      const uid = String(user?._id || user?.id || 'visitor').replace(/[^a-zA-Z0-9_-]/g, '_');
      const key = `condaweb_connection_days_v1:${uid}`;
      const today = new Date().toISOString().slice(0, 10);
      const saved = JSON.parse(window.localStorage.getItem(key) || '{}');
      let count = Math.max(0, Math.floor(Number(saved?.count) || 0));
      if (saved?.lastDay !== today || count < 1) {
        count += 1;
        window.localStorage.setItem(key, JSON.stringify({ count, lastDay: today }));
      }
      return Math.max(1, count);
    } catch (_) {
      return 1;
    }
  }, [user?._id, user?.id, user?.connectionDaysCount]);
  const connectionLabel = `${connectionCount} connexion${connectionCount > 1 ? 's' : ''}`;
  const [achievementFlames, setAchievementFlames] = useState(Math.max(0, Number(user?.achievementFlamesCount || 0)));
  useEffect(() => {
    const update = (event) => setAchievementFlames(Math.max(0, Number(event?.detail?.count || 0)));
    window.addEventListener('condaweb:achievement-flame', update);
    return () => window.removeEventListener('condaweb:achievement-flame', update);
  }, []);

  // --- LOGIQUE STATS ---
  const behaviorRecords = Array.isArray(user.behaviorRecords) ? user.behaviorRecords : [];
  const primaryRecord = [...behaviorRecords].reverse().find((r) => Array.isArray(r?.scores) && r.scores.length)
    || behaviorRecords[behaviorRecords.length - 1]
    || {};
  const hasIncomplete = Boolean(primaryRecord.workIncomplete || user.workIncomplete || (Array.isArray(primaryRecord.scores) && primaryRecord.scores.some(s => s.workIncomplete)));
  const incompleteText = primaryRecord.workIncompleteText 
    || (Array.isArray(primaryRecord.scores) && primaryRecord.scores.find(s => s.workIncomplete && s.workIncompleteText)?.workIncompleteText)
    || user.workIncompleteText 
    || '';
  const grades = Array.isArray(primaryRecord.scores) && primaryRecord.scores.length
    ? primaryRecord.scores
    : [{ id: 'legacy', value: Number(primaryRecord.baseScore ?? 15) + Number(primaryRecord.bonuses || 0) * 0.5 - Number(primaryRecord.crosses || 0) }];
  const debtScoreId = String(primaryRecord.forcedSixScoreId || primaryRecord.selectedScoreId || '');
  const visibleGrades = grades.map((grade) => ({
    ...grade,
    forced: Boolean(primaryRecord.forcedSix) && String(grade.id) === debtScoreId
  }));

  useEffect(() => {
    const needsPunishTimer = user.punishmentStatus === 'PENDING' && user.punishmentDueDate;
    if (!needsPunishTimer) return;
    const t = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(t);
  }, [user.punishmentStatus, user.punishmentDueDate]);

  const punishmentCountdown = useMemo(() => {
    if (!(user.punishmentStatus === 'PENDING' && user.punishmentDueDate)) return null;
    const target = new Date(user.punishmentDueDate).getTime();
    if (!target || Number.isNaN(target)) return null;
    const diff = Math.max(0, target - nowMs);
    const totalSec = Math.floor(diff / 1000);
    const hours = Math.floor(totalSec / 3600);
    const mins = Math.floor((totalSec % 3600) / 60);
    const secs = totalSec % 60;
    const pad = (n) => String(n).padStart(2, '0');
    return `${pad(hours)}:${pad(mins)}:${pad(secs)}`;
  }, [user.punishmentStatus, user.punishmentDueDate, nowMs]);

  // --- LOGIQUE PUNITION (COMPTE À REBOURS) ---
  let punishmentAlert = null;
  
  if (!hidePunishmentAlert && (user.punishmentStatus === 'PENDING' || user.punishmentStatus === 'LATE')) {
      const isLate = user.punishmentStatus === 'LATE';

      punishmentAlert = (
          <div className={`punishment-alert ${isLate ? 'late' : ''}`}>
              <span className="text-2xl">{isLate ? '🚨' : '⚖️'}</span>
              <div className="flex flex-col">
                  <span>{isLate ? "PUNITION EN RETARD !" : "PUNITION EN COURS"}</span>
                  <span className="text-[10px] opacity-80 uppercase font-bold">
                      {isLate ? "Rendez votre travail immédiatement." : "Travail à rendre dans Récup contrôle."}
                  </span>
              </div>
              {!isLate && punishmentCountdown && (
                  <div className="flex items-center gap-2 ml-4">
                      <span className="text-xs font-bold opacity-60">IL RESTE</span>
                      <span className="punishment-days">{punishmentCountdown}</span>
                  </div>
              )}
          </div>
      );
  }

  // GESTION DES OPTIONS (Groupes)
  // Si assignedGroups contient des objets (peuplés par le backend), on affiche le nom.
  const groups = Array.isArray(user.assignedGroups) ? user.assignedGroups : [];

  const handlePasswordReset = async () => {
    const nextPassword = window.prompt("Nouveau mot de passe ?");
    if (!nextPassword) return;
    const confirmPassword = window.prompt("Confirme le nouveau mot de passe.");
    if (!confirmPassword) return;
    try {
      const studentId = user.id || user._id;
      const res = await fetch('/api/eleve/auth/student-password/reset-self', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ studentId, password: nextPassword, confirmPassword })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.message || 'Réinitialisation impossible.');
      alert(data?.message || 'Mot de passe mis à jour.');
    } catch (e) {
      alert(e.message || 'Réinitialisation impossible.');
    }
  };

  return (
    <div className="header-wrapper">
      <div className="student-global-stars" aria-label={connectionLabel} title="Jours de connexion">
        <span>🔥</span><strong>{connectionLabel}</strong>
        <i aria-hidden="true" />
        <span>🏆🔥</span><strong>{achievementFlames} réalisation{achievementFlames > 1 ? 's' : ''}</strong>
      </div>
      
      {punishmentAlert}
      {hasIncomplete && (
        <div className="punishment-alert incomplete-alert" style={{ background: '#fffbeb', borderColor: '#f59e0b', color: '#92400e' }}>
          <span className="text-2xl">⚠️</span>
          <div className="flex flex-col">
            <span className="font-black">TRAVAIL NON RENDU / INCOMPLET</span>
            <span className="text-[11px] font-bold text-amber-900">
              {incompleteText ? `Notification : ${incompleteText}` : "Tu as du travail non fait ou à rattraper."}
            </span>
          </div>
        </div>
      )}

      <header className="condaapp-mobile-header">
        <div className="condaapp-mobile-topline">
          <div className="condaapp-mobile-brand">
            <span className="condaapp-mobile-logo">C</span>
            <span><strong>CondaApp</strong><small>{user.firstName} {user.lastName} · {user.currentClass || 'Élève'}</small></span>
          </div>
          <div className="condaapp-mobile-actions">
            <button type="button" className="condaapp-menu-trigger" onClick={onLogout} aria-label="Se déconnecter">×</button>
          </div>
        </div>
        <div className="condaapp-mobile-context">
          <small>ESPACE ÉLÈVE</small>
          <strong>🌍 Histoire · Géographie</strong>
          <span>🔥 {connectionLabel} · 🏆🔥 {achievementFlames} réalisation{achievementFlames > 1 ? 's' : ''}</span>
        </div>
      </header>

      {/* 1. TOP BAR (Identité) */}
      <div className="top-bar">
        <div className="flex items-center gap-4">
          <h1 className="brand-name">Condamine</h1>
          {(user.isDeveloper || isJean || user.isVisitorPreview) && (
            <button onClick={onBackToProf} className="v80-back-prof">{user.isVisitorPreview ? '↩ CHANGER DE NIVEAU' : '🎓 RETOUR PROF'}</button>
          )}
        </div>

        <div className="flex items-center gap-3">
            <InstallAppButton compact />
            {!user.isVisitorPreview && <button onClick={handlePasswordReset} className="v80-password-btn">RÉCUPÉRER MON MOT DE PASSE</button>}
            <div className="v80-user-info">
                <span className="v80-user-name">{user.firstName} {user.lastName}</span>
                <div className="v80-badges-row">
                    <span className="v80-user-class">{user.currentClass || 'CLASSE ?'}</span>
                    {condaTutorCode && <span className="v80-user-code">CODE {condaTutorCode}</span>}
                    {groups.map((grp, i) => (
                        <span key={i} className="v80-user-option">
                            {typeof grp === 'object' ? grp.name : 'OPTION'}
                        </span>
                    ))}
                </div>
            </div>
            <button onClick={onLogout} className="v80-logout-btn">✕</button>
        </div>
      </div>

      {/* 2. NAV BAR + MINI STATS */}
      <div className="nav-bar-container">
        {/* Onglets à Gauche */}
        <div className="nav-tabs">
            <button onClick={() => onTabChange('status')} className={`tab-item ${activeTab === 'status' ? 'tab-active' : ''}`}>📊 STATUS</button>
            <button type="button" onClick={() => onTabChange('progression')} className={`tab-item ${activeTab === 'progression' ? 'tab-active' : ''}`}>📈 MA PROGRESSION</button>
            <button onClick={() => onTabChange('courses')} className={`tab-item ${activeTab === 'courses' ? 'tab-active' : ''}`}>📚 COURS</button>
            <button onClick={() => onTabChange('exams')} className={`tab-item ${activeTab === 'exams' ? 'tab-active' : ''}`}>💡 J'AI APPRIS...</button>
            {user.isDil === true
                ? <button onClick={() => onTabChange('controles')} className={`tab-item ${activeTab === 'controles' ? 'tab-active' : ''}`}>📝 RÉCUP CONTRÔLE</button>
                : <button onClick={() => onTabChange('francais')} className={`tab-item ${activeTab === 'francais' ? 'tab-active' : ''}`}>🇫🇷 FRANÇAIS</button>}
            <button onClick={() => onTabChange('training')} className={`tab-item ${activeTab === 'training' ? 'tab-active' : ''}`}>{trainingTabLabel}</button>
            <button onClick={() => onTabChange('correction')} className={`tab-item ${activeTab === 'correction' ? 'tab-active' : ''}`}>✍️ CORRIGER</button>
            {hasDilMode && <button onClick={() => onTabChange('dil')} className={`tab-item ${activeTab === 'dil' ? 'tab-active' : ''}`}>🌍 DIL</button>}
            <button onClick={() => onTabChange('jeux')} className={`tab-item ${activeTab === 'jeux' ? 'tab-active' : ''}`}>🎮 JEUX</button>
            <button onClick={() => onTabChange('chat')} className={`tab-item ${activeTab === 'chat' ? 'tab-active' : ''}`}>🔎 RECHERCHE</button>
            <button onClick={() => onTabChange('chatia')} className={`tab-item ${activeTab === 'chatia' ? 'tab-active' : ''}`}>🤖 CHATIA</button>
        </div>

        {/* Stats à Droite (Simple et discret) */}
        <div className="mini-stats-box">
            <div className="mini-stat-row row-grades">
                <span className="ms-label">NOTES :</span>
                <span className="student-grade-list">{visibleGrades.map((grade) => <span key={grade.id} className={`student-grade-chip ${grade.forced ? 'forced' : ''}`}>{Number(grade.value).toLocaleString('fr-FR', { maximumFractionDigits: 1 })}</span>)}</span>
            </div>
            {hasIncomplete && (
              <div className="student-incomplete" title={incompleteText ? `Travail non fait : ${incompleteText}` : 'Travail incomplet'}>
                TRAVAIL INCOMPLET{incompleteText ? ` : ${incompleteText}` : ''}
              </div>
            )}
        </div>
      </div>

      <nav className="condaapp-mobile-bottom" aria-label="Navigation CondaApp">
        <button type="button" className={activeTab === 'learning' ? 'active' : ''} onClick={() => onTabChange('learning')}><span>🧠</span><strong>Leçons</strong></button>
        <button type="button" className={activeTab === 'francais' ? 'active' : ''} onClick={() => onTabChange('francais')}><span>🇫🇷</span><strong>Français</strong></button>
        <button type="button" className={`mobile-writing-tab ${activeTab === 'correction' ? 'active' : ''}`} onClick={() => onTabChange('correction')}><span>✍️</span><strong>Rédaction</strong></button>
        <button type="button" className={activeTab === 'progression' ? 'active' : ''} onClick={() => onTabChange('progression')}><span>📈</span><strong>Ma progression</strong></button>
      </nav>
    </div>
  );
}
