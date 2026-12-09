// @signatures: ClassroomManager, addBehavior, changeGrid, getMyStats, handleDragOver, handleDragStart, handleDrop, handleFileSelect, handleOpenStudent, loadData, moveStudentTo, renderGrid, renderHeaders, renderList, toggleSeparator
import React, { useState, useEffect, useRef, useMemo } from 'react';
import './ClassroomManager.css';
import { startSpeechRecognitionWithFallback } from '../../../utils/speechRecognitionWithFallback';
import ScanCaptureModal from './ScanCaptureModal';
import ScanGalleryModal from './ScanGalleryModal';

const LearningReferenceBadges = ({ student }) => (Array.isArray(student?.learningReferences) ? student.learningReferences : []).map((learning) => (
    <span
        key={learning.id}
        className={`learning-reference learning-reference-${learning.status || 'red'}`}
        title={`${learning.number} — ${learning.title} : ${learning.percent}% validé`}
    >{learning.number}</span>
));

export default function ClassroomManager({ globalClassId, user, activeTerm = 1 }) {
    const [students, setStudents] = useState([]);
    const [gridSize, setGridSize] = useState({ cols: 6, rows: 6 });
    const [separators, setSeparators] = useState([]);
    const [selectedStudent, setSelectedStudent] = useState(null);
    const [isAddingScore, setIsAddingScore] = useState(false);
    const [newScoreInput, setNewScoreInput] = useState('');
    const [loading, setLoading] = useState(true);
    const [iaLoading, setIaLoading] = useState(false);
    const [importPanelOpen, setImportPanelOpen] = useState(false);
    const [sheetUrl, setSheetUrl] = useState('');

    // UI STATES
    const [viewMode, setViewMode] = useState('PLAN');
    const [searchTerm, setSearchTerm] = useState("");
    const [planFinder, setPlanFinder] = useState("");
    const [frenchMode, setFrenchMode] = useState(false);
    const [frenchStudentIds, setFrenchStudentIds] = useState([]);
    const [frenchExpression, setFrenchExpression] = useState("");
    const [frenchKeywords, setFrenchKeywords] = useState([]);
    const [frenchErrorMode, setFrenchErrorMode] = useState(false);
    const [frenchCorrectExpression, setFrenchCorrectExpression] = useState("");
    const [frenchGrammarRule, setFrenchGrammarRule] = useState("");
    const [frenchIncorrectWords, setFrenchIncorrectWords] = useState([]);
    const [frenchSaving, setFrenchSaving] = useState(false);
    const [voiceSupported, setVoiceSupported] = useState(false);
    const [voiceListening, setVoiceListening] = useState(false);

    // Scan & Photos Classe / Élève
    const [classroomInfo, setClassroomInfo] = useState(null);
    const [scanCaptureOpen, setScanCaptureOpen] = useState(false);
    const [scanGalleryOpen, setScanGalleryOpen] = useState(false);
    const [scanTargetStudent, setScanTargetStudent] = useState(null);
    const [studentIdsWithScans, setStudentIdsWithScans] = useState([]);
    const [studentVocabularyView, setStudentVocabularyView] = useState('');
    const [studentVocabulary, setStudentVocabulary] = useState([]);
    const [studentVocabularyBusy, setStudentVocabularyBusy] = useState(false);
    const [studentVocabularyError, setStudentVocabularyError] = useState('');
    const [studentVocabularyDraft, setStudentVocabularyDraft] = useState('');
    const [studentVocabularyCorrect, setStudentVocabularyCorrect] = useState('');
    const [studentVocabularyExplanation, setStudentVocabularyExplanation] = useState('');

    const handleOpenScanCapture = (targetStudent = null) => {
        setScanTargetStudent(targetStudent || selectedStudent || null);
        setScanCaptureOpen(true);
    };

    const handleOpenScanGallery = (targetStudent = null) => {
        setScanTargetStudent(targetStudent || selectedStudent || null);
        setScanGalleryOpen(true);
    };

    const loadStudentVocabulary = async (student) => {
        const studentId = String(student?._id || student?.id || '');
        if (!studentId) return;
        setStudentVocabularyView('list');
        setStudentVocabularyBusy(true);
        setStudentVocabularyError('');
        try {
            const response = await fetch(`/api/eleve/dil/${encodeURIComponent(studentId)}/vocabulary`);
            const data = await response.json().catch(() => []);
            if (!response.ok) throw new Error(data?.error || 'Impossible de charger les mots.');
            setStudentVocabulary(Array.isArray(data) ? data : []);
        } catch (error) {
            setStudentVocabularyError(error.message || 'Impossible de charger les mots.');
        } finally {
            setStudentVocabularyBusy(false);
        }
    };

    const addStudentVocabulary = async () => {
        const incorrectSentence = studentVocabularyDraft.trim();
        const correctedSentence = studentVocabularyCorrect.trim();
        const studentId = String(selectedStudent?._id || selectedStudent?.id || '');
        const isLevelAddition = studentVocabularyView === 'level-add';
        if (!incorrectSentence || !correctedSentence || (!isLevelAddition && !studentId) || studentVocabularyBusy) return;
        setStudentVocabularyBusy(true);
        setStudentVocabularyError('');
        try {
            const response = await fetch(isLevelAddition ? '/api/eleve/dil/level/correction-pair' : `/api/eleve/dil/${encodeURIComponent(studentId)}/correction-pair`, {
                method: 'POST', headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ classId: globalClassId, incorrectSentence, correctedSentence, grammarRule: studentVocabularyExplanation.trim() })
            });
            const saved = await response.json().catch(() => ({}));
            if (!response.ok) throw new Error(saved?.error || 'Enregistrement impossible.');
            if (isLevelAddition) {
                setStudentVocabularyDraft('');
                setStudentVocabularyCorrect('');
                setStudentVocabularyExplanation('');
                setStudentVocabularyView('');
                alert(`Expression ajoutée à ${saved.studentCount || 0} élève${saved.studentCount > 1 ? 's' : ''} du niveau ${saved.level || ''}.`);
                return;
            }
            setStudentVocabulary((previous) => [saved.pair, ...previous.filter((word) => String(word.incorrectSentence || '').toLocaleLowerCase() !== incorrectSentence.toLocaleLowerCase())]);
            setStudentVocabularyDraft('');
            setStudentVocabularyCorrect('');
            setStudentVocabularyExplanation('');
            setStudentVocabularyView('list');
        } catch (error) {
            setStudentVocabularyError(error.message || 'Enregistrement impossible.');
        } finally {
            setStudentVocabularyBusy(false);
        }
    };

    const openStudentFrenchBot = async () => {
        const studentId = String(selectedStudent?._id || selectedStudent?.id || '');
        if (!studentId) return;
        try {
            const response = await fetch(`/api/eleve/dil/${encodeURIComponent(studentId)}/french-help-bot`);
            const data = await response.json().catch(() => ({}));
            if (!response.ok || !data.url) throw new Error(data.error || 'Bot français indisponible.');
            window.open(data.url, '_blank', 'noopener,noreferrer');
        } catch (error) { setStudentVocabularyError(error.message); }
    };

    const [showNoteInput, setShowNoteInput] = useState(false);
    const [isEditingNickname, setIsEditingNickname] = useState(false);
    const [currentNote, setCurrentNote] = useState("");
    const [currentNickname, setCurrentNickname] = useState("");
    const [incompleteWorkText, setIncompleteWorkText] = useState("");
    const [incompletePunishmentText, setIncompletePunishmentText] = useState("");
    const [incompleteSavedFeedback, setIncompleteSavedFeedback] = useState(false);
    const incompleteDebounceTimerRef = useRef(null);
    const isTogglingDebtRef = useRef(false);
    const incompletePanelRef = useRef(null);
    const [swapSource, setSwapSource] = useState(null);
    const [isSwapMode, setIsSwapMode] = useState(false);
    const [actionFlash, setActionFlash] = useState('');
    const [classScoreBusy, setClassScoreBusy] = useState(false);
    const [pepitoPosition, setPepitoPosition] = useState(0);
    const [pepitoBusy, setPepitoBusy] = useState(false);
    const [activePlanNumber, setActivePlanNumber] = useState(1);
    const planSwitchRequestRef = useRef(false);
    const penaltyLogRef = useRef({});
    const [draggingId, setDraggingId] = useState(null);
    const [dragOverCell, setDragOverCell] = useState(null);
    const [dragPosition, setDragPosition] = useState(null);
    const seatDragRef = useRef(null);

    // Projection miroir au tableau (contrôle depuis le smartphone)
    const [classPlanProjected, setClassPlanProjected] = useState(false);
    const [togglingPlan, setTogglingPlan] = useState(false);

    // Notification de classe (mémo devoirs)
    const [notifModalOpen, setNotifModalOpen] = useState(false);
    const [notifText, setNotifText] = useState('');
    const [notifSending, setNotifSending] = useState(false);
    const [notifListening, setNotifListening] = useState(false);
    const [activeNotif, setActiveNotif] = useState(null); // { text, createdAt }
    const notifSpeechRef = useRef(null);

    useEffect(() => {
        if (!globalClassId) return;
        let mounted = true;
        const checkActiveRemote = async () => {
            try {
                const res = await fetch(`/api/classroom/bridge-state/${encodeURIComponent(globalClassId)}`, { cache: 'no-store' });
                const data = await res.json().catch(() => ({}));
                if (mounted && res.ok) {
                    setClassPlanProjected(data?.classPlanVisible === true);
                    if (!planSwitchRequestRef.current) setActivePlanNumber(Number(data?.activePlanNumber) === 2 ? 2 : 1);
                    setPepitoPosition(Math.max(-4, Math.min(4, Number(data?.pepitoPosition) || 0)));
                    const serverNotif = data?.classNotification || null;
                    setActiveNotif(serverNotif);
                }
            } catch (_) {}
        };
        checkActiveRemote();
        const interval = window.setInterval(checkActiveRemote, 10000);
        return () => {
            mounted = false;
            window.clearInterval(interval);
        };
    }, [globalClassId]);

    const selectActivePlan = async (planNumber) => {
        const nextPlan = Number(planNumber) === 2 ? 2 : 1;
        if (!globalClassId || nextPlan === activePlanNumber || planSwitchRequestRef.current) return;
        planSwitchRequestRef.current = true;
        const previousPlan = activePlanNumber;
        setActivePlanNumber(nextPlan);
        try {
            const response = await fetch(`/api/classroom/${encodeURIComponent(globalClassId)}/bridge-plan`, {
                method: 'PUT', headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ activePlanNumber: nextPlan })
            });
            const data = await response.json().catch(() => ({}));
            if (!response.ok) throw new Error(data?.error || 'Impossible de changer de plan');
            setActivePlanNumber(Number(data.activePlanNumber) === 2 ? 2 : 1);
        } catch (_) {
            setActivePlanNumber(previousPlan);
        } finally {
            planSwitchRequestRef.current = false;
        }
    };

    const toggleTableauPlan = async () => {
        if (!globalClassId || togglingPlan) return;
        setTogglingPlan(true);
        const requestedVisible = !classPlanProjected;
        setClassPlanProjected(requestedVisible);
        try {
            const res = await fetch(`/api/classroom/${encodeURIComponent(globalClassId)}/bridge-plan`, {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ visible: requestedVisible })
            });
            const data = await res.json().catch(() => ({}));
            if (res.ok) {
                setClassPlanProjected(data.classPlanVisible === true);
            } else {
                setClassPlanProjected(!requestedVisible);
            }
        } catch (_) { setClassPlanProjected(!requestedVisible); }
        finally {
            setTogglingPlan(false);
        }
    };

    const sendNotif = async () => {
        if (!globalClassId || !notifText.trim() || notifSending) return;
        setNotifSending(true);
        try {
            const res = await fetch(`/api/classroom/${encodeURIComponent(globalClassId)}/notification`, {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ text: notifText.trim() })
            });
            const data = await res.json().catch(() => ({}));
            if (res.ok) {
                setActiveNotif(data.classNotification || null);
                setNotifModalOpen(false);
                setNotifText('');
            }
        } catch (_) {}
        finally { setNotifSending(false); }
    };

    const deleteNotif = async () => {
        if (!globalClassId || notifSending) return;
        setNotifSending(true);
        try {
            const res = await fetch(`/api/classroom/${encodeURIComponent(globalClassId)}/notification`, { method: 'DELETE' });
            if (res.ok) {
                setActiveNotif(null);
                setNotifModalOpen(false);
                setNotifText('');
            }
        } catch (_) {}
        finally { setNotifSending(false); }
    };

    const toggleNotifMic = () => {
        if (!voiceSupported) return;
        if (notifListening) {
            notifSpeechRef.current?.stop?.();
            notifSpeechRef.current = null;
            setNotifListening(false);
            return;
        }
        setNotifListening(true);
        notifSpeechRef.current = startSpeechRecognitionWithFallback({
            lang: 'fr-FR', continuous: false, interimResults: false, fallbackDurationMs: 8000,
            onResult: (transcript, isFinal) => {
                if (isFinal) {
                    setNotifText((prev) => (prev.trim() ? prev.trim() + ' ' + transcript : transcript));
                    setNotifListening(false);
                    notifSpeechRef.current = null;
                }
            },
            onEnd: () => { setNotifListening(false); notifSpeechRef.current = null; },
            onError: () => { setNotifListening(false); notifSpeechRef.current = null; }
        });
    };

    const renderProjectorButton = () => (
        <button
            type="button"
            className={`cm-projector-btn ${classPlanProjected ? 'active' : ''}`}
            onClick={toggleTableauPlan}
            disabled={togglingPlan}
            title={classPlanProjected ? 'Plan miroir affiché au tableau · Toucher pour masquer' : 'Afficher le plan miroir des élèves au tableau'}
        >
            <span className="cm-projector-icon">{classPlanProjected ? '🔴' : '📽️'}</span>
            <span className="cm-projector-label">{classPlanProjected ? 'T ON' : 'T'}</span>
        </button>
    );
    const fileInputRef = useRef(null);
    const speechRecognitionRef = useRef(null);
    const keepListeningRef = useRef(false);
    const currentViewModeRef = useRef('PLAN');
    const lastVoiceValueRef = useRef({ PLAN: '', LIST: '' });
    const actionHoldTimerRef = useRef(null);
    const actionHoldModeRef = useRef('idle');
    const behaviorRepeatDelayRef = useRef(null);
    const behaviorRepeatIntervalRef = useRef(null);
    const behaviorRepeatStudentRef = useRef(null);
    const behaviorRepeatDidRepeatRef = useRef(false);
    const behaviorRepeatBusyRef = useRef(false);
    const studentLongPressTimerRef = useRef(null);
    const studentLongPressTriggeredRef = useRef('');
    const suppressStudentClickUntilRef = useRef(0);

    const myId = user ? (user._id || user.id) : null;
    const isPunishmentLate = (student) => {
        if (!student) return false;
        if (student.punishmentStatus === 'LATE') return true;
        if (student.punishmentStatus !== 'PENDING' || !student.punishmentDueDate) return false;
        const dueTs = new Date(student.punishmentDueDate).getTime();
        return Number.isFinite(dueTs) && dueTs <= Date.now();
    };

    const loadData = async () => {
        if (!globalClassId) return;
        try {
            const resClass = await fetch(`/api/classroom/${globalClassId}`);
            if (resClass.ok) {
                const clsInfo = await resClass.json();
                setClassroomInfo(clsInfo);
                const selectedLayout = activePlanNumber === 2 ? (clsInfo.layout2 || clsInfo.layout) : clsInfo.layout;
                if (selectedLayout) {
                    setSeparators(selectedLayout.separators || []);
                    setGridSize({
                        cols: selectedLayout.cols || 6,
                        rows: selectedLayout.rows || 6
                    });
                }
            }
            const query = new URLSearchParams({ plan: String(activePlanNumber) });
            if (myId) query.set('teacherId', String(myId));
            const queryParams = `?${query.toString()}`;
            const res = await fetch(`/api/classroom/plan/${globalClassId}${queryParams}`);

            if (res.ok) {
                const data = await res.json();
                const nextStudents = (Array.isArray(data) ? data : data?.students || []).filter(s => s?.isTestAccount !== true && !/^test$/i.test(s?.lastName || ''));
                if (activePlanNumber === 2 && data?.layout) {
                    setSeparators(data.layout.separators || []);
                    setGridSize({ cols: Number(data.layout.cols) || 6, rows: Number(data.layout.rows) || 6 });
                }
                setStudents(nextStudents);
                setSelectedStudent((current) => {
                    if (!current?._id) return current;
                    return nextStudents.find((student) => String(student._id) === String(current._id)) || current;
                });
            }
            const scansRes = await fetch(`/api/classroom/scans?classId=${encodeURIComponent(globalClassId)}&limit=200`);
            if (scansRes.ok) {
                const scansData = await scansRes.json();
                setStudentIdsWithScans(Array.from(new Set(
                    (scansData.scans || []).map((scan) => String(scan.studentId || '')).filter(Boolean)
                )));
            }
        } catch(e) { console.error(e); }
        setLoading(false);
    };

    const highlightStudentOnBoard = async (student) => {
        if (!student?._id) return;
        const displayName = getDisplayName(student);
        try {
            await fetch(`/api/classroom/${globalClassId}/live-action`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ action: 'highlight', studentName: displayName })
            });
            setActionFlash('highlight');
        } catch (e) {
            console.error(e);
        }
    };

    useEffect(() => { loadData(); }, [globalClassId, myId, activePlanNumber]);

    // Tant que le plan est projeté, relire régulièrement le plan enregistré :
    // un déplacement fait depuis un autre appareil apparaît ainsi au tableau.
    useEffect(() => {
        if (!classPlanProjected || !globalClassId) return undefined;
        const interval = window.setInterval(() => void loadData(), 10000);
        return () => window.clearInterval(interval);
    }, [classPlanProjected, globalClassId, myId]);

    useEffect(() => {
        currentViewModeRef.current = viewMode;
    }, [viewMode]);

    useEffect(() => {
        setVoiceSupported(Boolean((window.SpeechRecognition || window.webkitSpeechRecognition) || (navigator?.mediaDevices?.getUserMedia && window.MediaRecorder)));
        return () => { speechRecognitionRef.current?.stop?.(); speechRecognitionRef.current = null; };
    }, []);

    const toggleVoiceFinder = () => {
        if (!voiceSupported) return;
        if (voiceListening) {
            keepListeningRef.current = false;
            try { speechRecognitionRef.current.stop(); } catch (_) {}
            if (frenchMode) {
                lastVoiceValueRef.current.PLAN = String(frenchExpression || '');
            } else if (currentViewModeRef.current === 'PLAN') {
                setPlanFinder('');
                lastVoiceValueRef.current.PLAN = '';
            } else {
                setSearchTerm('');
                lastVoiceValueRef.current.LIST = '';
            }
            setVoiceListening(false);
            return;
        }
        if (frenchMode) {
            lastVoiceValueRef.current.PLAN = String(frenchExpression || '');
        } else if (currentViewModeRef.current === 'PLAN') {
            lastVoiceValueRef.current.PLAN = String(planFinder || '');
        } else {
            lastVoiceValueRef.current.LIST = String(searchTerm || '');
        }
        keepListeningRef.current = true;
        speechRecognitionRef.current = startSpeechRecognitionWithFallback({
            lang: 'fr-FR', continuous: true, interimResults: true, fallbackDurationMs: 8000,
            onStart: () => setVoiceListening(true),
            onResult: (transcript) => {
                if (frenchMode) { setFrenchExpression(transcript); setFrenchKeywords([]); }
                else if (currentViewModeRef.current === 'PLAN') { setPlanFinder(transcript); lastVoiceValueRef.current.PLAN = transcript; }
                else { setSearchTerm(transcript); lastVoiceValueRef.current.LIST = transcript; }
            },
            onError: () => setVoiceListening(false),
            onEnd: () => { setVoiceListening(false); speechRecognitionRef.current = null; }
        });
    };

    const toggleSeparator = async (colIndex) => { let newSeps = [...separators]; if (newSeps.includes(colIndex)) newSeps = newSeps.filter(s => s !== colIndex); else newSeps.push(colIndex); setSeparators(newSeps); try { await fetch('/api/classroom/layout', { method: 'POST', headers: {'Content-Type':'application/json'}, body: JSON.stringify({ classId: globalClassId, planNumber: activePlanNumber, separators: newSeps }) }); } catch(e){} };
    const changeGrid = async (dC, dR) => {
        const newSize = { cols: Math.max(2, gridSize.cols + dC), rows: Math.max(2, gridSize.rows + dR) };
        setGridSize(newSize);
        try {
            const response = await fetch('/api/classroom/layout', {
                method: 'POST',
                headers: {'Content-Type':'application/json'},
                body: JSON.stringify({ classId: globalClassId, planNumber: activePlanNumber, cols: newSize.cols, rows: newSize.rows })
            });
            if (!response.ok) throw new Error('Enregistrement du plan impossible');
            await loadData();
        } catch(e) {}
    };
    const commitStudentDrop = async (sId, x, y) => {
        if (!sId || !isSwapMode || String(swapSource?._id || '') !== String(sId)) return;
        const movedStudent = students.find(s => String(s._id) === String(sId));
        if (!movedStudent) return;
        if (movedStudent.seatX === x && movedStudent.seatY === y) {
            setDraggingId(null);
            setDragPosition(null);
            setSwapSource(null);
            setIsSwapMode(false);
            return;
        }
        const oldX = movedStudent.seatX;
        const oldY = movedStudent.seatY;
        const targetStudent = students.find(s => s.seatX === x && s.seatY === y && String(s._id) !== String(sId));

        if (targetStudent) {
            setStudents(prev => prev.map(s => {
                if (String(s._id) === String(sId)) return { ...s, seatX: x, seatY: y };
                if (String(s._id) === String(targetStudent._id)) return { ...s, seatX: oldX, seatY: oldY };
                return s;
            }));
            try {
                const response = await fetch('/api/classroom/move', {
                    method: 'POST',
                    headers: {'Content-Type': 'application/json'},
                    body: JSON.stringify({
                        studentId: sId,
                        classId: globalClassId,
                        planNumber: activePlanNumber,
                        x,
                        y,
                        swapStudentId: targetStudent._id,
                        swapX: oldX,
                        swapY: oldY
                    })
                });
                if (!response.ok) throw new Error('Échange de places impossible');
            } catch(err) { loadData(); }
        } else {
            setStudents(prev => prev.map(s => String(s._id) === String(sId) ? { ...s, seatX: x, seatY: y } : s));
            try {
                const response = await fetch('/api/classroom/move', {
                    method: 'POST',
                    headers: {'Content-Type': 'application/json'},
                    body: JSON.stringify({ studentId: sId, classId: globalClassId, planNumber: activePlanNumber, x, y })
                });
                if (!response.ok) throw new Error('Déplacement impossible');
            } catch(err) { loadData(); }
        }
        setDraggingId(null);
        setDragPosition(null);
        setSwapSource(null);
        setIsSwapMode(false);
    };
    const handleStudentPointerMove = (event) => {
        const activeDrag = seatDragRef.current;
        if (!activeDrag || activeDrag.pointerId !== event.pointerId) return;
        event.preventDefault();
        if (!activeDrag.moved && Math.hypot(event.clientX - activeDrag.startX, event.clientY - activeDrag.startY) > 7) {
            activeDrag.moved = true;
        }
        if (!activeDrag.moved) return;
        setDragPosition(position => position ? { ...position, x: event.clientX, y: event.clientY } : position);
        const target = document.elementFromPoint(event.clientX, event.clientY)?.closest('[data-seat-x][data-seat-y]');
        activeDrag.hoverTarget = target ? {
            x: Number(target.dataset.seatX),
            y: Number(target.dataset.seatY)
        } : null;
        setDragOverCell(target ? `${target.dataset.seatX}-${target.dataset.seatY}` : null);
    };
    const handleStudentPointerUp = (event) => {
        stopStudentLongPress();
        const activeDrag = seatDragRef.current;
        if (!activeDrag || activeDrag.pointerId !== event.pointerId) return;
        if (activeDrag.moved) {
            event.preventDefault();
            event.stopPropagation();
            suppressStudentClickUntilRef.current = Date.now() + 700;
        }
        const target = document.elementFromPoint(event.clientX, event.clientY)?.closest('[data-seat-x][data-seat-y]');
        const dropTarget = target
            ? { x: Number(target.dataset.seatX), y: Number(target.dataset.seatY) }
            : activeDrag.hoverTarget;
        seatDragRef.current = null;
        setDragOverCell(null);
        setDraggingId(null);
        setDragPosition(null);
        if (activeDrag.moved && dropTarget) {
            void commitStudentDrop(activeDrag.studentId, dropTarget.x, dropTarget.y);
        }
    };
    const handleFileSelect = async (e) => {
        const file = e.target.files[0];
        if (!file) return;
        if (!confirm(`Analyser et appliquer le plan « ${file.name} » ?`)) return;
        setIaLoading(true);
        const formData = new FormData();
        formData.append('file', file);
        formData.append('classId', globalClassId);
        try {
            const response = await fetch('/api/classroom/import-plan', { method: 'POST', body: formData });
            const data = await response.json().catch(() => ({}));
            if (!response.ok) throw new Error(data?.error || 'Import impossible.');
            setImportPanelOpen(false);
            await loadData();
            alert(data?.message || `Plan importé : ${data?.count || 0} élève(s) placé(s).`);
        } catch(error) { alert(error.message || 'Erreur pendant l’import du plan.'); }
        setIaLoading(false);
        e.target.value = null;
    };
    const handleSheetImport = async () => {
        if (!sheetUrl.trim()) return alert('Colle le lien Google Sheets.');
        setIaLoading(true);
        try {
            const response = await fetch('/api/classroom/import-plan-sheet', {
                method: 'POST', headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ classId: globalClassId, sheetUrl: sheetUrl.trim() })
            });
            const data = await response.json().catch(() => ({}));
            if (!response.ok) throw new Error(data?.error || 'Import Google Sheets impossible.');
            setSheetUrl('');
            setImportPanelOpen(false);
            await loadData();
            alert(data.message || 'Plan Google Sheets importé.');
        } catch (error) { alert(error.message || 'Import Google Sheets impossible.'); }
        setIaLoading(false);
    };
    const getMyStats = (stu) => {
        if (!stu || !Array.isArray(stu.behaviorRecords)) return { scores: [] };
        return stu.behaviorRecords.find(r => String(r?.teacherId) === String(myId) && Number(r?.term || 1) === activeTerm) || { scores: [] };
    };
    const getStudentGrades = (stu) => {
        if (!stu) return [{ id: 'legacy', value: 13 }];
        const stats = getMyStats(stu);
        if (Array.isArray(stats.scores) && stats.scores.length) return stats.scores;
        return [{ id: 'legacy', value: Number(stats.baseScore ?? 13) + (Number(stats.bonuses || 0) * 0.5) - Number(stats.crosses || 0) }];
    };
    const getSelectedGrade = (stu) => {
        if (!stu) return null;
        const grades = getStudentGrades(stu);
        const selected = grades.find(g => String(g.id) === String(getMyStats(stu).selectedScoreId || ''));
        return selected || grades[grades.length - 1];
    };
    const selectedGradeHas = (stu, field) => Boolean(stu && getSelectedGrade(stu)?.[field]);
    const getGradeStateClass = (grade) => grade?.punishment
        ? 'punishment-debt'
        : (grade?.workIncomplete ? 'incomplete-debt' : (grade?.boardWarning ? 'board-warning' : ''));
    const getStudentScore = (stu) => {
        const stats = getMyStats(stu);
        return Number(getSelectedGrade(stu)?.value ?? 13);
    };
    const formatScore = (value) => {
        const n = Number(value || 0);
        return Number.isInteger(n) ? String(n) : n.toFixed(1);
    };
    const showScoreEvolutionOnBoard = async (student, delta) => {
        if (!globalClassId || !student?._id) return;
        const appliedDelta = Number(delta || 0) < 0 ? -0.5 : 0.5;
        const nextScore = getStudentScore(student) + appliedDelta;
        const shortName = `${getDisplayName(student)} ${String(student?.lastName || '').slice(0, 1)}.`.trim();
        const isUp = appliedDelta > 0;
        const message = isUp
            ? `${shortName}  +0,5  →  ${formatScore(nextScore)}`
            : `${shortName}  −0,5  →  ${formatScore(nextScore)}`;
        try {
            await fetch(`/api/classroom/${globalClassId}/live-action`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    action: 'bonus-message',
                    studentName: message,
                    message
                })
            });
        } catch (e) {
            console.error(e);
        }
    };
    const trackPenaltyWarning = async (studentId, student) => {
        const now = Date.now();
        const hourMs = 60 * 60 * 1000;
        const rows = (penaltyLogRef.current[studentId] || []).filter((ts) => now - ts <= hourMs);
        rows.push(now);
        penaltyLogRef.current[studentId] = rows;
        if (rows.length < 2) return;
        const warning = {
            studentId,
            name: `${getDisplayName(student)} ${String(student?.lastName || '').slice(0, 1)}.`.trim(),
            expiresAt: now + hourMs
        };
        const currentWarnings = Object.entries(penaltyLogRef.current)
            .map(([id, timestamps]) => {
                const recent = (timestamps || []).filter((ts) => now - ts <= hourMs);
                if (recent.length < 2) return null;
                const matchedStudent = students.find((s) => String(s._id) === String(id));
                return {
                    studentId: id,
                    name: matchedStudent
                        ? `${getDisplayName(matchedStudent)} ${String(matchedStudent?.lastName || '').slice(0, 1)}.`.trim()
                        : warning.name,
                    expiresAt: Math.min(...recent.slice(-2)) + hourMs
                };
            })
            .filter(Boolean)
            .filter((row) => Number(row.expiresAt || 0) > now && String(row.studentId) !== String(studentId));
        const nextWarnings = [warning, ...currentWarnings].slice(0, 8);
        try {
            await fetch(`/api/classroom/${globalClassId}/live-action`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ action: 'hour-warnings', warnings: nextWarnings })
            });
        } catch (e) {
            console.error(e);
        }
    };
    const adjustClassScores = async (delta, source = '') => {
        if (classScoreBusy || !globalClassId || !myId) return;
        const safeDelta = Number(delta) < 0 ? -0.5 : 0.5;
        setClassScoreBusy(true);
        try {
            const response = await fetch(`/api/classroom/${globalClassId}/adjust-all-scores`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ teacherId: myId, term: activeTerm, delta: safeDelta, source })
            });
            const data = await response.json().catch(() => ({}));
            if (!response.ok) throw new Error(data?.error || 'Modification collective impossible');
            await loadData();
        } catch (e) {
            console.error(e);
            alert(e.message || 'Modification collective impossible');
        } finally {
            setClassScoreBusy(false);
        }
    };
    const movePepito = async (direction) => {
        if (pepitoBusy) return;
        if (!globalClassId || !myId) {
            alert('Impossible de déplacer Pépito : la classe ou le compte professeur n’est pas encore chargé.');
            return;
        }
        setPepitoBusy(true);
        try {
            const response = await fetch(`/api/classroom/${encodeURIComponent(globalClassId)}/pepito/move`, {
                method: 'POST', headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ teacherId: myId, direction })
            });
            const data = await response.json().catch(() => ({}));
            if (!response.ok) throw new Error(data?.error || 'Déplacement de Pépito impossible');
            setPepitoPosition(Number(data.position) || 0);
            if (data.reachedReward) await adjustClassScores(data.delta, 'pepito');
        } catch (error) {
            alert(error.message || 'Déplacement de Pépito impossible');
        } finally {
            setPepitoBusy(false);
        }
    };
    const getCrossCountdownLabel = (stu) => {
        const stats = getMyStats(stu);
        const crosses = Math.max(0, Number(stats?.crosses || 0));
        if (crosses <= 0) return '';
        const nextTs = stats?.nextCrossRemovalAt ? new Date(stats.nextCrossRemovalAt).getTime() : NaN;
        if (!Number.isFinite(nextTs)) return '3';
        const msLeft = Math.max(0, nextTs - Date.now());
        const daysLeft = Math.ceil(msLeft / (1000 * 60 * 60 * 24));
        if (daysLeft <= 1) return '1';
        if (daysLeft < 7) return `${daysLeft}`;
        const weeksLeft = Math.ceil(daysLeft / 7);
        return `${weeksLeft}`;
    };
    const startStudentLongPress = (student, event) => {
        if (!student?._id || frenchMode || (event?.button !== undefined && event.button !== 0)) return;
        window.clearTimeout(studentLongPressTimerRef.current);
        studentLongPressTriggeredRef.current = '';
        const pointerId = event.pointerId;
        const element = event.currentTarget;
        const startX = event.clientX;
        const startY = event.clientY;
        const rect = element.getBoundingClientRect();
        try { element.setPointerCapture(pointerId); } catch (_) {}
        if (isSwapMode && String(swapSource?._id || '') === String(student._id)) {
            event.preventDefault();
            studentLongPressTriggeredRef.current = String(student._id);
            seatDragRef.current = {
                studentId: String(student._id), pointerId,
                startX, startY, moved: false
            };
            setDraggingId(String(student._id));
            setDragPosition({ x: startX, y: startY, width: rect.width, height: rect.height });
            return;
        }
        studentLongPressTimerRef.current = window.setTimeout(() => {
            studentLongPressTriggeredRef.current = String(student._id);
            setSelectedStudent(null);
            setIsSwapMode(true);
            setSwapSource(student);
            seatDragRef.current = {
                studentId: String(student._id), pointerId,
                startX, startY, moved: false
            };
            setDraggingId(String(student._id));
            setDragPosition({ x: startX, y: startY, width: rect.width, height: rect.height });
            if (navigator.vibrate) navigator.vibrate(35);
        }, 500);
    };

    const handleStudentPointerCancel = (event) => {
        stopStudentLongPress();
        if (seatDragRef.current?.pointerId === event.pointerId) {
            seatDragRef.current = null;
            setDragOverCell(null);
            setDraggingId(null);
            setDragPosition(null);
        }
    };

    const stopStudentLongPress = () => {
        window.clearTimeout(studentLongPressTimerRef.current);
        studentLongPressTimerRef.current = null;
    };

    const handleStudentCardClick = (event, student) => {
        event?.stopPropagation?.();
        if (Date.now() < suppressStudentClickUntilRef.current) {
            suppressStudentClickUntilRef.current = 0;
            return;
        }
        if (studentLongPressTriggeredRef.current === String(student?._id || '')) {
            studentLongPressTriggeredRef.current = '';
            return;
        }
        handleOpenStudent(student);
    };

    const getDisplayName = (stu) => String(stu?.nickname || '').trim() || String(stu?.firstName || '');
    const getForcedSixCount = (stu) => {
        const stats = getMyStats(stu);
        return Math.max(0, Number(stats.forcedSixCount || (stats.forcedSix ? 1 : 0)));
    };
    const hasScoreDebt = (stu) => Boolean(getMyStats(stu).forcedSix || getForcedSixCount(stu) > 0);
    const getStudentStateClass = (stu) => {
        if (stu?.punishmentStatus && stu.punishmentStatus !== 'NONE') return 'punished';
        if (stu?.myNote) return 'has-note';
        if (getMyStats(stu).workIncomplete) return 'work-incomplete';
        return '';
    };
    const getActivityStats = (stu) => {
        const raw = stu?.activityStats || {};
        const homework = Number(raw.homework || 0);
        const game = Number(raw.game || 0);
        const learning = Number(raw.learning || 0);
        return {
            homework: Number.isFinite(homework) ? homework : 0,
            game: Number.isFinite(game) ? game : 0,
            learning: Number.isFinite(learning) ? learning : 0
        };
    };
    const getActivityTotals = (stu) => {
        const raw = stu?.activityTotals || {};
        const homework = Number(raw.homework || 0);
        const game = Number(raw.game || 0);
        const learning = Number(raw.learning || 0);
        return {
            homework: Number.isFinite(homework) ? homework : 0,
            game: Number.isFinite(game) ? game : 0,
            learning: Number.isFinite(learning) ? learning : 0
        };
    };
    const getStudentStars = (stu) => Math.max(0, Math.floor(Number(stu?.trainingStars) || 0));
    const getScanAverage = (stu) => {
        const values = (Array.isArray(stu?.manualScanGrades) ? stu.manualScanGrades : []).map((row) => Number(row?.value)).filter((value) => Number.isFinite(value) && value > 0);
        return values.length ? Math.round((values.reduce((sum, value) => sum + value, 0) / values.length) * 10) / 10 : null;
    };
    const getLearningChapterGrade = (stu) => {
        const references = Array.isArray(stu?.learningReferences) ? stu.learningReferences : [];
        if (!references.length) return null;
        const averagePercent = references.reduce((sum, item) => sum + Math.max(0, Math.min(100, Number(item?.percent) || 0)), 0) / references.length;
        return Math.round((averagePercent / 5) * 10) / 10;
    };
    const topTrainingStars = students.reduce((highest, student) => Math.max(highest, getStudentStars(student)), 0);
    const isTrainingStarLeader = (student) => topTrainingStars > 0 && getStudentStars(student) === topTrainingStars;
    const normalizeText = (val) => String(val || '')
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .trim();
    const isPlanFinderMatch = (stu) => {
        const term = normalizeText(planFinder);
        if (!term) return false;
        return normalizeText(stu?.firstName || '').startsWith(term);
    };
    const isListFinderMatch = (stu) => {
        const term = normalizeText(searchTerm);
        if (!term) return true;
        return normalizeText(stu?.firstName || '').startsWith(term);
    };
    const planFinderCount = students.filter(isPlanFinderMatch).length;
    const selectedPlanStudents = students.filter(isPlanFinderMatch);
    const listFinderCount = students.filter(isListFinderMatch).length;
    const frenchSelectedStudents = students.filter((student) => frenchStudentIds.includes(String(student._id)));
    const maxStudentRow = students.reduce((max, s) => Number.isInteger(s?.seatY) ? Math.max(max, s.seatY + 1) : max, 0);
    const effectivePlanRows = Math.max(gridSize.rows, maxStudentRow, Math.ceil(students.length / Math.max(1, gridSize.cols)));

    const getStudentEffectiveScore = (stu) => {
        if (!stu) return 15;
        if (hasScoreDebt(stu)) return 6;
        return getStudentScore(stu);
    };

    const lowestScoreStudentIds = useMemo(() => {
        if (!Array.isArray(students) || students.length === 0) return new Set();

        const validStudents = students.filter(s => s && s._id);
        if (validStudents.length === 0) return new Set();

        // Trier par note effective croissante (les plus faibles en premier)
        const sorted = [...validStudents].sort((a, b) => {
            const scoreA = getStudentEffectiveScore(a);
            const scoreB = getStudentEffectiveScore(b);
            if (scoreA !== scoreB) return scoreA - scoreB;

            // Priorité en cas d'égalité : travail incomplet ou punition
            const penaltyA = (getMyStats(a).workIncomplete || (a.punishmentStatus && a.punishmentStatus !== 'NONE')) ? 1 : 0;
            const penaltyB = (getMyStats(b).workIncomplete || (b.punishmentStatus && b.punishmentStatus !== 'NONE')) ? 1 : 0;
            if (penaltyA !== penaltyB) return penaltyB - penaltyA;

            // Moins d'étoiles en premier
            const starsA = getStudentStars(a);
            const starsB = getStudentStars(b);
            if (starsA !== starsB) return starsA - starsB;

            // Ordre alphabétique pour stabilité
            const lastCmp = String(a.lastName || '').localeCompare(String(b.lastName || ''), 'fr', { sensitivity: 'base' });
            if (lastCmp !== 0) return lastCmp;
            return String(a.firstName || '').localeCompare(String(b.firstName || ''), 'fr', { sensitivity: 'base' });
        });

        return new Set(sorted.slice(0, 5).map(s => String(s._id)));
    }, [students, myId]);

    const isLowestScorePriority = (stu) => Boolean(stu?._id && lowestScoreStudentIds.has(String(stu._id)));

    const handleOpenStudent = (stu) => {
        if (frenchMode) {
            const id = String(stu?._id || '');
            if (!id) return;
            setFrenchStudentIds((ids) => ids.includes(id) ? ids.filter((item) => item !== id) : [...ids, id]);
            return;
        }
        setSelectedStudent(stu);
        // En mode FR, le clic sert uniquement à choisir le destinataire de
        // l'expression : il ne doit jamais ouvrir le panneau inférieur de notes.
        if (frenchMode) return;
        setCurrentNote(stu.myNote || "");
        setCurrentNickname(stu.nickname || "");
        const activeScore = getSelectedGrade(stu);
        const activeRecord = getMyStats(stu);
        setIncompleteWorkText(activeScore?.workIncompleteText || activeRecord?.workIncompleteText || "");
        setIncompletePunishmentText(activeScore?.punishmentText || activeRecord?.punishmentText || "");
        setIncompleteSavedFeedback(false);
        setShowNoteInput(false);
        setIsEditingNickname(false);
        setIsAddingScore(false);
        setNewScoreInput('');
    };

    const saveFrenchExpression = async () => {
        const expression = String(frenchExpression || '').trim().replace(/\s+/g, ' ');
        if (!expression) return alert('Écris ou dicte un mot ou une expression.');
        const correctExpression = String(frenchCorrectExpression || '').trim().replace(/\s+/g, ' ');
        if (frenchErrorMode && !correctExpression) return alert('Écris la phrase correcte.');
        if (frenchErrorMode && !frenchIncorrectWords.length) return alert('Sélectionne au moins un mot incorrect dans la phrase fausse.');
        if (frenchErrorMode && !frenchKeywords.length) return alert('Sélectionne au moins un mot à compléter dans la phrase correcte.');
        const recipientIds = frenchStudentIds.length ? frenchStudentIds : students.map((student) => String(student._id)).filter(Boolean);
        if (!recipientIds.length) return alert('Aucun élève dans cette classe.');
        setFrenchSaving(true);
        try {
            const responses = await Promise.all(recipientIds.map(async (studentId) => {
                const response = await fetch(`/api/eleve/dil/${encodeURIComponent(studentId)}/vocabulary`, {
                    method: 'POST', headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        french: frenchErrorMode ? correctExpression : expression,
                        spanish: frenchErrorMode ? correctExpression : expression,
                        focusWords: frenchKeywords,
                        exerciseType: frenchErrorMode ? 'correction' : 'vocabulary',
                        incorrectSentence: frenchErrorMode ? expression : '',
                        grammarRule: frenchErrorMode ? frenchGrammarRule.trim() : '',
                        incorrectWords: frenchErrorMode ? frenchIncorrectWords : [],
                        source: 'teacher-french'
                    })
                });
                const data = await response.json().catch(() => ({}));
                if (!response.ok) throw new Error(data?.error || 'Enregistrement impossible.');
                return data;
            }));
            setFrenchExpression('');
            setFrenchKeywords([]);
            setFrenchCorrectExpression('');
            setFrenchGrammarRule('');
            setFrenchIncorrectWords([]);
            alert(`Ajouté à la liste de ${responses.length} élève${responses.length > 1 ? 's' : ''}.`);
        } catch (error) {
            alert(error.message || 'Enregistrement impossible.');
        } finally {
            setFrenchSaving(false);
        }
    };

    const toggleFrenchMode = () => {
        setFrenchMode((value) => !value);
        setFrenchStudentIds([]);
        setFrenchErrorMode(false);
        setFrenchCorrectExpression('');
        setFrenchGrammarRule('');
        setFrenchIncorrectWords([]);
        setVoiceListening(false);
        keepListeningRef.current = false;
        try { speechRecognitionRef.current?.stop(); } catch (_) {}
    };

    const normaliseFrenchKeyword = (value) => String(value || '')
        .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
        .toLowerCase().replace(/[^a-z0-9]/g, '');

    const toggleFrenchKeyword = (word) => {
        const key = normaliseFrenchKeyword(word);
        if (!key) return;
        setFrenchKeywords((items) => items.some((item) => normaliseFrenchKeyword(item) === key)
            ? items.filter((item) => normaliseFrenchKeyword(item) !== key)
            : [...items, word]);
    };

    const toggleFrenchIncorrectWord = (word) => {
        const key = normaliseFrenchKeyword(word);
        if (!key) return;
        setFrenchIncorrectWords((items) => items.some((item) => normaliseFrenchKeyword(item) === key)
            ? items.filter((item) => normaliseFrenchKeyword(item) !== key)
            : [...items, word]);
    };

    const renderFrenchAssignmentPanel = () => {
        if (!frenchMode) return null;
        const words = String(frenchExpression || '').match(/[\p{L}\p{N}][\p{L}\p{N}'’\-]*/gu) || [];
        const correctWords = String(frenchCorrectExpression || '').match(/[\p{L}\p{N}][\p{L}\p{N}'’\-]*/gu) || [];
        return (
            <div className="french-assignment-panel">
                <div className="french-assignment-heading">🇫🇷 Ajout de français {frenchSelectedStudents.length ? <strong>pour {frenchSelectedStudents.map(getDisplayName).join(', ')}</strong> : <span>pour toute la classe</span>}</div>
                <p>{frenchErrorMode ? 'Phrase fausse : sélectionne les mots incorrects. Écris ensuite la phrase correcte et sélectionne les mots qui deviendront des trous.' : 'Écris ou dicte un mot, une expression ou une phrase. Clique sur les mots à travailler pour les repérer ensuite dans un texte à trous.'} Sans élève sélectionné, l’ajout est envoyé à toute la classe.</p>
                {!!words.length && <div className="french-keyword-list">{words.map((word, index) => {
                    const selected = (frenchErrorMode ? frenchIncorrectWords : frenchKeywords).some((item) => normaliseFrenchKeyword(item) === normaliseFrenchKeyword(word));
                    return <button type="button" key={`${word}-${index}`} className={selected ? (frenchErrorMode ? 'incorrect-selected' : 'selected') : ''} onClick={() => frenchErrorMode ? toggleFrenchIncorrectWord(word) : toggleFrenchKeyword(word)}>{selected ? '✓ ' : ''}{word}</button>;
                })}</div>}
                {frenchErrorMode && !!frenchIncorrectWords.length && <small className="incorrect-summary">Mots incorrects : {frenchIncorrectWords.join(' · ')}</small>}
                {frenchErrorMode && <div className="french-correct-sentence"><label>Phrase correcte</label><input value={frenchCorrectExpression} onChange={(event) => { setFrenchCorrectExpression(event.target.value); setFrenchKeywords([]); }} placeholder="Écris ici la phrase correcte…" /></div>}
                {frenchErrorMode && <div className="french-correct-sentence"><label>Règle d’orthographe ou de grammaire (facultatif)</label><textarea value={frenchGrammarRule} onChange={(event) => setFrenchGrammarRule(event.target.value)} placeholder="Explique brièvement la règle à retenir…" maxLength={500} style={{ width: '100%', minHeight: 72, padding: 10, border: '1px solid #cbd5e1', borderRadius: 10, font: 'inherit', resize: 'vertical' }} /></div>}
                {frenchErrorMode && !!correctWords.length && <div className="french-keyword-list correct">{correctWords.map((word, index) => {
                    const selected = frenchKeywords.some((item) => normaliseFrenchKeyword(item) === normaliseFrenchKeyword(word));
                    return <button type="button" key={`${word}-${index}`} className={selected ? 'selected' : ''} onClick={() => toggleFrenchKeyword(word)}>{selected ? '✓ ' : ''}{word}</button>;
                })}</div>}
                {!!frenchKeywords.length && <small>{frenchErrorMode ? 'Mots à compléter' : 'Mots repérés'} : {frenchKeywords.join(' · ')}</small>}
            </div>
        );
    };

    const startDrawerActionHold = () => {
        actionHoldModeRef.current = 'pending';
        if (actionHoldTimerRef.current) clearTimeout(actionHoldTimerRef.current);
        actionHoldTimerRef.current = setTimeout(() => {
            actionHoldModeRef.current = 'long';
            actionHoldTimerRef.current = null;
        }, 350);
    };

    const endDrawerActionHold = () => {
        if (actionHoldTimerRef.current) {
            clearTimeout(actionHoldTimerRef.current);
            actionHoldTimerRef.current = null;
        }
        if (actionHoldModeRef.current === 'pending') {
            actionHoldModeRef.current = 'short';
        }
    };

    const resetDrawerActionHold = () => {
        if (actionHoldTimerRef.current) {
            clearTimeout(actionHoldTimerRef.current);
            actionHoldTimerRef.current = null;
        }
        actionHoldModeRef.current = 'idle';
    };

    const getDrawerActionKeepOpen = () => {
        const keepOpen = actionHoldModeRef.current === 'long';
        resetDrawerActionHold();
        return keepOpen;
    };

    const stopBehaviorRepeat = (closeDrawer = false) => {
        const hadActiveRepeat = Boolean(
            behaviorRepeatDelayRef.current
            || behaviorRepeatIntervalRef.current
            || behaviorRepeatStudentRef.current
        );
        if (behaviorRepeatDelayRef.current) {
            clearTimeout(behaviorRepeatDelayRef.current);
            behaviorRepeatDelayRef.current = null;
        }
        if (behaviorRepeatIntervalRef.current) {
            clearInterval(behaviorRepeatIntervalRef.current);
            behaviorRepeatIntervalRef.current = null;
        }
        behaviorRepeatStudentRef.current = null;
        if (closeDrawer && hadActiveRepeat) setSelectedStudent(null);
    };

    const startBehaviorRepeat = (studentId, scoreId, delta) => {
        if (!studentId || !scoreId) return;
        stopBehaviorRepeat(false);
        behaviorRepeatDidRepeatRef.current = false;
        behaviorRepeatStudentRef.current = { studentId, scoreId, delta };
        const adjust = async () => {
            if (!behaviorRepeatStudentRef.current || behaviorRepeatBusyRef.current) return;
            behaviorRepeatBusyRef.current = true;
            try {
                await addBehavior(
                    studentId,
                    'ADJUST_SCORE',
                    { scoreId, delta },
                    { keepDrawerOpen: true, silentReload: true, skipFlash: true }
                );
            } finally {
                behaviorRepeatBusyRef.current = false;
            }
        };
        // Un clic bref est traite par onClick. La repetition ne commence que
        // lorsque le bouton est reellement maintenu.
        behaviorRepeatDelayRef.current = setTimeout(() => {
            behaviorRepeatDelayRef.current = null;
            if (!behaviorRepeatStudentRef.current) return;
            behaviorRepeatDidRepeatRef.current = true;
            adjust();
            behaviorRepeatIntervalRef.current = setInterval(adjust, 550);
        }, 450);
    };

    const scoreHoldProps = (student, delta) => ({
        onClick: (event) => {
            event.preventDefault();
            const scoreId = getSelectedGrade(student)?.id;
            if (!student?._id || !scoreId) return;
            addBehavior(
                student._id,
                'ADJUST_SCORE',
                { scoreId, delta: Number(delta) < 0 ? -0.5 : 0.5 },
                { keepDrawerOpen: true }
            );
        },
        onContextMenu: (event) => event.preventDefault()
    });

    const saveNicknameInline = () => {
        if (!selectedStudent?._id) return;
        addBehavior(selectedStudent._id, 'SAVE_NICKNAME', currentNickname);
        setIsEditingNickname(false);
    };

    const saveIncompleteDetails = (workVal, punishVal) => {
        if (!selectedStudent?._id || isTogglingDebtRef.current) return;
        if (incompleteDebounceTimerRef.current) {
            clearTimeout(incompleteDebounceTimerRef.current);
            incompleteDebounceTimerRef.current = null;
        }
        const scoreId = getSelectedGrade(selectedStudent)?.id;
        addBehavior(selectedStudent._id, 'SAVE_INCOMPLETE_WORK_DETAILS', {
            scoreId,
            workIncompleteText: workVal,
            punishmentText: punishVal
        }, { keepDrawerOpen: true, silentReload: true, skipFlash: true });
        setIncompleteSavedFeedback(true);
        setTimeout(() => setIncompleteSavedFeedback(false), 2000);
    };

    const debouncedSaveIncomplete = (workVal, punishVal) => {
        if (isTogglingDebtRef.current) return;
        if (incompleteDebounceTimerRef.current) clearTimeout(incompleteDebounceTimerRef.current);
        incompleteDebounceTimerRef.current = setTimeout(() => {
            saveIncompleteDetails(workVal, punishVal);
        }, 600);
    };

    useEffect(() => {
        if (!selectedStudent) {
            setIncompleteWorkText('');
            setIncompletePunishmentText('');
            setIncompleteSavedFeedback(false);
            return;
        }
        const activeScore = getSelectedGrade(selectedStudent);
        const activeRecord = getMyStats(selectedStudent);
        setIncompleteWorkText(activeScore?.workIncompleteText || activeRecord?.workIncompleteText || '');
        setIncompletePunishmentText(activeScore?.punishmentText || activeRecord?.punishmentText || '');
    }, [selectedStudent?._id, getSelectedGrade(selectedStudent)?.id]);

    useEffect(() => {
        if (selectedStudent && selectedGradeHas(selectedStudent, 'workIncomplete')) {
            const timer = setTimeout(() => {
                incompletePanelRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
            }, 120);
            return () => clearTimeout(timer);
        }
    }, [Boolean(selectedStudent && selectedGradeHas(selectedStudent, 'workIncomplete'))]);

    useEffect(() => {
        if (!actionFlash) return undefined;
        const t = setTimeout(() => setActionFlash(''), 1000);
        return () => clearTimeout(t);
    }, [actionFlash]);

    useEffect(() => () => stopBehaviorRepeat(false), []);

    // --- GESTION DES ACTIONS ---
    const addBehavior = async (sid, type, extra = null, options = {}) => {
        if (!myId) return alert("Erreur: ID Professeur introuvable.");
        const keepDrawerOpen = Boolean(options.keepDrawerOpen);
        const skipFlash = Boolean(options.skipFlash);
        const silentReload = Boolean(options.silentReload);
        const targetStudent = students.find((s) => String(s._id) === String(sid));
        const optimisticScoreId = type === 'ADD_SCORE'
            ? `score-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
            : '';
        const updateStudentLocally = (s) => {
            if (!s || String(s._id) !== String(sid)) return s;
            const newS = { ...s, behaviorRecords: [...(s.behaviorRecords || [])] };
            let rIdx = newS.behaviorRecords.findIndex(r => String(r.teacherId) === String(myId) && Number(r?.term || 1) === activeTerm);
            if(rIdx === -1) { newS.behaviorRecords.push({ teacherId: myId, term: activeTerm, baseScore: 13, scores: [] }); rIdx = newS.behaviorRecords.length - 1; }

            const r = { ...newS.behaviorRecords[rIdx] };
            let scores = Array.isArray(r.scores) && r.scores.length
                ? r.scores.map(g => ({ ...g }))
                : [{ id: 'legacy', value: Number(r.baseScore ?? 13) + Number(r.bonuses || 0) * .5 - Number(r.crosses || 0) }];
            if (type === 'ADD_SCORE') {
                const rawVal = extra && extra.value !== undefined && extra.value !== null && extra.value !== ''
                    ? Number(String(extra.value).replace(',', '.'))
                    : 13;
                const safeVal = Number.isFinite(rawVal) ? Math.max(0, Math.min(20, rawVal)) : 13;
                const g = { id: optimisticScoreId, value: safeVal };
                scores.push(g);
                r.selectedScoreId = g.id;
            }
            if (type === 'SELECT_SCORE') {
                const selected = scores.find(g => String(g.id) === String(extra?.scoreId));
                r.selectedScoreId = selected?.id || scores[scores.length - 1].id;
            }
            if (type === 'ADJUST_SCORE') {
                const safeDelta = Number(extra?.delta || 0) < 0 ? -0.5 : 0.5;
                const requestedId = extra?.scoreId || r.selectedScoreId || scores[scores.length - 1].id;
                const selected = scores.find(g => String(g.id) === String(requestedId)) || scores[scores.length - 1];
                scores = scores.map(g => String(g.id) === String(selected.id)
                    ? { ...g, value: Math.max(0, Math.min(20, Number(g.value || 0) + safeDelta)) }
                    : g
                );
                r.selectedScoreId = selected.id;
            }
            if (type === 'DELETE_SCORE' && scores.length > 1) {
                const requestedId = extra?.scoreId || r.selectedScoreId || scores[scores.length - 1].id;
                const remaining = scores.filter(g => String(g.id) !== String(requestedId));
                if (remaining.length) {
                    scores = remaining;
                    r.selectedScoreId = remaining[remaining.length - 1].id;
                }
            }
            if (['TOGGLE_SCORE_PUNISHMENT', 'TOGGLE_SCORE_INCOMPLETE', 'TOGGLE_SCORE_WARNING'].includes(type)) {
                const requestedId = extra?.scoreId || r.selectedScoreId || scores[scores.length - 1].id;
                const selected = scores.find(g => String(g.id) === String(requestedId)) || scores[scores.length - 1];
                scores = scores.map((grade) => {
                    if (String(grade.id) !== String(selected.id)) return grade;
                    if (type === 'TOGGLE_SCORE_WARNING') return { ...grade, boardWarning: !Boolean(grade.boardWarning) };
                    const field = type === 'TOGGLE_SCORE_PUNISHMENT' ? 'punishment' : 'workIncomplete';
                    const penaltyDelta = type === 'TOGGLE_SCORE_INCOMPLETE' ? 6 : 9;
                    const wasActive = Boolean(grade[field]);
                    const next = { ...grade, [field]: !Boolean(grade[field]) };
                    if (!wasActive && next[field]) {
                        next.value = Math.max(0, Math.min(20, Number(next.value || 0) - penaltyDelta));
                        next.penaltyAmount = Math.max(0, Number(next.penaltyAmount || 0)) + penaltyDelta;
                    } else if (wasActive && !next[field]) {
                        next.value = Math.max(0, Math.min(20, Number(next.value || 0) + penaltyDelta));
                        next.penaltyAmount = Math.max(0, Number(next.penaltyAmount || penaltyDelta) - penaltyDelta);
                    }
                    if (field === 'workIncomplete' && !next.workIncomplete) {
                        next.workIncompleteText = '';
                    }
                    if (field === 'punishment' && !next.punishment) {
                        next.punishmentText = '';
                    }
                    return next;
                });
                r.selectedScoreId = selected.id;
                r.workIncomplete = scores.some((grade) => Boolean(grade.workIncomplete));
                if (!r.workIncomplete) r.workIncompleteText = '';
                if (type === 'TOGGLE_SCORE_PUNISHMENT') {
                    newS.punishmentStatus = scores.some((grade) => Boolean(grade.punishment)) ? 'PENDING' : 'NONE';
                    if (newS.punishmentStatus === 'NONE') r.punishmentText = '';
                }
            }
            if (type === 'TOGGLE_FORCED_SIX') {
                r.forcedSix = !r.forcedSix;
                r.forcedSixCount = r.forcedSix ? Math.max(1, Number(r.forcedSixCount || 0)) : 0;
            }
            if (type === 'ADD_FORCED_SIX') {
                if (!r.forcedSix) {
                    const requestedId = extra?.scoreId || r.selectedScoreId || scores[scores.length - 1].id;
                    const selected = scores.find(g => String(g.id) === String(requestedId)) || scores[scores.length - 1];
                    scores = scores.map(g => String(g.id) === String(selected.id)
                        ? { ...g, value: Math.max(0, Math.min(20, Number(g.value || 0) - 9)) }
                        : g
                    );
                    r.selectedScoreId = selected.id;
                    r.forcedSixScoreId = String(selected.id);
                    r.forcedSixDebtAmount = 9;
                    r.forcedSixCount = 1;
                    r.forcedSix = true;
                }
            }
            if (type === 'REMOVE_FORCED_SIX') {
                if (r.forcedSix) {
                    const requestedId = r.forcedSixScoreId || r.selectedScoreId || scores[scores.length - 1].id;
                    const selected = scores.find(g => String(g.id) === String(requestedId)) || scores[scores.length - 1];
                    scores = scores.map(g => String(g.id) === String(selected.id)
                        ? { ...g, value: Math.max(0, Math.min(20, Number(g.value || 0) + Number(r.forcedSixDebtAmount || 9))) }
                        : g
                    );
                    r.selectedScoreId = selected.id;
                }
                r.forcedSixCount = 0;
                r.forcedSix = false;
                r.forcedSixScoreId = '';
                r.forcedSixDebtAmount = 0;
            }
            if (type === 'SAVE_INCOMPLETE_WORK_DETAILS') {
                const requestedId = extra?.scoreId || r.selectedScoreId || scores[scores.length - 1].id;
                scores = scores.map(grade => {
                    if (String(grade.id) !== String(requestedId)) return grade;
                    return {
                        ...grade,
                        workIncompleteText: String(extra?.workIncompleteText || ''),
                        punishmentText: String(extra?.punishmentText || '')
                    };
                });
                r.workIncompleteText = String(extra?.workIncompleteText || '');
                r.punishmentText = String(extra?.punishmentText || '');
            }
            if (type === 'TOGGLE_INCOMPLETE') r.workIncomplete = !r.workIncomplete;
            r.scores = scores;
            if (type === 'SAVE_NICKNAME') newS.nickname = String(extra || '').trim();

            // Mise à jour visuelle immédiate pour la punition supprimée
            if (type === 'REMOVE_PUNISHMENT') {
                newS.punishmentStatus = 'NONE';
            }
            if (type === 'ADD_PUNISHMENT') newS.punishmentStatus = 'PENDING';

            newS.behaviorRecords[rIdx] = r;
            return newS;
        };

        // Le plan et le tiroir utilisent deux états distincts : les deux doivent
        // être mis à jour pour que la note sélectionnée réagisse immédiatement.
        setStudents(prev => prev.map(updateStudentLocally));
        setSelectedStudent(prev => updateStudentLocally(prev));
        if (selectedStudent && String(selectedStudent._id) === String(sid)) {
            if (type === 'ADJUST_SCORE') setActionFlash(Number(extra?.delta || 0) < 0 ? 'cross' : 'bonus');
            if (type === 'TOGGLE_SCORE_INCOMPLETE' && selectedGradeHas(selectedStudent, 'workIncomplete')) {
                setIncompleteWorkText('');
            }
            if (type === 'TOGGLE_SCORE_PUNISHMENT' && selectedGradeHas(selectedStudent, 'punishment')) {
                setIncompletePunishmentText('');
            }
        }

        try {
            const res = await fetch('/api/classroom/behavior', {
                method: 'POST',
                headers: {'Content-Type':'application/json'},
                body: JSON.stringify({
                    studentId: sid,
                    type,
                    teacherId: myId,
                    term: activeTerm,
                    extraData: extra && typeof extra === 'object'
                        ? { ...extra, classId: globalClassId }
                        : (['ADD_PUNISHMENT', 'REMOVE_PUNISHMENT'].includes(type) ? { value: extra, classId: globalClassId } : extra)
                })
            });

            if (res.ok) {
                if (!silentReload) await loadData();
                const shouldCloseDrawer = ['SAVE_NOTE', 'REMOVE_PUNISHMENT'].includes(type) && !keepDrawerOpen;
                if (shouldCloseDrawer) setSelectedStudent(null);
            } else {
                const payload = await res.json().catch(() => ({}));
                throw new Error(payload?.error || `Erreur serveur (${res.status})`);
            }
        } catch(e) { console.error("Erreur API", e); loadData(); }
    };

    if (!globalClassId) return <div className="p-10 text-center text-slate-400 font-black">SÉLECTIONNEZ UNE CLASSE</div>;

    const renderGrid = () => {
        const cells = [];
        for (let y = 0; y < effectivePlanRows; y++) {
            for (let x = 0; x < gridSize.cols; x++) {
                const student = students.find(s => s.seatX === x && s.seatY === y);
                const isOver = dragOverCell === `${x}-${y}`;
                const hasSep = separators.includes(x);
                cells.push(
                    <div
                        key={`${x}-${y}`}
                        className={`grid-cell-wrapper ${isOver ? 'drag-over' : ''} ${hasSep ? 'has-separator' : ''}`}
                        data-seat-x={x}
                        data-seat-y={y}
                        style={{ gridColumn: x + 1, gridRow: y + 1 }}
                    >
                        {student ? (
                            <div className={`student-card-drag ${draggingId === student._id ? 'dragging' : ''} ${getStudentStateClass(student)} ${student.hasFrenchVocabulary ? 'has-french-vocabulary' : ''} ${isTrainingStarLeader(student) ? 'has-training-leader' : ''} ${student.pendingCorrectionBonus?.needsTeacherSync ? 'has-correction-bonus' : ''} ${isSwapMode && String(swapSource?._id) === String(student._id) ? 'swap-source' : ''} ${isPlanFinderMatch(student) ? 'finder-hit' : ''} ${frenchMode && frenchStudentIds.includes(String(student._id)) ? 'french-selected' : ''} ${isLowestScorePriority(student) ? 'lowest-score-priority' : ''}`} style={draggingId === student._id && dragPosition ? { position: 'fixed', left: dragPosition.x, top: dragPosition.y, width: dragPosition.width, height: dragPosition.height, transform: 'translate(-50%, -50%) scale(1.08)', zIndex: 9999, pointerEvents: 'none', opacity: 0.92 } : undefined} onPointerDown={(event) => startStudentLongPress(student, event)} onPointerMove={handleStudentPointerMove} onPointerUp={handleStudentPointerUp} onPointerCancel={handleStudentPointerCancel} onPointerLeave={stopStudentLongPress} onClick={(event) => handleStudentCardClick(event, student)} title={student.pendingCorrectionBonus?.needsTeacherSync ? `${student.pendingCorrectionBonus.assignmentTitle || 'Devoir'} : +0,5 à reporter${student.pendingCorrectionBonus.updatedGrade ? ` (${student.pendingCorrectionBonus.updatedGrade})` : ''}` : isLowestScorePriority(student) ? `Priorité interrogation orale (note : ${formatScore(getStudentEffectiveScore(student))})` : undefined}>
                                <div className="student-card-summary">
                                    {getScanAverage(student) != null
                                        ? <span className="student-scan-average" title="Moyenne des scans corrigés">📷 {formatScore(getScanAverage(student))}/5</span>
                                        : studentIdsWithScans.includes(String(student._id)) && <span className="student-scan-pending" title="Photo de devoir en attente de correction" aria-label="Photo de devoir en attente de correction" />}
                                    {getLearningChapterGrade(student) != null && <span className="student-learning-grade" title="Note d’apprentissage CondaWeb du chapitre">🧠 {formatScore(getLearningChapterGrade(student))}/20</span>}
                                    {student.pendingCorrectionBonus?.needsTeacherSync && <span className="student-correction-bonus" title="Correction IA validée : mettre la note à jour">✨ +0,5</span>}
                                </div>
                                {student.myNote && <div className="sc-note-badge">N</div>}
                                {student.punishmentStatus && student.punishmentStatus !== 'NONE' && (<div className={`sc-punishment-badge ${isPunishmentLate(student) ? 'late' : 'pending'}`}>P</div>)}
                                <div className="sc-avatar-row">
                                    <div className="sc-avatar">{student.gender === 'F' ? '👧' : '👦'}</div>
                                </div>
                                <div className={`sc-name ${getMyStats(student).workIncomplete ? 'work-incomplete' : ''}`}>{getDisplayName(student)}</div>
                                <div className="sc-lastname-initial">{student.lastName ? `${String(student.lastName).trim().charAt(0)}.` : ''}</div>
                                <div className="sc-grades">{getStudentGrades(student).map(g => <span key={g.id} className={`sc-score positive ${getGradeStateClass(g)} ${hasScoreDebt(student) && String(g.id) === String(getMyStats(student).forcedSixScoreId || getSelectedGrade(student)?.id) ? 'debt' : ''}`}>{formatScore(g.value)}</span>)}</div>
                            </div>
                        ) : ( <div className={`grid-cell-empty ${isOver ? 'drag-over' : ''}`}>+</div> )}
                    </div>
                );
            }
        }
        return cells;
    };

    const renderHeaders = () => {
        const headers = [];
        for (let x = 0; x < gridSize.cols; x++) {
            headers.push(
                <div key={x} className="col-header-cell">COL {x+1}
                    {x < gridSize.cols - 1 && (<div className="separator-trigger" onDoubleClick={() => toggleSeparator(x)}><div className="separator-line-hint"></div></div>)}
                </div>
            );
        }
        return headers;
    };

    const renderList = () => {
        const filtered = students
            .filter(isListFinderMatch)
            .sort((a, b) => {
                const firstCmp = String(a.firstName || '').localeCompare(String(b.firstName || ''), 'fr', { sensitivity: 'base' });
                if (firstCmp !== 0) return firstCmp;
                return String(a.lastName || '').localeCompare(String(b.lastName || ''), 'fr', { sensitivity: 'base' });
            });
        const alphaRows = Math.max(gridSize.rows, Math.ceil(filtered.length / Math.max(1, gridSize.cols)));
        return (
            <div className="list-container custom-scrollbar alphabetic-layout">
                <div className="list-finder-row">
                    <input className="plan-finder-input" placeholder={frenchMode ? (frenchErrorMode ? 'Écris la phrase avec les erreurs…' : (frenchSelectedStudents.length ? `Mot ou expression pour ${frenchSelectedStudents.length} élève(s)…` : 'Mot ou expression pour toute la classe…')) : '🔎 Trouver un élève de la classe...'} value={frenchMode ? frenchExpression : searchTerm} onChange={e => frenchMode ? (setFrenchExpression(e.target.value), setFrenchKeywords([]), setFrenchIncorrectWords([])) : setSearchTerm(e.target.value)} />
                    <div className="plan-finder-count-wrap">
                        {!frenchMode && <span className="plan-finder-count" title={searchTerm.trim() ? 'Élèves trouvés dans la classe' : 'Élèves de la classe'}>
                            {searchTerm.trim() ? listFinderCount : students.length}
                        </span>}
                        <button
                            className={`notif-btn${activeNotif ? ' has-notif' : ''}`}
                            onClick={() => { setNotifText(activeNotif?.text || ''); setNotifModalOpen(true); }}
                            title={activeNotif ? `Notification active : ${activeNotif.text}` : 'Ajouter une notification (mémo devoirs)'}
                        >🔔{activeNotif ? ' !' : ''}</button>
                        <button
                            className="french-mode-btn"
                            onClick={() => { setStudentVocabularyDraft(''); setStudentVocabularyCorrect(''); setStudentVocabularyExplanation(''); setStudentVocabularyError(''); setStudentVocabularyView('level-add'); }}
                            title="Ajouter une expression à toutes les classes de ce niveau"
                        >FR N</button>
                        <div className="pepito-phone-control" aria-label="Déplacer Pépito pour la classe">
                            <button type="button" onClick={() => void movePepito(-1)} disabled={pepitoBusy} title="Faire reculer Pépito d’une case">←</button>
                            <span title={pepitoPosition === 0 ? 'Pépito est au départ' : `${Math.abs(pepitoPosition)} case(s) du côté ${pepitoPosition > 0 ? '+0,5' : '−0,5'}`}>
                                Pépito {pepitoPosition === 0 ? '· Départ' : `· ${pepitoPosition > 0 ? '+' : '−'}${Math.abs(pepitoPosition)}`}
                            </span>
                            <i className="pepito-phone-marker" aria-hidden="true" />
                            <button type="button" onClick={() => void movePepito(1)} disabled={pepitoBusy} title="Faire avancer Pépito d’une case">→</button>
                        </div>
                        {frenchMode && <button className={`french-error-mode-btn ${frenchErrorMode ? 'active' : ''}`} onClick={() => { setFrenchErrorMode((value) => !value); setFrenchKeywords([]); setFrenchIncorrectWords([]); setFrenchCorrectExpression(''); }}>ERREUR</button>}
                        {(frenchMode ? frenchExpression : searchTerm).trim() && (
                            <button
                                className="finder-clear-btn"
                                onClick={() => frenchMode ? (setFrenchExpression(''), setFrenchKeywords([])) : setSearchTerm('')}
                                title="Effacer la recherche"
                            >
                                ✕
                            </button>
                        )}
                        {frenchMode && <button className="french-validate-btn" onClick={saveFrenchExpression} disabled={frenchSaving || !frenchExpression.trim()}>{frenchSaving ? '…' : 'VALIDER'}</button>}
                    </div>
                </div>
                {renderFrenchAssignmentPanel()}
                <div className="alpha-plan-board">
                    <div className="grid-header-row alpha-header-row" style={{ '--grid-cols': gridSize.cols, gridTemplateColumns: `repeat(${gridSize.cols}, var(--cell-size, 100px))` }}>
                        {Array.from({ length: gridSize.cols }).map((_, x) => <div key={x} className="col-header-cell">COL {x + 1}</div>)}
                    </div>
                    <div className="interactive-grid alpha-grid" style={{ '--grid-cols': gridSize.cols, '--grid-rows': alphaRows, gridTemplateColumns: `repeat(${gridSize.cols}, var(--cell-size, 100px))`, gridTemplateRows: `repeat(${alphaRows}, var(--cell-size, 100px))` }}>
                        {Array.from({ length: gridSize.cols * alphaRows }).map((_, idx) => {
                            const student = filtered[idx] || null;
                            const col = idx % gridSize.cols;
                            const row = Math.floor(idx / gridSize.cols);
                            if (!student) {
                                return (
                                    <div
                                        key={`alpha-empty-${idx}`}
                                        className="grid-cell-wrapper alpha-static-cell"
                                        style={{ gridColumn: col + 1, gridRow: row + 1 }}
                                    >
                                        <div className="grid-cell-empty">+</div>
                                    </div>
                                );
                            }
                            const stats = getMyStats(student);
                            const aStats = getActivityStats(student);
                            const aTotals = getActivityTotals(student);
                            return (
                                <div
                                    key={student._id}
                                    className="grid-cell-wrapper alpha-static-cell"
                                    style={{ gridColumn: col + 1, gridRow: row + 1 }}
                                >
                                    <div
                                    className={`student-card-drag alpha-grid-card ${getStudentStateClass(student)} ${student.hasFrenchVocabulary ? 'has-french-vocabulary' : ''} ${isTrainingStarLeader(student) ? 'has-training-leader' : ''} ${student.pendingCorrectionBonus?.needsTeacherSync ? 'has-correction-bonus' : ''} ${isSwapMode && String(swapSource?._id) === String(student._id) ? 'swap-source' : ''} ${isListFinderMatch(student) && searchTerm.trim() ? 'finder-hit' : ''} ${frenchMode && frenchStudentIds.includes(String(student._id)) ? 'french-selected' : ''} ${isLowestScorePriority(student) ? 'lowest-score-priority' : ''}`}
                                        onPointerDown={(event) => startStudentLongPress(student, event)}
                                        onPointerUp={stopStudentLongPress}
                                        onPointerCancel={stopStudentLongPress}
                                        onPointerLeave={stopStudentLongPress}
                                        onClick={(event) => handleStudentCardClick(event, student)}
                                        title={isLowestScorePriority(student) ? `Priorité interrogation orale (note : ${formatScore(getStudentEffectiveScore(student))})` : undefined}
                                    >
                                        <div className="student-card-summary">
                                            {getScanAverage(student) != null
                                                ? <span className="student-scan-average" title="Moyenne des scans corrigés">📷 {formatScore(getScanAverage(student))}/5</span>
                                                : studentIdsWithScans.includes(String(student._id)) && <span className="student-scan-pending" title="Photo de devoir en attente de correction" aria-label="Photo de devoir en attente de correction" />}
                                            {getLearningChapterGrade(student) != null && <span className="student-learning-grade" title="Note d’apprentissage CondaWeb du chapitre">🧠 {formatScore(getLearningChapterGrade(student))}/20</span>}
                                            {student.pendingCorrectionBonus?.needsTeacherSync && <span className="student-correction-bonus" title="Correction IA validée : mettre la note à jour">✨ +0,5</span>}
                                        </div>
                                        <div className="sc-avatar">{student.gender === 'F' ? '👧' : '👦'}</div>
                                        <div className={`sc-name ${stats.workIncomplete ? 'work-incomplete' : ''}`}>{getDisplayName(student)}</div>
                                        <div className="sc-lastname-initial">{student.lastName ? `${String(student.lastName).trim().charAt(0)}.` : ''}</div>
                                        <div className="sc-grades">{getStudentGrades(student).map(g => <span key={g.id} className="sc-score positive">{formatScore(g.value)}</span>)}{Array.from({ length: getForcedSixCount(student) }).map((_, sixIdx) => <span key={`six-${sixIdx}`} className="sc-score forced">6</span>)}</div>
                                    </div>
                                </div>
                            );
                        })}
                    </div>
                </div>
            </div>
        );
    };

    const renderPlanMatchesList = () => {
        if (!planFinder.trim()) return null;
        const filtered = [...selectedPlanStudents].sort((a, b) => String(a.lastName || '').localeCompare(String(b.lastName || '')));
        if (filtered.length === 0) return null;
        return (
            <div className="plan-matches-list custom-scrollbar">
                {filtered.map((s) => {
                    const stats = getMyStats(s);
                    const aStats = getActivityStats(s);
                    const aTotals = getActivityTotals(s);
                    const isPlaced = Number.isFinite(Number(s?.seatX)) && Number.isFinite(Number(s?.seatY));
                    return (
                        <div key={s._id} className="plan-match-row">
                            <div className="plan-match-info" onClick={(event) => handleStudentCardClick(event, s)}>
                                <span className="plan-match-name">{s.lastName} {getDisplayName(s)}</span>
                                <span className="plan-match-stats">
                                    Note {formatScore(getStudentScore(s))}
                                    {' | '}
                                    {isPlaced ? `placé ${Number(s.seatX) + 1}-${Number(s.seatY) + 1}` : 'non placé'}
                                    <span className="plan-match-real">
                                        {aTotals.homework > 0 && <span className="sc-real-badge hw">{aStats.homework}</span>}
                                        {aTotals.game > 0 && <span className="sc-real-badge game">{aStats.game}</span>}
                                        <LearningReferenceBadges student={s} />
                                    </span>
                                </span>
                            </div>
                            <div className="plan-match-actions">
                                <button className="btn-list-action btn-x" {...scoreHoldProps(s, -0.5)}>-0.5</button>
                                <button className="btn-list-action btn-v" {...scoreHoldProps(s, 0.5)}>+0.5</button>
                                <button
                                    type="button"
                                    className="btn-list-action btn-c"
                                    onClick={(event) => {
                                        event.stopPropagation();
                                        handleOpenScanCapture(s);
                                    }}
                                    title={`Prendre une photo pour ${getDisplayName(s)}`}
                                    aria-label={`Prendre une photo pour ${getDisplayName(s)}`}
                                >📷</button>
                                <button className="btn-list-action btn-c" onClick={() => handleOpenStudent(s)}>📝</button>
                            </div>
                        </div>
                    );
                })}
            </div>
        );
    };

    return (
        <div className="classroom-wrapper" style={{ '--grid-cols': gridSize.cols }}>
            <input type="file" ref={fileInputRef} style={{display:'none'}} accept="image/*,.csv,.tsv,.txt,text/csv,text/tab-separated-values" onChange={handleFileSelect} />
            {iaLoading && <div className="ia-loader"><div className="spinner-ia"></div><span>IA ACTIVE...</span></div>}
            {classPlanProjected && viewMode === 'PLAN' && (
                <div className="cm-local-projected-plan" role="dialog" aria-label="Plan de classe miroir projeté">
                    <button
                        type="button"
                        className="cm-local-plan-close"
                        onClick={toggleTableauPlan}
                        disabled={togglingPlan}
                        aria-label="Fermer le plan de classe"
                        title="Fermer le plan de classe"
                    >×</button>
                    <div className="cm-local-board-indicator">TABLEAU &amp; BUREAU DU PROFESSEUR (DEVANT)</div>
                    <div className="cm-local-plan-heading">
                        <strong>PLAN DE CLASSE</strong>
                        <span>PLAN VU PAR LES ÉLÈVES (MIROIR)</span>
                    </div>
                    <div className="cm-local-orientation"><span>← GAUCHE DES ÉLÈVES</span><span>DROITE DES ÉLÈVES →</span></div>
                    <div
                        className="cm-local-plan-grid"
                        style={{
                            gridTemplateColumns: `repeat(${gridSize.cols}, minmax(0, 1fr))`,
                            gridTemplateRows: `repeat(${effectivePlanRows}, minmax(0, 1fr))`
                        }}
                    >
                        {Array.from({ length: gridSize.cols * effectivePlanRows }).map((_, index) => {
                            const x = index % gridSize.cols;
                            const y = Math.floor(index / gridSize.cols);
                            const student = students.find((s) => s.seatX === x && s.seatY === y);
                            if (student) {
                                return (
                                    <div
                                        key={student._id || `${x}-${y}`}
                                        className="cm-local-plan-seat"
                                        style={{
                                            gridColumn: gridSize.cols - x,
                                            gridRow: effectivePlanRows - y
                                        }}
                                    >
                                        <strong>{getDisplayName(student)}</strong>
                                        <small>{student.lastName ? `${String(student.lastName).trim().charAt(0)}.` : ''}</small>
                                    </div>
                                );
                            }
                            return (
                                <div
                                    key={`empty-seat-${x}-${y}`}
                                    className="cm-local-plan-empty-seat"
                                    style={{
                                        gridColumn: gridSize.cols - x,
                                        gridRow: effectivePlanRows - y
                                    }}
                                    aria-label={`Place vide ${x + 1}-${y + 1}`}
                                />
                            );
                        })}
                    </div>
                    <div className="cm-local-back">FOND DE LA CLASSE (DERRIÈRE)</div>
                </div>
            )}

            <div className="cm-header">
                <h2 className="cm-title md:block hidden">{viewMode === 'PLAN' ? 'MODE PLAN' : 'MODE LISTE'}</h2>
                <div className="cm-header-center">
                    <div className="view-switcher">
                        <button className={`view-btn ${viewMode === 'PLAN' ? 'active' : ''}`} onClick={() => setViewMode('PLAN')}>📍 PLAN</button>
                        <button className={`view-btn ${viewMode === 'LIST' ? 'active' : ''}`} onClick={() => setViewMode('LIST')}>A–Z</button>
                    </div>
                    <div className="phone-plan-switch" role="group" aria-label="Plan de classe actif">
                        <button type="button" className={activePlanNumber === 1 ? 'active' : ''} onClick={() => void selectActivePlan(1)}>PLAN 1</button>
                        <button type="button" className={activePlanNumber === 2 ? 'active' : ''} onClick={() => void selectActivePlan(2)}>PLAN 2</button>
                    </div>
                    <button
                        className={`voice-finder-btn ${voiceListening ? 'active' : ''}`}
                        onClick={toggleVoiceFinder}
                        disabled={!voiceSupported}
                        title={voiceSupported ? (frenchMode ? 'Dicter un mot ou une expression' : 'Recherche vocale élève') : 'Reconnaissance vocale non disponible'}
                    >
                        {voiceListening ? '🎙️ ON' : '🎙️'}
                    </button>
                    <button className="class-score-btn negative" onClick={() => void adjustClassScores(-0.5)} disabled={classScoreBusy}>−0.5</button>
                    <button className="class-score-btn" onClick={() => void adjustClassScores(0.5)} disabled={classScoreBusy}>+0.5</button>
                </div>
            </div>

            {viewMode === 'PLAN' ? (
                <>
                    <div className="plan-finder-row">
                        <input
                            className="plan-finder-input"
                            style={{ maxWidth: '44%', minWidth: 0 }}
                            placeholder={frenchMode ? (frenchErrorMode ? 'Écris la phrase avec les erreurs…' : (frenchSelectedStudents.length ? `Mot ou expression pour ${frenchSelectedStudents.length} élève(s)…` : 'Mot ou expression pour toute la classe…')) : '🔎 Trouver un élève…'}
                            value={frenchMode ? frenchExpression : planFinder}
                            onChange={(e) => frenchMode ? (setFrenchExpression(e.target.value), setFrenchKeywords([]), setFrenchIncorrectWords([])) : setPlanFinder(e.target.value)}
                        />
                        <div className="plan-finder-count-wrap">
                            {!frenchMode && <span className="plan-finder-count" title={planFinder.trim() ? 'Élèves trouvés dans la classe' : 'Élèves de la classe'}>
                                {planFinder.trim() ? planFinderCount : students.length}
                            </span>}
                            <button
                                className={`notif-btn${activeNotif ? ' has-notif' : ''}`}
                                onClick={() => { setNotifText(activeNotif?.text || ''); setNotifModalOpen(true); }}
                                title={activeNotif ? `Notification active : ${activeNotif.text}` : 'Ajouter une notification (mémo devoirs)'}
                            >🔔{activeNotif ? ' !' : ''}</button>
                            <button
                                className="french-mode-btn"
                                onClick={() => { setStudentVocabularyDraft(''); setStudentVocabularyCorrect(''); setStudentVocabularyExplanation(''); setStudentVocabularyError(''); setStudentVocabularyView('level-add'); }}
                                title="Ajouter une expression à toutes les classes de ce niveau"
                            >FR N</button>
                            <div className="pepito-phone-control" aria-label="Déplacer Pépito pour la classe">
                                <button type="button" onClick={() => void movePepito(-1)} disabled={pepitoBusy} title="Faire reculer Pépito d’une case">←</button>
                                <span title={pepitoPosition === 0 ? 'Pépito est au départ' : `${Math.abs(pepitoPosition)} case(s) du côté ${pepitoPosition > 0 ? '+0,5' : '−0,5'}`}>
                                    Pépito {pepitoPosition === 0 ? '· Départ' : `· ${pepitoPosition > 0 ? '+' : '−'}${Math.abs(pepitoPosition)}`}
                                </span>
                                <i className="pepito-phone-marker" aria-hidden="true" />
                                <button type="button" onClick={() => void movePepito(1)} disabled={pepitoBusy} title="Faire avancer Pépito d’une case">→</button>
                            </div>
                            {frenchMode && <button className={`french-error-mode-btn ${frenchErrorMode ? 'active' : ''}`} onClick={() => { setFrenchErrorMode((value) => !value); setFrenchKeywords([]); setFrenchIncorrectWords([]); setFrenchCorrectExpression(''); }}>ERREUR</button>}
                            {((frenchMode ? frenchExpression : planFinder).trim()) && (
                                <button
                                    className="finder-clear-btn"
                                    onClick={() => frenchMode ? (setFrenchExpression(''), setFrenchKeywords([])) : setPlanFinder('')}
                                    title={frenchMode ? 'Effacer le mot ou l’expression' : 'Effacer la recherche'}
                                >
                                ✕
                                </button>
                            )}
                            {frenchMode && <button className="french-validate-btn" onClick={saveFrenchExpression} disabled={frenchSaving || !frenchExpression.trim()}>{frenchSaving ? '…' : 'VALIDER'}</button>}
                        </div>
                    </div>
                    {activeNotif && (
                        <div className="notif-active-banner">
                            <span className="notif-active-banner-icon">🔔</span>
                            <span className="notif-active-banner-text">{activeNotif.text}</span>
                        </div>
                    )}
                    {frenchMode && <div className="french-mode-hint">🇫🇷 Clique un élève dans le plan, puis écris ou dicte le mot / l’expression à ajouter à sa liste personnelle.</div>}
                    {renderFrenchAssignmentPanel()}
                    {renderPlanMatchesList()}
                    <div className="cm-toolbar hidden md:flex">
                        <button className="cm-btn purple" onClick={() => setImportPanelOpen((open) => !open)}>📥 IMPORTER UN PLAN</button>
                        <div className="w-px h-6 bg-slate-200 mx-2"></div>
                        <span className="text-[10px] font-bold text-slate-400">COLS:</span><button className="cm-btn slate" onClick={() => changeGrid(-1, 0)}>-</button><span className="font-bold">{gridSize.cols}</span><button className="cm-btn slate" onClick={() => changeGrid(1, 0)}>+</button>
                        <span className="text-[10px] font-bold text-slate-400 ml-2">ROWS:</span><button className="cm-btn slate" onClick={() => changeGrid(0, -1)}>-</button><span className="font-bold">{gridSize.rows}</span><button className="cm-btn slate" onClick={() => changeGrid(0, 1)}>+</button>
                    </div>
                    {importPanelOpen && (
                        <div className="plan-import-panel">
                            <div>
                                <strong>Image ou fichier</strong>
                                <span>Photo/capture analysée par l’IA, ou grille CSV/TSV exportée depuis Sheets.</span>
                                <button type="button" onClick={() => fileInputRef.current?.click()}>Choisir un fichier</button>
                            </div>
                            <div>
                                <strong>Google Sheets</strong>
                                <span>Le document doit être partagé en lecture avec le lien.</span>
                                <div className="plan-sheet-row">
                                    <input value={sheetUrl} onChange={(event) => setSheetUrl(event.target.value)} placeholder="https://docs.google.com/spreadsheets/d/…" />
                                    <button type="button" onClick={handleSheetImport} disabled={iaLoading || !sheetUrl.trim()}>Importer</button>
                                </div>
                            </div>
                        </div>
                    )}

                    <div className="grid-container custom-scrollbar">
                        <div className="grid-header-row" style={{ '--grid-cols': gridSize.cols, gridTemplateColumns: `repeat(${gridSize.cols}, var(--cell-size, 100px))` }}>{renderHeaders()}</div>
                        <div className="interactive-grid" style={{ '--grid-cols': gridSize.cols, '--grid-rows': effectivePlanRows, gridTemplateColumns: `repeat(${gridSize.cols}, var(--cell-size, 100px))`, gridTemplateRows: `repeat(${effectivePlanRows}, var(--cell-size, 100px))` }}>{renderGrid()}</div>
                    </div>
                </>
            ) : renderList()}

            <div className={`action-drawer ${selectedStudent && !frenchMode ? 'open' : ''} ${selectedStudent && (selectedGradeHas(selectedStudent, 'workIncomplete') || selectedGradeHas(selectedStudent, 'punishment')) ? 'work-incomplete-open' : ''} ${actionFlash ? `flash-${actionFlash}` : ''}`}>
                {selectedStudent && !frenchMode && (
                    <>
                        <div className="drawer-header">
                            {isEditingNickname ? (
                                <input
                                    className="drawer-name-input"
                                    value={currentNickname}
                                    onChange={(e) => setCurrentNickname(e.target.value)}
                                    onBlur={saveNicknameInline}
                                    onKeyDown={(e) => {
                                        if (e.key === 'Enter') {
                                            e.preventDefault();
                                            saveNicknameInline();
                                        }
                                        if (e.key === 'Escape') {
                                            setCurrentNickname(selectedStudent.nickname || "");
                                            setIsEditingNickname(false);
                                        }
                                    }}
                                    placeholder={selectedStudent.firstName || "Prénom"}
                                    autoFocus
                                />
                            ) : (
                                <span className={`drawer-name ${getMyStats(selectedStudent).workIncomplete ? 'work-incomplete' : ''}`}>{getDisplayName(selectedStudent)} {selectedStudent.lastName}</span>
                            )}
                            <span className="drawer-mobile-oral-score" title="Note orale actuelle">
                                <small>ORAL</small>
                                <strong>{formatScore(getStudentEffectiveScore(selectedStudent))}</strong>
                                <em>/20</em>
                            </span>
                            <div className="drawer-header-actions">
                                <button className="act-btn btn-pen" onClick={() => setIsEditingNickname(true)} title="Modifier surnom">✏️</button>
                                <button className="drawer-close" onClick={() => setSelectedStudent(null)}>✕</button>
                            </div>
                        </div>
                        <div className="drawer-grid-complex">
                            <div className="drawer-grade-list">
                                {getStudentGrades(selectedStudent).map(g => <button key={g.id} className={`drawer-grade-chip ${String(getSelectedGrade(selectedStudent)?.id) === String(g.id) ? 'selected' : ''} ${getGradeStateClass(g)} ${hasScoreDebt(selectedStudent) && String(g.id) === String(getMyStats(selectedStudent).forcedSixScoreId || getSelectedGrade(selectedStudent)?.id) ? 'debt' : ''}`} onClick={() => addBehavior(selectedStudent._id, 'SELECT_SCORE', {scoreId:g.id}, {keepDrawerOpen:true})}>{formatScore(g.value)}</button>)}
                            </div>
                            <button
                                className="act-btn btn-note"
                                onClick={() => {
                                    setIsAddingScore((prev) => {
                                        const next = !prev;
                                        if (next) setNewScoreInput('');
                                        return next;
                                    });
                                }}
                            >
                                + AJOUTER NOTE
                            </button>
                            {isAddingScore && (
                                <form
                                    className="add-score-inline-field"
                                    onSubmit={(e) => {
                                        e.preventDefault();
                                        const normalized = String(newScoreInput || '').replace(',', '.').trim();
                                        if (!normalized) return;
                                        const parsed = Number(normalized);
                                        if (!Number.isFinite(parsed)) return;
                                        const clamped = Math.max(0, Math.min(20, parsed));
                                        setIsAddingScore(false);
                                        setNewScoreInput('');
                                        addBehavior(selectedStudent._id, 'ADD_SCORE', { value: clamped }, { keepDrawerOpen: true });
                                    }}
                                >
                                    <input
                                        type="text"
                                        inputMode="decimal"
                                        className="add-score-inline-input"
                                        placeholder="Taper la note /20 (ex: 15,5)"
                                        value={newScoreInput}
                                        onChange={(e) => setNewScoreInput(e.target.value)}
                                        onKeyDown={(e) => {
                                            if (e.key === 'Escape') {
                                                setIsAddingScore(false);
                                                setNewScoreInput('');
                                            }
                                        }}
                                        autoFocus
                                    />
                                    <button
                                        type="submit"
                                        className="add-score-inline-ok"
                                        disabled={!Number.isFinite(Number(String(newScoreInput || '').replace(',', '.').trim())) || !String(newScoreInput || '').trim()}
                                    >
                                        OK
                                    </button>
                                    <button
                                        type="button"
                                        className="add-score-inline-cancel"
                                        onClick={() => {
                                            setIsAddingScore(false);
                                            setNewScoreInput('');
                                        }}
                                        aria-label="Annuler"
                                    >
                                        ✕
                                    </button>
                                </form>
                            )}
                            <button
                                className="act-btn btn-note"
                                disabled={getStudentGrades(selectedStudent).length <= 1}
                                onClick={() => addBehavior(selectedStudent._id, 'DELETE_SCORE', {scoreId:getSelectedGrade(selectedStudent)?.id}, {keepDrawerOpen:true})}
                            >SUPPRIMER NOTE</button>
                            {[-0.5,0.5].map(delta => <button key={delta} className={`act-btn ${delta < 0 ? 'btn-cross' : 'btn-bonus'}`} {...scoreHoldProps(selectedStudent, delta)}>{delta > 0 ? '+' : ''}{delta}</button>)}
                            <div className="student-alert-actions">
                                <div className="student-alert-col">
                                    <button
                                        className={`act-btn grade-toggle ${selectedGradeHas(selectedStudent, 'workIncomplete') ? 'active' : ''}`}
                                        onMouseDown={(e) => e.preventDefault()}
                                        onClick={() => {
                                            if (incompleteDebounceTimerRef.current) {
                                                clearTimeout(incompleteDebounceTimerRef.current);
                                                incompleteDebounceTimerRef.current = null;
                                            }
                                            isTogglingDebtRef.current = true;
                                            setTimeout(() => { isTogglingDebtRef.current = false; }, 800);
                                            addBehavior(selectedStudent._id, 'TOGGLE_SCORE_INCOMPLETE', {scoreId:getSelectedGrade(selectedStudent)?.id}, {keepDrawerOpen:true});
                                        }}
                                    >
                                        {selectedGradeHas(selectedStudent, 'workIncomplete') ? '✓ TRAVAIL TERMINÉ · +6' : '🟨 TRAVAIL INCOMPLET · −6'}
                                    </button>
                                    {selectedGradeHas(selectedStudent, 'workIncomplete') && (
                                        <div className="mini-alert-field mini-field-incomplete" ref={incompletePanelRef}>
                                            <input
                                                type="text"
                                                className="mini-alert-input mini-input-incomplete"
                                                value={incompleteWorkText}
                                                onChange={(e) => {
                                                    const val = e.target.value;
                                                    setIncompleteWorkText(val);
                                                    debouncedSaveIncomplete(val, incompletePunishmentText);
                                                }}
                                                onBlur={() => {
                                                    if (!isTogglingDebtRef.current) {
                                                        saveIncompleteDetails(incompleteWorkText, incompletePunishmentText);
                                                    }
                                                }}
                                                onKeyDown={(e) => {
                                                    if (e.key === 'Enter') {
                                                        e.preventDefault();
                                                        saveIncompleteDetails(incompleteWorkText, incompletePunishmentText);
                                                    }
                                                }}
                                                placeholder="Travail non fait..."
                                                autoFocus
                                            />
                                        </div>
                                    )}
                                </div>
                                <div className="student-alert-col">
                                    <button
                                        className={`act-btn punishment-toggle ${selectedGradeHas(selectedStudent, 'punishment') ? 'active' : ''}`}
                                        onMouseDown={(e) => e.preventDefault()}
                                        onClick={() => {
                                            if (incompleteDebounceTimerRef.current) {
                                                clearTimeout(incompleteDebounceTimerRef.current);
                                                incompleteDebounceTimerRef.current = null;
                                            }
                                            isTogglingDebtRef.current = true;
                                            setTimeout(() => { isTogglingDebtRef.current = false; }, 800);
                                            addBehavior(selectedStudent._id, 'TOGGLE_SCORE_PUNISHMENT', {scoreId:getSelectedGrade(selectedStudent)?.id}, {keepDrawerOpen:true});
                                        }}
                                    >
                                        {selectedGradeHas(selectedStudent, 'punishment') ? '✓ PUNITION FAITE · +9' : '🟥 PUNITION · −9'}
                                    </button>
                                    {selectedGradeHas(selectedStudent, 'punishment') && (
                                        <div className="mini-alert-field mini-field-punishment">
                                            <input
                                                type="text"
                                                className="mini-alert-input mini-input-punishment"
                                                value={incompletePunishmentText}
                                                onChange={(e) => {
                                                    const val = e.target.value;
                                                    setIncompletePunishmentText(val);
                                                    debouncedSaveIncomplete(incompleteWorkText, val);
                                                }}
                                                onBlur={() => {
                                                    if (!isTogglingDebtRef.current) {
                                                        saveIncompleteDetails(incompleteWorkText, incompletePunishmentText);
                                                    }
                                                }}
                                                onKeyDown={(e) => {
                                                    if (e.key === 'Enter') {
                                                        e.preventDefault();
                                                        saveIncompleteDetails(incompleteWorkText, incompletePunishmentText);
                                                    }
                                                }}
                                                placeholder="Punition à faire..."
                                                autoFocus={!selectedGradeHas(selectedStudent, 'workIncomplete')}
                                            />
                                        </div>
                                    )}
                                </div>
                                <button className={`act-btn board-warning-toggle ${selectedGradeHas(selectedStudent, 'boardWarning') ? 'active' : ''}`} onClick={() => addBehavior(selectedStudent._id, 'TOGGLE_SCORE_WARNING', {scoreId:getSelectedGrade(selectedStudent)?.id}, {keepDrawerOpen:true})}>
                                    {selectedGradeHas(selectedStudent, 'boardWarning') ? 'DÉSAVERTIR AU TABLEAU' : '⚠️ AVERTIR AU TABLEAU'}
                                </button>
                            </div>
                            <div className="student-scan-drawer-row student-vocabulary-actions">
                                <button className="act-btn btn-vocabulary-add" onClick={() => { setStudentVocabularyDraft(''); setStudentVocabularyCorrect(''); setStudentVocabularyExplanation(''); setStudentVocabularyError(''); setStudentVocabularyView('add'); }}>＋ MOT</button>
                                <button className="act-btn btn-vocabulary-list" onClick={() => loadStudentVocabulary(selectedStudent)}>📚 MES MOTS</button>
                            </div>
                            <div className="student-scan-drawer-row">
                                <button className="act-btn btn-scan-capture" onClick={() => handleOpenScanCapture(selectedStudent)}>
                                    📷 CAPTURE
                                </button>
                                <button className="act-btn btn-scan-images" onClick={() => handleOpenScanGallery(selectedStudent)}>
                                    🖼️ IMAGES
                                </button>
                            </div>
                            <button className="act-btn btn-note" onClick={() => setShowNoteInput(!showNoteInput)}>📝 NOTES PERSONNELLES {showNoteInput ? '▲' : '▼'}</button>
                        </div>
                        {showNoteInput && (
                            <div className="note-area-wrapper">
                                <textarea className="note-textarea" value={currentNote} onChange={e => setCurrentNote(e.target.value)} placeholder="Note invisible pour l'élève..." />
                                <button className="btn-save-note" onClick={() => addBehavior(selectedStudent._id, 'SAVE_NOTE', currentNote)}>ENREGISTRER LA NOTE</button>
                            </div>
                        )}
                    </>
                )}
            </div>
            {studentVocabularyView && (
                <div className="student-vocabulary-overlay" onClick={(event) => { if (event.target === event.currentTarget) setStudentVocabularyView(''); }}>
                    <section className="student-vocabulary-modal" role="dialog" aria-modal="true" aria-label="Vocabulaire français de l’élève">
                        <header>
                            <strong>{studentVocabularyView === 'level-add' ? `Ajouter au niveau ${classroomInfo?.level || ''}` : studentVocabularyView === 'add' ? 'Ajouter un mot ou une expression' : `Mes mots · ${selectedStudent ? `${getDisplayName(selectedStudent)} ${selectedStudent.lastName || ''}`.trim() : 'Élève'}`}</strong>
                            <button type="button" onClick={() => setStudentVocabularyView('')}>×</button>
                        </header>
                        {studentVocabularyView === 'add' || studentVocabularyView === 'level-add' ? (
                            <>
                                {studentVocabularyView === 'level-add' && <p className="student-vocabulary-level-note">Cette expression sera ajoutée à tous les élèves de toutes les classes de ce niveau.</p>}
                                <div className="student-vocabulary-compact-fields"><label>Mot faux<input autoFocus value={studentVocabularyDraft} onChange={(event) => setStudentVocabularyDraft(event.target.value)} placeholder="Expression avec l’erreur" /></label><label>Mot juste<input value={studentVocabularyCorrect} onChange={(event) => setStudentVocabularyCorrect(event.target.value)} placeholder="Version corrigée" /></label><label>Explication <small>(facultatif)</small><textarea value={studentVocabularyExplanation} onChange={(event) => setStudentVocabularyExplanation(event.target.value)} placeholder="Règle ou courte explication" /></label></div>
                                <div className="student-vocabulary-compact-actions"><button type="button" className="student-vocabulary-bot" onClick={openStudentFrenchBot}>🤖 Bot français</button><button type="button" className="student-vocabulary-save" onClick={addStudentVocabulary} disabled={studentVocabularyBusy || !studentVocabularyDraft.trim() || !studentVocabularyCorrect.trim()}>{studentVocabularyBusy ? 'Ajout…' : 'Ajouter'}</button></div>
                            </>
                        ) : (
                            <div className="student-vocabulary-list">
                                {studentVocabularyBusy ? <p>Chargement…</p> : studentVocabulary.length ? studentVocabulary.map((word) => <div key={word._id || word.french} className={word.exerciseType === 'correction' ? 'is-correction' : ''}><strong><small>{word.exerciseType === 'correction' ? 'Mot faux' : 'Français'}</small>{word.exerciseType === 'correction' ? word.incorrectSentence : word.french}</strong><span><small>{word.exerciseType === 'correction' ? 'Mot juste' : 'Traduction'}</small>{word.exerciseType === 'correction' ? word.french : word.spanish}</span></div>) : <p>Aucun mot enregistré pour cet élève.</p>}
                            </div>
                        )}
                        {studentVocabularyError && <p className="student-vocabulary-error">{studentVocabularyError}</p>}
                    </section>
                </div>
            )}
            {/* ===== MODAL NOTIFICATION ===== */}
            {notifModalOpen && (
                <div className="notif-modal-overlay" onClick={(e) => { if (e.target === e.currentTarget) setNotifModalOpen(false); }}>
                    <div className="notif-modal">
                        <div className="notif-modal-header">
                            <span className="notif-modal-title">🔔 Devoirs pour le prochain cours</span>
                            <button className="notif-modal-close" onClick={() => setNotifModalOpen(false)}>×</button>
                        </div>
                        <textarea
                            className="notif-modal-textarea"
                            placeholder="Ex : Exercices 3 et 4 p. 24 pour vendredi…"
                            value={notifText}
                            onChange={(e) => setNotifText(e.target.value)}
                            autoFocus
                            rows={3}
                        />
                        <div className="notif-modal-actions">
                            <button
                                className={`notif-modal-mic${notifListening ? ' listening' : ''}`}
                                onClick={toggleNotifMic}
                                disabled={!voiceSupported}
                                title={voiceSupported ? (notifListening ? 'Arrêter la dictée' : 'Dicter le devoir') : 'Micro non disponible'}
                            >{notifListening ? '🎙️' : '🎤'}</button>
                            {activeNotif && (
                                <button
                                    className="notif-modal-delete"
                                    onClick={deleteNotif}
                                    disabled={notifSending}
                                    title="Effacer le devoir du tableau"
                                >🗑️ EFFACER</button>
                            )}
                            <button
                                className="notif-modal-send"
                                onClick={sendNotif}
                                disabled={notifSending || !notifText.trim()}
                            >{notifSending ? '…' : (activeNotif ? '📡 METTRE À JOUR' : '📡 ENVOYER AU TABLEAU')}</button>
                        </div>
                    </div>
                </div>
            )}

            {/* ===== MODAL SCAN CAPTURE ===== */}
            <ScanCaptureModal
                isOpen={scanCaptureOpen}
                onClose={() => setScanCaptureOpen(false)}
                student={scanTargetStudent}
                classId={globalClassId}
                className={classroomInfo?.name || ''}
                teacherId={user?.id || user?._id || ''}
                activeTerm={activeTerm}
                onOpenGallery={() => handleOpenScanGallery(scanTargetStudent)}
                onExit={() => {
                    setScanCaptureOpen(false);
                    setScanTargetStudent(null);
                    setSelectedStudent(null);
                }}
                onScanUploaded={(scan) => {
                    const studentId = String(scan?.studentId || '');
                    if (studentId) setStudentIdsWithScans((prev) => prev.includes(studentId) ? prev : [...prev, studentId]);
                }}
            />

            {/* ===== MODAL SCAN GALERIE ===== */}
            <ScanGalleryModal
                isOpen={scanGalleryOpen}
                onClose={() => setScanGalleryOpen(false)}
                student={scanTargetStudent}
                classId={globalClassId}
                className={classroomInfo?.name || ''}
                students={students}
                onOpenCapture={() => handleOpenScanCapture(scanTargetStudent)}
            />
        </div>
    );
}
