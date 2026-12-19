// @signatures: StudentsManager, getStudentWorkload, handleOpenCorrection, handleRemovePunishment, handleSaveCorrection, loadMatrix
import React, { useState, useEffect } from 'react';
import { resolveBackendAssetUrl } from '../../../utils/driveUrl';
import './StudentsManager.css';

const extractId = (value) => {
  if (!value) return '';
  if (typeof value === 'string') return value;
  if (typeof value === 'number') return String(value);
  if (typeof value?.toHexString === 'function') return value.toHexString();
  if (typeof value?.toString === 'function' && value?.toString !== Object.prototype.toString) {
    const asString = value.toString();
    if (asString && asString !== '[object Object]') return asString;
  }
  if (typeof value === 'object') {
    if (value._id) return extractId(value._id);
    if (typeof value.id === 'string') return value.id;
    if (typeof value.$oid === 'string') return value.$oid;
  }
  return '';
};
const norm = (value = '') =>
  String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
const nameBag = (value = '') =>
  String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .match(/[A-Z0-9]+/g)?.sort().join('') || '';
const studentNameKeys = (student = {}) => new Set([
  norm(`${student.firstName || ''}${student.lastName || ''}`),
  norm(`${student.lastName || ''}${student.firstName || ''}`),
  norm(student.nickname || ''),
  norm(student.name || ''),
  norm(student.fullName || ''),
  nameBag(student.fullName || ''),
  nameBag(`${student.firstName || ''} ${student.lastName || ''}`)
].filter(Boolean));
const antiCheatTone = (antiCheat = {}) => {
  const lvl = String(antiCheat?.level || '').toUpperCase();
  const score = Number(antiCheat?.score || 0);
  if (lvl === 'RED' || score >= 8) return { label: 'TRICHE: ROUGE', chip: 'bg-red-100 text-red-700 border-red-200' };
  if (lvl === 'ORANGE' || score >= 4) return { label: 'TRICHE: ORANGE', chip: 'bg-amber-100 text-amber-700 border-amber-200' };
  return { label: 'TRICHE: VERTE', chip: 'bg-emerald-100 text-emerald-700 border-emerald-200' };
};
const formatMs = (ms = 0) => {
  const v = Math.max(0, Number(ms || 0));
  const sec = Math.floor(v / 1000);
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
};
const gradeToNumber = (raw = '') => {
  const txt = String(raw || '').trim().toUpperCase();
  if (!txt) return 0;
  if (txt.includes('-')) {
    const parts = txt.split('-');
    const lastPart = parts[parts.length - 1];
    const m = lastPart.match(/(\d+(?:[.,]\d+)?)/);
    if (m) {
      const n = Number(String(m[1]).replace(',', '.'));
      if (Number.isFinite(n)) return Math.max(0, Math.min(20, n));
    }
  }
  const m = txt.match(/(\d+(?:[.,]\d+)?)/);
  if (m) {
    const n = Number(String(m[1]).replace(',', '.'));
    if (Number.isFinite(n)) return Math.max(0, Math.min(20, n));
  }
  const map = { 'A+': 20, 'A': 18, 'A-': 16, 'B+': 15, 'B': 14, 'B-': 13, 'C+': 12, 'C': 11, 'C-': 10, 'D+': 8, 'D': 7, 'D-': 6, 'E': 4, 'F': 0 };
  return map[txt] ?? 0;
};

export default function StudentsManager({ globalClassId, user, activeTerm = 1 }) {
  const [students, setStudents] = useState([]);
  const [activities, setActivities] = useState([]);
  const [trackingData, setTrackingData] = useState({}); 
  const [loading, setLoading] = useState(true);
  const [className, setClassName] = useState("");
  const [latePunishmentNames, setLatePunishmentNames] = useState([]);
  const [chapterNameById, setChapterNameById] = useState({});
  const [dnbMethodProgress, setDnbMethodProgress] = useState({});
  const [gptCorrectionsByStudent, setGptCorrectionsByStudent] = useState({});
  const [trainingAssignment, setTrainingAssignment] = useState(null);

  // MODALES
  const [editingSub, setEditingSub] = useState(null); 
  const [editorData, setEditorData] = useState(null);
  const [editorLoading, setEditorLoading] = useState(false);
  const [viewingStudent, setViewingStudent] = useState(null); // Pour la modale de suivi
  const [controlRecoveriesByStudent, setControlRecoveriesByStudent] = useState({});
  const [viewingWork, setViewingWork] = useState(null);
  const [homeworkCorrection, setHomeworkCorrection] = useState(null);
  const [homeworkCorrectionLoading, setHomeworkCorrectionLoading] = useState('');
  const [classHomeworkModal, setClassHomeworkModal] = useState(null);
  const [classCorrectionProvider, setClassCorrectionProvider] = useState('');
  const [ficheBoardActivity, setFicheBoardActivity] = useState(null);
  const [ficheBoardEditing, setFicheBoardEditing] = useState(null);
  const [ficheBoardSaving, setFicheBoardSaving] = useState(false);
  const [gptFeedbackModal, setGptFeedbackModal] = useState(null);
  const [gptFeedbackEntries, setGptFeedbackEntries] = useState([]);
  const [gptFeedbackLoading, setGptFeedbackLoading] = useState(false);
  const [gptFeedbackError, setGptFeedbackError] = useState('');
  const [dilVocabulary, setDilVocabulary] = useState([]);
  const [assessmentControls, setAssessmentControls] = useState([]);
  const [viewingControlCopy, setViewingControlCopy] = useState(null);
  const [editingControlScore, setEditingControlScore] = useState('');
  const [editingControlNote, setEditingControlNote] = useState('');
  const [savingControlScore, setSavingControlScore] = useState(false);
  const [aiContestModal, setAiContestModal] = useState(null);
  const [aiContestText, setAiContestText] = useState('');
  const [applyingAiDecisions, setApplyingAiDecisions] = useState(false);
  const [pronoteModal, setPronoteModal] = useState(null);
  const [pronoteDraft, setPronoteDraft] = useState({ title: '', date: '', coefficient: '1', outOf: '20' });
  const [preparingPronote, setPreparingPronote] = useState(false);
  const [pronotePrepared, setPronotePrepared] = useState(null);
  const [manualGradeOpen, setManualGradeOpen] = useState(false);
  const [manualGradeDraft, setManualGradeDraft] = useState({ title: '', date: new Date().toISOString().slice(0, 10), outOf: '20', text: '' });
  const [manualGradeSaving, setManualGradeSaving] = useState(false);
  const [manualGradeError, setManualGradeError] = useState('');
  const [manualGradePromptCopied, setManualGradePromptCopied] = useState(false);
  const [appreciationOpen, setAppreciationOpen] = useState(false);
  const [appreciationDraft, setAppreciationDraft] = useState({ title: 'Appréciations', date: new Date().toISOString().slice(0, 10), text: '' });
  const [appreciationError, setAppreciationError] = useState('');
  const [appreciationSaving, setAppreciationSaving] = useState(false);
  const [appreciationPromptCopied, setAppreciationPromptCopied] = useState(false);
  const [appreciationSuccess, setAppreciationSuccess] = useState('');
  const [appreciationContext, setAppreciationContext] = useState({ classId: '', className: '', students: [] });
  const [controlAbsenceBoardingId, setControlAbsenceBoardingId] = useState('');
  const [controlAbsencesOnBoardId, setControlAbsencesOnBoardId] = useState('');

  const isCopyContested = (copy) => (copy?.answers || []).some((a) =>
    a.contestStatus === 'pending' || (a.blankResults || []).some((b) => b.contestStatus === 'pending')
  );
  const isControlContested = (control) => (control?.submissions || []).some(isCopyContested);

  const handleOpenControlCopy = (control, copy, student) => {
    setViewingControlCopy({ control, copy, student });
    setEditingControlScore(String(copy.score ?? 0));
    setEditingControlNote(String(copy.teacherNote || ''));
    setPromptsDraft({});
  };

  const handleDeleteControlCopy = async () => {
    if (!viewingControlCopy) return;
    const { control, copy } = viewingControlCopy;
    if (!window.confirm(`Supprimer définitivement la copie de ${copy.studentName || 'cet élève'} et sa correction ?`)) return;
    try {
      const response = await fetch(`/api/controls/${encodeURIComponent(control._id)}/submissions/${encodeURIComponent(copy.id)}`, { method: 'DELETE' });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data?.error || 'Suppression impossible');
      setAssessmentControls((current) => current.map((item) => String(item._id) === String(control._id)
        ? { ...item, submissions: (item.submissions || []).filter((submission) => String(submission.id) !== String(copy.id)) }
        : item));
      setViewingControlCopy(null);
    } catch (error) { alert(error.message || 'Suppression impossible'); }
  };

  const handleDeleteGptCorrection = async (entry) => {
    if (!entry?._id) return;
    if (!window.confirm('Supprimer définitivement cette copie et la correction reçue de ChatGPT ?')) return;
    try {
      const response = await fetch(`/api/learning/gpt-inbox/${encodeURIComponent(entry._id)}`, { method: 'DELETE' });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data?.error || 'Suppression impossible');
      setGptFeedbackEntries((current) => current.filter((item) => String(item._id) !== String(entry._id)));
      const sid = extractId(gptFeedbackModal?.student?._id);
      if (sid) setGptCorrectionsByStudent((current) => ({ ...current, [sid]: (current[sid] || []).filter((item) => String(item._id) !== String(entry._id)) }));
    } catch (error) { alert(error.message || 'Suppression impossible'); }
  };

  const handleDeleteAssessmentControl = async (control) => {
    if (!control?._id) return;
    if (!window.confirm(`Supprimer définitivement le contrôle « ${control.title || 'Contrôle'} » et toutes ses copies ?`)) return;
    try {
      const response = await fetch(`/api/controls/${encodeURIComponent(control._id)}`, { method: 'DELETE' });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data?.error || 'Suppression impossible');
      setAssessmentControls((current) => current.filter((item) => String(item?._id) !== String(control._id)));
      if (String(viewingControlCopy?.control?._id || '') === String(control._id)) setViewingControlCopy(null);
    } catch (error) {
      alert(error.message || 'Suppression impossible');
    }
  };

  const handleToggleControlActive = async (control) => {
    if (!control?._id) return;
    try {
      const response = await fetch(`/api/controls/${encodeURIComponent(control._id)}/toggle-active`, { method: 'POST' });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data?.error || 'Modification impossible');
      setAssessmentControls((current) => current.map((item) =>
        String(item?._id) === String(control._id) ? { ...item, active: data.active } : item
      ));
    } catch (error) {
      alert(error.message || 'Action impossible');
    }
  };

  const handleClearControlAlerts = async (control) => {
    if (!control?._id) return;
    if (!window.confirm(`Effacer toutes les alertes de sortie d’écran enregistrées pour « ${control.title || 'ce contrôle'} » ?`)) return;
    try {
      const response = await fetch(`/api/controls/${encodeURIComponent(control._id)}/clear-alerts`, { method: 'POST' });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data?.error || 'Action impossible');
      setAssessmentControls((current) => current.map((item) =>
        String(item?._id) === String(control._id) ? { ...item, alerts: [] } : item
      ));
    } catch (error) {
      alert(error.message || 'Action impossible');
    }
  };

  const openPronotePreparation = (control) => {
    const today = new Date().toISOString().slice(0, 10);
    setPronotePrepared(null);
    setPronoteDraft({ title: control?.title || 'Contrôle', date: today, coefficient: '1', outOf: '20' });
    setPronoteModal(control);
  };

  const preparePronoteImport = async () => {
    if (!pronoteModal?._id || !globalClassId) {
      alert('Sélectionnez d’abord une classe pour préparer l’import Pronote.');
      return;
    }
    setPreparingPronote(true);
    try {
      const response = await fetch(`/api/controls/${encodeURIComponent(pronoteModal._id)}/pronote-export`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ classId: globalClassId, ...pronoteDraft })
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data?.error || 'Préparation Pronote impossible');
      setPronotePrepared(data.export);
      setAssessmentControls((current) => current.map((control) =>
        String(control?._id) === String(pronoteModal._id)
          ? { ...control, pronoteExport: data.export }
          : control
      ));
    } catch (error) {
      alert(error.message || 'Préparation Pronote impossible');
    } finally {
      setPreparingPronote(false);
    }
  };

  const buildAppreciationStudentRoster = () => {
    const contextStudents = appreciationContext.students.length ? appreciationContext.students : students;
    const uniqueStudents = [...new Map(contextStudents.map((student) => [extractId(student?._id) || norm(JSON.stringify(student)), student])).values()];
    return uniqueStudents.map((student) => ({ student, keys: studentNameKeys(student) }));
  };

  const parseManualGrades = () => {
    const outOf = Math.max(1, Math.min(100, Number(String(manualGradeDraft.outOf || '20').replace(',', '.')) || 20));
    const roster = students.map((student) => ({ student, keys: studentNameKeys(student) }));
    const matched = [];
    const errors = [];
    String(manualGradeDraft.text || '').split(/\r?\n/).map(line => line.trim()).filter(Boolean).forEach((line, index) => {
      const match = line.match(/^(.+?)\s*[:=]\s*(-?\d+(?:[.,]\d+)?)\s*(?:\/\s*(\d+(?:[.,]\d+)?))?\s*$/);
      if (!match) { errors.push(`Ligne ${index + 1} non comprise : ${line}`); return; }
      const nameKey = norm(match[1]);
      const candidates = roster.filter(row => row.keys.has(nameKey) || row.keys.has(nameBag(match[1])));
      const score = Number(match[2].replace(',', '.'));
      const lineTotal = match[3] ? Number(match[3].replace(',', '.')) : outOf;
      const normalizedScore = lineTotal > 0 ? score * outOf / lineTotal : NaN;
      if (candidates.length !== 1) { errors.push(`${match[1].trim()} : ${candidates.length ? 'nom ambigu' : 'élève introuvable'}`); return; }
      if (!Number.isFinite(normalizedScore) || normalizedScore < 0 || normalizedScore > outOf) { errors.push(`${match[1].trim()} : note invalide`); return; }
      matched.push({ studentId: extractId(candidates[0].student._id), score: Math.round(normalizedScore * 100) / 100, student: candidates[0].student });
    });
    return { outOf, matched, errors };
  };

  const putControlAbsenteesOnBoard = async (control, absentStudents) => {
    if (!globalClassId || !control?._id || !absentStudents.length || controlAbsenceBoardingId) return;
    setControlAbsenceBoardingId(String(control._id));
    try {
      const classResponse = await fetch(`/api/classroom/${encodeURIComponent(globalClassId)}`);
      const classroom = classResponse.ok ? await classResponse.json() : {};
      const currentText = String(classroom?.classNotification?.text || '');
      const marker = '📋 ÉLÈVES ABSENTS AU DEVOIR';
      const baseText = currentText.includes(marker) ? currentText.split(marker)[0].trim() : currentText.trim();
      const title = String(control.title || '').trim();
      const documentedTitle = title && norm(title) !== norm('Notes dictées') ? title : '';
      const lines = absentStudents.map((student) => {
        const name = `${student.firstName || ''} ${student.lastName || ''}`.trim();
        return `- ${name} n’a pas fait le dernier devoir${documentedTitle ? ` sur « ${documentedTitle} »` : ''}.`;
      });
      const message = [baseText, marker, ...lines].filter(Boolean).join('\n');
      const response = await fetch(`/api/classroom/${encodeURIComponent(globalClassId)}/notification`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: message })
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data?.error || 'Envoi au tableau impossible.');
      setControlAbsencesOnBoardId(String(control._id));
    } catch (error) {
      alert(error.message || 'Envoi au tableau impossible.');
    } finally {
      setControlAbsenceBoardingId('');
    }
  };

  const createManualGradeControl = async () => {
    const parsed = parseManualGrades();
    if (parsed.errors.length) { setManualGradeError(parsed.errors.join('\n')); return; }
    if (!parsed.matched.length) { setManualGradeError('Collez au moins une ligne « Nom Prénom : note ».'); return; }
    setManualGradeSaving(true);
    setManualGradeError('');
    try {
      const response = await fetch('/api/controls/manual-grades', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          classId: globalClassId,
          title: manualGradeDraft.title || 'Notes dictées',
          date: manualGradeDraft.date,
          term: activeTerm,
          outOf: parsed.outOf,
          entries: parsed.matched.map(({ studentId, score }) => ({ studentId, score }))
        })
      });
      const control = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(control?.error || 'Création impossible');
      setAssessmentControls(current => [control, ...current]);
      setManualGradeOpen(false);
      setManualGradeDraft({ title: '', date: new Date().toISOString().slice(0, 10), outOf: '20', text: '' });
    } catch (error) { setManualGradeError(error.message || 'Création impossible'); }
    finally { setManualGradeSaving(false); }
  };

  const copyManualGradePrompt = async () => {
    const roster = students
      .map(student => `${String(student.firstName || '').trim()} ${String(student.lastName || '').trim()}`.trim())
      .filter(Boolean)
      .join('\n');
    const prompt = `Je vais te dicter ou te fournir des notes pour la classe ${className || 'sélectionnée'}.

Reformate uniquement les notes que je te donne en respectant exactement ces règles :
- une seule ligne par élève ;
- format strict : Prénom NOM : note ;
- reprends exactement l'orthographe du prénom et du nom dans la liste officielle ci-dessous ;
- n'invente aucun élève et n'ajoute pas les élèves pour lesquels je ne donne aucune note ;
- conserve le barème dicté sous la forme note/barème s'il est précisé (exemple : 8/10) ;
- sinon écris seulement la note (exemple : 15 ou 12,5) ;
- aucun tableau, aucune puce, aucun titre, aucune explication, aucun bloc de code.

LISTE OFFICIELLE DES ÉLÈVES :
${roster}

Réponds uniquement avec la liste finale prête à être collée dans CondaWeb.`;
    try {
      await navigator.clipboard.writeText(prompt);
      setManualGradePromptCopied(true);
      window.setTimeout(() => setManualGradePromptCopied(false), 2500);
    } catch (_) {
      setManualGradeError('Impossible de copier le prompt automatiquement. Autorisez le presse-papiers dans le navigateur.');
    }
  };

  const collectParticipationGrades = () => {
    const teacherId = extractId(user?._id || user?.id);
    const lines = students.map((student) => {
      const records = Array.isArray(student?.behaviorRecords) ? student.behaviorRecords : [];
      const stats = records.find((record) => teacherId && extractId(record?.teacherId) === teacherId && Number(record?.term || 1) === activeTerm);
      if (!stats) return '';
      const scores = Array.isArray(stats?.scores) ? stats.scores : [];
      const selected = scores.find((score) => String(score?.id || '') === String(stats?.selectedScoreId || '')) || scores[scores.length - 1];
      const value = Number(selected?.value ?? (Number(stats?.baseScore ?? 13) + (Number(stats?.bonuses || 0) * 0.5) - Number(stats?.crosses || 0)));
      const name = `${String(student?.firstName || '').trim()} ${String(student?.lastName || '').trim()}`.trim();
      return name && Number.isFinite(value) ? `${name} : ${Math.max(0, Math.min(20, value)).toLocaleString('fr-FR')}` : '';
    }).filter(Boolean);
    setManualGradeError('');
    setManualGradeDraft((draft) => ({
      ...draft,
      title: draft.title.trim() || 'Note de participation',
      outOf: '20',
      text: lines.join('\n')
    }));
  };

  const openOralGradeModal = () => {
    const teacherId = extractId(user?._id || user?.id);
    const lines = students.map((student) => {
      const records = Array.isArray(student?.behaviorRecords) ? student.behaviorRecords : [];
      const stats = records.find((record) => teacherId && extractId(record?.teacherId) === teacherId && Number(record?.term || 1) === activeTerm);
      if (!stats) return '';
      const scores = Array.isArray(stats?.scores) ? stats.scores : [];
      const selected = scores.find((score) => String(score?.id || '') === String(stats?.selectedScoreId || '')) || scores[scores.length - 1];
      const value = Number(selected?.value ?? (Number(stats?.baseScore ?? 13) + (Number(stats?.bonuses || 0) * 0.5) - Number(stats?.crosses || 0)));
      const name = `${String(student?.firstName || '').trim()} ${String(student?.lastName || '').trim()}`.trim();
      return name && Number.isFinite(value) ? `${name} : ${Math.max(0, Math.min(20, value)).toLocaleString('fr-FR')}` : '';
    }).filter(Boolean);
    setManualGradeError('');
    setManualGradeDraft({
      title: `Note d’oral T${activeTerm}`,
      date: new Date().toISOString().slice(0, 10),
      outOf: '20',
      text: lines.join('\n')
    });
    setManualGradeOpen(true);
  };

  const openAppreciationModal = () => {
    setAppreciationError('');
    setAppreciationSuccess('');
    setAppreciationContext({ classId: globalClassId, className, students: [...students] });
    setAppreciationDraft({ title: 'Appréciations', date: new Date().toISOString().slice(0, 10), text: '' });
    setAppreciationOpen(true);
  };

  const parseAppreciations = () => {
    const lines = String(appreciationDraft.text || '').split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
    const roster = buildAppreciationStudentRoster();
    const errors = [];
    const usedStudentIds = new Set();
    const matched = lines.map((line, index) => {
      const separator = line.indexOf(':');
      if (separator < 1) { errors.push(`Ligne ${index + 1} : nom et deux-points manquants.`); return null; }
      const name = line.slice(0, separator).trim();
      const candidates = roster.filter((row) => row.keys.has(norm(name)) || row.keys.has(nameBag(name)));
      if (candidates.length !== 1) { errors.push(`${name} : ${candidates.length ? 'nom ambigu' : 'élève introuvable'}.`); return null; }
      const student = candidates[0].student;
      const studentId = extractId(student._id);
      if (usedStudentIds.has(studentId)) { errors.push(`${name} : élève présent plusieurs fois.`); return null; }
      usedStudentIds.add(studentId);
      const appreciation = line.slice(separator + 1).trim();
      if (!appreciation) errors.push(`Ligne ${index + 1} : appréciation vide.`);
      return { studentId, appreciation, student };
    }).filter(Boolean);
    if (matched.length !== roster.length) errors.push(`${matched.length} élève(s) reconnu(s) sur ${roster.length}.`);
    return { matched, errors };
  };

  const copyAppreciationPrompt = async () => {
    const prompt = `Tu es professeur principal. À partir des moyennes que je vais te transmettre, propose une appréciation scolaire cohérente et individualisée pour chaque élève.

Règles impératives :
- une seule ligne par élève au format exact « Prénom NOM : appréciation » ;
- recopie strictement le nom fourni dans la liste, sans ajouter, retirer ni réordonner aucun prénom ou nom ;
- ne coupe jamais une appréciation par un retour à la ligne ;
- 140 caractères environ, ton bienveillant, professionnel et utile ;
- mentionner le niveau de résultats et donner un conseil concret de progression ;
- varier les formulations ; ne pas inventer de comportement, d'absences ou de qualités non déductibles des résultats ;
- pour « non évalué », écrire sobrement que les éléments sont insuffisants pour établir un bilan ;
- aucun titre, aucune puce, aucun tableau, aucune explication.

CLASSE : ${appreciationContext.className || className || 'classe sélectionnée'}
LISTE DES ÉLÈVES :
${buildAppreciationStudentRoster().map(({ student }, index) => `${index + 1}. ${String(student.fullName || `${student.firstName || ''} ${student.lastName || ''}`).trim()}`).join('\n')}

Attends maintenant que je colle les moyennes avant de produire les appréciations.`;
    try {
      await navigator.clipboard.writeText(prompt);
      setAppreciationPromptCopied(true);
      window.setTimeout(() => setAppreciationPromptCopied(false), 2500);
    } catch (_) { setAppreciationError('Impossible de copier le prompt. Autorisez le presse-papiers.'); }
  };

  const createAppreciations = async () => {
    const parsed = parseAppreciations();
    const blockingErrors = parsed.errors.filter((message) => !/\d+\s+élève\(s\) reconnu\(s\) sur \d+/i.test(String(message || '')));
    if (blockingErrors.length) { setAppreciationError(blockingErrors.join('\n')); return; }
    if (!parsed.matched.length) { setAppreciationError('Collez au moins une appréciation.'); return; }
    setAppreciationSaving(true);
    setAppreciationError('');
    try {
      const response = await fetch('/api/controls/manual-appreciations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          classId: appreciationContext.classId || globalClassId,
          title: appreciationDraft.title || 'Appréciations',
          date: appreciationDraft.date,
          term: activeTerm,
          entries: parsed.matched.map(({ studentId, appreciation }) => ({ studentId, appreciation }))
        })
      });
      const control = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(control?.error || 'Création impossible');
      setAssessmentControls((current) => [control, ...current]);
      setAppreciationOpen(false);
      const missingCount = Math.max(0, buildAppreciationStudentRoster().length - parsed.matched.length);
      setAppreciationSuccess(`✅ Lot créé : ${parsed.matched.length} appréciation(s) prêtes pour Pronote${missingCount ? `, ${missingCount} élève(s) laissé(s) vide(s)` : ''}.`);
    } catch (error) { setAppreciationError(error.message || 'Création impossible'); }
    finally { setAppreciationSaving(false); }
  };

  const handleSaveControlScore = async () => {
    if (!viewingControlCopy) return;
    setSavingControlScore(true);
    try {
      const { control, copy } = viewingControlCopy;
      const res = await fetch(`/api/controls/${control._id}/submissions/${copy.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          score: Number(editingControlScore),
          teacherNote: editingControlNote
        })
      });
      const updatedCopy = await res.json();
      if (!res.ok) throw new Error(updatedCopy?.error || 'Erreur lors de l’enregistrement');
      setViewingControlCopy((prev) => prev ? { ...prev, copy: updatedCopy } : null);
      await loadMatrix();
    } catch (e) {
      alert(e.message || 'Erreur lors de l’enregistrement de la note');
    } finally {
      setSavingControlScore(false);
    }
  };

  const handleDecideContest = async (controlId, copyId, itemId, blankIndex, accepted) => {
    try {
      const res = await fetch(`/api/controls/${controlId}/contest/${copyId}/${itemId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          accepted,
          ...(Number.isInteger(blankIndex) ? { blankIndex } : {})
        })
      });
      const updatedSubmission = await res.json();
      if (res.ok && updatedSubmission?.id) {
        setViewingControlCopy((prev) => prev ? { ...prev, copy: updatedSubmission } : null);
        setEditingControlScore(String(updatedSubmission.score ?? 0));
        await loadMatrix();
      }
    } catch (e) {
      alert('Erreur lors du traitement de la contestation');
    }
  };

  // Export volontairement limité aux contestations : les corrections ordinaires
  // restent locales et gratuites. Le JSON peut être collé dans n'importe quelle
  // IA, sans appeler une API CondaWeb.
  const buildAiContestPayload = (control) => {
    const decisions = [];
    (control?.submissions || []).forEach((copy) => {
      (copy.answers || []).forEach((answer) => {
        const item = (control.items || []).find((candidate) => String(candidate.id) === String(answer.itemId));
        if (!item) return;
        const common = {
          student: { id: String(copy.studentId || ''), name: copy.studentName || 'Élève' },
          question: {
            id: String(item.id), type: item.type, prompt: item.prompt,
            expectedAnswers: item.expectedAnswers || [], expectedKeywords: item.expectedKeywords || [],
            choices: item.choices || [], correctIndex: item.correctIndex
          }
        };
        const pendingBlanks = (answer.blankResults || []).filter((blank) => blank.contestStatus === 'pending');
        pendingBlanks.forEach((blank) => decisions.push({
          decisionId: `${copy.id}:${item.id}:blank:${blank.index}`,
          kind: 'blank', copyId: String(copy.id), itemId: String(item.id), blankIndex: Number(blank.index),
          ...common, answer: { value: blank.value || '', expected: blank.expected || '' }
        }));
        if (answer.contestStatus === 'pending') decisions.push({
          decisionId: `${copy.id}:${item.id}:whole`,
          kind: 'whole', copyId: String(copy.id), itemId: String(item.id),
          ...common, answer: { value: answer.value ?? (answer.values || []).join(' | '), values: answer.values || [] }
        });
      });
    });
    return {
      protocol: 'condaweb-ai-contest-review/v1',
      instruction: "Décide uniquement les contestations. Ignore accents, majuscules, ponctuation, articles et espaces. Accepte si l'élève démontre qu'il connaît la réponse ; refuse sinon. Retourne UNIQUEMENT le JSON de réponse demandé, sans markdown.",
      responseFormat: { protocol: 'condaweb-ai-contest-review/v1', controlId: String(control._id), decisions: [{ decisionId: 'identifiant reçu', accepted: true, rationale: 'courte justification facultative' }] },
      control: { id: String(control._id), title: control.title, total: control.total || null },
      decisions
    };
  };

  const openAiContestExport = async (control) => {
    const payload = buildAiContestPayload(control);
    if (!payload.decisions.length) return alert('Aucune contestation en attente pour ce contrôle.');
    const text = JSON.stringify(payload, null, 2);
    setAiContestText(text);
    setAiContestModal({ mode: 'export', control, payload });
    try { await navigator.clipboard?.writeText(text); } catch (_) { /* le textarea permet toujours une copie manuelle */ }
  };

  const openAiContestImport = (control) => {
    setAiContestText('');
    setAiContestModal({ mode: 'import', control, payload: buildAiContestPayload(control) });
  };

  const applyAiContestDecisions = async () => {
    const modal = aiContestModal;
    if (!modal?.control?._id) return;
    let parsed;
    try { parsed = JSON.parse(aiContestText); }
    catch (_) { return alert("Le retour de l'IA n'est pas un JSON valide."); }
    if (parsed?.protocol !== 'condaweb-ai-contest-review/v1' || String(parsed?.controlId) !== String(modal.control._id) || !Array.isArray(parsed?.decisions)) {
      return alert("Ce JSON ne correspond pas à ce contrôle ou n'utilise pas le format CondaWeb demandé.");
    }
    const allowed = new Map((modal.payload?.decisions || []).map((decision) => [decision.decisionId, decision]));
    const selected = parsed.decisions.filter((decision) => allowed.has(decision?.decisionId) && typeof decision.accepted === 'boolean');
    if (!selected.length) return alert("Aucune décision exploitable n'a été trouvée.");
    setApplyingAiDecisions(true);
    try {
      for (const decision of selected) {
        const source = allowed.get(decision.decisionId);
        const response = await fetch(`/api/controls/${encodeURIComponent(modal.control._id)}/contest/${encodeURIComponent(source.copyId)}/${encodeURIComponent(source.itemId)}`, {
          method: 'PATCH', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ accepted: decision.accepted, ...(source.kind === 'blank' ? { blankIndex: source.blankIndex } : {}) })
        });
        const data = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(data?.error || 'Une décision n’a pas pu être enregistrée.');
      }
      await loadMatrix();
      setAiContestModal(null);
      alert(`${selected.length} contestation(s) traitée(s) selon le retour de l'IA.`);
    } catch (error) {
      alert(error.message || "Erreur pendant l'import des décisions IA.");
    } finally {
      setApplyingAiDecisions(false);
    }
  };

  const [promptsDraft, setPromptsDraft] = useState({});
  const [isRegradingAll, setIsRegradingAll] = useState(false);
  const [regradingControlId, setRegradingControlId] = useState('');

  const hasPromptModifications = viewingControlCopy && Object.keys(promptsDraft).some((itemId) => {
    const originalItem = (viewingControlCopy.control.items || []).find(i => String(i.id) === String(itemId));
    return originalItem && promptsDraft[itemId] !== originalItem.prompt;
  });

  const handleSaveAndRegradeAll = async () => {
    if (!viewingControlCopy || !hasPromptModifications) return;
    setIsRegradingAll(true);
    try {
      const controlId = viewingControlCopy.control._id;
      const res = await fetch(`/api/controls/${controlId}/update-and-regrade`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompts: promptsDraft })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || 'Erreur lors du recalcul');

      const updatedControl = data.control;
      const currentCopyId = viewingControlCopy.copy?.id;
      const freshCopy = (updatedControl?.submissions || []).find(s => String(s.id) === String(currentCopyId)) || viewingControlCopy.copy;
      setViewingControlCopy(prev => prev ? { ...prev, control: updatedControl, copy: freshCopy } : null);
      setEditingControlScore(String(freshCopy?.score ?? 0));
      setPromptsDraft({});
      await loadMatrix();
      alert(`Contrôle mis à jour et ${data.updatedCount || 0} copie(s) recalculées avec succès !`);
    } catch (err) {
      alert(err.message || 'Erreur lors de la recorrection');
    } finally {
      setIsRegradingAll(false);
    }
  };

  const handleRegradeAssessmentControl = async (control) => {
    if (!control?._id || regradingControlId) return;
    const copiesCount = (control.submissions || []).length;
    if (!window.confirm(`Recorriger les ${copiesCount} copie(s) de « ${control.title} » avec les règles tolérantes (accents, articles et espaces) ?`)) return;
    setRegradingControlId(String(control._id));
    try {
      const response = await fetch(`/api/controls/${control._id}/update-and-regrade`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompts: {} })
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data?.error || 'Erreur lors de la recorrection');

      const updatedControl = data.control;
      setAssessmentControls((current) => current.map((item) =>
        String(item._id) === String(updatedControl?._id) ? updatedControl : item
      ));
      if (viewingControlCopy && String(viewingControlCopy.control?._id) === String(updatedControl?._id)) {
        const refreshedCopy = (updatedControl.submissions || []).find((copy) => String(copy.id) === String(viewingControlCopy.copy?.id)) || viewingControlCopy.copy;
        setViewingControlCopy({ ...viewingControlCopy, control: updatedControl, copy: refreshedCopy });
        setEditingControlScore(String(refreshedCopy?.score ?? 0));
      }
      alert(`${data.updatedCount || copiesCount} copie(s) recorrigée(s) avec succès.`);
    } catch (error) {
      alert(error.message || 'Erreur lors de la recorrection');
    } finally {
      setRegradingControlId('');
    }
  };

  const handleSetQcmCorrectAnswer = async (item, correctIndex) => {
    if (!viewingControlCopy?.control?._id || isRegradingAll) return;
    if (!window.confirm(`Définir la réponse ${String.fromCharCode(65 + correctIndex)} comme bonne réponse et recorriger toutes les copies ?`)) return;
    setIsRegradingAll(true);
    try {
      const response = await fetch(`/api/controls/${viewingControlCopy.control._id}/items/${item.id}/expected`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ correctIndex })
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data?.error || 'Modification du QCM impossible');
      const updatedControl = data.control;
      const refreshedCopy = (updatedControl.submissions || []).find((copy) => String(copy.id) === String(viewingControlCopy.copy?.id)) || viewingControlCopy.copy;
      setAssessmentControls((current) => current.map((control) => String(control._id) === String(updatedControl._id) ? updatedControl : control));
      setViewingControlCopy({ ...viewingControlCopy, control: updatedControl, copy: refreshedCopy });
      setEditingControlScore(String(refreshedCopy?.score ?? 0));
      alert(`Bonne réponse modifiée : ${String.fromCharCode(65 + correctIndex)}. ${data.updatedCount || 0} copie(s) ont été recorrigées.`);
    } catch (error) {
      alert(error.message || 'Erreur lors de la modification du QCM');
    } finally {
      setIsRegradingAll(false);
    }
  };

  useEffect(() => {
    if (!globalClassId) return;
    loadMatrix();
  }, [globalClassId]);

  // Contestations are sent from the pupil's phone after the initial copy was
  // submitted. Refresh only this small dataset so the professor sees them
  // without having to leave/reload the classroom dashboard.
  useEffect(() => {
    if (!globalClassId || !className || students.length === 0) return undefined;
    let cancelled = false;
    const refreshControls = async () => {
      try {
        const response = await fetch(`/api/controls/all?term=${activeTerm}`);
        const controls = response.ok ? await response.json() : [];
        if (cancelled) return;
        const currentClassNorm = norm(className);
        const ids = new Set(students.map((student) => extractId(student._id)));
        const names = new Set(students.map((student) => norm(`${student.firstName || ''} ${student.lastName || ''}`)));
        setAssessmentControls((Array.isArray(controls) ? controls : []).filter((row) => {
          if (Number(row?.term || 1) !== activeTerm) return false;
          const targets = (row.targetClassrooms || []).map(norm);
          return targets.length === 0 || targets.includes(currentClassNorm)
            || (row.submissions || []).some((copy) => (copy.studentId && ids.has(String(copy.studentId))) || (copy.studentName && names.has(norm(copy.studentName))));
        }));
      } catch (_) {}
    };
    refreshControls();
    const timer = window.setInterval(refreshControls, 2000);
    return () => { cancelled = true; window.clearInterval(timer); };
  }, [globalClassId, className, students, activeTerm]);

  useEffect(() => {
    const studentId = extractId(viewingStudent?._id);
    if (!studentId || viewingStudent?.isDil !== true) {
      setDilVocabulary([]);
      return;
    }
    fetch(`/api/eleve/dil/${encodeURIComponent(studentId)}/vocabulary`)
      .then((response) => response.ok ? response.json() : [])
      .then((rows) => setDilVocabulary(Array.isArray(rows) ? rows : []))
      .catch(() => setDilVocabulary([]));
  }, [viewingStudent]);

  const loadMatrix = async () => {
    setLoading(true);
    try {
        const [sts, clsList, hws, gms, lms, exs, fiches, prods, subs, progs, chapters, draftDocs, controls, training] = await Promise.all([
            fetch('/api/admin/students').then(r => r.json()),
            fetch('/api/admin/classrooms').then(r => r.json()),
            fetch('/api/homework/all').then(r => r.json()),
            fetch('/api/games/all').then(r => r.json()),
            fetch('/api/learning/all').then(r => r.ok ? r.json() : []),
            fetch('/api/exposes/all').then(r => r.ok ? r.json() : []),
            fetch('/api/fiches/all').then(r => r.ok ? r.json() : []),
            fetch('/api/productions/all').then(r => r.ok ? r.json() : []),
            fetch('/api/homework/submissions').then(r => r.json()),
            fetch('/api/games/progress').then(r => r.json()),
            fetch('/api/structure/chapters').then(r => r.ok ? r.json() : []),
            fetch('/api/homework/draft-docs').then(r => r.ok ? r.json() : []),
            fetch(`/api/controls/all?term=${activeTerm}`).then(r => r.ok ? r.json() : []),
            fetch(`/api/prof/training/class/${encodeURIComponent(globalClassId)}/assignment`).then(r => r.ok ? r.json() : { assignment: null })
        ]);
        setTrainingAssignment(training?.assignment || null);

        const currentClassObj = clsList.find(c => c._id === globalClassId);
        const currentClassName = currentClassObj ? currentClassObj.name : "";
        setClassName(currentClassName);

        const myStudents = sts
            .filter(s => {
                if (!currentClassObj) return false;
                if (currentClassObj.type === 'GROUP') {
                    const targetGroupId = String(globalClassId);
                    return (s.assignedGroups || []).some((g) => extractId(g) === targetGroupId);
                }
                return String(s.classId) === String(globalClassId);
            })
            .sort((a,b) => a.lastName.localeCompare(b.lastName));
        setStudents(myStudents);
        try {
            const inboxParams = new URLSearchParams({ studentClass: currentClassName, limit: '60' });
            const inboxResponse = await fetch(`/api/learning/gpt-inbox?${inboxParams.toString()}`);
            const inboxData = inboxResponse.ok ? await inboxResponse.json() : { entries: [] };
            const correctionsByStudent = {};
            (Array.isArray(inboxData?.entries) ? inboxData.entries : []).forEach((entry) => {
                if (String(entry?.type || '').toLowerCase() !== 'correction') return;
                const sid = extractId(entry.studentId);
                const student = myStudents.find((candidate) => sid && extractId(candidate._id) === sid)
                    || myStudents.find((candidate) => norm(`${candidate.firstName || ''} ${candidate.lastName || ''}`) === norm(entry.studentName || ''));
                const key = extractId(student?._id);
                if (!key) return;
                if (!correctionsByStudent[key]) correctionsByStudent[key] = [];
                correctionsByStudent[key].push(entry);
            });
            setGptCorrectionsByStudent(correctionsByStudent);
        } catch (_) {
            setGptCorrectionsByStudent({});
        }
        const currentClassNorm = norm(currentClassName);
        const myStudentIds = new Set(myStudents.map(s => extractId(s._id)));
        const myStudentNames = new Set(myStudents.map(s => norm(`${s.firstName || ''} ${s.lastName || ''}`)));
        setAssessmentControls((controls || []).filter(row => {
            if (Number(row?.term || 1) !== activeTerm) return false;
            const targets = (row.targetClassrooms || []).map(norm);
            const hitsTarget = targets.length === 0 || targets.includes(currentClassNorm);
            const hasClassSubmission = (row.submissions || []).some(s => 
                (s.studentId && myStudentIds.has(String(s.studentId))) ||
                (s.studentName && myStudentNames.has(norm(s.studentName)))
            );
            return hitsTarget || hasClassSubmission;
        }));
        const methodProgress = {};
        progs.forEach((progress) => {
            const gameId = String(progress?.gameId || '');
            const match = gameId.match(/^dnb-doc-method-(presentation|image)::(\d+)$/);
            if (!match) return;
            const studentId = extractId(progress.studentId);
            if (!studentId) return;
            const total = Math.max(1, Number(match[2] || 1));
            const reached = Math.min(total, Math.max(0, Number(progress.levelReached || 0)));
            if (!methodProgress[studentId]) methodProgress[studentId] = {};
            methodProgress[studentId][match[1]] = { reached, total, complete: reached >= total };
        });
        setDnbMethodProgress(methodProgress);
        const recoveryPairs = await Promise.all(
          myStudents.map(async (student) => {
            const sid = extractId(student?._id);
            if (!sid) return [sid, []];
            try {
              const res = await fetch(`/api/admin/students/${encodeURIComponent(sid)}/control-recoveries`);
              const rows = res.ok ? await res.json() : [];
              return [sid, Array.isArray(rows) ? rows : []];
            } catch (_) {
              return [sid, []];
            }
          })
        );
        setControlRecoveriesByStudent(Object.fromEntries(recoveryPairs));
        const lateNames = myStudents
            .filter(s => s.punishmentStatus === 'LATE' || (s.punishmentStatus === 'PENDING' && s.punishmentDueDate && new Date(s.punishmentDueDate).getTime() <= Date.now()))
            .map(s => `${s.firstName} ${s.lastName}`);
        setLatePunishmentNames(lateNames);

        const chapterMap = {};
        (Array.isArray(chapters) ? chapters : []).forEach((ch) => {
            const id = extractId(ch?._id);
            if (!id) return;
            const section = String(ch?.section || '').trim();
            const title = String(ch?.title || '').trim();
            chapterMap[id] = section && title ? `${section} / ${title}` : (title || section || 'CHAPITRE');
        });
        setChapterNameById(chapterMap);

        const allActs = [
            ...hws.map(h => ({ ...h, type: 'homework', chapterIdStr: extractId(h.chapterId), label: '📝 ' + h.title })),
            ...gms.map(g => ({ ...g, type: 'game', chapterIdStr: extractId(g.chapterId), label: '🎮 ' + g.title })),
            ...lms.map(m => ({ ...m, type: 'learning', chapterIdStr: extractId(m.chapterId), label: '📚 ' + m.title })),
            ...exs.map(e => ({ ...e, type: 'expose', chapterIdStr: extractId(e.chapterId), label: '🗣️ ' + e.title })),
            ...fiches.map(f => ({ ...f, type: 'fiche', chapterIdStr: extractId(f.chapterId), label: '🗂️ ' + f.title })),
            ...prods.map(p => ({ ...p, type: 'production', chapterIdStr: extractId(p.chapterId), label: '🏗️ ' + p.title }))
        ];
        const classTargetKey = norm(currentClassName);
        const classStudentIds = new Set(myStudents.map((s) => extractId(s._id)));
        const scopedActs = allActs.filter((act) => {
            const chapterId = act.chapterIdStr || '';
            // Règle anti-fantôme: activité visible uniquement si liée à un chapitre existant.
            if (!chapterId || !chapterMap[chapterId]) return false;
            const targets = (act.targetClassrooms || []).map(norm);
            const hitsClassTarget = targets.includes(classTargetKey);
            const hasAssignedInClass = (act.assignedStudents || []).some((id) => classStudentIds.has(String(id)));
            return hitsClassTarget || hasAssignedInClass;
        }).map((act) => ({
            ...act,
            chapterLabel: chapterMap[act.chapterIdStr] || ''
        }));
        setActivities(scopedActs);

        const map = {};
        const hwTitleById = new Map((hws || []).map((h) => [String(h._id), h.title || '']));
        const studentNameKeyById = new Map(
            (sts || []).map((s) => [String(s._id), norm(`${s.firstName || ''} ${s.lastName || ''}`)])
        );
        subs.forEach(sub => {
            const sid = extractId(sub.studentId);
            const hid = extractId(sub.homeworkId);
            const hwTitleFromSub = typeof sub.homeworkId === 'object' ? sub.homeworkId?.title : '';
            const hwTitle = hwTitleFromSub || hwTitleById.get(String(hid)) || '';
            const sNameKey = studentNameKeyById.get(sid) || '';
            const payload = { done: true, score: sub.grade, subId: sub._id, antiCheat: sub.antiCheat || {} };
            if (hid) map[`${sid}_${hid}`] = payload;
            if (hwTitle) map[`${sid}_TITLE_${norm(hwTitle)}`] = payload;
            if (hwTitle && sNameKey) map[`${sNameKey}_TITLE_${norm(hwTitle)}`] = payload;
        });
        const latestDraftByKey = new Map();
        (draftDocs || []).forEach((d) => {
            const sid = extractId(d.studentId);
            const hid = extractId(d.homeworkId);
            if (!sid || !hid) return;
            const key = `${sid}_${hid}`;
            const prev = latestDraftByKey.get(key);
            const prevTs = new Date(prev?.updatedAt || prev?.lastRevisionAt || 0).getTime();
            const nextTs = new Date(d?.updatedAt || d?.lastRevisionAt || 0).getTime();
            if (!prev || nextTs >= prevTs) latestDraftByKey.set(key, d);
        });
        latestDraftByKey.forEach((d, key) => {
            if (!map[key]) map[key] = {};
            map[key].draftDoc = {
                docUrl: d?.docUrl || '',
                title: d?.title || '',
                lastWordCount: Number(d?.lastWordCount || 0),
                lastRevisionCount: Number(d?.lastRevisionCount || 0),
                lastRevisionAt: d?.lastRevisionAt || null
            };
        });
        progs.forEach(prog => {
            const sid = extractId(prog.studentId);
            const gid = extractId(prog.gameId);
            const game = gms.find((row) => extractId(row._id) === gid);
            const totalLevels = Math.max(1, Number(game?.levels?.length || 1));
            const levelReached = Number(prog.levelReached || 0);
            map[`${sid}_${gid}`] = { started: true, done: levelReached >= totalLevels, score: prog.lastScore ? `${prog.lastScore}pts` : 'JOUÉ', levelReached };
        });
        lms.forEach((lm) => {
            const lmId = extractId(lm._id);
            (lm.completions || []).forEach((c) => {
                const sid = extractId(c.studentId);
                if (!sid || !lmId) return;
                map[`${sid}_${lmId}`] = {
                    started: true,
                    done: Boolean(c.completedAt),
                    score: `STEP ${Number(c.currentStep || 0)}`,
                    currentStep: Number(c.currentStep || 0)
                };
            });
        });
        exs.forEach((expose) => {
            const exposeId = extractId(expose._id);
            (expose.presentations || []).forEach((p) => {
                const sid = extractId(p.studentId);
                if (!sid || !exposeId) return;
                map[`${sid}_${exposeId}`] = {
                    started: true,
                    done: Boolean(p.recordingUrl || p.slidesText),
                    score: '🎤',
                    presentation: {
                        canvasUrl: p.canvasUrl || '',
                        slidesText: p.slidesText || '',
                        recordingUrl: p.recordingUrl || '',
                        updatedAt: p.updatedAt || p.createdAt || null
                    }
                };
            });
        });
        fiches.forEach((fiche) => {
            const ficheId = extractId(fiche._id);
            (fiche.submissions || []).forEach((sub) => {
                const sid = extractId(sub.studentId);
                if (!sid || !ficheId) return;
                map[`${sid}_${ficheId}`] = {
                    // Nouvelle règle: toute sauvegarde, même incomplète, est visible côté prof.
                    started: true,
                    done: Boolean(sub.completedAt),
                    score: 'FICHE',
                    fiche: {
                        title: fiche.title || 'Fiche',
                        contentHtml: sub.contentHtml || '',
                        plainText: sub.plainText || '',
                        imageCount: Number(sub.imageCount || 0),
                        teacherValidated: sub.teacherValidated === true,
                        participantStudentIds: Array.isArray(sub.participantStudentIds) ? sub.participantStudentIds : [],
                        lessonSlot: Math.max(1, Number(sub.lessonSlot || 1)),
                        updatedAt: sub.updatedAt || sub.completedAt || null
                    }
                };
            });
        });
        prods.forEach((prod) => {
            const prodId = extractId(prod._id);
            (prod.submissions || []).forEach((sub) => {
                const sid = extractId(sub.studentId);
                if (!sid || !prodId) return;
                map[`${sid}_${prodId}`] = {
                    // Nouvelle règle: toute autosauvegarde ou sauvegarde manuelle apparaît côté prof.
                    started: true,
                    done: Boolean(sub.completedAt),
                    score: prod.productionType === 'qcm'
                        ? `${Number(sub.score || 0)} QCM`
                        : (prod.productionType === 'questionnaire' ? `${Array.isArray(sub.answers) ? sub.answers.length : 0} questions` : 'FICHE'),
                    production: {
                        type: String(prod.productionType || 'fiche'),
                        title: prod.title || 'Production',
                        contentHtml: sub.contentHtml || '',
                        plainText: sub.plainText || '',
                        answers: Array.isArray(sub.answers) ? sub.answers : [],
                        teacherValidated: sub.teacherValidated === true,
                        participantStudentIds: Array.isArray(sub.participantStudentIds) ? sub.participantStudentIds : [],
                        lessonSlot: Math.max(1, Number(sub.lessonSlot || 1)),
                        updatedAt: sub.updatedAt || sub.completedAt || null
                    }
                };
            });
        });
        setTrackingData(map);

    } catch (e) { console.error("Matrix Load Error", e); }
    setLoading(false);
  };

  // --- ACTIONS ---
  const handleOpenCorrection = async (subId) => {
      setEditingSub(subId);
      setEditorLoading(true);
      try {
          const res = await fetch(`/api/homework/submission/${subId}`);
          if (res.ok) setEditorData(await res.json());
      } catch(e) {}
      setEditorLoading(false);
  };

  const openClassHomework = async (homework) => {
      setClassHomeworkModal({ homework, loading: true, error: '', copies: [], completed: 0, provider: '' });
      const rows = students.map((student) => {
          const sid = extractId(student._id);
          const studentName = norm(`${student.firstName || ''} ${student.lastName || ''}`);
          const status = trackingData[`${sid}_${extractId(homework._id)}`]
              || trackingData[`${sid}_TITLE_${norm(homework.title)}`]
              || trackingData[`${studentName}_TITLE_${norm(homework.title)}`];
          return { student, subId: status?.subId || '', submission: null, result: null, resultError: '' };
      });
      try {
          const copies = await Promise.all(rows.map(async (row) => {
              if (!row.subId) return row;
              try {
                  const response = await fetch(`/api/homework/submission/${encodeURIComponent(row.subId)}`);
                  const data = await response.json().catch(() => ({}));
                  if (!response.ok) throw new Error(data?.error || 'Lecture impossible');
                  return { ...row, submission: data };
              } catch (error) {
                  return { ...row, resultError: error.message || 'Copie inaccessible.' };
              }
          }));
          setClassHomeworkModal((current) => current ? { ...current, loading: false, copies } : current);
      } catch (error) {
          setClassHomeworkModal((current) => current ? { ...current, loading: false, error: error.message || 'Chargement des copies impossible.' } : current);
      }
  };

  const openStudentHomeworkChat = (homework, student) => {
      const studentId = extractId(student?._id || student?.id);
      const assignment = (homework?.didakbotAssignments || []).find((item) => String(item.studentId) === String(studentId));
      if (!assignment?.sessionCode) return;
      const params = new URLSearchParams({
          session: String(assignment.sessionCode),
          pseudo: String(assignment.studentName || `${student?.firstName || ''} ${student?.lastName || ''}`.trim() || 'Élève')
      });
      window.open(`https://novapeda.eu/didakbot3.php?${params.toString()}`, '_blank', 'noopener,noreferrer');
  };

  const handleRunClassCorrections = async (provider) => {
      if (!classHomeworkModal || classCorrectionProvider) return;
      const copies = classHomeworkModal.copies.filter((row) => row.subId && row.submission?.content);
      if (!copies.length) return;
      setClassCorrectionProvider(provider);
      setClassHomeworkModal((current) => current ? { ...current, provider, completed: 0 } : current);
      let completed = 0;
      for (const row of copies) {
          try {
              const response = await fetch(`/api/homework/submission/${encodeURIComponent(row.subId)}/correction/${provider}`, { method: 'POST', headers: user?.progressAuthToken ? { Authorization: `Bearer ${user.progressAuthToken}` } : {} });
              const data = await response.json().catch(() => ({}));
              if (!response.ok) throw new Error(data?.error || 'Correction impossible.');
              setClassHomeworkModal((current) => current ? {
                  ...current,
                  copies: current.copies.map((item) => item.subId === row.subId ? { ...item, result: data.result, resultError: '' } : item)
              } : current);
          } catch (error) {
              setClassHomeworkModal((current) => current ? {
                  ...current,
                  copies: current.copies.map((item) => item.subId === row.subId ? { ...item, result: null, resultError: error.message || 'Correction impossible.' } : item)
              } : current);
          }
          completed += 1;
          setClassHomeworkModal((current) => current ? { ...current, completed } : current);
      }
      setClassCorrectionProvider('');
  };

  const handleRunHomeworkCorrection = async (work, provider) => {
      if (!work?.subId) return;
      setHomeworkCorrection({ title: work.title || 'Devoir', provider, loading: true, result: null, error: '' });
      setHomeworkCorrectionLoading(provider);
      try {
          const response = await fetch(`/api/homework/submission/${encodeURIComponent(work.subId)}/correction/${provider}`, { method: 'POST', headers: user?.progressAuthToken ? { Authorization: `Bearer ${user.progressAuthToken}` } : {} });
          const data = await response.json().catch(() => ({}));
          if (!response.ok) throw new Error(data?.error || 'La correction n’a pas pu être générée.');
          setHomeworkCorrection({ title: work.title || 'Devoir', provider, loading: false, result: data.result, error: '' });
      } catch (error) {
          setHomeworkCorrection({ title: work.title || 'Devoir', provider, loading: false, result: null, error: error.message || 'Erreur de correction.' });
      } finally {
          setHomeworkCorrectionLoading('');
      }
  };

  const handleSaveCorrection = async () => {
      if (!editorData) return;
      await fetch(`/api/homework/submission/${editingSub}`, { method: 'PUT', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(editorData) });
      setEditingSub(null); setEditorData(null); loadMatrix();
  };

  const handleRemovePunishment = async (hwId, sId) => {
      if(!confirm("Annuler cette punition pour l'élève ?")) return;
      await fetch('/api/homework/remove-punishment', { method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({ homeworkId: hwId, studentId: sId, classId: globalClassId }) });
      // On recharge la matrice pour mettre à jour la vue
      loadMatrix();
      setViewingStudent(null); // On ferme la modale pour rafraîchir
  };

  const handleValidateRecovery = async (recoveryId) => {
      try {
          const res = await fetch(`/api/admin/control-recoveries/${encodeURIComponent(recoveryId)}/validate`, { method: 'POST' });
          const data = await res.json();
          if (!res.ok) throw new Error(data?.error || 'Validation impossible');
          setControlRecoveriesByStudent((prev) => {
            const sid = extractId(data?.item?.studentId);
            const current = Array.isArray(prev?.[sid]) ? prev[sid] : [];
            const next = current.map((row) => String(row?._id) === String(data?.item?._id) ? data.item : row);
            return { ...prev, [sid]: next };
          });
      } catch (e) {
          alert(e.message || 'Validation impossible');
      }
  };

  const openWorkViewer = (payload) => {
      if (!payload) return;
      setViewingWork(payload);
  };

  const isBoardActivity = (act) => (
      String(act?.type || '') === 'fiche'
      || (String(act?.type || '') === 'production' && String(act?.productionType || '') === 'fiche')
  );

  const handleOpenActivityWork = (student, act, status) => {
      if (!student || !act || !status?.done) return;
      if (act.type === 'homework' && status?.subId) return handleOpenCorrection(status.subId);
      if (act.type === 'expose' && status?.presentation) {
          return openWorkViewer({
              kind: 'expose',
              title: act.title || 'Exposé',
              studentName: `${student.firstName || ''} ${student.lastName || ''}`.trim(),
              chapterLabel: act.chapterLabel || chapterNameById[extractId(act.chapterId)] || '',
              expose: status.presentation
          });
      }
      if (act.type === 'production' && status?.production) {
          return openWorkViewer({
              kind: 'production',
              title: status.production.title || act.title || 'Production',
              studentName: `${student.firstName || ''} ${student.lastName || ''}`.trim(),
              chapterLabel: act.chapterLabel || chapterNameById[extractId(act.chapterId)] || '',
              production: status.production
          });
      }
      if (act.type === 'fiche' && status?.fiche) {
          return openWorkViewer({
              kind: 'fiche',
              title: status.fiche.title || act.title || 'Fiche',
              studentName: `${student.firstName || ''} ${student.lastName || ''}`.trim(),
              chapterLabel: act.chapterLabel || chapterNameById[extractId(act.chapterId)] || '',
              fiche: status.fiche
          });
      }
  };

  const handleOpenRecoveryWork = (student, rec) => {
      if (!student || !rec) return;
      openWorkViewer({
          kind: 'control-recovery',
          title: rec.title || 'RÉCUPÉRER CONTRÔLE',
          studentName: `${student.firstName || ''} ${student.lastName || ''}`.trim(),
          recovery: rec
      });
  };

  const formatGptFeedbackDate = (value) => {
      const d = new Date(value || Date.now());
      if (Number.isNaN(d.getTime())) return '';
      return d.toLocaleString('fr-FR', {
          day: '2-digit',
          month: '2-digit',
          hour: '2-digit',
          minute: '2-digit'
      });
  };

  const openGptFeedback = async (student, act) => {
      const sid = extractId(student?._id);
      const moduleId = extractId(act?._id);
      const studentName = `${student?.firstName || ''} ${student?.lastName || ''}`.trim();
      setGptFeedbackModal({ student, act });
      setGptFeedbackEntries([]);
      setGptFeedbackError('');
      setGptFeedbackLoading(true);
      try {
          const params = new URLSearchParams();
          if (moduleId) params.set('moduleId', moduleId);
          if (sid) params.set('studentId', sid);
          params.set('limit', '60');
          const res = await fetch(`/api/learning/gpt-inbox?${params.toString()}`);
          const data = await res.json().catch(() => ({}));
          if (!res.ok || data?.ok === false) throw new Error(data?.error || 'Lecture impossible');
          const entries = Array.isArray(data?.entries) ? data.entries : [];
          const studentKey = norm(studentName);
          const filtered = entries.filter((entry) => {
              const entryStudentId = extractId(entry?.studentId);
              if (sid && entryStudentId && entryStudentId === sid) return true;
              return studentKey && norm(entry?.studentName || '') === studentKey;
          });
          setGptFeedbackEntries(filtered.length ? filtered : entries);
      } catch (e) {
          setGptFeedbackError(e.message || 'Impossible de consulter les retours GPT');
      } finally {
          setGptFeedbackLoading(false);
      }
  };

  // --- HELPER POUR LA MODALE SUIVI ---
  const getStudentWorkload = (sId) => {
      const currentStudentId = extractId(sId);
      const student = students.find((s) => extractId(s._id) === currentStudentId);
      if(!student) return [];
      
      const workload = [];
      const classTargetKey = norm(className);
      const studentId = currentStudentId;
      const studentNameKey = norm(`${student.firstName || ''} ${student.lastName || ''}`);

      activities.forEach(act => {
          // 1. CIBLAGE
          const assignedIds = (act.assignedStudents || []).map((id) => String(id));
          const isAssignedDirect = assignedIds.includes(studentId);
          const targets = (act.targetClassrooms || (act.classroom ? [act.classroom] : [])).map(norm);
          const isAssignedByClass = !!act.isAllClass && targets.includes(classTargetKey);
          const isAssigned = isAssignedDirect || isAssignedByClass;

          if (isAssigned) {
              const status =
                  trackingData[`${studentId}_${extractId(act._id)}`] ||
                  trackingData[`${studentId}_TITLE_${norm(act.title)}`] ||
                  trackingData[`${studentNameKey}_TITLE_${norm(act.title)}`];
              workload.push({
                  ...act,
                  isDone: Boolean(status?.done),
                  score: status?.score || null,
                  antiCheat: status ? (status.antiCheat || {}) : {},
                  subId: status?.subId || null,
                  presentation: status ? (status.presentation || null) : null,
                  draftDoc: status ? (status.draftDoc || null) : null,
                  production: status ? (status.production || null) : null
                  ,
                  fiche: status ? (status.fiche || null) : null
              });
          }
      });
      return workload;
  };

  if (!globalClassId) return <div className="p-10 text-center text-slate-400 font-bold">Veuillez sélectionner une classe en haut.</div>;
  if (loading) return <div className="p-10 text-center text-indigo-500 font-black animate-pulse">CHARGEMENT DE LA MATRICE...</div>;

  const workloadItems = viewingStudent ? getStudentWorkload(viewingStudent._id) : [];
  const controlRecoveries = viewingStudent ? (controlRecoveriesByStudent[extractId(viewingStudent._id)] || []) : [];
  const getControlRecoveryStatus = (student) => {
      const sid = extractId(student?._id);
      const rows = Array.isArray(controlRecoveriesByStudent?.[sid]) ? controlRecoveriesByStudent[sid] : [];
      if (rows.some((row) => row?.teacherValidated === true)) {
          return { label: 'VALIDÉ', className: 'bg-emerald-100 text-emerald-700 border-emerald-200' };
      }
      if (rows.length > 0) {
          return { label: 'EN COURS', className: 'bg-amber-100 text-amber-700 border-amber-200' };
      }
      return { label: 'AUCUN', className: 'bg-slate-100 text-slate-500 border-slate-200' };
  };
  const getPrimaryControlRecovery = (student) => {
      const sid = extractId(student?._id);
      const rows = Array.isArray(controlRecoveriesByStudent?.[sid]) ? controlRecoveriesByStudent[sid] : [];
      if (rows.length === 0) return null;
      const validated = rows.find((row) => row?.teacherValidated === true);
      if (validated) return validated;
      return [...rows].sort((a, b) => {
          const aTs = new Date(a?.updatedAt || a?.createdAt || 0).getTime();
          const bTs = new Date(b?.updatedAt || b?.createdAt || 0).getTime();
          return bTs - aTs;
      })[0] || null;
  };
  const getStudentRealizations = (student) => {
      const sid = extractId(student?._id);
      const studentNameKey = norm(`${student?.firstName || ''} ${student?.lastName || ''}`);
      const classTargetKey = norm(className);
      const homeworkValues = [];
      let gameLevels = 0;
      let learningSteps = 0;
      let homeworkTotal = 0;
      let gameTotal = 0;
      let learningTotal = 0;
      activities.forEach((act) => {
          const assignedIds = (act.assignedStudents || []).map((id) => String(id));
          const isAssignedDirect = assignedIds.includes(sid);
          const targets = (act.targetClassrooms || (act.classroom ? [act.classroom] : [])).map(norm);
          const isAssignedByClass = !!act.isAllClass && targets.includes(classTargetKey);
          if (!(isAssignedDirect || isAssignedByClass)) return;
          const status =
              trackingData[`${sid}_${extractId(act._id)}`] ||
              trackingData[`${sid}_TITLE_${norm(act.title)}`] ||
              trackingData[`${studentNameKey}_TITLE_${norm(act.title)}`];
          if (act.type === 'homework') {
              homeworkTotal += 1;
              homeworkValues.push(status?.done ? gradeToNumber(status?.score) : 0);
          } else if (act.type === 'game') {
              gameTotal += 1;
              gameLevels += Math.max(0, Number(status?.levelReached || 0));
          } else if (act.type === 'learning') {
              learningTotal += 1;
              learningSteps += Math.max(0, Number(status?.currentStep || 0));
          }
      });
      const hwAvg = homeworkValues.length > 0
        ? Math.round((homeworkValues.reduce((a, b) => a + b, 0) / homeworkValues.length) * 10) / 10
        : 0;
      return {
        homework: hwAvg,
        game: gameLevels,
        learning: learningSteps,
        totals: {
          homework: homeworkTotal,
          game: gameTotal,
          learning: learningTotal
        }
      };
  };

  const ficheBoardItems = ficheBoardActivity
    ? activities
        .filter((act) => {
            const sameCurrent = String(extractId(act._id)) === String(extractId(ficheBoardActivity._id));
            const sameFamily = String(act.type || '') === 'production';
            return sameCurrent || sameFamily;
        })
        .flatMap((act) => {
            if (String(act.type || '') === 'fiche') {
              return (act.submissions || []).map((source, index) => {
                const sid = extractId(source?.studentId);
                const student = students.find((row) => extractId(row._id) === sid);
                if (!sid || !student) return null;
                const participantIds = [...new Set([
                  sid,
                  ...((source.participantStudentIds || []).map((id) => String(id)))
                ])];
                const participantNames = participantIds
                  .map((id) => students.find((row) => extractId(row._id) === String(id)))
                  .filter(Boolean)
                  .map((row) => `${row.firstName || ''} ${row.lastName || ''}`.trim())
                  .filter(Boolean);
                return {
                  boardItemId: `${extractId(act._id)}::${extractId(source?._id || index)}`,
                  activityId: extractId(act._id),
                  activityType: String(act.type || ''),
                  submissionId: extractId(source?._id || index),
                  activityTitle: act.title || 'Fiche de révision',
                  contentType: 'fiche',
                  ownerStudentId: sid,
                  ownerName: `${student.firstName || ''} ${student.lastName || ''}`.trim(),
                  participantIds,
                  participantNames,
                  lessonSlot: Math.max(1, Math.min(5, Number(source.lessonSlot || 1))),
                  typeLabel: 'Fiche de révision',
                  fiche: source
                };
              });
            }
            if (String(act.type || '') === 'production') {
              return (act.submissions || []).map((source, index) => {
                const sid = extractId(source?.studentId);
                const student = students.find((row) => extractId(row._id) === sid);
                if (!sid || !student) return null;
                const sourceType = String(act.productionType || source?.type || 'fiche');
                if (!['fiche', 'questionnaire', 'qcm'].includes(sourceType)) return null;
                const participantIds = [...new Set([
                  sid,
                  ...((source.participantStudentIds || []).map((id) => String(id)))
                ])];
                const participantNames = participantIds
                  .map((id) => students.find((row) => extractId(row._id) === String(id)))
                  .filter(Boolean)
                  .map((row) => `${row.firstName || ''} ${row.lastName || ''}`.trim())
                  .filter(Boolean);
                const typeLabel = sourceType === 'qcm'
                  ? 'QCM'
                  : (sourceType === 'questionnaire' ? 'Apprentissage' : 'Fiche de révision');
                return {
                  boardItemId: `${extractId(act._id)}::${extractId(source?._id || index)}`,
                  activityId: extractId(act._id),
                  activityType: String(act.type || ''),
                  submissionId: extractId(source?._id || index),
                  activityTitle: act.title || typeLabel,
                  contentType: sourceType,
                  ownerStudentId: sid,
                  ownerName: `${student.firstName || ''} ${student.lastName || ''}`.trim(),
                  participantIds,
                  participantNames,
                  lessonSlot: Math.max(1, Math.min(5, Number(source.lessonSlot || 1))),
                  typeLabel,
                  fiche: source
                };
              });
            }
            return [];
        })
        .filter(Boolean)
    : [];

  const saveFicheBoardMeta = async (activityId, activityType, ownerStudentId, payload) => {
      if (!activityId || !ownerStudentId) return;
      setFicheBoardSaving(true);
      try {
          const basePath = String(activityType || '') === 'production'
              ? '/api/productions'
              : '/api/fiches';
          const res = await fetch(`${basePath}/${encodeURIComponent(String(activityId))}/submissions/${encodeURIComponent(String(ownerStudentId))}/meta`, {
              method: 'PATCH',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(payload)
          });
          if (!res.ok) {
              const data = await res.json().catch(() => ({}));
              throw new Error(data?.error || 'Enregistrement impossible');
          }
          await loadMatrix();
      } catch (e) {
          alert(e.message || 'Enregistrement impossible');
      } finally {
          setFicheBoardSaving(false);
      }
  };

  const handleFicheBoardDrop = async (event, lessonSlot) => {
      event.preventDefault();
      const raw = event.dataTransfer.getData('text/plain');
      if (!raw) return;
      const [activityId, submissionId] = String(raw).split('::');
      const item = ficheBoardItems.find((row) => row.activityId === activityId && row.submissionId === submissionId);
      if (!item || item.lessonSlot === lessonSlot) return;
      await saveFicheBoardMeta(item.activityId, item.activityType, item.ownerStudentId, {
          lessonSlot,
          participantStudentIds: item.participantIds.filter((id) => id !== item.ownerStudentId),
          submissionId: item.submissionId
      });
  };

  const openFicheBoardEditor = (item) => {
      if (!item) return;
      setFicheBoardEditing({
          ...item,
          participantStudentIds: item.participantIds.filter((id) => id !== item.ownerStudentId)
      });
  };

  const handleSaveFicheBoardEditor = async () => {
      if (!ficheBoardEditing?.ownerStudentId) return;
      await saveFicheBoardMeta(ficheBoardEditing.activityId, ficheBoardEditing.activityType, ficheBoardEditing.ownerStudentId, {
          lessonSlot: ficheBoardEditing.lessonSlot,
          participantStudentIds: ficheBoardEditing.participantStudentIds,
          submissionId: ficheBoardEditing.submissionId
      });
      setFicheBoardEditing(null);
  };

  return (
    <>
        {/* MODALE SUIVI ÉLÈVE */}
        {viewingStudent && (
            <div className="correction-overlay" onClick={() => setViewingStudent(null)}>
                <div className="correction-card !max-w-2xl !h-[80vh]" onClick={e => e.stopPropagation()}>
                    <div className="corr-header bg-slate-900">
                        <div>
                            <h2 className="text-xl font-black uppercase text-white">{viewingStudent.firstName} {viewingStudent.lastName}</h2>
                            <p className="text-xs text-slate-400 font-bold">SUIVI INDIVIDUEL</p>
                        </div>
                        <button onClick={() => setViewingStudent(null)} className="text-white text-2xl font-black">✕</button>
                    </div>
                    <div className="corr-body flex-col bg-slate-50 p-6 overflow-y-auto gap-4 custom-scrollbar">
                        <button type="button" onClick={() => openGptFeedback(viewingStudent, null)} className="mb-4 w-full rounded-xl border border-indigo-200 bg-indigo-50 p-3 text-sm font-black text-indigo-700 hover:bg-indigo-100">
                            🤖 Voir les corrections reçues du GPT
                        </button>
                        {viewingStudent.isDil === true && (
                            <div className="mb-4 rounded-2xl border border-violet-200 bg-violet-50 p-4">
                                <h4 className="text-xs font-black text-violet-700 uppercase mb-2">🌍 DIL · Vocabulaire espagnol</h4>
                                {dilVocabulary.length === 0 ? <p className="text-sm font-bold text-slate-400">Aucun mot enregistré pour le moment.</p> : (
                                    <div className="flex flex-wrap gap-2">
                                        {dilVocabulary.map((word) => (
                                            <span key={word._id} className={`rounded-lg px-2 py-1 text-xs font-black ${word.mastered ? 'bg-emerald-100 text-emerald-700' : 'bg-white text-slate-500 border border-violet-100'}`}>
                                                {word.spanish} → {word.mastered ? word.french : 'à apprendre'}
                                            </span>
                                        ))}
                                    </div>
                                )}
                            </div>
                        )}
                        {/* NOTES MANUELLES DE SCAN */}
                        {Array.isArray(viewingStudent.manualScanGrades) && viewingStudent.manualScanGrades.length > 0 && (
                            <div className="mb-4">
                                <h4 className="text-xs font-black text-amber-600 uppercase mb-2">✋ Notes manuelles · Scan</h4>
                                {[...viewingStudent.manualScanGrades]
                                    .sort((a, b) => new Date(b.assignmentDate || b.gradedAt || 0) - new Date(a.assignmentDate || a.gradedAt || 0))
                                    .map((grade, index) => (
                                        <div key={`${grade.sessionId || index}`} className="bg-amber-50 border border-amber-200 p-3 rounded-xl flex justify-between items-center gap-3 mb-2">
                                            <div className="min-w-0">
                                                <div className="font-black text-slate-800 break-words">{grade.title || 'Devoir Scan'}</div>
                                                <div className="text-[10px] text-slate-500 font-bold">
                                                    {new Date(grade.assignmentDate || grade.gradedAt).toLocaleDateString('fr-FR')}
                                                </div>
                                            </div>
                                            <div className="shrink-0 rounded-xl bg-amber-500 px-3 py-2 text-white font-black">{grade.value}/5</div>
                                        </div>
                                    ))}
                            </div>
                        )}
                        
                        {/* PUNITIONS */}
                        {workloadItems.filter(w => w.isPunishment).length > 0 && (
                            <div className="mb-4">
                                <h4 className="text-xs font-black text-red-500 uppercase mb-2">⚖️ PUNITIONS EN COURS</h4>
                                {workloadItems.filter(w => w.isPunishment).map(w => (
                                    <div key={w._id} className="bg-red-50 border border-red-200 p-4 rounded-xl flex justify-between items-center mb-2">
                                        <div>
                                            <div className="font-bold text-red-700">{w.title}</div>
                                            <div className="text-[10px] text-red-400 font-bold">{w.isDone ? "RENDUE (EN ATTENTE VALIDATION)" : "NON FAITE"}</div>
                                        </div>
                                        {!w.isDone && (
                                            <button onClick={() => handleRemovePunishment(w._id, viewingStudent._id)} className="bg-white text-red-500 px-3 py-1 rounded border border-red-200 text-xs font-black hover:bg-red-500 hover:text-white transition-colors">
                                                🗑️ ANNULER
                                            </button>
                                        )}
                                    </div>
                                ))}
                            </div>
                        )}

                        {/* DEVOIRS */}
                        <h4 className="text-xs font-black text-slate-400 uppercase mb-2">📝 RÉCUPÉRATIONS DE CONTRÔLES</h4>
                        {controlRecoveries.map((rec) => (
                            <button key={rec._id} type="button" onClick={() => handleOpenRecoveryWork(viewingStudent, rec)} className="w-full text-left bg-amber-50 border border-amber-200 p-4 rounded-xl mb-3 hover:bg-amber-100 transition-colors">
                                <div className="flex items-start justify-between gap-4">
                                    <div>
                                        <div className="font-bold text-slate-700">{rec.title || 'RÉCUPÉRER CONTRÔLE'}</div>
                                        <div className="text-[10px] font-black text-amber-700 uppercase">{rec.subject || 'GÉNÉRAL'} • PHASE {Number(rec.phase || 1)}</div>
                                    </div>
                                    <button
                                        onClick={(e) => { e.stopPropagation(); handleValidateRecovery(rec._id); }}
                                        disabled={rec.teacherValidated === true}
                                        type="button"
                                        className="bg-white text-amber-700 px-3 py-2 rounded-xl border border-amber-300 text-xs font-black disabled:opacity-40"
                                    >
                                        {rec.teacherValidated ? 'VALIDÉ' : 'VALIDER'}
                                    </button>
                                </div>

                                <div className="mt-3 space-y-3 text-[12px] text-slate-700">
                                    <div>
                                        <div className="font-black uppercase text-[10px] text-slate-400 mb-1">Phase 1</div>
                                        <div className="font-semibold">Modalité: {rec.submissionMode === 'photo' ? 'Photo' : rec.submissionMode === 'keyboard' ? 'Clavier' : 'Prochain cours'}</div>
                                        {rec.uploadedPhotoUrl && (
                                            <img src={resolveBackendAssetUrl(rec.uploadedPhotoUrl)} alt="Contrôle refait" className="mt-2 max-h-56 rounded-xl border border-amber-200 bg-white" />
                                        )}
                                        {rec.typedRedoText && (
                                            <div className="mt-2 whitespace-pre-wrap rounded-xl border border-slate-200 bg-white p-3">{rec.typedRedoText}</div>
                                        )}
                                        {rec.nextCourseNote && (
                                            <div className="mt-2 whitespace-pre-wrap rounded-xl border border-slate-200 bg-white p-3">{rec.nextCourseNote}</div>
                                        )}
                                    </div>

                                    <div>
                                        <div className="font-black uppercase text-[10px] text-slate-400 mb-1">Phase 2</div>
                                        <div className="whitespace-pre-wrap rounded-xl border border-slate-200 bg-white p-3">{rec.errorsExplanation || 'Aucune explication.'}</div>
                                    </div>

                                    <div>
                                        <div className="font-black uppercase text-[10px] text-slate-400 mb-1">Phases 3 et 4</div>
                                        <div className="space-y-2">
                                            {(Array.isArray(rec.selfQuestions) ? rec.selfQuestions : []).map((row, idx) => (
                                                <div key={`${rec._id}_${idx}`} className="rounded-xl border border-slate-200 bg-white p-3">
                                                    <div className="font-black text-slate-700">Q{idx + 1}. {row.question || 'Question non renseignée'}</div>
                                                    <div className="mt-1"><span className="font-black text-slate-500">Réponse attendue:</span> {row.expectedAnswer || '—'}</div>
                                                    <div className="mt-1"><span className="font-black text-slate-500">Mots-clés:</span> {(row.expectedKeywords || []).join(', ') || '—'}</div>
                                                    <div className="mt-1"><span className="font-black text-slate-500">Réponse élève:</span> {row.studentAnswer || '—'}</div>
                                                    <div className="mt-2 inline-flex px-2 py-1 rounded-full border text-[10px] font-black bg-emerald-50 text-emerald-700 border-emerald-200">
                                                        {String(row.studentAnswer || '').trim() ? '☑ PHASE 4 RÉPONDUE' : '☐ PHASE 4 MANQUANTE'}
                                                    </div>
                                                </div>
                                            ))}
                                            {(!Array.isArray(rec.selfQuestions) || rec.selfQuestions.length === 0) && (
                                                <div className="rounded-xl border border-slate-200 bg-white p-3 text-slate-400 italic">Aucune question créée.</div>
                                            )}
                                        </div>
                                    </div>
                                </div>
                            </button>
                        ))}
                        {controlRecoveries.length === 0 && (
                            <div className="text-[12px] text-slate-400 italic mb-4">Aucune récupération de contrôle.</div>
                        )}

                        {/* CONTRÔLES ÉVALUATION */}
                        <h4 className="text-xs font-black text-slate-400 uppercase mb-2">📝 CONTRÔLES</h4>
                        {(() => {
                            const sid = extractId(viewingStudent._id);
                            const sNameKey = norm(`${viewingStudent.firstName || ''} ${viewingStudent.lastName || ''}`);
                            const studentControls = assessmentControls.flatMap((ctrl) => {
                                const studentCopies = (ctrl.submissions || []).filter((copy) =>
                                    (copy.studentId && String(copy.studentId) === sid) ||
                                    (copy.studentName && norm(copy.studentName) === sNameKey)
                                );
                                return studentCopies.map((copy) => ({ ctrl, copy }));
                            });

                            if (studentControls.length === 0) {
                                return <div className="text-[12px] text-slate-400 italic mb-4">Aucun contrôle rendu.</div>;
                            }

                            return (
                                <div className="space-y-2 mb-4">
                                    {studentControls.map(({ ctrl, copy }) => {
                                        const contested = isCopyContested(copy);
                                        return (
                                            <div
                                                key={`${ctrl._id}_${copy.id}`}
                                                className={`p-3.5 rounded-xl border flex justify-between items-center transition-colors ${
                                                    contested ? 'bg-amber-50 border-amber-300' : 'bg-white border-slate-200'
                                                }`}
                                            >
                                                <div>
                                                    <div className="font-bold text-slate-800 flex items-center gap-2">
                                                        <span>{ctrl.title}</span>
                                                        {contested && (
                                                            <span className="rounded-md bg-amber-500 px-2 py-0.5 text-[9px] font-black text-white uppercase">
                                                                ⚠️ Contesté
                                                            </span>
                                                        )}
                                                    </div>
                                                    <div className="text-[10px] font-black text-slate-400 uppercase mt-0.5">
                                                        Remis le {new Date(copy.submittedAt || Date.now()).toLocaleDateString('fr-FR')}
                                                    </div>
                                                </div>
                                                <div className="flex items-center gap-2">
                                                    <span className={`text-xs font-black px-2.5 py-1 rounded-lg ${contested ? 'bg-amber-200 text-amber-900' : 'bg-slate-100 text-slate-700'}`}>
                                                        {copy.score} / {copy.total}
                                                    </span>
                                                    <button
                                                        type="button"
                                                        onClick={() => handleOpenControlCopy(ctrl, copy, viewingStudent)}
                                                        className="bg-violet-50 text-violet-700 border border-violet-200 px-3 py-1.5 rounded-lg text-xs font-black hover:bg-violet-100"
                                                    >
                                                        ✏️ Modifier la note
                                                    </button>
                                                </div>
                                            </div>
                                        );
                                    })}
                                </div>
                            );
                        })()}

                        {/* DEVOIRS */}
                        <h4 className="text-xs font-black text-slate-400 uppercase mb-2">📚 DEVOIRS</h4>
                        {workloadItems.filter(w => w.type === 'homework' && !w.isPunishment).map(w => (
                            <div key={w._id} className={`p-4 rounded-xl border flex justify-between items-center mb-2 ${w.isDone ? 'bg-green-50 border-green-200' : 'bg-white border-slate-200'}`}>
                                <div>
                                    <div className="font-bold text-slate-700">{w.title}</div>
                                    <div className="text-[9px] font-black text-slate-400 uppercase">{w.chapterLabel || chapterNameById[extractId(w.chapterId)] || ''}</div>
                                    <div className={`text-[10px] font-black uppercase ${w.isDone ? 'text-green-600' : 'text-red-400'}`}>
                                        {w.isDone ? `✅ FAIT (${w.score})` : '⭕ À FAIRE'}
                                    </div>
                                    {w.isDone && (
                                        <div className={`inline-flex mt-2 px-2 py-1 rounded-full border text-[9px] font-black ${antiCheatTone(w.antiCheat).chip}`}>
                                            {antiCheatTone(w.antiCheat).label}
                                        </div>
                                    )}
                                    {w.isDone && w.subId && (
                                        <div className="mt-2 flex flex-wrap gap-2">
                                            <button
                                                type="button"
                                                disabled={Boolean(homeworkCorrectionLoading)}
                                                onClick={() => void handleRunHomeworkCorrection(w, 'gemini')}
                                                className="rounded-lg border border-indigo-200 bg-indigo-50 px-2.5 py-1.5 text-[10px] font-black text-indigo-700 hover:bg-indigo-100 disabled:opacity-50"
                                            >
                                                {homeworkCorrectionLoading === 'gemini' ? 'Gemini…' : '✨ Correction Gemini'}
                                            </button>
                                            <button
                                                type="button"
                                                disabled={Boolean(homeworkCorrectionLoading)}
                                                onClick={() => void handleRunHomeworkCorrection(w, 'didakbot')}
                                                className="rounded-lg border border-cyan-200 bg-cyan-50 px-2.5 py-1.5 text-[10px] font-black text-cyan-800 hover:bg-cyan-100 disabled:opacity-50"
                                            >
                                                {homeworkCorrectionLoading === 'didakbot' ? 'Didak’bot…' : '🤖 Correction Didak’bot'}
                                            </button>
                                        </div>
                                    )}
                                    {w.draftDoc?.docUrl && (
                                        <div className="mt-2">
                                            <a
                                                href={w.draftDoc.docUrl}
                                                target="_blank"
                                                rel="noreferrer"
                                                className="inline-flex items-center gap-1 px-2 py-1 rounded border border-indigo-200 bg-indigo-50 text-indigo-700 text-[10px] font-black"
                                            >
                                                📄 BROUILLON DOC
                                            </a>
                                        </div>
                                    )}
                                </div>
                            </div>
                        ))}

                        {/* JEUX */}
                        <h4 className="text-xs font-black text-slate-400 uppercase mb-2 mt-4">🎮 JEUX</h4>
                        {workloadItems.filter(w => w.type === 'game').map(w => (
                            <div key={w._id} className={`p-4 rounded-xl border flex justify-between items-center mb-2 ${w.isDone ? 'bg-purple-50 border-purple-200' : 'bg-white border-slate-200'}`}>
                                <div>
                                    <div className="font-bold text-slate-700">{w.title}</div>
                                    <div className="text-[9px] font-black text-slate-400 uppercase">{w.chapterLabel || chapterNameById[extractId(w.chapterId)] || ''}</div>
                                    <div className={`text-[10px] font-black uppercase ${w.isDone ? 'text-purple-600' : 'text-red-400'}`}>
                                        {w.isDone ? `✅ JOUÉ (${w.score})` : '⭕ PAS ENCORE JOUÉ'}
                                    </div>
                                </div>
                            </div>
                        ))}

                        <h4 className="text-xs font-black text-slate-400 uppercase mb-2 mt-4">🗣️ EXPOSÉS</h4>
                        {workloadItems.filter(w => w.type === 'expose').map(w => (
                            <button key={w._id} type="button" onClick={() => w.isDone && w.presentation && openWorkViewer({ kind: 'expose', title: w.title || 'Exposé', studentName: `${viewingStudent?.firstName || ''} ${viewingStudent?.lastName || ''}`.trim(), chapterLabel: w.chapterLabel || chapterNameById[extractId(w.chapterId)] || '', expose: w.presentation })} className={`w-full text-left p-4 rounded-xl border mb-2 transition-colors ${w.isDone ? 'bg-rose-50 border-rose-200 hover:bg-rose-100' : 'bg-white border-slate-200'}`}>
                                <div className="font-bold text-slate-700">{w.title}</div>
                                <div className="text-[9px] font-black text-slate-400 uppercase mb-2">{w.chapterLabel || chapterNameById[extractId(w.chapterId)] || ''}</div>
                                <div className={`text-[10px] font-black uppercase mb-2 ${w.isDone ? 'text-rose-600' : 'text-red-400'}`}>
                                    {w.isDone ? '✅ PRÉSENTATION ENREGISTRÉE' : '⭕ AUCUNE PRÉSENTATION'}
                                </div>
                                {w.presentation && (
                                    <div className="space-y-2">
                                        <div className="text-[11px] font-semibold text-slate-700">
                                            Slides: {w.presentation.slidesText || 'non renseigné'}
                                        </div>
                                        {w.presentation.canvasUrl && (
                                            <iframe
                                                src={w.presentation.canvasUrl}
                                                title={`canvas-${w._id}`}
                                                className="w-full h-[260px] rounded-xl border border-slate-200 bg-white"
                                            />
                                        )}
                                        {w.presentation.recordingUrl && (
                                            <audio controls className="w-full">
                                                <source src={w.presentation.recordingUrl} />
                                                Votre navigateur ne supporte pas l'audio.
                                            </audio>
                                        )}
                                    </div>
                                )}
                            </button>
                        ))}

                        <h4 className="text-xs font-black text-slate-400 uppercase mb-2 mt-4">🏗️ PRODUCTIONS</h4>
                        {workloadItems.filter(w => w.type === 'production').map(w => (
                            <button key={w._id} type="button" onClick={() => w.isDone && w.production && openWorkViewer({ kind: 'production', title: w.production.title || w.title || 'Production', studentName: `${viewingStudent?.firstName || ''} ${viewingStudent?.lastName || ''}`.trim(), chapterLabel: w.chapterLabel || chapterNameById[extractId(w.chapterId)] || '', production: w.production })} className={`w-full text-left p-4 rounded-xl border mb-2 transition-colors ${w.isDone ? 'bg-cyan-50 border-cyan-200 hover:bg-cyan-100' : 'bg-white border-slate-200'}`}>
                                <div className="font-bold text-slate-700">{w.title}</div>
                                <div className="text-[9px] font-black text-slate-400 uppercase mb-2">{w.chapterLabel || chapterNameById[extractId(w.chapterId)] || ''}</div>
                                <div className={`text-[10px] font-black uppercase mb-2 ${w.isDone ? 'text-cyan-700' : 'text-red-400'}`}>
                                    {w.isDone ? `✅ TERMINÉ (${w.score || 'OK'})` : '⭕ AUCUNE PRODUCTION'}
                                </div>
                                {w.production && (
                                    <div className="space-y-3">
                                        <div className="text-[10px] font-black uppercase text-slate-500">
                                            {String(w.production.type || 'fiche').toUpperCase()}
                                            {w.production.teacherValidated === true ? ' • VALIDÉ' : ''}
                                        </div>
                                        {w.production.type === 'fiche' && (
                                            <div className="rounded-xl border border-slate-200 bg-white p-3">
                                                {w.production.contentHtml
                                                    ? <div className="prose prose-sm max-w-none" dangerouslySetInnerHTML={{ __html: w.production.contentHtml }} />
                                                    : <div className="text-slate-400 italic">Fiche vide.</div>}
                                            </div>
                                        )}
                                        {w.production.type !== 'fiche' && (
                                            <div className="space-y-2">
                                                {(w.production.answers || []).map((row, idx) => (
                                                    <div key={`${w._id}_${idx}`} className="rounded-xl border border-slate-200 bg-white p-3">
                                                        {row.levelTitle && <div className="text-[10px] font-black uppercase text-cyan-700 mb-1">{row.levelTitle}</div>}
                                                        <div className="font-black text-slate-700">{row.prompt || 'Question non renseignée'}</div>
                                                        {w.production.type === 'questionnaire' && (
                                                            <>
                                                                <div className="mt-2"><span className="font-black text-slate-500">Réponse:</span> {row.answer || '—'}</div>
                                                                <div className="mt-1"><span className="font-black text-slate-500">Mots-clés:</span> {(row.expectedKeywords || []).join(' ') || '—'}</div>
                                                            </>
                                                        )}
                                                        {w.production.type === 'qcm' && (
                                                            <>
                                                                <div className="mt-2 grid gap-1">
                                                                    {(row.options || []).map((option, optIdx) => (
                                                                        <div key={optIdx} className={`rounded-lg border px-2 py-1 text-[12px] ${Number(row.correctIndex) === optIdx ? 'border-emerald-200 bg-emerald-50 text-emerald-700 font-black' : 'border-slate-200 bg-slate-50 text-slate-600'}`}>
                                                                            {option || '—'}
                                                                        </div>
                                                                    ))}
                                                                </div>
                                                            </>
                                                        )}
                                                    </div>
                                                ))}
                                                {(!Array.isArray(w.production.answers) || w.production.answers.length === 0) && (
                                                    <div className="rounded-xl border border-slate-200 bg-white p-3 text-slate-400 italic">Aucune donnée enregistrée.</div>
                                                )}
                                            </div>
                                        )}
                                    </div>
                                )}
                            </button>
                        ))}

                        {workloadItems.length === 0 && <div className="text-center p-10 text-slate-300 font-bold italic">Aucune activité assignée.</div>}
                    </div>
                </div>
            </div>
        )}

        {viewingWork && (
            <div className="correction-overlay" onClick={() => setViewingWork(null)}>
                <div className="correction-card !max-w-4xl !h-[82vh]" onClick={(e) => e.stopPropagation()}>
                    <div className="corr-header bg-slate-900">
                        <div>
                            <h2 className="text-xl font-black uppercase text-white">{viewingWork.title}</h2>
                            <p className="text-xs text-slate-400 font-bold">
                                {viewingWork.studentName || 'Élève'}
                                {viewingWork.chapterLabel ? ` • ${viewingWork.chapterLabel}` : ''}
                            </p>
                        </div>
                        <button onClick={() => setViewingWork(null)} className="text-white text-2xl font-black">✕</button>
                    </div>
                    <div className="corr-body flex-col bg-slate-50 p-6 overflow-y-auto gap-4 custom-scrollbar">
                        {viewingWork.kind === 'expose' && (
                            <div className="space-y-4">
                                <div className="text-[11px] font-black uppercase text-rose-600">Présentation enregistrée</div>
                                <div className="rounded-xl border border-slate-200 bg-white p-4 text-sm text-slate-700">
                                    <div><span className="font-black text-slate-500">Slides:</span> {viewingWork.expose?.slidesText || 'non renseigné'}</div>
                                </div>
                                {viewingWork.expose?.canvasUrl && <iframe src={viewingWork.expose.canvasUrl} title={`expose-${viewingWork.title}`} className="w-full min-h-[360px] rounded-xl border border-slate-200 bg-white" />}
                                {viewingWork.expose?.recordingUrl && <audio controls className="w-full"><source src={viewingWork.expose.recordingUrl} /></audio>}
                            </div>
                        )}
                        {viewingWork.kind === 'production' && (
                            <div className="space-y-4">
                                <div className="text-[11px] font-black uppercase text-emerald-600">{String(viewingWork.production?.type || 'fiche').toUpperCase()}</div>
                                {viewingWork.production?.type === 'fiche' ? (
                                    <div className="rounded-2xl border border-slate-200 bg-white p-5">
                                        {viewingWork.production?.contentHtml ? <div className="prose prose-sm max-w-none" dangerouslySetInnerHTML={{ __html: viewingWork.production.contentHtml }} /> : <div className="text-slate-400 italic">Aucune donnée enregistrée.</div>}
                                    </div>
                                ) : (
                                    <div className="space-y-3">
                                        {(viewingWork.production?.answers || []).map((row, idx) => (
                                            <div key={idx} className="rounded-2xl border border-slate-200 bg-white p-4">
                                                <div className="text-[10px] font-black uppercase text-slate-400">{(row.levelTitle || '').trim() || `Niveau/Leçon ${idx + 1}`}</div>
                                                <div className="mt-1 font-black text-slate-800">{row.prompt || 'Question non renseignée'}</div>
                                                {viewingWork.production?.type === 'questionnaire' && <>
                                                    <div className="mt-2"><span className="font-black text-slate-500">Réponse:</span> {row.answer || '—'}</div>
                                                    <div className="mt-1"><span className="font-black text-slate-500">Mots-clés:</span> {(row.expectedKeywords || []).join(' ') || '—'}</div>
                                                </>}
                                                {viewingWork.production?.type === 'qcm' && <div className="mt-2 grid gap-1">
                                                    {(row.options || []).map((option, optIdx) => (
                                                        <div key={optIdx} className={`rounded-lg border px-2 py-1 text-[12px] ${Number(row.correctIndex) === optIdx ? 'border-emerald-200 bg-emerald-50 text-emerald-700 font-black' : 'border-slate-200 bg-slate-50 text-slate-600'}`}>{option || '—'}</div>
                                                    ))}
                                                </div>}
                                            </div>
                                        ))}
                                    </div>
                                )}
                            </div>
                        )}
                        {viewingWork.kind === 'fiche' && (
                            <div className="space-y-4">
                                <div className="text-[11px] font-black uppercase text-sky-600">Fiche de révision</div>
                                <div className="rounded-2xl border border-slate-200 bg-white p-5">
                                    {viewingWork.fiche?.contentHtml ? (
                                        <div className="prose prose-sm max-w-none" dangerouslySetInnerHTML={{ __html: viewingWork.fiche.contentHtml }} />
                                    ) : (
                                        <div className="text-slate-400 italic">Aucune donnée enregistrée.</div>
                                    )}
                                </div>
                            </div>
                        )}
                        {viewingWork.kind === 'control-recovery' && (
                            <div className="space-y-4">
                                <div className="rounded-xl border border-amber-200 bg-amber-50 p-4">
                                    <div className="text-[10px] font-black uppercase text-amber-700">{viewingWork.recovery?.subject || 'GÉNÉRAL'} • PHASE {Number(viewingWork.recovery?.phase || 1)}</div>
                                    <div className="mt-2 text-sm text-slate-700">
                                        <div><span className="font-black text-slate-500">Mode:</span> {viewingWork.recovery?.submissionMode || 'keyboard'}</div>
                                        <div className="mt-1"><span className="font-black text-slate-500">Erreurs expliquées:</span> {viewingWork.recovery?.errorsExplanation || '—'}</div>
                                        <div className="mt-1"><span className="font-black text-slate-500">Texte retapé:</span> {viewingWork.recovery?.typedRedoText || '—'}</div>
                                        <div className="mt-1"><span className="font-black text-slate-500">Note prochain cours:</span> {viewingWork.recovery?.nextCourseNote || '—'}</div>
                                    </div>
                                </div>
                                {Array.isArray(viewingWork.recovery?.phase2Mistakes) && viewingWork.recovery.phase2Mistakes.length > 0 && viewingWork.recovery.phase2Mistakes.map((mistake, idx) => (
                                    <div key={idx} className="rounded-xl border border-slate-200 bg-white p-4 text-sm text-slate-700">
                                        <div><span className="font-black text-slate-500">Question:</span> {mistake.questionNumber || '—'}</div>
                                        <div className="mt-1"><span className="font-black text-slate-500">Erreur:</span> {mistake.whatWasWrong || '—'}</div>
                                        <div className="mt-1"><span className="font-black text-slate-500">Correction:</span> {mistake.correctionMade || '—'}</div>
                                    </div>
                                ))}
                                {Array.isArray(viewingWork.recovery?.selfQuestions) && viewingWork.recovery.selfQuestions.length > 0 && viewingWork.recovery.selfQuestions.map((q, idx) => (
                                    <div key={idx} className="rounded-xl border border-slate-200 bg-white p-4 text-sm text-slate-700">
                                        <div className="font-black text-slate-800">{q.question || '—'}</div>
                                        <div className="mt-1"><span className="font-black text-slate-500">Réponse attendue:</span> {q.expectedAnswer || '—'}</div>
                                        <div className="mt-1"><span className="font-black text-slate-500">Mots-clés:</span> {(q.expectedKeywords || []).join(' ') || '—'}</div>
                                        <div className="mt-1"><span className="font-black text-slate-500">Réponse élève:</span> {q.studentAnswer || '—'}</div>
                                    </div>
                                ))}
                                {Array.isArray(viewingWork.recovery?.uploadedPhotoUrls) && viewingWork.recovery.uploadedPhotoUrls.length > 0 && (
                                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                                        {viewingWork.recovery.uploadedPhotoUrls.map((url, idx) => (
                                            <img key={idx} src={resolveBackendAssetUrl(url)} alt={`copie-${idx + 1}`} className="w-full rounded-xl border border-slate-200 bg-white" />
                                        ))}
                                    </div>
                                )}
                            </div>
                        )}
                    </div>
                </div>
            </div>
        )}

        {ficheBoardActivity && (
            <div className="correction-overlay" onClick={() => !ficheBoardSaving && setFicheBoardActivity(null)}>
                <div className="students-board-card" onClick={(e) => e.stopPropagation()}>
                    <div className="students-board-header">
                        <div>
                            <h2 className="students-board-title">{ficheBoardActivity.title || 'Fiche de révision'}</h2>
                            <p className="students-board-subtitle">Organise les travaux par leçon et ouvre chaque rendu pour voir le contenu.</p>
                        </div>
                        <button onClick={() => setFicheBoardActivity(null)} className="text-slate-500 text-2xl font-black" disabled={ficheBoardSaving}>✕</button>
                    </div>
                    <div className="students-board-grid">
                        {[1, 2, 3, 4, 5].map((lessonSlot) => (
                            <div
                                key={lessonSlot}
                                className="students-board-column"
                                onDragOver={(e) => e.preventDefault()}
                                onDrop={(e) => handleFicheBoardDrop(e, lessonSlot)}
                            >
                                <div className="students-board-column-head">Leçon {lessonSlot}</div>
                                <div className="students-board-column-body">
                                    {ficheBoardItems.filter((item) => item.lessonSlot === lessonSlot).map((item) => (
                                        <button
                                            key={item.boardItemId}
                                            type="button"
                                            className="students-board-work"
                                            draggable
                                            onDragStart={(e) => e.dataTransfer.setData('text/plain', `${item.activityId}::${item.submissionId}`)}
                                            onClick={() => openFicheBoardEditor(item)}
                                        >
                                            <div className="students-board-work-name">{item.ownerName}</div>
                                            <div className="students-board-work-type">{item.typeLabel}</div>
                                            <div className="students-board-work-type">{item.activityTitle}</div>
                                            <div className="students-board-work-group">{item.participantNames.join(', ')}</div>
                                        </button>
                                    ))}
                                    {ficheBoardItems.filter((item) => item.lessonSlot === lessonSlot).length === 0 && (
                                        <div className="students-board-empty">Aucun travail dans cette leçon.</div>
                                    )}
                                </div>
                            </div>
                        ))}
                    </div>
                </div>
            </div>
        )}

        {ficheBoardEditing && (
            <div className="correction-overlay" onClick={() => !ficheBoardSaving && setFicheBoardEditing(null)}>
                <div className="students-board-editor" onClick={(e) => e.stopPropagation()}>
                    <div className="students-board-header">
                        <div>
                            <h2 className="students-board-title">{ficheBoardEditing.ownerName}</h2>
                            <p className="students-board-subtitle">{ficheBoardActivity?.title || 'Fiche de révision'} • Leçon {ficheBoardEditing.lessonSlot}</p>
                        </div>
                        <button onClick={() => setFicheBoardEditing(null)} className="text-slate-500 text-2xl font-black" disabled={ficheBoardSaving}>✕</button>
                    </div>
                    <div className="students-board-editor-body">
                        <div className="students-board-editor-preview">
                            {ficheBoardEditing.contentType === 'fiche' && ficheBoardEditing.fiche?.contentHtml ? (
                                <div className="prose prose-sm max-w-none" dangerouslySetInnerHTML={{ __html: ficheBoardEditing.fiche.contentHtml }} />
                            ) : ficheBoardEditing.contentType === 'fiche' && String(ficheBoardEditing.fiche?.plainText || '').trim() ? (
                                <div className="whitespace-pre-wrap text-sm text-slate-700">{String(ficheBoardEditing.fiche?.plainText || '')}</div>
                            ) : ficheBoardEditing.contentType === 'fiche' ? (
                                <div className="text-slate-400 italic">Fiche vide.</div>
                            ) : ficheBoardEditing.contentType === 'questionnaire' ? (
                                Array.isArray(ficheBoardEditing.fiche?.answers) && ficheBoardEditing.fiche.answers.length > 0 ? (
                                    <div className="space-y-3">
                                        {ficheBoardEditing.fiche.answers.map((row, idx) => (
                                            <div key={idx} className="rounded-2xl border border-slate-200 bg-white p-4">
                                                <div className="text-[10px] font-black uppercase text-slate-400">{(row.levelTitle || '').trim() || `Niveau/Leçon ${idx + 1}`}</div>
                                                <div className="mt-1 font-black text-slate-800">{row.prompt || 'Question non renseignée'}</div>
                                                <div className="mt-2"><span className="font-black text-slate-500">Réponse:</span> {row.answer || '—'}</div>
                                                <div className="mt-1"><span className="font-black text-slate-500">Mots-clés:</span> {(row.expectedKeywords || []).join(' ') || '—'}</div>
                                            </div>
                                        ))}
                                    </div>
                                ) : String(ficheBoardEditing.fiche?.plainText || '').trim() ? (
                                    <div className="whitespace-pre-wrap text-sm text-slate-700">{String(ficheBoardEditing.fiche?.plainText || '')}</div>
                                ) : (
                                    <div className="text-slate-400 italic">Aucune réponse enregistrée.</div>
                                )
                            ) : ficheBoardEditing.contentType === 'qcm' ? (
                                Array.isArray(ficheBoardEditing.fiche?.answers) && ficheBoardEditing.fiche.answers.length > 0 ? (
                                    <div className="space-y-3">
                                        {ficheBoardEditing.fiche.answers.map((row, idx) => (
                                            <div key={idx} className="rounded-2xl border border-slate-200 bg-white p-4">
                                                <div className="text-[10px] font-black uppercase text-slate-400">{(row.levelTitle || '').trim() || `Niveau/Leçon ${idx + 1}`}</div>
                                                <div className="mt-1 font-black text-slate-800">{row.prompt || 'Question non renseignée'}</div>
                                                <div className="mt-2 grid gap-1">
                                                    {(row.options || []).map((option, optIdx) => (
                                                        <div key={optIdx} className={`rounded-lg border px-2 py-1 text-[12px] ${Number(row.correctIndex) === optIdx ? 'border-emerald-200 bg-emerald-50 text-emerald-700 font-black' : 'border-slate-200 bg-slate-50 text-slate-600'}`}>
                                                            {option || '—'}
                                                        </div>
                                                    ))}
                                                </div>
                                                <div className="mt-2"><span className="font-black text-slate-500">Choix élève:</span> {Number.isInteger(row.selectedIndex) && row.selectedIndex >= 0 ? ((row.options || [])[row.selectedIndex] || `Option ${row.selectedIndex + 1}`) : '—'}</div>
                                            </div>
                                        ))}
                                    </div>
                                ) : String(ficheBoardEditing.fiche?.plainText || '').trim() ? (
                                    <div className="whitespace-pre-wrap text-sm text-slate-700">{String(ficheBoardEditing.fiche?.plainText || '')}</div>
                                ) : (
                                    <div className="text-slate-400 italic">Aucune réponse enregistrée.</div>
                                )
                            ) : (
                                <div className="text-slate-400 italic">Aucun aperçu disponible.</div>
                            )}
                        </div>
                        <div className="students-board-editor-side">
                            <label className="corr-label">Leçon</label>
                            <select
                                className="students-board-select"
                                value={ficheBoardEditing.lessonSlot}
                                onChange={(e) => setFicheBoardEditing((prev) => ({ ...prev, lessonSlot: Number(e.target.value) || 1 }))}
                            >
                                {[1, 2, 3, 4, 5].map((slot) => <option key={slot} value={slot}>Leçon {slot}</option>)}
                            </select>
                            <label className="corr-label">Participants</label>
                            <div className="students-board-participants">
                                {students.map((student) => {
                                    const sid = extractId(student._id);
                                    const checked = sid === ficheBoardEditing.ownerStudentId || ficheBoardEditing.participantStudentIds.includes(sid);
                                    return (
                                        <label key={sid} className={`students-board-participant ${checked ? 'is-selected' : ''}`}>
                                            <input
                                                type="checkbox"
                                                checked={checked}
                                                disabled={sid === ficheBoardEditing.ownerStudentId}
                                                onChange={(e) => {
                                                    const nextIds = e.target.checked
                                                        ? [...ficheBoardEditing.participantStudentIds, sid]
                                                        : ficheBoardEditing.participantStudentIds.filter((id) => id !== sid);
                                                    setFicheBoardEditing((prev) => ({ ...prev, participantStudentIds: [...new Set(nextIds)] }));
                                                }}
                                            />
                                            <span>{student.firstName} {student.lastName}</span>
                                        </label>
                                    );
                                })}
                            </div>
                        </div>
                    </div>
                    <div className="corr-footer">
                        <button onClick={() => setFicheBoardEditing(null)} className="corr-btn-cancel">Fermer</button>
                        <button onClick={handleSaveFicheBoardEditor} className="corr-btn-save" disabled={ficheBoardSaving}>Enregistrer</button>
                    </div>
                </div>
            </div>
        )}

        {gptFeedbackModal && (
            <div className="correction-overlay" onClick={() => setGptFeedbackModal(null)}>
                <div className="students-gpt-modal" onClick={(e) => e.stopPropagation()}>
                    <div className="students-gpt-modal-header">
                        <div>
                            <h2>Retours GPT</h2>
                            <p>
                                {gptFeedbackModal.student?.firstName} {gptFeedbackModal.student?.lastName}
                                {' '}• {gptFeedbackModal.act?.title || 'Apprentissage'}
                            </p>
                        </div>
                        <button type="button" onClick={() => setGptFeedbackModal(null)}>✕</button>
                    </div>
                    <div className="students-gpt-modal-body">
                        {gptFeedbackLoading && (
                            <div className="students-gpt-empty">Chargement des messages GPT...</div>
                        )}
                        {!gptFeedbackLoading && gptFeedbackError && (
                            <div className="students-gpt-error">{gptFeedbackError}</div>
                        )}
                        {!gptFeedbackLoading && !gptFeedbackError && gptFeedbackEntries.length === 0 && (
                            <div className="students-gpt-empty">
                                Aucun post GPT reçu pour cet élève et cette fiche.
                            </div>
                        )}
                        {!gptFeedbackLoading && !gptFeedbackError && gptFeedbackEntries.map((entry) => (
                            <article key={entry._id || `${entry.receivedAt}-${entry.message}`} className="students-gpt-entry">
                                <div className="students-gpt-entry-top">
                                    <span>{formatGptFeedbackDate(entry.receivedAt || entry.createdAt)}</span>
                                    <span className="students-gpt-chip">{entry.type || 'feedback'}</span>
                                    {entry.questionNumber ? <span className="students-gpt-chip is-question">Question {entry.questionNumber}</span> : null}
                                    {entry.mastered ? <span className="students-gpt-chip is-valid">Validé</span> : null}
                                    <button type="button" onClick={() => handleDeleteGptCorrection(entry)} className="ml-auto rounded-lg border border-red-200 bg-red-50 px-2 py-1 text-[10px] font-black text-red-600 hover:bg-red-600 hover:text-white">🗑️ Supprimer</button>
                                </div>
                                {Array.isArray(entry.images) && entry.images.length > 0 && (
                                    <div className="mb-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
                                        {entry.images.map((image, index) => (
                                            <a key={`${entry._id || 'copy'}-page-${index}`} href={image.url} target="_blank" rel="noreferrer" className="overflow-hidden rounded-xl border border-slate-200 bg-slate-50">
                                                <img src={image.url} alt={`Page ${index + 1} de la copie`} className="block max-h-96 w-full object-contain" />
                                                <span className="block p-2 text-center text-xs font-black text-slate-500">Page {index + 1}</span>
                                            </a>
                                        ))}
                                    </div>
                                )}
                                {entry.devoirComplet && <div className="students-gpt-subblock whitespace-pre-wrap"><strong>Copie telle que l’IA l’a comprise :</strong><br />{entry.devoirComplet}</div>}
                                {entry.message && <h3>{entry.message}</h3>}
                                {(entry.note ?? entry.score) !== null && (entry.note ?? entry.score) !== undefined && <div className="students-gpt-subblock"><strong>Note :</strong> {entry.note ?? entry.score}/{String(entry.evaluationType || '').toLowerCase() === 'rqp_seconde' ? 20 : 10}</div>}
                                {entry.sujet && <div className="students-gpt-subblock"><strong>Sujet :</strong> {entry.sujet}</div>}
                                {[entry.forme, entry.introduction, entry.arguments, entry.exemples, entry.conclusion].some((value) => value !== null && value !== undefined) && (
                                    <div className="students-gpt-subblock">
                                        <strong>Barème :</strong> {String(entry.evaluationType || '').toLowerCase() === 'rqp_seconde' ? `Introduction ${entry.introduction ?? '—'}/5 · Développement ${entry.developpement ?? '—'}/10 · Conclusion ${entry.conclusion ?? '—'}/2 · Expression ${entry.expression ?? '—'}/3` : `Forme ${entry.forme ?? '—'}/2 · Introduction ${entry.introduction ?? '—'}/3 · Arguments ${entry.arguments ?? '—'}/2 · Exemples ${entry.exemples ?? '—'}/2 · Conclusion ${entry.conclusion ?? '—'}/1`}
                                    </div>
                                )}
                                {entry.feedback && <p>{entry.feedback}</p>}
                                {entry.conseils && <div className="students-gpt-subblock"><strong>Conseils :</strong> {entry.conseils}</div>}
                                {entry.summary && <p>{entry.summary}</p>}
                                {Array.isArray(entry.weakPoints) && entry.weakPoints.length > 0 && (
                                    <div className="students-gpt-subblock">
                                        <strong>À renforcer :</strong> {entry.weakPoints.join(', ')}
                                    </div>
                                )}
                                {Array.isArray(entry.errors) && entry.errors.length > 0 && (
                                    <div className="students-gpt-errors-list">
                                        {entry.errors.map((err, idx) => (
                                            <div key={`${entry._id || 'err'}-${idx}`}>
                                                <strong>{err.question || `Erreur ${idx + 1}`}</strong>
                                                {err.studentAnswer && <span> Réponse : {err.studentAnswer}</span>}
                                                {err.expected && <span> Attendu : {err.expected}</span>}
                                            </div>
                                        ))}
                                    </div>
                                )}
                            </article>
                        ))}
                    </div>
                    <div className="students-gpt-modal-footer">
                        <button type="button" onClick={() => openGptFeedback(gptFeedbackModal.student, gptFeedbackModal.act)}>
                            Actualiser
                        </button>
                    </div>
                </div>
            </div>
        )}

        {/* MODALE CORRECTION (Existante) */}
        {editingSub && (
            <div className="correction-overlay">
                <div className="correction-card animate-in">
                    <div className="corr-header">
                        <h2 className="text-xl font-black uppercase">CORRECTION</h2>
                        <button onClick={() => setEditingSub(null)} className="text-slate-400 hover:text-white text-2xl font-black">✕</button>
                    </div>
                    {editorLoading || !editorData ? (
                        <div className="flex-1 flex items-center justify-center text-indigo-500 font-black">CHARGEMENT...</div>
                    ) : (
                        <>
                            <div className="corr-body">
                                <div className="mb-3">
                                    <div className={`inline-flex px-3 py-1 rounded-full border text-[10px] font-black ${antiCheatTone(editorData?.antiCheat || {}).chip}`}>
                                        {antiCheatTone(editorData?.antiCheat || {}).label}
                                    </div>
                                    {Array.isArray(editorData?.antiCheat?.reasons) && editorData.antiCheat.reasons.length > 0 && (
                                        <div className="mt-2 text-[11px] font-semibold text-slate-600">
                                            {editorData.antiCheat.reasons.slice(0, 3).join(' • ')}
                                        </div>
                                    )}
                                </div>
                                {editorData.mode === 'redaction' || editorData.draftContent || editorData.aiConversationLog ? (
                                    <div className="mb-4 rounded-2xl border border-indigo-200 bg-indigo-50/50 p-4 space-y-3">
                                        <div className="flex items-center justify-between flex-wrap gap-2">
                                            <div className="flex items-center gap-2">
                                                <span className="text-lg">✍️</span>
                                                <span className="text-xs font-black uppercase text-indigo-950 tracking-wider">Audit Rédaction & IA</span>
                                            </div>
                                            <div className="flex items-center gap-2">
                                                {editorData.antiCheat?.tooShort ? (
                                                    <span className="px-2.5 py-1 rounded-lg text-[10px] font-black uppercase bg-red-100 text-red-700 border border-red-200">
                                                        ⚠️ Rendu trop rapide ({Math.round((editorData.timeSpentSeconds || 0) / 60)} min / min. {editorData.antiCheat?.minTimeMinutes || 25} min)
                                                    </span>
                                                ) : (
                                                    <span className="px-2.5 py-1 rounded-lg text-[10px] font-black uppercase bg-emerald-100 text-emerald-700 border border-emerald-200">
                                                        ⏱️ Temps : {Math.round((editorData.timeSpentSeconds || 0) / 60)} min
                                                    </span>
                                                )}
                                                <span className="px-2.5 py-1 rounded-lg text-[10px] font-black uppercase bg-white text-slate-700 border border-slate-200">
                                                    {editorData.attemptsCount || 1} tentative(s)
                                                </span>
                                            </div>
                                        </div>

                                        {editorData.antiCheat?.aiNotesSuspicious && (
                                            <div className="text-[11px] font-bold text-red-600 bg-red-50 border border-red-200 rounded-xl px-3 py-1.5">
                                                🚩 Notes IA suspectes : l'élève n'a pris que {editorData.antiCheat?.aiNotesWordCount || 0} mot(s) de notes sur les conseils de l'IA.
                                            </div>
                                        )}

                                        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                                            <div className="rounded-xl border border-slate-200 bg-white p-3">
                                                <div className="text-[10px] font-black uppercase text-slate-500 mb-1">📝 Brouillon persistant élève</div>
                                                <div className="text-xs text-slate-700 whitespace-pre-wrap max-h-36 overflow-y-auto font-mono bg-slate-50 p-2 rounded border border-slate-100">
                                                    {editorData.draftContent || '(Brouillon vide)'}
                                                </div>
                                            </div>
                                            <div className="rounded-xl border border-indigo-200 bg-white p-3">
                                                <div className="text-[10px] font-black uppercase text-indigo-600 mb-1">🤖 Notes prises sur les conseils IA</div>
                                                <div className="text-xs text-slate-700 whitespace-pre-wrap max-h-36 overflow-y-auto font-mono bg-indigo-50/50 p-2 rounded border border-indigo-100">
                                                    {editorData.aiNotes || '(Aucune note IA renseignée)'}
                                                </div>
                                            </div>
                                        </div>

                                        {(editorData.memoSheet || editorData.learningEfficiency?.memoSheet) && (
                                            <div className="rounded-xl border border-amber-300 bg-amber-50/50 p-3">
                                                <div className="flex items-center justify-between mb-1">
                                                    <div className="text-[10px] font-black uppercase text-amber-700">🧠 Fiche Mémo Contrôle sur table (Plan consolidé & pièges retenus)</div>
                                                    <span className="text-[9px] font-bold text-amber-800 bg-amber-200/60 px-2 py-0.5 rounded-full">Preuve d'assimilation</span>
                                                </div>
                                                <div className="text-xs text-slate-800 whitespace-pre-wrap max-h-32 overflow-y-auto font-mono bg-white p-2 rounded border border-amber-200">
                                                    {editorData.memoSheet || editorData.learningEfficiency?.memoSheet}
                                                </div>
                                            </div>
                                        )}

                                        {editorData.learningEfficiency && (
                                            <div className="rounded-xl border border-amber-200 bg-white p-3.5 space-y-2.5">
                                                <div className="flex items-center justify-between border-b border-slate-100 pb-2.5">
                                                    <div>
                                                        <div className="text-[10px] font-black uppercase text-amber-600 tracking-wider">Récompense Pédagogique</div>
                                                        <div className="text-sm font-black text-slate-800 flex items-baseline gap-1.5 flex-wrap">
                                                            <span>Bonus Prochain Examen :</span>
                                                            <span className="text-amber-600 font-extrabold text-base">+{editorData.examBonusPoints ?? editorData.learningEfficiency.examBonusPoints ?? 0.5} pt(s)</span>
                                                            <span className="text-[10px] font-bold text-slate-400">(Plafond d'application : 15,5/20)</span>
                                                        </div>
                                                    </div>
                                                    <div className="flex items-center gap-2">
                                                        {(editorData.sessionToken || editorData.learningEfficiency.sessionToken) && (
                                                            <span className={`text-[10px] font-mono font-bold px-2 py-0.5 rounded border ${
                                                                editorData.learningEfficiency.tokenVerified !== false || editorData.learningEfficiency.watermarkVerified !== false
                                                                    ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                                                    : 'bg-red-50 text-red-700 border-red-200'
                                                            }`} title={editorData.learningEfficiency.tokenVerified !== false ? "Clé de session authentifiée avec succès" : "Clé de session manquante"}>
                                                                🛡️ #{editorData.sessionToken || editorData.learningEfficiency.sessionToken} {editorData.learningEfficiency.tokenVerified !== false || editorData.learningEfficiency.watermarkVerified !== false ? '🔒✅' : '🚩'}
                                                            </span>
                                                        )}
                                                        <span className="text-xs font-bold text-amber-800 bg-amber-50 px-2.5 py-1 rounded-full border border-amber-200" title="Ce bonus permet de faire monter la note du DS jusqu'à 15,5/20 maximum.">
                                                            🎟️ Bonus DS (max 15,5)
                                                        </span>
                                                    </div>
                                                </div>

                                                {editorData.learningEfficiency.teacherSummary && (
                                                    <div className="bg-amber-50/80 border border-amber-200 rounded-lg p-2.5 text-xs text-amber-900 font-medium">
                                                        <span className="font-bold">📋 Synthèse d'Audit :</span> {editorData.learningEfficiency.teacherSummary}
                                                    </div>
                                                )}

                                                {editorData.learningEfficiency.studentMessage && (
                                                    <div className="bg-slate-50 border border-slate-200 rounded-lg p-2 text-[11px] text-slate-700">
                                                        <span className="font-bold text-slate-800">💬 Encouragement élève :</span> {editorData.learningEfficiency.studentMessage}
                                                    </div>
                                                )}

                                                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[10px]">
                                                    <div className="p-2 rounded-lg bg-slate-50 border border-slate-100">
                                                        <div className="text-slate-500 font-bold">📝 Brouillon / Plan</div>
                                                        <div className="font-black text-slate-800">{editorData.learningEfficiency.draftWordCount || 0} mots</div>
                                                        <div className="text-slate-400 text-[9px]">{editorData.learningEfficiency.breakdown?.draftScore ?? 0}/25 pts</div>
                                                    </div>
                                                    <div className="p-2 rounded-lg bg-slate-50 border border-slate-100">
                                                        <div className="text-slate-500 font-bold">🤖 Notes conseils IA</div>
                                                        <div className="font-black text-slate-800">{editorData.learningEfficiency.aiNotesWordCount || 0} mots</div>
                                                        <div className="text-slate-400 text-[9px]">{editorData.learningEfficiency.breakdown?.aiNotesScore ?? 0}/25 pts</div>
                                                    </div>
                                                    <div className="p-2 rounded-lg bg-slate-50 border border-slate-100">
                                                        <div className="text-slate-500 font-bold">🔄 Vraies tentatives</div>
                                                        <div className="font-black text-slate-800">{editorData.learningEfficiency.substantialAttemptsCount || 0} de ≥20 lignes</div>
                                                        <div className="text-slate-400 text-[9px]">{editorData.learningEfficiency.breakdown?.attemptsScore ?? 0}/25 pts</div>
                                                    </div>
                                                    <div className="p-2 rounded-lg bg-slate-50 border border-slate-100">
                                                        <div className="text-slate-500 font-bold">🛡️ Démarche IA</div>
                                                        <div className="font-black">
                                                            {editorData.learningEfficiency.chatContainsAttempt1 ? (
                                                                <span className="text-emerald-600">✅ Validée</span>
                                                            ) : (
                                                                <span className="text-red-600">🚩 Non trouvée</span>
                                                            )}
                                                        </div>
                                                        <div className="text-slate-400 text-[9px]">{editorData.learningEfficiency.chatContainsAttempt1 ? 'Essai 1 dans le chat' : 'Essai 1 absent'}</div>
                                                    </div>
                                                </div>

                                                {Array.isArray(editorData.learningEfficiency.attemptsHistory) && editorData.learningEfficiency.attemptsHistory.length > 1 && (
                                                    <div className="pt-2 border-t border-slate-100">
                                                        <div className="text-[10px] font-black uppercase text-slate-500 mb-1.5">Historique des versions / tentatives :</div>
                                                        <div className="space-y-1.5 max-h-36 overflow-y-auto">
                                                            {editorData.learningEfficiency.attemptsHistory.map((att, aIdx) => {
                                                                const evalItem = (editorData.learningEfficiency.attemptsEvaluation || []).find(e => e.attemptNumber === (att.attemptNumber || aIdx + 1));
                                                                return (
                                                                    <details key={aIdx} className="text-[10px] rounded border border-slate-200 bg-slate-50 p-1.5">
                                                                        <summary className="font-bold text-slate-700 cursor-pointer flex items-center justify-between">
                                                                            <span>Tentative {att.attemptNumber || aIdx + 1} : {att.wordsCount || 0} mots ({att.linesCount || 0} lignes)</span>
                                                                            <div className="flex items-center gap-1.5">
                                                                                {evalItem?.adviceStatus && (
                                                                                    <span className={`px-1.5 py-0.2 rounded text-[9px] font-bold ${evalItem.adviceStatus === 'OUI' ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'}`}>
                                                                                        Conseils: {evalItem.adviceStatus}
                                                                                    </span>
                                                                                )}
                                                                                <span className={`px-1.5 py-0.2 rounded text-[9px] ${att.isSubstantial ? 'bg-emerald-100 text-emerald-700' : 'bg-amber-100 text-amber-700'}`}>
                                                                                    {att.isSubstantial ? '≥ 20 lignes' : '< 20 lignes'}
                                                                                </span>
                                                                            </div>
                                                                        </summary>
                                                                        {evalItem?.comment && (
                                                                            <div className="mt-1 text-[10px] text-indigo-700 italic bg-indigo-50/50 p-1 rounded">
                                                                                💡 {evalItem.comment}
                                                                            </div>
                                                                        )}
                                                                        <div className="mt-1.5 p-1.5 rounded bg-white border border-slate-200 text-slate-600 font-mono whitespace-pre-wrap">
                                                                            {att.text || '(Texte vide)'}
                                                                        </div>
                                                                    </details>
                                                                );
                                                            })}
                                                        </div>
                                                    </div>
                                                )}
                                            </div>
                                        )}

                                        <div className="rounded-xl border border-slate-200 bg-white p-3">
                                            <div className="text-[10px] font-black uppercase text-slate-500 mb-1">📋 Échange avec Gemini / IA collé par l'élève</div>
                                            <div className="text-xs text-slate-700 whitespace-pre-wrap max-h-36 overflow-y-auto font-mono bg-slate-50 p-2 rounded border border-slate-100">
                                                {editorData.aiConversationLog || '(Aucun historique IA collé)'}
                                            </div>
                                        </div>
                                    </div>
                                ) : (
                                    <div className="mb-3 rounded-xl border border-slate-200 bg-white p-3">
                                        <div className="text-[10px] font-black text-slate-500 uppercase mb-2">Surveillance</div>
                                        <div className="text-[11px] text-slate-700 font-semibold">
                                            Temps réflexion avant écriture: {formatMs(editorData?.antiCheat?.telemetry?.firstWriteDelayMs || 0)}
                                        </div>
                                        <div className="text-[11px] text-slate-700 font-semibold">
                                            QCM vérification (durées): {(editorData?.antiCheat?.verification?.qcmDurationsMs || []).length > 0 ? (editorData.antiCheat.verification.qcmDurationsMs.map(formatMs).join(' / ')) : 'n/a'}
                                        </div>
                                        <div className="text-[11px] text-slate-700 font-semibold">
                                            Score QCM: {Number(editorData?.antiCheat?.verification?.qcmScore || 0).toFixed(2)}
                                        </div>
                                        <div className="text-[11px] text-slate-700 font-semibold">
                                            Mode réponse ouverte: {editorData?.antiCheat?.verification?.mode || 'texte'}
                                        </div>
                                        <div className="text-[11px] text-slate-700 font-semibold">
                                            Temps réponse ouverte: {formatMs(editorData?.antiCheat?.verification?.responseDurationMs || 0)}
                                        </div>
                                        <div className="mt-2 text-[11px] text-slate-700">
                                            <span className="font-black uppercase text-slate-500">Transcription / Réponse ouverte</span>
                                            <div className="mt-1 p-2 rounded border border-slate-100 bg-slate-50 whitespace-pre-wrap">
                                                {editorData?.antiCheat?.verification?.transcript || 'Aucune donnée'}
                                            </div>
                                        </div>
                                    </div>
                                )}
                                <div className="corr-panel-student">
                                    <label className="corr-label">✍️ TEXTE ÉLÈVE</label>
                                    <textarea className="corr-textarea student" value={editorData.content} onChange={e => setEditorData({...editorData, content: e.target.value})} />
                                </div>
                                <div className="corr-panel-prof">
                                    <label className="corr-label">🤖 FEEDBACK</label>
                                    <textarea className="corr-textarea feedback" value={editorData.feedback} onChange={e => setEditorData({...editorData, feedback: e.target.value})} />
                                    <div className="corr-grade-box">
                                        <label className="corr-label">NOTE</label>
                                        <input className="corr-grade-input" value={editorData.grade} onChange={e => setEditorData({...editorData, grade: e.target.value})} />
                                    </div>
                                </div>
                            </div>
                            <div className="corr-footer">
                                <button onClick={() => setEditingSub(null)} className="corr-btn-cancel">ANNULER</button>
                                <button onClick={handleSaveCorrection} className="corr-btn-save">ENREGISTRER</button>
                            </div>
                        </>
                    )}
                </div>
            </div>
        )}

        <div className="mb-5 flex flex-wrap justify-end gap-3">
            <button
                type="button"
                onClick={openOralGradeModal}
                className="rounded-2xl bg-emerald-600 px-5 py-3 text-sm font-black text-white shadow-lg transition hover:bg-emerald-700"
            >
                🎙️ Note d’oral
            </button>
            <button
                type="button"
                onClick={openAppreciationModal}
                className="rounded-2xl bg-sky-600 px-5 py-3 text-sm font-black text-white shadow-lg transition hover:bg-sky-700"
            >
                💬 Ajouter des appréciations
            </button>
            <button
                type="button"
                onClick={() => { setManualGradeError(''); setManualGradeOpen(true); }}
                className="rounded-2xl bg-violet-600 px-5 py-3 text-sm font-black text-white shadow-lg transition hover:bg-violet-700"
            >
                ➕ Ajouter une note
            </button>
        </div>
        {appreciationSuccess && (
            <div className="mb-5 rounded-2xl border border-emerald-300 bg-emerald-50 px-5 py-4 text-sm font-black text-emerald-800">
                {appreciationSuccess}
            </div>
        )}

        {/* TABLEAU DES CONTRÔLES & CONTESTATIONS */}
        {assessmentControls.length > 0 && (
            <div className="mb-5 rounded-[26px] border border-slate-200 bg-slate-50 p-5">
                <div className="flex items-center justify-between mb-3">
                    <h3 className="font-black text-slate-800 text-lg flex items-center gap-2">
                        <span>📝 CONTRÔLES ET CONTESTATIONS</span>
                        {assessmentControls.some(isControlContested) && (
                            <span className="bg-amber-500 text-white text-[10px] font-black uppercase px-2.5 py-0.5 rounded-full">
                                ⚠️ Contestations à traiter
                            </span>
                        )}
                    </h3>
                </div>

                {assessmentControls.map(control => {
                    const hasControlContest = isControlContested(control);
                    const submissions = control.submissions || [];
                    const isManualGradeControl = norm(control.subject || '') === norm('NOTE MANUELLE');
                    const isAppreciationControl = norm(control.subject || '') === norm('APPRECIATIONS');
                    const submittedStudentIds = new Set(submissions.map((copy) => extractId(copy.studentId)).filter(Boolean));
                    const submittedStudentNames = new Set(submissions.map((copy) => norm(copy.studentName || '')).filter(Boolean));
                    const absentStudents = isManualGradeControl ? students.filter((student) =>
                        !submittedStudentIds.has(extractId(student._id))
                        && !submittedStudentNames.has(norm(`${student.firstName || ''} ${student.lastName || ''}`))
                    ) : [];

                    return (
                        <details
                            key={control._id}
                            className={`border rounded-2xl p-3 mb-2 transition-all ${
                                hasControlContest ? 'bg-amber-50/80 border-amber-300' : 'bg-white border-slate-200'
                            }`}
                            open={hasControlContest || absentStudents.length > 0}
                        >
                            <summary className="font-black cursor-pointer flex items-center justify-between gap-3">
                                <div className="flex items-center gap-2 flex-wrap">
                                    {!isAppreciationControl && <button
                                        type="button"
                                        onClick={(event) => { event.preventDefault(); event.stopPropagation(); void handleToggleControlActive(control); }}
                                        className={`text-[10px] font-black uppercase px-2.5 py-0.5 rounded-full border transition cursor-pointer ${
                                            control.active !== false
                                                ? 'bg-emerald-100 text-emerald-800 border-emerald-300 hover:bg-emerald-200'
                                                : 'bg-slate-200 text-slate-700 border-slate-300 hover:bg-slate-300'
                                        }`}
                                        title={control.active !== false ? 'Contrôle ouvert aux élèves. Cliquer pour fermer.' : 'Contrôle fermé. Cliquer pour ouvrir.'}
                                    >
                                        {control.active !== false ? '🟢 Ouvert' : '🔒 Fermé'}
                                    </button>}
                                    <span>{control.title} · {submissions.length} copie(s)</span>
                                    {absentStudents.length > 0 && (
                                        <span className="rounded-full bg-amber-100 px-2.5 py-1 text-[10px] font-black text-amber-900">
                                            🔔 {absentStudents.length} absent(s)
                                        </span>
                                    )}
                                    {(control.alerts || []).length > 0 && (
                                        <div className="flex items-center gap-1">
                                            <span className={`text-[10px] font-black uppercase px-2 py-0.5 rounded text-white ${control.active !== false ? 'bg-red-600 animate-pulse' : 'bg-rose-500'}`}>
                                                🚨 {control.alerts.length} sortie(s)
                                            </span>
                                            <button
                                                type="button"
                                                title="Effacer ces alertes enregistrées"
                                                onClick={(event) => { event.preventDefault(); event.stopPropagation(); void handleClearControlAlerts(control); }}
                                                className="rounded bg-red-100 hover:bg-red-200 text-red-700 px-1.5 py-0.5 text-[10px] font-black transition cursor-pointer"
                                            >
                                                🗑️ Effacer
                                            </button>
                                        </div>
                                    )}
                                    {hasControlContest && (
                                        <span className="text-[10px] font-black uppercase px-2 py-0.5 rounded bg-amber-500 text-white">
                                            ⚠️ Contestation en attente
                                        </span>
                                    )}
                                </div>
                                <div className="flex shrink-0 items-center gap-2">
                                    <button
                                        type="button"
                                        title="Préparer toutes les notes de ce contrôle pour Pronote"
                                        onClick={(event) => { event.preventDefault(); event.stopPropagation(); openPronotePreparation(control); }}
                                        className="rounded-lg bg-sky-600 px-3 py-1.5 text-xs font-black text-white transition hover:bg-sky-700"
                                    >
                                        📤 Préparer Pronote
                                    </button>
                                    <button
                                        type="button"
                                        title="Recalculer toutes les copies avec la correction tolérante"
                                        aria-label={`Recorriger ${control.title}`}
                                        disabled={Boolean(regradingControlId)}
                                        onClick={(event) => { event.preventDefault(); event.stopPropagation(); void handleRegradeAssessmentControl(control); }}
                                        className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-black text-white transition hover:bg-emerald-700 disabled:cursor-wait disabled:opacity-60"
                                    >
                                        {regradingControlId === String(control._id) ? '⏳ Recorrige…' : '↻ Recorriger'}
                                    </button>
                                    {hasControlContest && (
                                        <>
                                            <button
                                                type="button"
                                                title="Copier les contestations dans le format demandé à une IA"
                                                onClick={(event) => { event.preventDefault(); event.stopPropagation(); void openAiContestExport(control); }}
                                                className="rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-black text-white transition hover:bg-indigo-700"
                                            >
                                                🤖 Export IA
                                            </button>
                                            <button
                                                type="button"
                                                title="Coller le JSON de décision renvoyé par l’IA"
                                                onClick={(event) => { event.preventDefault(); event.stopPropagation(); openAiContestImport(control); }}
                                                className="rounded-lg border border-indigo-300 bg-white px-3 py-1.5 text-xs font-black text-indigo-700 transition hover:bg-indigo-50"
                                            >
                                                ⇩ Import IA
                                            </button>
                                        </>
                                    )}
                                    <button
                                        type="button"
                                        title="Supprimer ce contrôle et ses copies"
                                        aria-label={`Supprimer ${control.title}`}
                                        onClick={(event) => { event.preventDefault(); event.stopPropagation(); void handleDeleteAssessmentControl(control); }}
                                        className="flex h-7 w-7 items-center justify-center rounded-full border border-red-200 bg-white text-lg font-black leading-none text-red-500 hover:bg-red-600 hover:text-white"
                                    >
                                        ×
                                    </button>
                                </div>
                            </summary>

                            <div className="mt-3 space-y-2">
                                {absentStudents.length > 0 && (
                                    <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50 p-3">
                                        <div className="min-w-0 flex-1">
                                            <div className="mb-2 text-xs font-black text-amber-950">Élèves sans copie ({absentStudents.length}/{students.length})</div>
                                            <div className="flex flex-wrap gap-1.5">
                                                {absentStudents.map((student) => (
                                                    <span key={extractId(student._id)} className="rounded-full bg-white px-2.5 py-1 text-xs font-bold text-slate-800 shadow-sm">
                                                        {student.firstName} {student.lastName}
                                                    </span>
                                                ))}
                                            </div>
                                        </div>
                                        <button
                                            type="button"
                                            disabled={Boolean(controlAbsenceBoardingId)}
                                            onClick={(event) => { event.preventDefault(); event.stopPropagation(); void putControlAbsenteesOnBoard(control, absentStudents); }}
                                            className="shrink-0 rounded-lg bg-amber-500 px-3 py-2 text-xs font-black text-white transition hover:bg-amber-600 disabled:opacity-60"
                                        >
                                            {controlAbsenceBoardingId === String(control._id)
                                                ? 'Envoi…'
                                                : controlAbsencesOnBoardId === String(control._id)
                                                    ? '✓ Affichés au tableau'
                                                    : '🔔 Mettre au tableau'}
                                        </button>
                                    </div>
                                )}
                                {submissions.length === 0 ? (
                                    <div className="text-xs text-slate-400 italic p-2">Aucune copie reçue pour ce contrôle.</div>
                                ) : (
                                    submissions.map(copy => {
                                        const student = students.find(s =>
                                            extractId(s._id) === String(copy.studentId) ||
                                            norm(`${s.firstName} ${s.lastName}`) === norm(copy.studentName)
                                        );
                                        // This value is used by the visual state of each copy below.
                                        // Keep it scoped to this row: previously it was referenced without
                                        // being declared, which crashed the whole CondaWeb view as soon as
                                        // a control with a submission was displayed.
                                        const contested = isCopyContested(copy);
                                        const studentAlerts = (control.alerts || []).filter(a =>
                                            (copy.studentId && String(a.studentId) === String(copy.studentId)) ||
                                            (a.studentName && norm(a.studentName) === norm(copy.studentName))
                                        );

                                        return (
                                            <div
                                                key={copy.id}
                                                className={`border rounded-xl p-3 flex flex-wrap items-center justify-between gap-3 transition-colors ${
                                                    contested ? 'border-amber-400 bg-amber-100/70 text-amber-950' : 'border-slate-200 bg-white'
                                                }`}
                                            >
                                                <div>
                                                    <div className="flex items-center gap-2">
                                                        <strong className="text-sm">
                                                            {student ? `${student.firstName} ${student.lastName}` : (copy.studentName || 'Élève')}
                                                        </strong>
                                                        {studentAlerts.length > 0 && (
                                                            <span className={`rounded px-2 py-0.5 text-[9px] font-black text-white uppercase ${control.active !== false ? 'bg-red-600 animate-pulse' : 'bg-rose-500'}`}>
                                                                🚨 {studentAlerts.length} sortie(s)
                                                            </span>
                                                        )}
                                                        {contested && (
                                                            <span className="rounded bg-amber-500 px-2 py-0.5 text-[9px] font-black text-white uppercase">
                                                                ⚠️ Contesté
                                                            </span>
                                                        )}
                                                    </div>
                                                    {isAppreciationControl ? (
                                                        <div className="mt-1 max-w-3xl text-xs font-semibold leading-relaxed text-slate-700">{copy.teacherNote || copy.appreciation}</div>
                                                    ) : (
                                                        <div className="text-xs text-slate-500 font-bold mt-0.5">
                                                            Note : <span className="font-black text-slate-800">{copy.score} / {copy.total}</span>
                                                            {copy.submittedAt && ` · Rendu le ${new Date(copy.submittedAt).toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}`}
                                                        </div>
                                                    )}
                                                </div>

                                                {!isAppreciationControl && <div className="flex items-center gap-2">
                                                    <button
                                                        type="button"
                                                        onClick={() => handleOpenControlCopy(control, copy, student)}
                                                        className={`px-3 py-1.5 rounded-lg text-xs font-black shadow-sm transition ${
                                                            contested
                                                                ? 'bg-amber-600 hover:bg-amber-700 text-white'
                                                                : 'bg-violet-50 hover:bg-violet-100 text-violet-700 border border-violet-200'
                                                        }`}
                                                    >
                                                        ✏️ Ouvrir la copie & Modifier la note
                                                    </button>
                                                </div>}
                                            </div>
                                        );
                                    })
                                )}
                            </div>
                        </details>
                    );
                })}
            </div>
        )}
        <div className="bg-white rounded-[30px] border overflow-hidden shadow-xl animate-in flex flex-col max-h-[80vh]">
            <div className="p-6 bg-slate-50 border-b flex justify-between items-center">
                <h3 className="font-black text-slate-700 text-lg uppercase">📊 SUIVI D'ACTIVITÉ : {className}</h3>
                <span className="text-xs font-bold text-slate-400">{students.length} Élèves</span>
            </div>

            {latePunishmentNames.length > 0 && (
                <div className="mx-6 mt-4 mb-0 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-red-700 text-xs font-black uppercase">
                    ⚠️ Punitions en retard : {latePunishmentNames.join(', ')}
                </div>
            )}
            
            <div className="overflow-auto flex-1 custom-scrollbar">
                <table className="students-table w-full">
                    <thead className="sticky top-0 z-10 bg-white shadow-sm">
                        <tr>
                            <th className="p-4 text-[10px] font-black text-slate-400 uppercase text-left bg-slate-50 min-w-[200px] border-b border-r">Élève</th>
                            <th className="p-4 text-[10px] font-black text-slate-400 uppercase text-center bg-slate-50 border-b w-[100px]">Action</th>
                            <th className="p-4 text-[10px] font-black text-slate-400 uppercase text-center bg-slate-50 border-b w-[120px]">Récup contrôle</th>
                            <th className="p-4 text-[10px] font-black text-slate-400 uppercase text-center bg-slate-50 border-b w-[130px]">Réalisations</th>
                            {trainingAssignment?.items?.length > 0 && <th className="p-4 text-[9px] font-black text-violet-700 uppercase text-center border-b min-w-[130px]">🏋️ Nouvel entraînement</th>}
                            {activities.filter((a) => !a.isPunishment && (a.todoClassrooms || []).some((name) => norm(name) === norm(className))).map(act => (
                                <th
                                    key={act._id}
                                    className={`p-4 text-[9px] font-black text-slate-600 uppercase text-center border-b min-w-[100px] max-w-[170px] ${isBoardActivity(act) ? 'students-activity-head is-clickable' : ''}`}
                                    title={`${act.title} • ${act.chapterLabel || ''}`}
                                >
                                    {isBoardActivity(act) ? (
                                        <button
                                            type="button"
                                            className="students-activity-head-button"
                                            onClick={() => setFicheBoardActivity(act)}
                                        >
                                            <div className="truncate">{act.label}</div>
                                            <div className="text-[8px] text-slate-400 font-black truncate">{act.chapterLabel || ''}</div>
                                        </button>
                                    ) : (
                                        <>
                                            <div className="truncate">{act.label}</div>
                                            <div className="text-[8px] text-slate-400 font-black truncate">{act.chapterLabel || ''}</div>
                                        </>
                                    )}
                                </th>
                            ))}
                        </tr>
                    </thead>
                    <tbody>
                        {students.map(s => (
                            <tr key={s._id} className="hover:bg-blue-50/50 transition-colors group">
                                {(() => {
                                    const real = getStudentRealizations(s);
                                    return (
                                      <>
                                <td className="p-4 text-xs font-bold text-slate-700 border-r border-b group-hover:text-indigo-700">
                                    {s.firstName} {s.lastName}
                                    {s.punishmentStatus !== 'NONE' && <span className="ml-2 text-[8px] bg-red-100 text-red-600 px-2 py-0.5 rounded font-black">PUNI</span>}
                                    {(() => {
                                        const records = Array.isArray(s.behaviorRecords) ? s.behaviorRecords : [];
                                        const hasIncomplete = records.some(r => Boolean(r.workIncomplete) || (Array.isArray(r.scores) && r.scores.some(sc => Boolean(sc.workIncomplete)))) || Boolean(s.workIncomplete);
                                        if (!hasIncomplete) return null;
                                        const incText = records.find(r => r.workIncompleteText)?.workIncompleteText 
                                            || records.flatMap(r => r.scores || []).find(sc => sc.workIncompleteText)?.workIncompleteText 
                                            || s.workIncompleteText || '';
                                        return (
                                            <span 
                                                className="ml-2 text-[8px] bg-amber-100 text-amber-800 border border-amber-300 px-2 py-0.5 rounded font-black"
                                                title={incText ? `Travail non fait : ${incText}` : 'Travail non fait'}
                                            >
                                                ⚠️ NON FAIT{incText ? ` : ${incText}` : ''}
                                            </span>
                                        );
                                    })()}
                                    {(() => {
                                        const progress = dnbMethodProgress[extractId(s._id)] || {};
                                        const items = [['presentation', 'DOC'], ['image', 'IMAGE']].filter(([key]) => progress[key]);
                                        if (!items.length) return null;
                                        return <div className="mt-1 flex flex-wrap gap-1">{items.map(([key, label]) => <span key={key} title={`Méthodo ${label.toLowerCase()} : ${progress[key].reached}/${progress[key].total}`} className={`rounded px-1.5 py-0.5 text-[8px] font-black ${progress[key].complete ? 'bg-emerald-100 text-emerald-700' : 'bg-amber-100 text-amber-700'}`}>{label} {progress[key].complete ? '✓ FINI' : `${progress[key].reached}/${progress[key].total}`}</span>)}</div>;
                                    })()}
                                    {(() => {
                                        const sid = extractId(s._id);
                                        const studentName = norm(`${s.firstName || ''} ${s.lastName || ''}`);
                                        const receivedControls = assessmentControls.flatMap((control) =>
                                            (control.submissions || [])
                                                .filter((copy) => (copy.studentId && String(copy.studentId) === sid) || (copy.studentName && norm(copy.studentName) === studentName))
                                                .map((copy) => ({ control, copy }))
                                        );
                                        const gptCorrections = gptCorrectionsByStudent[sid] || [];
                                        const submittedHomeworks = activities
                                            .filter((act) => act.type === 'homework')
                                            .map((act) => ({
                                                act,
                                                status: trackingData[`${sid}_${extractId(act._id)}`]
                                                    || trackingData[`${sid}_TITLE_${norm(act.title)}`]
                                                    || trackingData[`${studentName}_TITLE_${norm(act.title)}`]
                                            }))
                                            .filter(({ status }) => status?.done && status?.subId);
                                        if (!receivedControls.length && !gptCorrections.length && !submittedHomeworks.length) return null;
                                        return (
                                            <div className="mt-2 flex flex-wrap gap-1.5">
                                                {submittedHomeworks.map(({ act, status }) => (
                                                    <button key={`homework-${extractId(act._id)}-${status.subId}`} type="button" onClick={() => void openClassHomework(act)} title={`Ouvrir les copies de toute la classe : ${act.title}`} className="rounded-full border border-emerald-200 bg-emerald-100 px-2.5 py-1 text-[9px] font-black text-emerald-700 hover:bg-emerald-200">
                                                        📄 {act.title} · RENDU
                                                    </button>
                                                ))}
                                                {receivedControls.map(({ control, copy }) => (
                                                    <button key={`control-${control._id}-${copy.id}`} type="button" onClick={() => handleOpenControlCopy(control, copy, s)} title={`Ouvrir ${control.title}`} className="rounded-full border border-violet-200 bg-violet-100 px-2.5 py-1 text-[9px] font-black text-violet-700 hover:bg-violet-200">
                                                        📝 {control.title} · {copy.score}/{copy.total}
                                                    </button>
                                                ))}
                                                {gptCorrections.map((entry, index) => (
                                                    <button key={`gpt-${entry._id || index}`} type="button" onClick={() => openGptFeedback(s, null)} title="Voir la correction reçue du GPT" className="rounded-full border border-indigo-200 bg-indigo-100 px-2.5 py-1 text-[9px] font-black text-indigo-700 hover:bg-indigo-200">
                                                        🤖 {entry.sujet || 'Correction GPT'}{(entry.note ?? entry.score) !== null && (entry.note ?? entry.score) !== undefined ? ` · ${entry.note ?? entry.score}/${String(entry.evaluationType || '').toLowerCase() === 'rqp_seconde' ? 20 : 10}` : ''}
                                                    </button>
                                                ))}
                                            </div>
                                        );
                                    })()}
                                </td>
                                <td className="p-2 text-center border-b">
                                    <button onClick={() => setViewingStudent(s)} className="bg-slate-100 text-slate-500 px-3 py-1 rounded hover:bg-indigo-100 hover:text-indigo-600 text-[10px] font-black">📋 SUIVI</button>
                                </td>
                                <td className="p-2 text-center border-b">
                                    {(() => {
                                        const recoveryStatus = getControlRecoveryStatus(s);
                                        const recoveryItem = getPrimaryControlRecovery(s);
                                        const isClickable = Boolean(recoveryItem);
                                        return (
                                            <button
                                                type="button"
                                                disabled={!isClickable}
                                                onClick={() => {
                                                    if (!recoveryItem) return;
                                                    handleOpenRecoveryWork(s, recoveryItem);
                                                }}
                                                className={`inline-flex items-center justify-center px-3 py-1 rounded-full text-[10px] font-black border ${recoveryStatus.className} ${isClickable ? 'hover:brightness-95 cursor-pointer' : 'cursor-default'}`}
                                            >
                                                {recoveryStatus.label}
                                            </button>
                                        );
                                    })()}
                                </td>
                                <td className="p-2 text-center border-b">
                                    <div className="inline-flex items-center gap-1">
                                        {real.totals.homework > 0 && <span className="inline-flex items-center justify-center px-2 py-1 rounded-full text-[10px] font-black bg-red-100 text-red-700 border border-red-200">{real.homework}</span>}
                                        {real.totals.game > 0 && <span className="inline-flex items-center justify-center px-2 py-1 rounded-full text-[10px] font-black bg-violet-100 text-violet-700 border border-violet-200">{real.game}</span>}
                                        {real.totals.learning > 0 && <span className="inline-flex items-center justify-center px-2 py-1 rounded-full text-[10px] font-black bg-emerald-100 text-emerald-700 border border-emerald-200">{real.learning}</span>}
                                    </div>
                                </td>
                                {trainingAssignment?.items?.length > 0 && <td className="p-2 text-center border-b">
                                    {(() => {
                                        const progress = (trainingAssignment.progress || []).find((row) => String(row.studentId) === extractId(s._id));
                                        const count = Array.isArray(progress?.completedItemIds) ? progress.completedItemIds.length : 0;
                                        const total = trainingAssignment.items.length;
                                        const done = Boolean(progress?.completedAt) || count >= total;
                                        const style = done ? 'border-emerald-300 bg-emerald-100 text-emerald-700' : progress ? 'border-amber-300 bg-amber-100 text-amber-800' : 'border-red-300 bg-red-100 text-red-700';
                                        return <span className={`inline-flex rounded-full border px-3 py-1 text-[10px] font-black ${style}`}>{done ? 'FINI' : progress ? `COMMENCÉ ${count}/${total}` : 'PAS FAIT'}</span>;
                                    })()}
                                </td>}
                                {activities.filter((a) => !a.isPunishment && (a.todoClassrooms || []).some((name) => norm(name) === norm(className))).map(act => {
                                    const studentNameKey = norm(`${s.firstName || ''} ${s.lastName || ''}`);
                                    const sid = extractId(s._id);
                                    const aid = extractId(act._id);
                                    const status =
                                        trackingData[`${sid}_${aid}`] ||
                                        trackingData[`${sid}_TITLE_${norm(act.title)}`] ||
                                        trackingData[`${studentNameKey}_TITLE_${norm(act.title)}`];
                                    return (
                                        <td key={act._id} className="p-2 text-center border-b">
                                            <div className="students-activity-cell-actions">
                                                {status?.done ? (
                                                    <button
                                                        onClick={() => handleOpenActivityWork(s, act, status)}
                                                        className={`inline-flex items-center gap-1 px-3 py-1 rounded-full text-[10px] font-black border shadow-sm ${
                                                            act.type === 'homework'
                                                                ? 'bg-green-100 text-green-700 border-green-200'
                                                                : act.type === 'game'
                                                                    ? 'bg-purple-100 text-purple-700 border-purple-200'
                                                                    : act.type === 'production'
                                                                        ? 'bg-cyan-100 text-cyan-700 border-cyan-200'
                                                                        : act.type === 'fiche'
                                                                            ? 'bg-sky-100 text-sky-700 border-sky-200'
                                                                            : 'bg-rose-100 text-rose-700 border-rose-200'
                                                        }`}
                                                        title={act.type === 'homework' ? antiCheatTone(status.antiCheat).label : ''}
                                                    >
                                                        {status.score || 'OK'}
                                                    </button>
                                                ) : status || status?.started ? (
                                                    <span className="inline-flex items-center rounded-full border border-amber-300 bg-amber-100 px-3 py-1 text-[10px] font-black text-amber-800" title="Activité commencée mais non terminée">COMMENCÉ</span>
                                                ) : (
                                                    <span className="inline-flex items-center rounded-full border border-red-300 bg-red-100 px-3 py-1 text-[10px] font-black text-red-700" title="Activité non commencée">PAS FAIT</span>
                                                )}
                                                {act.type === 'learning' && (
                                                    <button
                                                        type="button"
                                                        className="students-gpt-feedback-btn"
                                                        onClick={() => openGptFeedback(s, act)}
                                                        title="Voir les posts et feedbacks envoyés par le GPT"
                                                    >
                                                        GPT
                                                    </button>
                                                )}
                                            </div>
                                        </td>
                                    );
                                })}
                                      </>
                                    );
                                })()}
                            </tr>
                        ))}
                    </tbody>
                </table>
            </div>
        </div>

        {/* MODALE DE VISUALISATION DE COPIE & MODIFICATION DE NOTE */}
        {viewingControlCopy && (
            <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-sm p-4 animate-in">
                <div className="bg-white rounded-[28px] border border-slate-200 shadow-2xl max-w-3xl w-full max-h-[90vh] flex flex-col overflow-hidden">
                    {/* En-tete */}
                    <div className="p-6 border-b bg-slate-50 flex justify-between items-start gap-4">
                        <div>
                            <div className="text-[11px] font-black uppercase tracking-wider text-violet-600">Copie d'évaluation</div>
                            <h2 className="text-xl font-black text-slate-800 mt-0.5">
                                {viewingControlCopy.student ? `${viewingControlCopy.student.firstName} ${viewingControlCopy.student.lastName}` : (viewingControlCopy.copy.studentName || 'Élève')}
                            </h2>
                            <div className="text-xs font-bold text-slate-500 mt-1">
                                {viewingControlCopy.control.title} · Remis le {new Date(viewingControlCopy.copy.submittedAt || Date.now()).toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}
                            </div>
                        </div>
                        <button
                            type="button"
                            onClick={() => setViewingControlCopy(null)}
                            className="text-slate-400 hover:text-slate-600 text-2xl font-bold w-9 h-9 rounded-full flex items-center justify-center hover:bg-slate-200"
                        >
                            ×
                        </button>
                        <button type="button" onClick={handleDeleteControlCopy} className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-black text-red-600 hover:bg-red-600 hover:text-white">
                            🗑️ Supprimer la copie
                        </button>
                    </div>

                    {/* Alerte triche si l'élève est sorti du plein écran pendant l'épreuve */}
                    {(() => {
                        const copyAlerts = (viewingControlCopy.control?.alerts || []).filter(a =>
                            (viewingControlCopy.copy?.studentId && String(a.studentId) === String(viewingControlCopy.copy.studentId)) ||
                            (a.studentName && norm(a.studentName) === norm(viewingControlCopy.copy?.studentName))
                        );
                        if (copyAlerts.length === 0) return null;
                        return (
                            <div className="mx-6 mt-4 p-4 rounded-2xl bg-red-50 border-2 border-red-400 text-red-950 flex flex-col gap-2 shadow-sm">
                                <div className="flex items-center gap-2 font-black text-sm text-red-700">
                                    <span className="text-xl">🚨</span>
                                    <span>SUSPICION DE TRICHE : {copyAlerts.length} sortie(s) d'écran / application enregistrée(s)</span>
                                </div>
                                <div className="text-xs text-red-900 space-y-1">
                                    {copyAlerts.map((a, i) => (
                                        <div key={i} className="flex items-center gap-2">
                                            <span className="font-bold">• {new Date(a.timestamp).toLocaleTimeString('fr-FR')} :</span>
                                            <span>{a.reason}</span>
                                        </div>
                                    ))}
                                </div>
                            </div>
                        );
                    })()}

                    {/* Barre de modification de la note */}
                    <div className="p-4 bg-violet-50/70 border-b border-violet-100 flex flex-wrap items-center justify-between gap-4">
                        <div className="flex items-center gap-2">
                            <label className="text-xs font-black text-violet-900 uppercase">Note attribuée :</label>
                            <input
                                type="number"
                                step="0.25"
                                min="0"
                                max={viewingControlCopy.copy.total || 100}
                                value={editingControlScore}
                                onChange={(e) => setEditingControlScore(e.target.value)}
                                className="w-20 px-3 py-1.5 rounded-xl border border-violet-300 bg-white font-black text-center text-sm text-violet-900 shadow-sm focus:outline-none focus:ring-2 focus:ring-violet-500"
                            />
                            <span className="text-sm font-black text-violet-700">/ {viewingControlCopy.copy.total} pts</span>
                        </div>

                        <div className="flex items-center gap-3">
                            <button
                                type="button"
                                disabled={savingControlScore}
                                onClick={handleSaveControlScore}
                                className="px-4 py-2 rounded-xl bg-violet-600 hover:bg-violet-700 text-white font-black text-xs shadow-md transition disabled:opacity-50"
                            >
                                {savingControlScore ? 'Enregistrement...' : '💾 Enregistrer la note'}
                            </button>
                        </div>
                    </div>

                    {/* BANDEAU FLOTTANT : EN-TETE DE RECORRECTION SI L'ENONCE EST MODIFIE */}
                    {hasPromptModifications && (
                        <div className="p-3 bg-gradient-to-r from-amber-500 to-orange-500 text-white flex items-center justify-between px-6 shadow-md animate-in sticky top-0 z-20">
                            <div className="flex items-center gap-2">
                                <span className="text-base">⚡</span>
                                <span className="text-xs font-black uppercase tracking-wide">
                                    Énoncé modifié en direct !
                                </span>
                            </div>
                            <div className="flex items-center gap-2">
                                <button
                                    type="button"
                                    onClick={() => setPromptsDraft({})}
                                    className="px-3 py-1.5 rounded-xl bg-black/20 hover:bg-black/30 text-white text-xs font-black transition"
                                >
                                    Annuler
                                </button>
                                <button
                                    type="button"
                                    disabled={isRegradingAll}
                                    onClick={handleSaveAndRegradeAll}
                                    className="px-4 py-1.5 rounded-xl bg-white text-orange-950 hover:bg-orange-50 text-xs font-black shadow-md flex items-center gap-1.5 transition disabled:opacity-50"
                                >
                                    <span>{isRegradingAll ? 'Recalcul...' : '⚡ RECORRIGER TOUTES LES COPIES'}</span>
                                </button>
                            </div>
                        </div>
                    )}

                    {/* Corps : Rendu fidèle et fluide, identique au téléphone élève */}
                    <div className="p-6 overflow-y-auto flex-1 space-y-6 custom-scrollbar bg-slate-50/50">
                        {(viewingControlCopy.control.items || []).map((item, idx) => {
                            const answer = (viewingControlCopy.copy.answers || []).find((a) => String(a.itemId) === String(item.id)) || {};
                            const isItemCorrect = answer.correct === true;
                            const isWholeContested = answer.contestStatus === 'pending';
                            const contestedBlanks = (answer.blankResults || []).filter((b) => b.contestStatus === 'pending');
                            const isContested = isWholeContested || contestedBlanks.length > 0;

                            return (
                                <div
                                    key={item.id}
                                    className={`p-5 rounded-3xl border-2 bg-white transition-all shadow-sm ${
                                        isItemCorrect
                                            ? 'border-emerald-200'
                                            : isContested
                                                ? 'border-amber-400 ring-2 ring-amber-100'
                                                : 'border-rose-200'
                                    }`}
                                >
                                    {/* En-tete de la question */}
                                    <div className="flex justify-between items-center gap-2 mb-3">
                                        <div className="flex items-center gap-2">
                                            <span className="text-xs font-black uppercase tracking-wider text-slate-500">
                                                Question {idx + 1} {item.lessonTitle ? `· ${item.lessonTitle}` : ''}
                                            </span>
                                            {isContested && (
                                                <span className="rounded-full bg-amber-500 text-white px-2.5 py-0.5 text-[10px] font-black uppercase shadow-xs">
                                                    ⚠️ Contestée
                                                </span>
                                            )}
                                        </div>
                                        <span className="rounded-full bg-white border border-slate-200 px-3 py-1 text-xs font-black text-slate-700 shadow-xs">
                                            {answer.awardedPoints ?? (isItemCorrect ? item.points : 0)} / {item.points || 1} pt(s)
                                        </span>
                                    </div>

                                    {/* Champ de texte de l'énoncé modifiable en direct */}
                                    <div className="mb-4">
                                        <textarea
                                            value={promptsDraft[item.id] !== undefined ? promptsDraft[item.id] : item.prompt}
                                            onChange={(e) => setPromptsDraft({ ...promptsDraft, [item.id]: e.target.value })}
                                            className="w-full text-xs font-bold text-slate-800 bg-slate-50 hover:bg-white focus:bg-white border border-slate-200 focus:border-amber-400 rounded-xl p-3 transition resize-y focus:outline-none focus:ring-2 focus:ring-amber-200 leading-relaxed"
                                            rows={Math.max(2, Math.ceil(String(promptsDraft[item.id] ?? item.prompt ?? '').length / 90))}
                                            title="Énoncé du contrôle. Modifiez le texte ou les guillemets pour corriger l'attendu."
                                        />
                                        <div className="text-[10px] text-slate-400 font-semibold mt-1 flex items-center justify-between">
                                            <span>{item.type === 'fill' ? '💡 Modifiez directement les mots entre guillemets "..." pour corriger les attendus.' : '💡 Vous pouvez modifier l\'énoncé directement ici.'}</span>
                                            {promptsDraft[item.id] !== undefined && promptsDraft[item.id] !== item.prompt && (
                                                <span className="text-amber-600 font-black">● Texte modifié</span>
                                            )}
                                        </div>
                                    </div>

                                    {/* RENDU DE LA RÉPONSE DE L'ÉLÈVE (PROCHE DU SMARTPHONE ÉLÈVE) */}

                                    {/* 1. QCM */}
                                    {item.type === 'qcm' && (
                                        <div className="space-y-1.5">
                                            {(item.choices || []).map((choice, cIdx) => {
                                                const hasChosen = answer.value !== '' && answer.value !== null && answer.value !== undefined && Number.isFinite(Number(answer.value));
                                                const isChosen = hasChosen && Number(answer.value) === cIdx;
                                                const isCorrectChoice = Number(item.correctIndex) === cIdx;
                                                const isChoiceContested = isChosen && (isWholeContested || answer.contestStatus === 'pending');

                                                let pillStyle = 'bg-slate-50 border-slate-200 text-slate-700';
                                                if (isChosen && isItemCorrect) {
                                                    pillStyle = 'bg-emerald-50 border-emerald-400 text-emerald-950 font-black';
                                                } else if (isChosen && isChoiceContested) {
                                                    pillStyle = 'bg-amber-100 border-amber-400 text-amber-950 font-black shadow-sm';
                                                } else if (isChosen && !isItemCorrect) {
                                                    pillStyle = 'bg-rose-50 border-rose-400 text-rose-950 font-black';
                                                } else if (!isChosen && isCorrectChoice && !isItemCorrect) {
                                                    pillStyle = 'bg-emerald-50/70 border-dashed border-emerald-300 text-emerald-800 font-semibold';
                                                }

                                                return (
                                                    <div key={cIdx} className={`p-3 rounded-xl border text-xs flex items-center justify-between transition ${pillStyle}`}>
                                                        <div className="flex items-center gap-2">
                                                            <span className="font-black text-slate-400">{String.fromCharCode(65 + cIdx)}.</span>
                                                            <span>{choice}</span>
                                                        </div>
                                                        <div className="flex items-center gap-2">
                                                            {isChosen && <span className="text-[10px] font-black uppercase">(Choix élève)</span>}
                                                            {isChosen && isChoiceContested && <span className="px-2 py-0.5 rounded bg-amber-500 text-white text-[9px] font-black uppercase">⚠️ Contesté</span>}
                                                            {!isChosen && isCorrectChoice && !isItemCorrect && <span className="text-[10px] font-black text-emerald-600 uppercase">(Bonne réponse)</span>}
                                                            <button
                                                                type="button"
                                                                disabled={isRegradingAll || isCorrectChoice}
                                                                onClick={() => void handleSetQcmCorrectAnswer(item, cIdx)}
                                                                className="rounded-md border border-emerald-300 bg-white px-2 py-1 text-[9px] font-black uppercase text-emerald-700 hover:bg-emerald-600 hover:text-white disabled:cursor-default disabled:opacity-50"
                                                            >
                                                                {isCorrectChoice ? '✓ Bonne réponse' : 'Définir correcte'}
                                                            </button>
                                                        </div>
                                                    </div>
                                                );
                                            })}
                                        </div>
                                    )}

                                    {/* 2. TEXTE A TROUS (RENDU NATUREL EN PARAGRAPHE COMME CÔTÉ ÉLÈVE) */}
                                    {item.type === 'fill' && (() => {
                                        const currentPrompt = promptsDraft[item.id] !== undefined ? promptsDraft[item.id] : item.prompt;
                                        const segments = String(currentPrompt || '').split(/["“«][^"”»]+["”»]/g);
                                        const blankResults = answer.blankResults || [];
                                        const hasContest = isWholeContested || blankResults.some(b => b.contestStatus === 'pending');

                                        return (
                                            <div className="space-y-3">
                                                <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 text-sm leading-[2.6] text-slate-800 font-medium">
                                                    {segments.map((seg, sIdx) => {
                                                        const hasBlank = sIdx < segments.length - 1;
                                                        const blank = blankResults[sIdx] || {};
                                                        const isCorrect = blank.correct === true;
                                                        const isBlankContested = blank.contestStatus === 'pending' || (isWholeContested && !isCorrect);
                                                        const expected = (item.expectedAnswers || [])[sIdx] || blank.expected;

                                                        return (
                                                            <React.Fragment key={sIdx}>
                                                                <span>{seg}</span>
                                                                {hasBlank && (
                                                                    <span className="inline-flex items-center mx-1 align-middle">
                                                                        <span
                                                                            className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-xl text-xs font-black border transition ${
                                                                                isCorrect
                                                                                    ? 'bg-emerald-50 border-emerald-300 text-emerald-800'
                                                                                    : isBlankContested
                                                                                        ? 'bg-amber-100 border-amber-400 text-amber-950 shadow-sm'
                                                                                        : 'bg-rose-50 border-rose-300 text-rose-900'
                                                                            }`}
                                                                        >
                                                                            <span>
                                                                                {isCorrect ? '✓' : isBlankContested ? '⚠️' : '✗'}{' '}
                                                                                {blank.value || '(vide)'}
                                                                            </span>
                                                                            {!isCorrect && expected && (
                                                                                <span className="text-[11px] font-bold text-slate-500 ml-1">
                                                                                    (attendu: {expected})
                                                                                </span>
                                                                            )}
                                                                        </span>
                                                                    </span>
                                                                )}
                                                            </React.Fragment>
                                                        );
                                                    })}
                                                </div>

                                                {hasContest && (
                                                    <div className="p-3 bg-amber-50 rounded-xl border border-amber-300 flex flex-wrap items-center justify-between gap-2 animate-in">
                                                        <div className="text-xs text-amber-950 font-bold flex items-center gap-1">⚠️ L'élève conteste cette question.</div>
                                                        <div className="flex items-center gap-2">
                                                            <button
                                                                type="button"
                                                                onClick={() => handleDecideContest(viewingControlCopy.control._id, viewingControlCopy.copy.id, item.id, null, true)}
                                                                className="px-3 py-1 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-xs font-black shadow-sm"
                                                            >
                                                                ✓ Valider (+ points)
                                                            </button>
                                                            <button
                                                                type="button"
                                                                onClick={() => handleDecideContest(viewingControlCopy.control._id, viewingControlCopy.copy.id, item.id, null, false)}
                                                                className="px-3 py-1 bg-rose-600 hover:bg-rose-700 text-white rounded-lg text-xs font-black shadow-sm"
                                                            >
                                                                ✗ Refuser
                                                            </button>
                                                        </div>
                                                    </div>
                                                )}
                                            </div>
                                        );
                                    })()}

                                    {/* 3. QUESTION OUVERTE */}
                                    {item.type === 'target' && (
                                        <div className="space-y-2 text-xs">
                                            <div className={`p-3.5 rounded-xl border ${
                                                isItemCorrect
                                                    ? 'bg-emerald-50 border-emerald-300 text-emerald-950'
                                                    : (isWholeContested || answer.contestStatus === 'pending')
                                                        ? 'bg-amber-50 border-amber-400 text-amber-950 shadow-sm'
                                                        : 'bg-rose-50 border-rose-300 text-rose-950'
                                            }`}>
                                                <span className="font-black text-[10px] uppercase opacity-75">Réponse élève :</span>
                                                <div className="font-black text-sm mt-0.5">
                                                    {answer.value || <em className="opacity-50">Aucune réponse</em>}
                                                </div>
                                                {!isItemCorrect && (
                                                    <div className="text-[11px] font-bold text-slate-500 mt-2">
                                                        Attendu : {(item.expectedAnswers || []).join(' OU ') || (item.expectedKeywords || []).join(', ')}
                                                    </div>
                                                )}
                                            </div>

                                            {(isWholeContested || answer.contestStatus === 'pending') && (
                                                <div className="p-3 bg-amber-100 rounded-xl border border-amber-300 flex flex-wrap items-center justify-between gap-2">
                                                    <div className="font-black text-amber-900 text-xs">⚠️ L'élève conteste cette question.</div>
                                                    <div className="flex gap-2">
                                                        <button
                                                            type="button"
                                                            onClick={() => handleDecideContest(viewingControlCopy.control._id, viewingControlCopy.copy.id, item.id, null, true)}
                                                            className="px-3 py-1 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-xs font-black shadow-sm"
                                                        >
                                                            ✓ Valider (+ points)
                                                        </button>
                                                        <button
                                                            type="button"
                                                            onClick={() => handleDecideContest(viewingControlCopy.control._id, viewingControlCopy.copy.id, item.id, null, false)}
                                                            className="px-3 py-1 bg-rose-600 hover:bg-rose-700 text-white rounded-lg text-xs font-black shadow-sm"
                                                        >
                                                            ✗ Refuser
                                                        </button>
                                                    </div>
                                                </div>
                                            )}
                                        </div>
                                    )}
                                </div>
                            );
                        })}
                    </div>
                </div>
            </div>
        )}

        {appreciationOpen && (
            <div className="fixed inset-0 z-[113] flex items-center justify-center bg-slate-950/70 p-4" role="dialog" aria-modal="true" aria-label="Ajouter des appréciations">
                <div className="flex max-h-[94vh] w-full max-w-5xl flex-col overflow-hidden rounded-3xl bg-white shadow-2xl">
                    <div className="flex items-start justify-between gap-4 border-b border-slate-200 p-5">
                        <div>
                            <div className="text-xl font-black text-slate-900">💬 Ajouter des appréciations</div>
                            <p className="mt-1 text-xs font-semibold text-slate-500">Classe figée : <strong>{appreciationContext.className || className}</strong>. Collez une ligne « Nom Prénom : appréciation » ; l’ordre n’a aucune importance.</p>
                        </div>
                        <button type="button" onClick={() => setAppreciationOpen(false)} className="text-3xl font-black leading-none text-slate-400 hover:text-slate-800" aria-label="Fermer">×</button>
                    </div>
                    <div className="space-y-4 overflow-y-auto p-5">
                        <div className="grid gap-3 sm:grid-cols-3">
                            <label className="text-xs font-black text-slate-700 sm:col-span-2">Titre
                                <input value={appreciationDraft.title} onChange={(event) => setAppreciationDraft((draft) => ({ ...draft, title: event.target.value }))} className="mt-1 w-full rounded-xl border border-slate-300 p-3 text-sm" />
                            </label>
                            <label className="text-xs font-black text-slate-700">Date
                                <input type="date" value={appreciationDraft.date} onChange={(event) => setAppreciationDraft((draft) => ({ ...draft, date: event.target.value }))} className="mt-1 w-full rounded-xl border border-slate-300 p-3 text-sm" />
                            </label>
                        </div>
                        <label className="block text-xs font-black text-slate-700">Appréciations générées avec le nom de chaque élève
                            <textarea value={appreciationDraft.text} onChange={(event) => { setAppreciationError(''); setAppreciationDraft((draft) => ({ ...draft, text: event.target.value })); }} placeholder={'Antonella Alegria : Ensemble satisfaisant…\nVictoria Araujo : Résultats solides…'} className="mt-1 min-h-[320px] w-full resize-y rounded-2xl border-2 border-violet-200 bg-violet-50/40 p-4 font-mono text-sm outline-none focus:border-violet-500" />
                        </label>
                        <button type="button" onClick={() => void copyAppreciationPrompt()} className="w-full rounded-2xl border-2 border-indigo-300 bg-indigo-50 px-4 py-3 text-sm font-black text-indigo-800 transition hover:bg-indigo-100">
                            {appreciationPromptCopied ? '✅ Consigne et liste des élèves copiées' : '📋 Copier la consigne et la liste des élèves pour ChatGPT'}
                        </button>
                        {appreciationDraft.text.trim() && (() => {
                            const preview = parseAppreciations();
                            return <div className={`rounded-2xl border p-4 text-sm ${preview.errors.length ? 'border-amber-300 bg-amber-50 text-amber-950' : 'border-emerald-300 bg-emerald-50 text-emerald-950'}`}>
                                <div className="font-black">{preview.matched.length} appréciation(s) reconnue(s) sur {buildAppreciationStudentRoster().length}</div>
                                {preview.errors.length > 0 && <pre className="mt-3 whitespace-pre-wrap font-sans font-bold">{preview.errors.join('\n')}</pre>}
                            </div>;
                        })()}
                        {appreciationError && <pre className="whitespace-pre-wrap rounded-xl bg-red-50 p-3 text-sm font-bold text-red-700">{appreciationError}</pre>}
                    </div>
                    <div className="flex justify-end gap-3 border-t border-slate-200 p-4">
                        <button type="button" onClick={() => setAppreciationOpen(false)} className="rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-black text-slate-700">Annuler</button>
                        <button type="button" disabled={appreciationSaving} onClick={() => void createAppreciations()} className="rounded-xl bg-sky-600 px-5 py-2 text-xs font-black text-white hover:bg-sky-700 disabled:opacity-50">
                            {appreciationSaving ? 'Création…' : '✓ Créer le lot d’appréciations'}
                        </button>
                    </div>
                </div>
            </div>
        )}

        {manualGradeOpen && (
            <div className="fixed inset-0 z-[112] flex items-center justify-center bg-slate-950/70 p-4" role="dialog" aria-modal="true" aria-label="Ajouter des notes dictées">
                <div className="flex max-h-[92vh] w-full max-w-4xl flex-col overflow-hidden rounded-3xl bg-white shadow-2xl">
                    <div className="flex items-start justify-between gap-4 border-b border-slate-200 p-5">
                        <div>
                            <div className="text-xl font-black text-slate-900">➕ Ajouter une note</div>
                            <p className="mt-1 text-xs font-semibold text-slate-500">Collez la liste générée par ChatGPT. Un devoir fermé et exportable vers Pronote sera créé.</p>
                        </div>
                        <button type="button" onClick={() => setManualGradeOpen(false)} className="text-3xl font-black leading-none text-slate-400 hover:text-slate-800" aria-label="Fermer">×</button>
                    </div>
                    <div className="space-y-4 overflow-y-auto p-5">
                        <div className="grid gap-3 sm:grid-cols-3">
                            <label className="text-xs font-black text-slate-700 sm:col-span-2">Titre du devoir
                                <input value={manualGradeDraft.title} onChange={event => setManualGradeDraft(draft => ({ ...draft, title: event.target.value }))} placeholder="Ex. Interrogation chapitre 2" className="mt-1 w-full rounded-xl border border-slate-300 p-3 text-sm" />
                            </label>
                            <label className="text-xs font-black text-slate-700">Date
                                <input type="date" value={manualGradeDraft.date} onChange={event => setManualGradeDraft(draft => ({ ...draft, date: event.target.value }))} className="mt-1 w-full rounded-xl border border-slate-300 p-3 text-sm" />
                            </label>
                            <label className="text-xs font-black text-slate-700">Barème
                                <input type="number" min="1" max="100" step="0.5" value={manualGradeDraft.outOf} onChange={event => setManualGradeDraft(draft => ({ ...draft, outOf: event.target.value }))} className="mt-1 w-full rounded-xl border border-slate-300 p-3 text-sm" />
                            </label>
                        </div>
                        <div className="flex items-center justify-between gap-3">
                            <span className="text-xs font-black text-slate-700">Liste des notes</span>
                            <button
                                type="button"
                                onClick={collectParticipationGrades}
                                className="rounded-xl border border-sky-300 bg-sky-50 px-3 py-2 text-xs font-black text-sky-800 transition hover:bg-sky-100"
                            >
                                🟦 Notes de participation
                            </button>
                        </div>
                        <label className="block text-xs font-black text-slate-700">
                            <textarea
                                value={manualGradeDraft.text}
                                onChange={event => { setManualGradeError(''); setManualGradeDraft(draft => ({ ...draft, text: event.target.value })); }}
                                placeholder={'Antonella Alegria : 15\nVictoria Araujo : 12,5\nPedro Auda : 8/10'}
                                className="mt-1 min-h-[280px] w-full resize-y rounded-2xl border-2 border-violet-200 bg-violet-50/40 p-4 font-mono text-sm outline-none focus:border-violet-500"
                            />
                        </label>
                        <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs font-bold text-slate-700">
                            Format accepté : <code>Nom Prénom : note</code>, une ligne par élève. Les notes comme <code>8/10</code> sont automatiquement converties vers le barème choisi.
                        </div>
                        <button
                            type="button"
                            onClick={() => void copyManualGradePrompt()}
                            className="w-full rounded-2xl border-2 border-indigo-300 bg-indigo-50 px-4 py-3 text-sm font-black text-indigo-800 transition hover:bg-indigo-100"
                        >
                            {manualGradePromptCopied ? '✅ Prompt copié dans le presse-papiers' : '📋 Copier le prompt pour ChatGPT'}
                        </button>
                        {manualGradeDraft.text.trim() && (() => {
                            const preview = parseManualGrades();
                            return (
                                <div className={`rounded-2xl border p-4 text-sm ${preview.errors.length ? 'border-amber-300 bg-amber-50 text-amber-950' : 'border-emerald-300 bg-emerald-50 text-emerald-950'}`}>
                                    <div className="font-black">{preview.matched.length} élève(s) reconnu(s) sur {students.length}</div>
                                    {preview.matched.length > 0 && <div className="mt-2 flex flex-wrap gap-2">{preview.matched.map(row => <span key={row.studentId} className="rounded-full bg-white px-2 py-1 font-bold shadow-sm">{row.student.firstName} {row.student.lastName} : {row.score}</span>)}</div>}
                                    {preview.errors.length > 0 && <pre className="mt-3 whitespace-pre-wrap font-sans font-bold">{preview.errors.join('\n')}</pre>}
                                </div>
                            );
                        })()}
                        {manualGradeError && <pre className="whitespace-pre-wrap rounded-xl bg-red-50 p-3 text-sm font-bold text-red-700">{manualGradeError}</pre>}
                    </div>
                    <div className="flex justify-end gap-3 border-t border-slate-200 p-4">
                        <button type="button" onClick={() => setManualGradeOpen(false)} className="rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-black text-slate-700">Annuler</button>
                        <button type="button" disabled={manualGradeSaving} onClick={() => void createManualGradeControl()} className="rounded-xl bg-violet-600 px-5 py-2 text-xs font-black text-white hover:bg-violet-700 disabled:opacity-50">
                            {manualGradeSaving ? 'Création…' : '✓ Créer le devoir noté'}
                        </button>
                    </div>
                </div>
            </div>
        )}

        {pronoteModal && (
            <div className="fixed inset-0 z-[111] flex items-center justify-center bg-slate-950/70 p-4" role="dialog" aria-modal="true" aria-label="Préparer l'import Pronote">
                <div className="flex max-h-[90vh] w-full max-w-3xl flex-col overflow-hidden rounded-3xl bg-white shadow-2xl">
                    <div className="flex items-start justify-between gap-4 border-b border-slate-200 p-5">
                        <div>
                            <div className="text-xl font-black text-slate-900">📤 Préparer l’import Pronote</div>
                            <p className="mt-1 text-xs font-semibold text-slate-500">Un seul lot pour toute la classe. Rien n’est envoyé à Pronote automatiquement.</p>
                        </div>
                        <button type="button" onClick={() => setPronoteModal(null)} className="text-3xl font-black leading-none text-slate-400 hover:text-slate-800" aria-label="Fermer">×</button>
                    </div>
                    <div className="space-y-4 overflow-y-auto p-5">
                        <div className="rounded-xl border border-sky-200 bg-sky-50 p-3 text-sm font-bold text-sky-950">
                            Classe : {className || 'classe sélectionnée'} · Contrôle : {pronoteModal.title}
                        </div>
                        <div className="grid gap-3 sm:grid-cols-2">
                            <label className="text-xs font-black text-slate-700">Titre dans Pronote
                                <input value={pronoteDraft.title} onChange={(event) => setPronoteDraft((draft) => ({ ...draft, title: event.target.value }))} className="mt-1 w-full rounded-xl border border-slate-300 p-2 text-sm" />
                            </label>
                            <label className="text-xs font-black text-slate-700">Date
                                <input type="date" value={pronoteDraft.date} onChange={(event) => setPronoteDraft((draft) => ({ ...draft, date: event.target.value }))} className="mt-1 w-full rounded-xl border border-slate-300 p-2 text-sm" />
                            </label>
                            {norm(pronoteModal.subject || '') !== norm('APPRECIATIONS') && <label className="text-xs font-black text-slate-700">Coefficient
                                <input type="number" min="0" step="0.01" value={pronoteDraft.coefficient} onChange={(event) => setPronoteDraft((draft) => ({ ...draft, coefficient: event.target.value }))} className="mt-1 w-full rounded-xl border border-slate-300 p-2 text-sm" />
                            </label>}
                            {norm(pronoteModal.subject || '') !== norm('APPRECIATIONS') && <label className="text-xs font-black text-slate-700">Notation Pronote
                                <input type="number" min="1" max="100" step="0.5" value={pronoteDraft.outOf} onChange={(event) => setPronoteDraft((draft) => ({ ...draft, outOf: event.target.value }))} className="mt-1 w-full rounded-xl border border-slate-300 p-2 text-sm" />
                            </label>}
                        </div>
                        {pronotePrepared && (
                            <div className="rounded-2xl border border-emerald-300 bg-emerald-50 p-4 text-sm text-emerald-950">
                                <div className="font-black">✓ Lot prêt : {pronotePrepared.rows?.length || 0} {pronotePrepared.mode === 'appreciations' ? 'appréciation(s)' : `note(s) sur ${pronotePrepared.outOf}`}</div>
                                <p className="mt-1 font-semibold">Ouvrez dans Pronote la {pronotePrepared.mode === 'appreciations' ? 'colonne des appréciations et cliquez sur une case' : 'grille de ce devoir'}, puis cliquez sur l’icône CondaWeb pour importer le lot préparé.</p>
                            </div>
                        )}
                    </div>
                    <div className="flex flex-wrap justify-end gap-3 border-t border-slate-200 p-4">
                        <button type="button" onClick={() => setPronoteModal(null)} className="rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-black text-slate-700 hover:bg-slate-50">Fermer</button>
                        <button type="button" disabled={preparingPronote} onClick={() => void preparePronoteImport()} className="rounded-xl bg-sky-600 px-4 py-2 text-xs font-black text-white hover:bg-sky-700 disabled:opacity-50">
                            {preparingPronote ? 'Préparation…' : '📤 Préparer le lot Pronote'}
                        </button>
                    </div>
                </div>
            </div>
        )}

        {homeworkCorrection && (
            <div className="fixed inset-0 z-[31000] flex items-center justify-center bg-slate-950/70 p-4" role="dialog" aria-modal="true" aria-label="Correction IA du devoir">
                <div className="flex max-h-[88vh] w-full max-w-3xl flex-col overflow-hidden rounded-3xl bg-white shadow-2xl">
                    <div className={`flex items-start justify-between gap-4 border-b p-5 ${homeworkCorrection.provider === 'gemini' ? 'border-indigo-200 bg-indigo-600' : 'border-cyan-200 bg-cyan-700'}`}>
                        <div>
                            <div className="text-lg font-black text-white">{homeworkCorrection.provider === 'gemini' ? '✨ Correction Gemini' : '🤖 Correction Didak’bot'}</div>
                            <p className="mt-1 text-xs font-semibold text-white/80">{homeworkCorrection.title} · résultat indicatif, aucune note n’est modifiée</p>
                        </div>
                        <button type="button" onClick={() => setHomeworkCorrection(null)} className="text-3xl font-black leading-none text-white" aria-label="Fermer">×</button>
                    </div>
                    <div className="overflow-y-auto p-5">
                        {homeworkCorrection.loading ? (
                            <div className="rounded-xl bg-slate-50 p-6 text-center font-bold text-slate-500">Correction en cours…</div>
                        ) : homeworkCorrection.error ? (
                            <div className="rounded-xl border border-red-200 bg-red-50 p-4 font-semibold text-red-700">{homeworkCorrection.error}</div>
                        ) : typeof homeworkCorrection.result === 'string' ? (
                            <div className="whitespace-pre-wrap rounded-xl border border-slate-200 bg-slate-50 p-4 text-sm leading-relaxed text-slate-800">{homeworkCorrection.result}</div>
                        ) : (
                            <div className="space-y-3">
                                {homeworkCorrection.result?.grade && <div className="inline-flex rounded-lg bg-indigo-50 px-3 py-1.5 font-black text-indigo-800">Appréciation : {homeworkCorrection.result.grade}</div>}
                                <div className="whitespace-pre-wrap rounded-xl border border-slate-200 bg-slate-50 p-4 text-sm leading-relaxed text-slate-800">{homeworkCorrection.result?.feedback_fond || JSON.stringify(homeworkCorrection.result, null, 2)}</div>
                            </div>
                        )}
                    </div>
                </div>
            </div>
        )}

        {classHomeworkModal && (
            <div className="fixed inset-0 z-[32000] flex items-center justify-center bg-slate-950/75 p-4" role="dialog" aria-modal="true" aria-label="Copies du devoir pour la classe">
                <div className="flex max-h-[92vh] w-full max-w-6xl flex-col overflow-hidden rounded-3xl bg-white shadow-2xl">
                    <div className="flex items-start justify-between gap-4 border-b border-emerald-200 bg-emerald-700 p-5 text-white">
                        <div>
                            <h2 className="text-lg font-black">📄 {classHomeworkModal.homework?.title || 'Devoir'} · {className}</h2>
                            <p className="mt-1 text-xs font-semibold text-white/80">Copies et versions enregistrées pour tous les élèves de la classe</p>
                        </div>
                        <button type="button" onClick={() => !classCorrectionProvider && setClassHomeworkModal(null)} className="text-3xl font-black leading-none" aria-label="Fermer">×</button>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 bg-slate-50 p-4">
                        <button type="button" disabled={classHomeworkModal.loading || Boolean(classCorrectionProvider) || !classHomeworkModal.copies.some((row) => row.submission?.content)} onClick={() => void handleRunClassCorrections('gemini')} className="rounded-xl bg-indigo-600 px-4 py-2 text-xs font-black text-white hover:bg-indigo-700 disabled:opacity-50">
                            {classCorrectionProvider === 'gemini' ? `⏳ Gemini ${classHomeworkModal.completed}/${classHomeworkModal.copies.filter((row) => row.submission?.content).length}` : '✨ Corriger toute la classe avec Gemini'}
                        </button>
                        <button type="button" disabled={classHomeworkModal.loading || Boolean(classCorrectionProvider) || !classHomeworkModal.copies.some((row) => row.submission?.content)} onClick={() => void handleRunClassCorrections('didakbot')} className="rounded-xl bg-cyan-700 px-4 py-2 text-xs font-black text-white hover:bg-cyan-800 disabled:opacity-50">
                            {classCorrectionProvider === 'didakbot' ? `⏳ Didak’bot ${classHomeworkModal.completed}/${classHomeworkModal.copies.filter((row) => row.submission?.content).length}` : '🤖 Corriger toute la classe avec Didak’bot'}
                        </button>
                        <span className="ml-auto text-xs font-bold text-slate-500">{classHomeworkModal.copies.filter((row) => row.submission).length} copie(s) rendue(s) · {classHomeworkModal.copies.length} élève(s)</span>
                    </div>
                    <div className="space-y-3 overflow-y-auto p-4">
                        {classHomeworkModal.loading && <div className="p-8 text-center font-bold text-slate-500">Chargement des copies de la classe…</div>}
                        {!classHomeworkModal.loading && classHomeworkModal.error && <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm font-bold text-red-700">{classHomeworkModal.error}</div>}
                        {!classHomeworkModal.loading && classHomeworkModal.copies.map((row) => {
                            const copyText = String(row.submission?.content || row.submission?.draftContent || row.submission?.finalText || '').trim();
                            return (
                                <article key={extractId(row.student._id)} className="rounded-2xl border border-slate-200 bg-white p-4">
                                    <div className="flex flex-wrap items-center justify-between gap-2">
                                        <h3 className="font-black text-slate-800">{row.student.firstName} {row.student.lastName}</h3>
                                        <div className="flex flex-wrap items-center gap-2">
                                            {(classHomeworkModal.homework?.didakbotAssignments || []).some((item) => String(item.studentId) === String(extractId(row.student._id || row.student.id)) && item.sessionCode) && (
                                                <button type="button" onClick={() => openStudentHomeworkChat(classHomeworkModal.homework, row.student)} className="rounded-lg border border-cyan-200 bg-cyan-50 px-3 py-1.5 text-[10px] font-black text-cyan-800 hover:bg-cyan-100">
                                                    🤖 Voir l’historique IA
                                                </button>
                                            )}
                                            {!row.subId ? <span className="rounded-full bg-slate-100 px-3 py-1 text-[10px] font-black text-slate-500">PAS ENCORE RENDU</span> : (
                                                <span className="rounded-full bg-emerald-100 px-3 py-1 text-[10px] font-black text-emerald-700">COPIE ENREGISTRÉE</span>
                                            )}
                                        </div>
                                    </div>
                                    {row.resultError && <div className="mt-2 rounded-lg bg-red-50 p-2 text-xs font-bold text-red-700">{row.resultError}</div>}
                                    {copyText && <details className="mt-3">
                                        <summary className="cursor-pointer text-xs font-black text-emerald-800">Voir la copie enregistrée</summary>
                                        <div className="mt-2 max-h-64 overflow-y-auto whitespace-pre-wrap rounded-xl bg-slate-50 p-3 text-xs leading-relaxed text-slate-700">{copyText}</div>
                                    </details>}
                                    {row.submission?.draftContent && <details className="mt-2"><summary className="cursor-pointer text-xs font-bold text-indigo-700">Dernière version du brouillon</summary><div className="mt-2 max-h-52 overflow-y-auto whitespace-pre-wrap rounded-xl bg-indigo-50 p-3 text-xs">{row.submission.draftContent}</div></details>}
                                    {row.submission?.aiConversationLog && <details className="mt-2"><summary className="cursor-pointer text-xs font-bold text-slate-600">Échange IA enregistré</summary><div className="mt-2 max-h-40 overflow-y-auto whitespace-pre-wrap rounded-xl bg-slate-50 p-3 text-xs">{row.submission.aiConversationLog}</div></details>}
                                    {row.result && <div className={`mt-3 rounded-xl border p-3 ${classHomeworkModal.provider === 'gemini' ? 'border-indigo-200 bg-indigo-50' : 'border-cyan-200 bg-cyan-50'}`}>
                                        <div className="mb-1 text-[10px] font-black uppercase text-slate-500">{classHomeworkModal.provider === 'gemini' ? 'Correction Gemini' : 'Correction Didak’bot'}</div>
                                        {typeof row.result === 'string' ? <div className="whitespace-pre-wrap text-sm leading-relaxed text-slate-800">{row.result}</div> : <><div className="text-sm font-black text-slate-800">{row.result.grade ? `Appréciation : ${row.result.grade}` : ''}</div><div className="whitespace-pre-wrap text-sm leading-relaxed text-slate-700">{row.result.feedback_fond || JSON.stringify(row.result, null, 2)}</div></>}
                                    </div>}
                                </article>
                            );
                        })}
                    </div>
                    <div className="flex justify-end border-t border-slate-200 p-4"><button type="button" disabled={Boolean(classCorrectionProvider)} onClick={() => setClassHomeworkModal(null)} className="rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-black text-slate-700 disabled:opacity-50">Fermer</button></div>
                </div>
            </div>
        )}

        {aiContestModal && (
            <div className="fixed inset-0 z-[110] flex items-center justify-center bg-slate-950/70 p-4" role="dialog" aria-modal="true" aria-label="Correction IA des contestations">
                <div className="flex max-h-[90vh] w-full max-w-5xl flex-col overflow-hidden rounded-3xl bg-white shadow-2xl">
                    <div className="flex items-start justify-between gap-4 border-b border-slate-200 p-5">
                        <div>
                            <div className="text-lg font-black text-slate-900">🤖 Correction IA des contestations</div>
                            <p className="mt-1 text-xs font-semibold text-slate-500">
                                {aiContestModal.mode === 'export'
                                    ? 'Le JSON a été copié. Collez-le dans votre IA, puis demandez-lui de renvoyer uniquement le format imposé.'
                                    : 'Collez ici uniquement le JSON renvoyé par l’IA. Seules les contestations listées seront modifiées.'}
                            </p>
                        </div>
                        <button type="button" onClick={() => setAiContestModal(null)} className="text-3xl font-black leading-none text-slate-400 hover:text-slate-800" aria-label="Fermer">×</button>
                    </div>
                    <div className="space-y-3 overflow-y-auto p-5">
                        <div className="rounded-xl border border-indigo-200 bg-indigo-50 p-3 text-xs font-semibold leading-relaxed text-indigo-950">
                            Règle transmise à l’IA : ne pas pénaliser les fautes d’orthographe, accents, majuscules, articles, ponctuation ou espaces si le savoir est démontré. Elle décide uniquement des réponses contestées.
                        </div>
                        <textarea
                            value={aiContestText}
                            onChange={(event) => setAiContestText(event.target.value)}
                            readOnly={aiContestModal.mode === 'export'}
                            spellCheck={false}
                            className="min-h-[390px] w-full rounded-2xl border border-slate-300 bg-slate-950 p-4 font-mono text-xs leading-relaxed text-emerald-300 outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-200"
                            aria-label={aiContestModal.mode === 'export' ? 'JSON à envoyer à l’IA' : 'JSON de décision de l’IA'}
                        />
                    </div>
                    <div className="flex flex-wrap justify-end gap-3 border-t border-slate-200 p-4">
                        {aiContestModal.mode === 'export' ? (
                            <button type="button" onClick={() => navigator.clipboard?.writeText(aiContestText)} className="rounded-xl bg-indigo-600 px-4 py-2 text-xs font-black text-white hover:bg-indigo-700">
                                📋 Copier le JSON
                            </button>
                        ) : (
                            <button type="button" disabled={applyingAiDecisions} onClick={() => void applyAiContestDecisions()} className="rounded-xl bg-emerald-600 px-4 py-2 text-xs font-black text-white hover:bg-emerald-700 disabled:opacity-50">
                                {applyingAiDecisions ? 'Traitement…' : '✓ Appliquer les décisions IA'}
                            </button>
                        )}
                        <button type="button" onClick={() => setAiContestModal(null)} className="rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-black text-slate-700 hover:bg-slate-50">Fermer</button>
                    </div>
                </div>
            </div>
        )}
    </>
  );
}
