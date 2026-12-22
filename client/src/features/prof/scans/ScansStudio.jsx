// @signatures: ScansStudio, handleCapture, handleUploadQueue, handleLaunchCorrection, handleOpenResult
import React, { useState, useEffect, useRef } from 'react';
import ReconstructedCopyViewer, { formatCopyRotation, normalizeCopyRotation } from '../../../components/ReconstructedCopyViewer';
import './ScansStudio.css';

export default function ScansStudio({ user, globalClass, globalClassId, classes = [], launchIntent = null, correctionWorkspace = false, activeTerm = 1 }) {
    const [sessions, setSessions] = useState([]);
    const [activeSession, setActiveSession] = useState(null);
    const [view, setView] = useState('list'); 
    const [localQueue, setLocalQueue] = useState([]);
    const [activeResult, setActiveResult] = useState(null);
    const [loading, setLoading] = useState(false);
    const [status, setStatus] = useState("");
    const [cameraError, setCameraError] = useState("");
    const [cameraReady, setCameraReady] = useState(false);
    const [cameraRequestNonce, setCameraRequestNonce] = useState(0);
    const [collapsedSessions, setCollapsedSessions] = useState({});
    const [workspaceCollapsed, setWorkspaceCollapsed] = useState(false);
    const [iaDraftBySession, setIaDraftBySession] = useState({});
    const [answerKeyDraftBySession, setAnswerKeyDraftBySession] = useState({});
    const [answerKeyLevelBySession, setAnswerKeyLevelBySession] = useState({});
    const [answerKeyGeneratingId, setAnswerKeyGeneratingId] = useState('');
    const [answerKeySavingId, setAnswerKeySavingId] = useState('');
    const [subjectUploadingId, setSubjectUploadingId] = useState('');
    const [transcriptView, setTranscriptView] = useState('literal_final');
    const [reCorrectingUrl, setReCorrectingUrl] = useState('');
    const [manualImportBySession, setManualImportBySession] = useState({});
    const [manualPromptBySession, setManualPromptBySession] = useState({});
    const [manualImporting, setManualImporting] = useState(false);
    const [manualPreparing, setManualPreparing] = useState(false);
    const [manualCopyingClipboard, setManualCopyingClipboard] = useState(false);
    const [selectedAssetUrls, setSelectedAssetUrls] = useState([]);
    const [previewAsset, setPreviewAsset] = useState(null);
    const [groupingCopies, setGroupingCopies] = useState(false);
    const [manualZipDownloading, setManualZipDownloading] = useState(false);
    const [shareBySession, setShareBySession] = useState({});
    const CHATGPT_BATCH_SIZE = 6;
    const [maskTopPctBySession, setMaskTopPctBySession] = useState({});
    const [selectedBatchBySession, setSelectedBatchBySession] = useState({});
    const [shareLoading, setShareLoading] = useState(false);
    const [shareFeedback, setShareFeedback] = useState('');
    const [resultsViewMode, setResultsViewMode] = useState('auto'); // 'auto' | 'compare' | 'albert' | 'chatgpt'
    const [modalCompareMode, setModalCompareMode] = useState('compare'); // 'compare' | 'albert' | 'chatgpt'
    const [correctionProgress, setCorrectionProgress] = useState(null);
    const [progressNow, setProgressNow] = useState(() => Date.now());
    const [gradingSession, setGradingSession] = useState(null);
    const [gradingStudents, setGradingStudents] = useState([]);
    const [selectedGradingStudentId, setSelectedGradingStudentId] = useState('');
    const [gradingLoading, setGradingLoading] = useState(false);
    const [savingGradeKey, setSavingGradeKey] = useState('');
    const [batchScan, setBatchScan] = useState(null);
    const [batchStudentName, setBatchStudentName] = useState('');
    const [batchNumber, setBatchNumber] = useState(1);
    const [batchPrompt, setBatchPrompt] = useState('');
    const [batchPages, setBatchPages] = useState([]);
    const [batchPublishing, setBatchPublishing] = useState(false);
    const [batchStudentChoices, setBatchStudentChoices] = useState([]);
    const [isDesktopMode, setIsDesktopMode] = useState(() => {
        if (typeof window === 'undefined') return true;
        const ua = navigator?.userAgent || '';
        const isMobileUa = /Android|iPhone|iPad|iPod|Mobile/i.test(ua);
        return !isMobileUa && window.innerWidth >= 900;
    });

    const videoRef = useRef(null);
    const canvasRef = useRef(null);
    const queueTimersRef = useRef({});
    const localQueueRef = useRef([]);
    const batchPageIndexRef = useRef(1);
    const handledLaunchIntentRef = useRef('');
    const correctionCancelRef = useRef(false);
    const correctionAbortRef = useRef(null);
    const teacherId = user?.id || user?._id || '';
    const normalizedGlobalClassId = String(globalClassId || '').trim();
    const gradeClass = (corr = {}) => {
        const g = String(corr.grade || '').toUpperCase();
        if (g === 'A+') return 'grade-aplus';
        if (g === 'A') return 'grade-a';
        if (g === 'B') return 'grade-b';
        return 'grade-c';
    };
    const gradeLabel = (corr = {}) => {
        if (corr.isLycee) {
            const n = Number(corr.score20);
            return Number.isFinite(n) ? `${n}/20` : `--/20`;
        }
        const g = String(corr.grade || 'B').toUpperCase();
        const n = Number(corr.score20);
        return Number.isFinite(n) ? `${g} · ${n}/20` : g;
    };
    const inferCorrectionSource = (corr = {}) => {
        const explicit = String(corr?.source || '').trim().toLowerCase();
        if (explicit === 'albert' || explicit === 'chatgpt' || explicit === 'gemini') return explicit;
        const flags = Array.isArray(corr?.qualityFlags) ? corr.qualityFlags : [];
        if (flags.includes('MANUAL_IMPORT') || flags.includes('CHATGPT') || flags.includes('CHATGPT_IMPORT')) return 'chatgpt';
        return 'albert';
    };
    const getAiVariant = (corr = {}, source = 'albert') => {
        if (!corr) return null;
        if (corr?.aiResults && typeof corr.aiResults === 'object' && corr.aiResults[source]) {
            return { ...corr, ...corr.aiResults[source], originalUrl: corr.originalUrl, source };
        }
        if (inferCorrectionSource(corr) === source) {
            return { ...corr, source };
        }
        return null;
    };
    const confidenceLabel = (corr = {}) => {
        const n = Number(corr.ocrConfidence);
        if (!Number.isFinite(n)) return 'Confiance: inconnue';
        if (n >= 0.8) return `Confiance: haute (${Math.round(n * 100)}%)`;
        if (n >= 0.55) return `Confiance: moyenne (${Math.round(n * 100)}%)`;
        return `Confiance: faible (${Math.round(n * 100)}%)`;
    };
    const getTranscriptTabs = (corr = {}) => {
        const variants = (corr && typeof corr.transcriptionVariants === 'object' && corr.transcriptionVariants)
            ? corr.transcriptionVariants
            : {};
        const firstNonEmpty = (...vals) => vals.find(v => String(v || '').trim()) || '';
        const feedbackText = Array.isArray(corr.questionFeedback) && corr.questionFeedback.length
            ? corr.questionFeedback.map((fb, idx) => `Q${idx + 1}. ${fb}`).join('\n')
            : String(corr.appreciation || '');

        return [
            {
                key: 'literal_final',
                label: 'Transcription fidèle',
                text: firstNonEmpty(
                    variants.literal_final?.text,
                    variants.literal_ocr?.text,
                    variants.meaning_final?.text,
                    corr.literalTranscription,
                    corr.transcription
                )
            },
            {
                key: 'orthography_corrected',
                label: 'Orthographe corrigée',
                text: firstNonEmpty(
                    variants.orthography_corrected?.text,
                    corr.transcription,
                    variants.corrected_legacy?.text
                )
            },
            {
                key: 'content_feedback',
                label: 'Feedback fond',
                text: firstNonEmpty(
                    variants.content_feedback?.text,
                    feedbackText
                )
            }
        ];
    };

    const LEVEL_OPTIONS = ['6e', '5e', '4e', '3e', '2de', '1re', 'Terminale'];
    const inferLevelFromClass = (className = '', explicitLevel = '') => {
        const manual = String(explicitLevel || '').trim();
        if (manual) return manual;
        const raw = String(className || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().trim();
        if (!raw) return '3e';
        if (/\b6(?:E|EME)?\b|^6[A-Z]/.test(raw)) return '6e';
        if (/\b5(?:E|EME)?\b|^5[A-Z]/.test(raw)) return '5e';
        if (/\b4(?:E|EME)?\b|^4[A-Z]/.test(raw)) return '4e';
        if (/\b3(?:E|EME)?\b|^3[A-Z]/.test(raw)) return '3e';
        if (/\b2(?:DE|NDE)?\b|^2[A-Z]|SECONDE/.test(raw)) return '2de';
        if (/\b1(?:RE|ERE)?\b|^1[A-Z]|PREMIERE/.test(raw)) return '1re';
        if (/\bT(?:ERM|ERMINALE)?\b|^T[A-Z]/.test(raw)) return 'Terminale';
        return '3e';
    };
    const hasSessionSubject = (session = null) => (
        Array.isArray(session?.subjectUrls) && session.subjectUrls.filter((u) => String(u || '').trim()).length > 0
    );
    const getGroupedCopies = (session = null) => {
        if (Array.isArray(session?.groupedCopies) && session.groupedCopies.length > 0) {
            return session.groupedCopies;
        }
        return (Array.isArray(session?.copyUrls) ? session.copyUrls : []).map((url, idx) => ({
            copyIndex: idx + 1,
            url,
            pageUrls: [url],
            pageCount: 1,
            studentName: `Copie ${idx + 1}`,
            hasKnownStudent: false
        }));
    };
    const resolvePageUrlsForCorrection = (session, corr = {}) => {
        if (Array.isArray(corr?.pageUrls) && corr.pageUrls.length > 0) return corr.pageUrls;
        const primary = String(corr?.originalUrl || '').trim();
        const groups = getGroupedCopies(session);
        const match = groups.find((g) => g.url === primary || (Array.isArray(g.pageUrls) && g.pageUrls.includes(primary)));
        if (match && Array.isArray(match.pageUrls) && match.pageUrls.length > 0) return match.pageUrls;
        return primary ? [primary] : [];
    };

    const loadSessions = async () => {
        const params = new URLSearchParams();
        if (teacherId) params.set('teacherId', teacherId);
        if (normalizedGlobalClassId) params.set('syncClassId', normalizedGlobalClassId);
        params.set('term', String(activeTerm));
        params.set('includeUnassigned', '1');
        const res = await fetch(`/api/scans/sessions?${params.toString()}`);
        const data = await res.json();
        setSessions(data);
        setIaDraftBySession(prev => {
            const next = { ...prev };
            data.forEach(s => {
                if (typeof next[s._id] !== 'string') {
                    next[s._id] = String(s.aiInstructions || '');
                }
            });
            return next;
        });
        setAnswerKeyDraftBySession(prev => {
            const next = { ...prev };
            data.forEach(s => {
                if (typeof next[s._id] !== 'string' || (!next[s._id].trim() && String(s.answerKey || '').trim())) {
                    next[s._id] = String(s.answerKey || '');
                }
            });
            return next;
        });
        setAnswerKeyLevelBySession(prev => {
            const next = { ...prev };
            data.forEach(s => {
                if (!next[s._id]) {
                    next[s._id] = inferLevelFromClass(s.className || globalClass || '', s.answerKeyLevel || '');
                }
            });
            return next;
        });
        if (activeSession) {
            const updated = data.find(s => s._id === activeSession._id);
            setActiveSession(updated);
        }
    };

    useEffect(() => { loadSessions(); }, [teacherId, normalizedGlobalClassId, isDesktopMode, activeTerm]);
    useEffect(() => { localQueueRef.current = localQueue; }, [localQueue]);
    useEffect(() => {
        if (!correctionProgress?.active) return undefined;
        setProgressNow(Date.now());
        const timer = setInterval(() => setProgressNow(Date.now()), 500);
        return () => clearInterval(timer);
    }, [correctionProgress?.active]);
    useEffect(() => () => {
        correctionCancelRef.current = true;
        try { correctionAbortRef.current?.abort(); } catch (_) {}
    }, []);
    useEffect(() => {
        const syncViewport = () => {
            const ua = navigator?.userAgent || '';
            const isMobileUa = /Android|iPhone|iPad|iPod|Mobile/i.test(ua);
            setIsDesktopMode(!isMobileUa && window.innerWidth >= 900);
        };
        syncViewport();
        window.addEventListener('resize', syncViewport);
        return () => window.removeEventListener('resize', syncViewport);
    }, []);
    useEffect(() => {
        if (!activeResult) return;
        const tabs = getTranscriptTabs(activeResult);
        const first = tabs[0]?.key || 'literal_final';
        setTranscriptView(first);
    }, [activeResult?._id, activeResult?.originalUrl]);
    useEffect(() => () => {
        Object.values(queueTimersRef.current).forEach(tid => clearTimeout(tid));
    }, []);

    useEffect(() => {
        const tryOpenCameraStream = async () => {
            const isMobile = /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent || '');
            const attempts = isMobile
                ? [
                    { video: { facingMode: { ideal: 'environment' } } },
                    { video: { facingMode: { ideal: 'user' } } },
                    { video: true }
                ]
                : [
                    { video: { facingMode: { ideal: 'user' } } },
                    { video: true },
                    { video: { facingMode: { ideal: 'environment' } } }
                ];

            let lastErr = null;
            for (const constraints of attempts) {
                try {
                    return await navigator.mediaDevices.getUserMedia(constraints);
                } catch (err) {
                    lastErr = err;
                }
            }

            if (navigator.mediaDevices?.enumerateDevices) {
                const devices = await navigator.mediaDevices.enumerateDevices().catch(() => []);
                const videoInputs = Array.isArray(devices)
                    ? devices.filter((device) => device.kind === 'videoinput' && String(device.deviceId || '').trim())
                    : [];
                for (const device of videoInputs) {
                    try {
                        return await navigator.mediaDevices.getUserMedia({
                            video: { deviceId: { exact: device.deviceId } }
                        });
                    } catch (err) {
                        lastErr = err;
                    }
                }
            }

            throw lastErr || new Error('camera_unavailable');
        };

        const startCamera = async () => {
            if (!(view === 'sujets' || view === 'scan') || loading) return;
            setCameraError("");
            setCameraReady(false);
            if (!navigator?.mediaDevices?.getUserMedia) {
                setCameraError("Caméra non supportée sur ce navigateur.");
                return;
            }
            const host = window?.location?.hostname || '';
            const isLocalhost = host === 'localhost' || host === '127.0.0.1' || host === '::1';
            if (!window.isSecureContext && !isLocalhost) {
                setCameraError("Caméra bloquée: ouvre ce site en HTTPS (ou localhost).");
                return;
            }
            try {
                const stream = await tryOpenCameraStream();
                if (videoRef.current) videoRef.current.srcObject = stream;
                return;
            } catch (lastErr) {
                const errorName = String(lastErr?.name || '').trim();
                const errorMessage = String(lastErr?.message || '').trim();
                setCameraError(
                    errorName === 'NotAllowedError'
                        ? "Accès caméra refusé. Autorise la caméra dans le navigateur."
                        : (errorName === 'NotReadableError' || /notreadable|trackstart|concurrent|start/i.test(errorMessage))
                            ? "Caméra occupée ou bloquée par le système."
                            : (errorName === 'NotFoundError')
                                ? "Aucune caméra disponible."
                                : "Caméra détectée mais indisponible."
                );
            }
        };
        startCamera();
        return () => {
            if (videoRef.current && videoRef.current.srcObject) {
                videoRef.current.srcObject.getTracks().forEach(track => track.stop());
            }
            setCameraReady(false);
        };
    }, [view, loading, cameraRequestNonce]);

    useEffect(() => {
        const key = String(launchIntent?.requestedAt || '');
        if (!launchIntent?.autoCreate || !teacherId || !normalizedGlobalClassId || !globalClass || !key) return;
        if (handledLaunchIntentRef.current === key) return;
        handledLaunchIntentRef.current = key;
        const openIntentSession = async () => {
            try {
                const res = await fetch('/api/scans/sessions', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        title: String(launchIntent?.title || `Sprites ${globalClass}`).trim(),
                        teacherId,
                        classId: normalizedGlobalClassId,
                        className: globalClass || '',
                        term: activeTerm
                    })
                });
                const data = await res.json().catch(() => ({}));
                await loadSessions();
                if (res.ok && data?._id) {
                    setActiveSession(data);
                    setView('scan');
                    setWorkspaceCollapsed(false);
                }
                if (typeof window !== 'undefined') {
                    const url = new URL(window.location.href);
                    ['scanAuto', 'scanTitle'].forEach((name) => url.searchParams.delete(name));
                    window.history.replaceState({}, '', url.toString());
                }
            } catch (_) {}
        };
        void openIntentSession();
    }, [launchIntent?.autoCreate, launchIntent?.requestedAt, launchIntent?.title, teacherId, normalizedGlobalClassId, globalClass]);

    const handleCapture = () => {
        const video = videoRef.current;
        const canvas = canvasRef.current;
        if (!video || !canvas) return;
        if (!cameraReady || !video.videoWidth || !video.videoHeight) {
            setCameraError("Caméra pas encore prête. Réessaie dans 1 seconde.");
            return;
        }
        canvas.width = video.videoWidth;
        canvas.height = video.videoHeight;
        canvas.getContext('2d').drawImage(video, 0, 0);
        canvas.toBlob(blob => {
            if (!blob) {
                setCameraError("Échec capture photo. Vérifie l'accès caméra.");
                return;
            }
            const url = URL.createObjectURL(blob);
            const id = Date.now() + Math.floor(Math.random() * 1000);
            const item = { blob, url, id, status: view === 'scan' ? 'pending' : 'draft' };
            setLocalQueue(prev => [...prev, item]);
            if (view === 'scan' && batchScan) {
                void uploadBatchPage(item);
            } else if (view === 'scan' && activeSession?._id) {
                const timer = setTimeout(() => {
                    handleUploadSingle(id, activeSession._id, 'COPY');
                }, 2200);
                queueTimersRef.current[id] = timer;
            }
        }, 'image/jpeg', 0.9);
    };

    const uploadBatchPage = async (item) => {
        const formData = new FormData();
        formData.append('file', item.blob, `scan_${Date.now()}.jpg`);
        formData.append('sessionId', batchScan.studentSessionId);
        formData.append('pageIndex', String(batchPageIndexRef.current++));
        formData.append('assignmentInstanceId', batchScan.assignmentId);
        formData.append('homeworkNumber', '1');
        formData.append('studentName', batchStudentName || `Élève ${batchNumber}`);
        const chosenStudent = batchStudentChoices.find((student) => `${student.firstName || ''} ${student.lastName || ''}`.trim().toLocaleLowerCase('fr') === String(batchStudentName || '').trim().toLocaleLowerCase('fr'));
        if (chosenStudent?._id) formData.append('studentId', chosenStudent._id);
        formData.append('classId', normalizedGlobalClassId);
        formData.append('className', globalClass || '');
        formData.append('teacherId', teacherId);
        formData.append('term', String(activeTerm || 1));
        try {
            const res = await fetch('/api/scans/upload-classroom', { method: 'POST', body: formData });
            const data = await res.json();
            if (!res.ok || !data.scan) throw new Error(data.error || 'Échec de l’envoi');
            setBatchPages((prev) => [...prev, data.scan]);
            setLocalQueue((prev) => prev.filter((x) => x.id !== item.id));
            URL.revokeObjectURL(item.url);
        } catch (error) {
            setLocalQueue((prev) => prev.map((x) => x.id === item.id ? { ...x, status: 'error' } : x));
            setStatus(error.message || 'Échec de l’envoi');
        }
    };

    const finishStudentBatch = async (advance = true) => {
        if (!batchScan) return;
        const form = new FormData();
        form.append('assignmentName', batchScan.title);
        form.append('correctionPrompt', batchPrompt);
        await fetch(`/api/classroom/scans/session/${encodeURIComponent(batchScan.studentSessionId)}/meta`, { method: 'POST', body: form });
        if (!advance) {
            setBatchScan(null);
            setBatchPages([]);
            setView('list');
            await loadSessions();
            return;
        }
        const next = batchNumber + 1;
        setBatchNumber(next);
        setBatchStudentName(`Élève ${next}`);
        setBatchPages([]);
        batchPageIndexRef.current = 1;
        setBatchScan((prev) => ({ ...prev, studentSessionId: `${prev.assignmentId}_${next}` }));
    };

    const publishBatchForAI = async () => {
        if (!batchScan) return;
        setBatchPublishing(true);
        try {
            const params = new URLSearchParams({ classId: normalizedGlobalClassId, limit: '200' });
            const listRes = await fetch(`/api/classroom/scans?${params}`);
            const listData = await listRes.json();
            const scanIds = (listData.scans || []).filter((scan) => scan.assignmentInstanceId === batchScan.assignmentId).map((scan) => scan._id);
            if (!scanIds.length) throw new Error('Aucune page de devoir à publier.');
            const shareRes = await fetch('/api/classroom/scans/share', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ scanIds, className: globalClass }) });
            const share = await shareRes.json();
            if (!shareRes.ok || !share.url) throw new Error(share.error || 'Publication impossible.');
            await navigator.clipboard.writeText(share.url).catch(() => {});
            setStatus(`Devoir publié pour l’IA : ${share.url}`);
        } catch (error) { setStatus(error.message || 'Publication impossible.'); }
        finally { setBatchPublishing(false); }
    };

    const handleUploadSingle = async (id, sessionId, type) => {
        const item = localQueueRef.current.find(x => x.id === id);
        if (!item) return;
        setLocalQueue(prev => prev.map(x => x.id === id ? { ...x, status: 'uploading' } : x));
        const formData = new FormData();
        formData.append('file', item.blob, `scan_${Date.now()}.jpg`);
        formData.append('sessionId', sessionId);
        formData.append('type', type);
        try {
            await fetch('/api/scans/upload', { method: 'POST', body: formData });
            URL.revokeObjectURL(item.url);
            setLocalQueue(prev => prev.filter(x => x.id !== id));
            await loadSessions();
        } catch (e) {
            setLocalQueue(prev => prev.map(x => x.id === id ? { ...x, status: 'error' } : x));
        } finally {
            if (queueTimersRef.current[id]) {
                clearTimeout(queueTimersRef.current[id]);
                delete queueTimersRef.current[id];
            }
        }
    };

    const handleUploadQueue = async () => {
        if (localQueue.length === 0) return;
        setLoading(true);
        setStatus("Téléchargement vers le Drive...");
        const type = view === 'sujets' ? 'SUBJECT' : 'COPY';

        for (const item of localQueue) {
            if (item.status === 'uploading') continue;
            const formData = new FormData();
            formData.append('file', item.blob, `scan_${Date.now()}.jpg`);
            formData.append('sessionId', activeSession._id);
            formData.append('type', type);
            await fetch('/api/scans/upload', { method: 'POST', body: formData });
            URL.revokeObjectURL(item.url);
        }

        setLocalQueue([]);
        await loadSessions();
        setLoading(false);
        setView('list');
    };

    const handleRemoveQueued = (id) => {
        const item = localQueue.find(x => x.id === id);
        if (queueTimersRef.current[id]) {
            clearTimeout(queueTimersRef.current[id]);
            delete queueTimersRef.current[id];
        }
        if (item?.url) URL.revokeObjectURL(item.url);
        setLocalQueue(prev => prev.filter(i => i.id !== id));
    };

    const handleDeleteUploaded = async (url, type) => {
        await fetch('/api/scans/delete-file', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ sessionId: activeSession._id, url, type })
        });
        setSelectedAssetUrls(prev => prev.filter(x => x !== url));
        setPreviewAsset(prev => prev?.url === url ? null : prev);
        await loadSessions();
    };
    const toggleAssetSelection = (url, label = 'Image sélectionnée', additive = false) => {
        setPreviewAsset({ url, label });
        setSelectedAssetUrls((prev) => {
            if (!additive) return [url];
            const base = prev.length > 0 ? prev : (previewAsset?.url && previewAsset.url !== url ? [previewAsset.url] : []);
            return base.includes(url) ? base.filter((x) => x !== url) : [...base, url];
        });
    };
    const toggleAssetInMultiSelection = (url, label = 'Image sélectionnée') => {
        setPreviewAsset((prev) => prev || { url, label });
        setSelectedAssetUrls((prev) => (prev.includes(url) ? prev.filter((x) => x !== url) : [...prev, url]));
    };
    const clearAssetSelection = () => setSelectedAssetUrls([]);

    const groupSelectedCopies = async (layout, targetSession = activeSession, explicitUrls = null, explicitRotation = null) => {
        const urlsToGroup = Array.isArray(explicitUrls) ? explicitUrls : selectedAssetUrls;
        const hasExplicitRotation = explicitRotation !== null && explicitRotation !== undefined;
        if (!targetSession?._id || urlsToGroup.length < (hasExplicitRotation ? 1 : 2)) return;
        const selectedCount = urlsToGroup.length;
        const targetRotation = hasExplicitRotation
            ? normalizeCopyRotation(explicitRotation)
            : (layout === 'vertical' ? 270 : 0);
        setGroupingCopies(true);
        try {
            const res = await fetch(`/api/scans/sessions/${targetSession._id}/copy-group`, {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ urls: urlsToGroup, layout, rotation: targetRotation })
            });
            const data = await res.json().catch(() => ({}));
            if (!res.ok) throw new Error(data?.error || 'Regroupement impossible.');
            if (activeSession?._id === data.session._id) setActiveSession(data.session);
            if (gradingSession?._id === data.session._id) setGradingSession(data.session);
            setSessions((current) => current.map((row) => row._id === data.session._id ? data.session : row));
            const grouped = getGroupedCopies(data.session).find((group) =>
                urlsToGroup.includes(group.url) || (group.pageUrls || []).some((u) => urlsToGroup.includes(u))
            );
            if (grouped) {
                setPreviewAsset({
                    url: grouped.url,
                    label: (grouped.pageUrls?.length || selectedCount) > 1
                        ? `${grouped.studentName || `Copie ${grouped.copyIndex}`} — copie reconstituée (${grouped.pageUrls?.length || selectedCount} photos)`
                        : `${grouped.studentName || `Copie ${grouped.copyIndex}`} — feuille 1/1`
                });
            }
            setSelectedAssetUrls([]);
            if (selectedCount >= 2) {
                setStatus(`${selectedCount} images regroupées en une copie ${layout === 'horizontal' ? 'horizontale' : 'verticale'} (${formatCopyRotation(targetRotation)}).`);
            } else {
                setStatus(`Orientation de la copie mise à jour (${formatCopyRotation(targetRotation)}).`);
            }
        } catch (e) {
            setStatus(e.message || 'Regroupement impossible.');
        } finally {
            setGroupingCopies(false);
        }
    };

    const ungroupCopy = async (groupId, targetSession = activeSession) => {
        if (!targetSession?._id || !groupId) return;
        setGroupingCopies(true);
        try {
            const res = await fetch(`/api/scans/sessions/${targetSession._id}/copy-group/${encodeURIComponent(groupId)}`, {
                method: 'DELETE'
            });
            const data = await res.json().catch(() => ({}));
            if (!res.ok) throw new Error(data?.error || 'Séparation impossible.');
            if (activeSession?._id === data.session._id) setActiveSession(data.session);
            if (gradingSession?._id === data.session._id) setGradingSession(data.session);
            setSessions((current) => current.map((row) => row._id === data.session._id ? data.session : row));
            setSelectedAssetUrls([]);
            setStatus('Images séparées en copies distinctes.');
        } catch (e) {
            setStatus(e.message || 'Séparation impossible.');
        } finally {
            setGroupingCopies(false);
        }
    };

    const formatDurationSec = (ms = 0) => {
        const totalSec = Math.max(0, Math.round(Number(ms || 0) / 1000));
        if (totalSec < 60) return `${totalSec}s`;
        const min = Math.floor(totalSec / 60);
        const sec = totalSec % 60;
        return `${min}m ${String(sec).padStart(2, '0')}s`;
    };

    const handleStopCorrection = () => {
        correctionCancelRef.current = true;
        setCorrectionProgress((prev) => (prev ? { ...prev, cancelling: true } : prev));
        try { correctionAbortRef.current?.abort(); } catch (_) {}
    };

    const handleUploadSubjectFiles = async (sessionId, fileList) => {
        const files = Array.from(fileList || []).filter(Boolean);
        if (!sessionId || files.length === 0) return;
        setSubjectUploadingId(String(sessionId));
        try {
            for (const file of files) {
                const formData = new FormData();
                formData.append('file', file, file.name || `sujet_${Date.now()}.jpg`);
                formData.append('sessionId', sessionId);
                formData.append('type', 'SUBJECT');
                const res = await fetch('/api/scans/upload', { method: 'POST', body: formData });
                if (!res.ok) {
                    const errData = await res.json().catch(() => ({}));
                    throw new Error(errData?.error || 'Erreur envoi sujet');
                }
            }
            await loadSessions();
            const targetSession = sessions.find((item) => String(item?._id) === String(sessionId))
                || (String(activeSession?._id || '') === String(sessionId) ? activeSession : null)
                || { _id: sessionId, className: globalClass || '' };
            await handleGenerateAnswerKey(targetSession, { force: true });
        } catch (e) {
            alert(e?.message || "Impossible d'envoyer le sujet.");
        } finally {
            setSubjectUploadingId('');
        }
    };

    const handlePasteSubjectImages = (sessionId, event) => {
        const files = Array.from(event?.clipboardData?.items || [])
            .filter((item) => String(item?.type || '').startsWith('image/'))
            .map((item) => item.getAsFile?.())
            .filter(Boolean);
        if (!files.length) return;
        event.preventDefault();
        void handleUploadSubjectFiles(sessionId, files);
    };

    const handleGenerateAnswerKey = async (session, { force = true } = {}) => {
        if (!session?._id) return null;
        if (!hasSessionSubject(session)) {
            alert("Impossible de générer le corrigé sans sujet : ajoute d'abord une image du sujet.");
            return null;
        }
        const level = answerKeyLevelBySession[session._id] || inferLevelFromClass(session.className || globalClass || '', session.answerKeyLevel || '');
        setAnswerKeyGeneratingId(String(session._id));
        try {
            const res = await fetch(`/api/scans/answer-key/${encodeURIComponent(session._id)}`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ force, level })
            });
            const data = await res.json().catch(() => ({}));
            if (!res.ok) throw new Error(data?.error || 'Impossible de générer le corrigé');
            const updatedSession = data.session || { ...session, answerKey: data.answerKey, answerKeyLevel: data.answerKeyLevel };
            setSessions((prev) => prev.map((s) => (String(s._id) === String(session._id) ? updatedSession : s)));
            setActiveSession((prev) => (prev && String(prev._id) === String(session._id) ? updatedSession : prev));
            setAnswerKeyDraftBySession((prev) => ({ ...prev, [session._id]: String(data.answerKey || '') }));
            setAnswerKeyLevelBySession((prev) => ({ ...prev, [session._id]: String(data.answerKeyLevel || level) }));
            if (shareBySession[session._id]) {
                setManualPromptBySession((prev) => ({
                    ...prev,
                    [session._id]: buildManualPrompt(updatedSession, shareBySession[session._id])
                }));
            }
            return updatedSession;
        } catch (e) {
            alert(e?.message || 'Erreur lors de la génération du corrigé');
            return null;
        } finally {
            setAnswerKeyGeneratingId('');
        }
    };

    const handleSaveAnswerKey = async (sessionId) => {
        if (!sessionId) return;
        setAnswerKeySavingId(String(sessionId));
        try {
            const answerKey = String(answerKeyDraftBySession[sessionId] || '').trim();
            const answerKeyLevel = String(answerKeyLevelBySession[sessionId] || '').trim();
            const res = await fetch(`/api/scans/sessions/${encodeURIComponent(sessionId)}/answer-key`, {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ answerKey, answerKeyLevel })
            });
            const data = await res.json().catch(() => ({}));
            if (!res.ok) throw new Error(data?.error || 'Sauvegarde du corrigé impossible');
            if (data?.session) {
                setSessions((prev) => prev.map((s) => (String(s._id) === String(sessionId) ? data.session : s)));
                setActiveSession((prev) => (prev && String(prev._id) === String(sessionId) ? data.session : prev));
                if (shareBySession[sessionId]) {
                    setManualPromptBySession((prev) => ({
                        ...prev,
                        [sessionId]: buildManualPrompt(data.session, shareBySession[sessionId])
                    }));
                }
            }
        } catch (e) {
            alert(e?.message || 'Erreur sauvegarde corrigé');
        } finally {
            setAnswerKeySavingId('');
        }
    };

    const handleLaunchCorrection = async (sessionId, provider = 'albert') => {
        if (correctionProgress?.active) return;
        let targetSession = sessions.find((s) => String(s._id) === String(sessionId))
            || (activeSession && String(activeSession._id) === String(sessionId) ? activeSession : null);
        if (!hasSessionSubject(targetSession)) {
            alert("Correction refusée : ajoute d'abord le sujet du devoir (onglet Sujets) avant de lancer Albert.");
            return;
        }
        const copyGroups = getGroupedCopies(targetSession);
        if (copyGroups.length === 0) {
            alert("Aucune copie à corriger dans cette session.");
            return;
        }

        const level = answerKeyLevelBySession[sessionId] || inferLevelFromClass(targetSession.className || globalClass || '', targetSession.answerKeyLevel || '');
        const existingAnswerKey = String(answerKeyDraftBySession[sessionId] || targetSession.answerKey || '').trim();
        const existingByUrl = new Map(
            (Array.isArray(targetSession?.corrections) ? targetSession.corrections : [])
                .map((c) => [String(c.originalUrl || ''), String(c.studentName || '').trim()])
        );
        const shareMetaByUrl = new Map(
            (Array.isArray(shareBySession[sessionId]?.copiesMeta) ? shareBySession[sessionId].copiesMeta : [])
                .map((c) => [String(c.url || ''), c.hasKnownStudent ? String(c.studentName || '').trim() : ''])
        );
        const labelForGroup = (group, idx) => {
            const url = String(group?.url || '');
            const known = (group?.hasKnownStudent ? String(group.studentName || '').trim() : '')
                || shareMetaByUrl.get(url)
                || existingByUrl.get(url)
                || '';
            const base = known && known.toLowerCase() !== 'inconnu' && known.toLowerCase() !== 'erreur'
                ? known
                : `Copie ${idx + 1}`;
            const pCount = Math.max(1, Number(group?.pageCount || group?.pageUrls?.length || 1));
            return pCount > 1 ? `${base} (${pCount} pages)` : base;
        };

        correctionCancelRef.current = false;
        const startedAt = Date.now();
        setProgressNow(startedAt);
        setCorrectionProgress({
            active: true,
            done: false,
            cancelled: false,
            cancelling: false,
            sessionId: String(sessionId),
            provider,
            total: copyGroups.length,
            completed: 0,
            succeeded: 0,
            failed: 0,
            currentIndex: existingAnswerKey ? 1 : 0,
            currentLabel: existingAnswerKey ? labelForGroup(copyGroups[0], 0) : `Génération du corrigé adapté (${level})`,
            startedAt,
            copyStartedAt: startedAt,
            finishedAt: null,
            logs: []
        });

        if (!existingAnswerKey) {
            const akStart = Date.now();
            const controller = new AbortController();
            correctionAbortRef.current = controller;
            try {
                const akRes = await fetch(`/api/scans/answer-key/${encodeURIComponent(sessionId)}`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ force: false, level }),
                    signal: controller.signal
                });
                const akData = await akRes.json().catch(() => ({}));
                if (!akRes.ok) throw new Error(akData?.error || 'Impossible de générer le corrigé');
                if (akData?.session) {
                    targetSession = akData.session;
                    setSessions((prev) => prev.map((s) => (String(s._id) === String(sessionId) ? akData.session : s)));
                    setActiveSession((prev) => (prev && String(prev._id) === String(sessionId) ? akData.session : prev));
                }
                setAnswerKeyDraftBySession((prev) => ({ ...prev, [sessionId]: String(akData.answerKey || '') }));
                setAnswerKeyLevelBySession((prev) => ({ ...prev, [sessionId]: String(akData.answerKeyLevel || level) }));
                setCorrectionProgress((prev) => (prev ? {
                    ...prev,
                    logs: [{
                        index: 0,
                        studentName: `📘 Corrigé de référence (${akData.answerKeyLevel || level})`,
                        grade: 'Prêt',
                        score20: null,
                        ok: true,
                        error: '',
                        durationMs: Date.now() - akStart
                    }, ...prev.logs]
                } : prev));
            } catch (e) {
                correctionAbortRef.current = null;
                setCorrectionProgress((prev) => (prev ? {
                    ...prev,
                    active: false,
                    done: true,
                    cancelled: correctionCancelRef.current,
                    failed: 1,
                    finishedAt: Date.now(),
                    logs: [{
                        index: 0,
                        studentName: `📘 Corrigé (${level})`,
                        grade: '?',
                        score20: null,
                        ok: false,
                        error: String(e?.message || 'Erreur génération corrigé'),
                        durationMs: Date.now() - akStart
                    }, ...prev.logs]
                } : prev));
                return;
            } finally {
                correctionAbortRef.current = null;
            }
        }

        let succeededCount = 0;
        let failedCount = 0;

        for (let i = 0; i < copyGroups.length; i += 1) {
            if (correctionCancelRef.current) break;
            const group = copyGroups[i];
            const copyUrl = group.url;
            const copyStart = Date.now();
            const currentLabel = labelForGroup(group, i);
            setProgressNow(copyStart);
            setCorrectionProgress((prev) => (prev ? {
                ...prev,
                currentIndex: i + 1,
                currentLabel,
                copyStartedAt: copyStart
            } : prev));

            const controller = new AbortController();
            correctionAbortRef.current = controller;
            const reqTimeout = setTimeout(() => controller.abort(), 110000);

            try {
                const res = await fetch(`/api/scans/correct-one/${sessionId}`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ copyUrl, provider, level }),
                    signal: controller.signal
                });
                clearTimeout(reqTimeout);
                const data = await res.json().catch(() => ({}));
                const durationMs = Number(data?.durationMs || (Date.now() - copyStart));
                const hadError = !res.ok || data?.hadError === true;

                if (data?.session) {
                    setSessions((prev) => prev.map((s) => (String(s._id) === String(sessionId) ? data.session : s)));
                    setActiveSession((prev) => (prev && String(prev._id) === String(sessionId) ? data.session : prev));
                }

                const corr = data?.providerCorrection || data?.correction || {};
                const studentName = String(corr.studentName || currentLabel || `Copie ${i + 1}`).trim();
                const grade = String(corr.grade || '').trim();
                const score20 = Number.isFinite(Number(corr.score20)) ? Number(corr.score20) : null;
                const errorText = hadError
                    ? String(data?.error || data?.errorMessage || corr.appreciation || `Erreur HTTP ${res.status}`)
                    : '';

                if (hadError) failedCount += 1;
                else succeededCount += 1;

                setCorrectionProgress((prev) => (prev ? {
                    ...prev,
                    completed: prev.completed + 1,
                    succeeded: succeededCount,
                    failed: failedCount,
                    logs: [{
                        index: i + 1,
                        studentName,
                        grade,
                        score20,
                        ok: !hadError,
                        error: errorText,
                        durationMs
                    }, ...prev.logs]
                } : prev));
            } catch (e) {
                clearTimeout(reqTimeout);
                if (correctionCancelRef.current) break;
                failedCount += 1;
                const isAbort = e?.name === 'AbortError';
                const errorText = isAbort
                    ? "Temps d'attente dépassé (110s) — Albert n'a pas répondu"
                    : String(e?.message || 'Erreur réseau');
                setCorrectionProgress((prev) => (prev ? {
                    ...prev,
                    completed: prev.completed + 1,
                    succeeded: succeededCount,
                    failed: failedCount,
                    logs: [{
                        index: i + 1,
                        studentName: currentLabel,
                        grade: '?',
                        score20: null,
                        ok: false,
                        error: errorText,
                        durationMs: Date.now() - copyStart
                    }, ...prev.logs]
                } : prev));
            } finally {
                correctionAbortRef.current = null;
            }
        }

        const wasCancelled = correctionCancelRef.current;
        await loadSessions().catch(() => {});
        setCorrectionProgress((prev) => (prev ? {
            ...prev,
            active: false,
            done: true,
            cancelled: wasCancelled,
            cancelling: false,
            finishedAt: Date.now()
        } : prev));

        if (!wasCancelled && failedCount === 0 && succeededCount > 0) {
            setView('results');
        }
    };
    const handleReCorrectOne = async (sessionId, copyUrl, provider = 'albert') => {
        if (!sessionId || !copyUrl) return;
        const targetSession = sessions.find((s) => String(s._id) === String(sessionId))
            || (activeSession && String(activeSession._id) === String(sessionId) ? activeSession : null);
        if (!hasSessionSubject(targetSession)) {
            alert("Correction refusée : ajoute d'abord le sujet du devoir (onglet Sujets).");
            return;
        }
        const level = answerKeyLevelBySession[sessionId] || inferLevelFromClass(targetSession?.className || globalClass || '', targetSession?.answerKeyLevel || '');
        setReCorrectingUrl(copyUrl);
        try {
            const res = await fetch(`/api/scans/correct-one/${sessionId}`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ copyUrl, provider, level })
            });
            const data = await res.json().catch(() => ({}));
            if (!res.ok) throw new Error(data?.error || 'Erreur relance IA');
            await loadSessions();
            if (activeResult && String(activeResult.originalUrl) === String(copyUrl) && data?.correction) {
                setActiveResult(data.correction);
            }
        } catch (e) {
            alert(e?.message || "Erreur relance IA sur cette copie");
        } finally {
            setReCorrectingUrl('');
        }
    };
    const handleSaveAIInstructions = async (sessionId) => {
        setLoading(true);
        setStatus("Sauvegarde des consignes IA...");
        try {
            const aiInstructions = String(iaDraftBySession[sessionId] || '').trim();
            await fetch(`/api/scans/sessions/${sessionId}/instructions`, {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ aiInstructions })
            });
            await loadSessions();
        } catch (e) {
            alert("Erreur sauvegarde consignes IA");
        }
        setLoading(false);
    };
    const anonymizeClientTitle = (session, copiesMeta = []) => {
        let raw = String(session?.title || 'Devoir').trim();
        if (!raw) return 'Devoir';
        if (raw.includes('·')) {
            const [head, ...restParts] = raw.split('·');
            const rest = restParts.join('·').trim();
            const hasName = (Array.isArray(copiesMeta) ? copiesMeta : []).some((c) => {
                if (!c?.hasKnownStudent || !c?.studentName) return false;
                return String(c.studentName).split(/\s+/).filter((t) => t.length >= 3).some((t) => rest.toLowerCase().includes(t.toLowerCase()));
            });
            if (hasName || /\(\+\d+\)/.test(rest)) raw = head.trim() || 'Devoir';
        }
        return raw.replace(/[\s·\-–—,]+$/g, '').trim() || 'Devoir';
    };

    const getCopyBatches = (session, shareInfo = null) => {
        const allCopies = Array.isArray(shareInfo?.copiesMeta) && shareInfo.copiesMeta.length > 0
            ? shareInfo.copiesMeta
            : getGroupedCopies(session);
        const corrections = Array.isArray(session?.corrections) ? session.corrections : [];
        const hasChatGptForCopy = (copy) => {
            const urls = new Set([
                String(copy?.url || '').trim(),
                ...((Array.isArray(copy?.pageUrls) ? copy.pageUrls : []).map((u) => String(u || '').trim()))
            ].filter(Boolean));
            const match = corrections.find((c) => urls.has(String(c?.originalUrl || '').trim()));
            return Boolean(match && getAiVariant(match, 'chatgpt'));
        };
        const total = allCopies.length;
        if (total === 0) {
            return {
                allCopies: [],
                batches: [{
                    batchNumber: 1,
                    totalBatches: 1,
                    isMultiBatch: false,
                    from: 1,
                    to: 0,
                    copies: [],
                    importedCount: 0,
                    totalInBatch: 0,
                    isComplete: false
                }]
            };
        }
        const totalBatches = total > CHATGPT_BATCH_SIZE ? Math.ceil(total / CHATGPT_BATCH_SIZE) : 1;
        const batches = [];
        for (let b = 0; b < totalBatches; b += 1) {
            const startIdx = b * CHATGPT_BATCH_SIZE;
            const chunk = totalBatches === 1 ? allCopies : allCopies.slice(startIdx, startIdx + CHATGPT_BATCH_SIZE);
            const enriched = chunk.map((c) => ({ ...c, hasChatGpt: hasChatGptForCopy(c) }));
            const importedCount = enriched.filter((c) => c.hasChatGpt).length;
            batches.push({
                batchNumber: b + 1,
                totalBatches,
                isMultiBatch: totalBatches > 1,
                from: enriched[0]?.copyIndex ?? (startIdx + 1),
                to: enriched[enriched.length - 1]?.copyIndex ?? (startIdx + enriched.length),
                copies: enriched,
                importedCount,
                totalInBatch: enriched.length,
                isComplete: enriched.length > 0 && importedCount >= enriched.length
            });
        }
        return { allCopies, batches };
    };

    const getActiveBatchState = (session, shareInfo = null, explicitBatchNumber = null) => {
        const { allCopies, batches } = getCopyBatches(session, shareInfo);
        const savedBatch = Number(selectedBatchBySession[session?._id] || 0);
        const firstIncomplete = batches.find((b) => !b.isComplete)?.batchNumber || 1;
        const desired = Number.isInteger(Number(explicitBatchNumber)) && Number(explicitBatchNumber) >= 1
            ? Number(explicitBatchNumber)
            : (savedBatch >= 1 ? savedBatch : firstIncomplete);
        const clamped = Math.max(1, Math.min(batches.length, desired));
        const activeBatch = batches[clamped - 1] || batches[0];
        return { allCopies, batches, activeBatch };
    };

    const resolveBatchShareUrl = (shareInfo, activeBatch) => {
        if (!shareInfo) return '';
        const base = String(shareInfo.baseUrl || String(shareInfo.url || '').split('?')[0] || '').trim();
        if (!base) return '';
        if (activeBatch?.isMultiBatch) {
            return `${base}?from=${activeBatch.from}&to=${activeBatch.to}`;
        }
        return base;
    };

    const buildManualPrompt = (session, shareInfo = null, explicitBatchNumber = null) => {
        const share = shareInfo || shareBySession[session._id] || null;
        const { allCopies, batches, activeBatch } = getActiveBatchState(session, share, explicitBatchNumber);
        const shareUrl = resolveBatchShareUrl(share, activeBatch);
        const targetCopies = activeBatch?.copies || allCopies;
        const safeTitle = String(share?.anonymizedTitle || anonymizeClientTitle(session, allCopies)).trim() || 'Devoir';
        const copyLines = targetCopies.length > 0
            ? targetCopies.map((c) => {
                const pagesNote = Number(c.pageCount || c.pageUrls?.length || 1) > 1
                    ? ` — ${Number(c.pageCount || c.pageUrls?.length)} pages à corriger ensemble comme UN SEUL devoir`
                    : '';
                return `- Copie ${c.copyIndex} (Élève #${c.copyIndex}${pagesNote})`;
            }).join('\n')
            : '- Aucune copie';
        const subjectCount = Array.isArray(session.subjectUrls) ? session.subjectUrls.length : 0;
        const levelLabel = String(share?.answerKeyLevel || answerKeyLevelBySession[session._id] || session.answerKeyLevel || inferLevelFromClass(session.className || globalClass || '')).trim();
        const answerKey = String(share?.answerKey || answerKeyDraftBySession[session._id] || session.answerKey || '').trim();
        const isMultiBatch = Boolean(activeBatch?.isMultiBatch);
        const firstCopyIdx = targetCopies[0]?.copyIndex || 1;
        return [
            isMultiBatch
                ? `Tu corriges le LOT ${activeBatch.batchNumber}/${batches.length} (copies ${activeBatch.from} à ${activeBatch.to} sur ${allCopies.length}) de copies manuscrites ANONYMISÉES pour le devoir "${safeTitle}"${session.className ? ` (classe : ${session.className})` : ''}${levelLabel ? ` — Niveau : ${levelLabel}` : ''}.`
                : `Tu corriges un lot de copies manuscrites ANONYMISÉES pour le devoir "${safeTitle}"${session.className ? ` (classe : ${session.className})` : ''}${levelLabel ? ` — Niveau : ${levelLabel}` : ''}.`,
            '',
            ...(shareUrl ? [
                isMultiBatch
                    ? `PAGE CONTENANT LE CORRIGÉ, LES SUJETS ET UNIQUEMENT LES COPIES DE CE LOT (n°${activeBatch.from} à n°${activeBatch.to}) :`
                    : 'PAGE CONTENANT LE CORRIGÉ, LES SUJETS ET TOUTES LES COPIES ANONYMISÉES NUMÉROTÉES :',
                shareUrl,
                ''
            ] : []),
            ...(answerKey ? [
                `=== CORRIGÉ DE RÉFÉRENCE OBLIGATOIRE (ADAPTÉ AU NIVEAU ${levelLabel.toUpperCase()}) ===`,
                answerKey,
                '=== FIN DU CORRIGÉ DE RÉFÉRENCE ===',
                ''
            ] : []),
            'Important :',
            shareUrl
                ? '- Ouvre le lien ci-dessus pour lire toutes les images (sujets puis chaque copie numérotée). Toutes les images sont préchargées en cache rapide et anonymisées.'
                : '- L utilisateur va joindre les images des sujets puis les images des copies anonymisées.',
            ...(isMultiBatch ? [
                `- DÉCOUPAGE PAR LOT (${activeBatch.batchNumber}/${batches.length}) : corrige UNIQUEMENT les ${targetCopies.length} copie(s) de ce lot (n°${activeBatch.from} à n°${activeBatch.to}) et conserve EXACTEMENT leurs numéros copyIndex (${activeBatch.from} à ${activeBatch.to}) et noms anonymes ("Élève #${activeBatch.from}" à "Élève #${activeBatch.to}").`
            ] : []),
            '- CONFIDENTIALITÉ / ANONYMAT : les copies sont volontairement anonymisées (un bandeau masque le haut de la copie). Utilise UNIQUEMENT "Élève #1", "Élève #2", etc. dans "studentName" et conserve exactement le bon copyIndex. Le logiciel rétablira automatiquement le vrai nom lors de l import.',
            '- PROTOCOLE ANTI-INVENTION : tout en haut de chaque image de copie se trouve un bandeau noir avec un code jaune à 4 caractères (ex: "CODE K7M4"). Recopie ce code dans "imageCode" (si le bandeau est absent malgré une image lisible, mets "imageCode": "SANS_CODE" et corrige quand même la copie).',
            '- En revanche, si l image ne charge vraiment pas ou est totalement illisible, INTERDICTION ABSOLUE d inventer une transcription ou une note : mets "imageCode": "INACCESSIBLE", "grade": "?", "score20": null, "appreciation": "Image inaccessible", "literalTranscription": "", "transcription": "".',
            `- Base IMPÉRATIVEMENT ta correction, tes remarques par question et ta notation (A+/A/B/C et score20) sur le CORRIGÉ DE RÉFÉRENCE ci-dessus adapté au niveau ${levelLabel}.`,
            '- Chaque copie est indexée dans l ordre ci-dessous. Garde exactement ce copyIndex dans la réponse JSON.',
            '- IMPORTANT COPIES MULTI-PAGES : si une copie comporte plusieurs pages (ex: 2 pages), lis TOUTES ses pages dans l ordre et produis UNE SEULE entrée JSON pour cette copie complète (jamais 2 entrées séparées et ne dis jamais qu elle est incomplète si la suite est sur la page suivante).',
            '- Interdiction absolue de résumer à la place de transcrire.',
            '- Pour chaque copie, lis vraiment l écriture manuscrite et fournis une transcription textuelle complète.',
            '- Donne une appréciation concise et exploitable par le professeur.',
            '- Utilise seulement les notes A+, A, B, C, et ajoute une note sur 20 dans score20.',
            '- `literalTranscription` = transcription fidèle, ligne par ligne, au plus proche de l original.',
            '- `transcription` = même texte complet avec seulement l orthographe et la grammaire corrigées.',
            '- Si un mot est illisible, garde `[illisible]` à sa place, mais continue la transcription.',
            '- `questionFeedback` = tableau de remarques précises par question (comparées au corrigé de référence).',
            '- `spellingMistakes` = tableau [{ "wrong": "...", "correct": "..." }].',
            '',
            'Consignes du professeur :',
            String(iaDraftBySession[session._id] || session.aiInstructions || '').trim() || 'Aucune consigne particulière.',
            '',
            ...(subjectCount > 0 ? [`Sujets joints sur la page : ${subjectCount}`, ''] : []),
            isMultiBatch
                ? `Copies anonymisées de ce LOT ${activeBatch.batchNumber}/${batches.length} (${targetCopies.length} copie(s) — n°${activeBatch.from} à n°${activeBatch.to}) :`
                : `Copies anonymisées à corriger (${targetCopies.length}) :`,
            copyLines,
            '',
            'Réponds uniquement avec ce JSON :',
            '```json',
            '{',
            '  "corrections": [',
            '    {',
            `      "copyIndex": ${firstCopyIdx},`,
            '      "imageCode": "CODE_LU_SUR_L_IMAGE",',
            `      "studentName": "Élève #${firstCopyIdx}",`,
            '      "grade": "A+|A|B|C",',
            '      "score20": 15,',
            '      "appreciation": "Commentaire global précis",',
            '      "literalTranscription": "Texte fidèle complet de la copie, pas un résumé",',
            '      "transcription": "Texte complet corrigé, pas un résumé",',
            '      "questionFeedback": ["Q1 ...", "Q2 ..."],',
            '      "spellingMistakes": [{"wrong": "mot faux", "correct": "mot juste"}]',
            '    }',
            '  ]',
            '}',
            '```'
        ].join('\n');
    };
    const handleEnsureSharePage = async (session, { copyPrompt = false, openPage = false, openChatGpt = false, maskTopPct = undefined, batchNumber = null } = {}) => {
        if (!session?._id) return null;
        if (!hasSessionSubject(session)) {
            setShareFeedback("⛔ Correction refusée : ajoute d'abord au moins une image du sujet dans l'onglet Sujets.");
            return null;
        }
        const level = answerKeyLevelBySession[session._id] || inferLevelFromClass(session.className || globalClass || '', session.answerKeyLevel || '');
        const resolvedMaskPct = maskTopPct !== undefined
            ? Number(maskTopPct)
            : Number(maskTopPctBySession[session._id] ?? shareBySession[session._id]?.maskTopPct ?? 12);
        const { activeBatch } = getActiveBatchState(session, shareBySession[session._id] || null, batchNumber);
        const lotTag = activeBatch?.isMultiBatch
            ? `Lot ${activeBatch.batchNumber}/${activeBatch.totalBatches} (copies ${activeBatch.from}–${activeBatch.to}) · `
            : '';
        setShareLoading(true);
        setShareFeedback(String(answerKeyDraftBySession[session._id] || session.answerKey || '').trim()
            ? `${lotTag}Anonymisation (bandeau ${resolvedMaskPct}%) et préchargement des images…`
            : `📘 Génération du corrigé (${level}) + ${lotTag}anonymisation (${resolvedMaskPct}%) et préchargement…`);
        try {
            const bodyPayload = {
                level,
                maskTopPct: resolvedMaskPct,
                ...(activeBatch?.isMultiBatch ? { batchFrom: activeBatch.from, batchTo: activeBatch.to } : {})
            };
            const res = await fetch(`/api/scans/session-share/${encodeURIComponent(session._id)}`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(bodyPayload)
            });
            const data = await res.json().catch(() => ({}));
            if (!res.ok || !data?.url) throw new Error(data?.error || 'Impossible de générer la page des copies.');
            if (Number.isFinite(Number(data?.maskTopPct))) {
                setMaskTopPctBySession((prev) => ({ ...prev, [session._id]: Number(data.maskTopPct) }));
            }
            const mergedSession = data.session || {
                ...session,
                answerKey: data.answerKey || session.answerKey || '',
                answerKeyLevel: data.answerKeyLevel || session.answerKeyLevel || level
            };
            if (data.session) {
                setSessions((prev) => prev.map((s) => (String(s._id) === String(session._id) ? data.session : s)));
                setActiveSession((prev) => (prev && String(prev._id) === String(session._id) ? data.session : prev));
            }
            if (data.answerKey) {
                setAnswerKeyDraftBySession((prev) => ({ ...prev, [session._id]: String(data.answerKey) }));
                setAnswerKeyLevelBySession((prev) => ({ ...prev, [session._id]: String(data.answerKeyLevel || level) }));
            }
            setShareBySession((prev) => ({ ...prev, [session._id]: data }));
            if (activeBatch?.batchNumber) {
                setSelectedBatchBySession((prev) => ({ ...prev, [session._id]: activeBatch.batchNumber }));
            }
            const prompt = buildManualPrompt(mergedSession, data, activeBatch?.batchNumber || 1);
            setManualPromptBySession((prev) => ({ ...prev, [session._id]: prompt }));
            const readyInfo = Number.isFinite(Number(data?.totalImages))
                ? ` (${data.readyCount}/${data.totalImages} images préchargées en cache)`
                : '';
            const failedWarn = Array.isArray(data?.failedImages) && data.failedImages.length > 0
                ? ` ⚠️ ${data.failedImages.length} image(s) en erreur Drive !`
                : '';
            if (copyPrompt) {
                try {
                    await navigator.clipboard.writeText(prompt);
                    setShareFeedback(data.answerKeyGenerated
                        ? `✅ ${lotTag}Corrigé (${data.answerKeyLevel || level}) + page prête${readyInfo} + prompt copié !${failedWarn}`
                        : `✅ ${lotTag}Page prête${readyInfo} + prompt & corrigé copiés !${failedWarn}`);
                } catch (_) {
                    setShareFeedback(`✅ ${lotTag}Page créée${readyInfo} ! Clique sur « Copier prompt + corrigé + lien ».${failedWarn}`);
                }
            } else {
                setShareFeedback(`✅ ${lotTag}Page prête${readyInfo} (valable 14 jours).${failedWarn}`);
            }
            if (openPage) {
                window.open(data.url, '_blank', 'noopener,noreferrer');
            }
            if (openChatGpt) {
                window.open('https://chatgpt.com/', 'conda-scan-b', 'popup=yes,width=980,height=820,left=80,top=60');
            }
            return data;
        } catch (e) {
            setShareFeedback(`❌ ${e?.message || 'Erreur lors de la création de la page.'}`);
            return null;
        } finally {
            setShareLoading(false);
        }
    };
    const handleSelectBatch = async (session, nextBatchNumber) => {
        if (!session?._id) return;
        setSelectedBatchBySession((prev) => ({ ...prev, [session._id]: nextBatchNumber }));
        const existingShare = shareBySession[session._id] || null;
        if (existingShare) {
            setManualPromptBySession((prev) => ({
                ...prev,
                [session._id]: buildManualPrompt(session, existingShare, nextBatchNumber)
            }));
        }
        await handleEnsureSharePage(session, { copyPrompt: false, batchNumber: nextBatchNumber });
    };
    const handleLaunchManualMode = async (session) => {
        setActiveSession(session);
        setView('manual');
        setWorkspaceCollapsed(false);
        if (!hasSessionSubject(session)) {
            setShareFeedback("⛔ Ajoute d'abord le sujet du devoir (onglet Sujets) avant de préparer la correction ChatGPT.");
            return;
        }
        setManualPreparing(true);
        const shareData = await handleEnsureSharePage(session, { copyPrompt: true, openPage: false, openChatGpt: false });
        if (!shareData) {
            const fallbackPrompt = buildManualPrompt(session);
            setManualPromptBySession(prev => ({ ...prev, [session._id]: fallbackPrompt }));
        }
        setManualPreparing(false);
    };
    const handleCopyManualPrompt = async (session) => {
        if (!hasSessionSubject(session)) {
            alert("Correction refusée : ajoute d'abord le sujet du devoir (onglet Sujets).");
            return;
        }
        let shareData = shareBySession[session._id] || null;
        const { activeBatch } = getActiveBatchState(session, shareData);
        const needsRefreshForBatch = !shareData
            || (activeBatch?.isMultiBatch && (Number(shareData.batchFrom) !== Number(activeBatch.from) || Number(shareData.batchTo) !== Number(activeBatch.to)));
        if (needsRefreshForBatch) {
            shareData = await handleEnsureSharePage(session, { copyPrompt: true, batchNumber: activeBatch?.batchNumber || 1 });
            if (shareData) return;
        }
        const prompt = buildManualPrompt(session, shareData, activeBatch?.batchNumber || 1);
        setManualPromptBySession(prev => ({ ...prev, [session._id]: prompt }));
        try {
            await navigator.clipboard.writeText(prompt);
            const lotPrefix = activeBatch?.isMultiBatch
                ? `Lot ${activeBatch.batchNumber}/${activeBatch.totalBatches} (copies ${activeBatch.from}–${activeBatch.to}) · `
                : '';
            setShareFeedback(`✅ ${lotPrefix}Prompt + corrigé + lien de la page copiés dans le presse-papiers.`);
            setStatus("Prompt ChatGPT copié.");
        } catch (_) {
            alert("Impossible de copier le prompt automatiquement.");
        }
    };
    const handleImportManualResults = async (sessionId) => {
        const targetSession = sessions.find((s) => String(s._id) === String(sessionId))
            || (activeSession && String(activeSession._id) === String(sessionId) ? activeSession : null);
        if (!hasSessionSubject(targetSession)) {
            alert("Import refusé : ajoute d'abord le sujet du devoir (onglet Sujets).");
            return;
        }
        const rawText = String(manualImportBySession[sessionId] || '').trim();
        if (!rawText) {
            alert("Colle d'abord la réponse JSON de ChatGPT.");
            return;
        }
        setManualImporting(true);
        try {
            const res = await fetch(`/api/scans/manual-import/${sessionId}`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ rawText })
            });
            const data = await res.json();
            if (!res.ok) throw new Error(data?.error || "Import manuel impossible");
            setManualImportBySession(prev => ({ ...prev, [sessionId]: '' }));
            await loadSessions();
            const alerts = [];
            if (Array.isArray(data?.skippedInaccessible) && data.skippedInaccessible.length > 0) {
                alerts.push(`Images déclarées inaccessibles par ChatGPT (ignorées, aucune invention) : ${data.skippedInaccessible.join(', ')}`);
            }
            if (Number(data?.unverifiedCount || 0) > 0) {
                alerts.push(`⚠️ ${data.unverifiedCount} copie(s) NON VÉRIFIÉE(S) (code visuel manquant ou différent) : ${(data.unverifiedDetails || []).join(', ')}`);
            }
            if (alerts.length > 0) {
                alert(alerts.join('\n\n'));
            }
            const updatedSession = data?.session || targetSession;
            const { batches } = getCopyBatches(updatedSession, shareBySession[sessionId] || null);
            const nextPendingBatch = batches.length > 1 ? batches.find((b) => !b.isComplete) : null;
            if (nextPendingBatch) {
                setSelectedBatchBySession((prev) => ({ ...prev, [sessionId]: nextPendingBatch.batchNumber }));
                const importedCount = Number(data?.importedCount || 0);
                setShareFeedback(`✅ ${importedCount} copie(s) importée(s) et ré-associée(s) aux vrais noms ! Passage automatique au Lot ${nextPendingBatch.batchNumber}/${batches.length} (copies ${nextPendingBatch.from}–${nextPendingBatch.to}).`);
                void handleEnsureSharePage(updatedSession, { copyPrompt: false, batchNumber: nextPendingBatch.batchNumber });
            } else {
                setView('results');
            }
        } catch (e) {
            alert(String(e?.message || "Import manuel impossible"));
        } finally {
            setManualImporting(false);
        }
    };
    const sanitizeFilePart = (value) => String(value || 'scan')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-zA-Z0-9]+/g, '_')
        .replace(/^_+|_+$/g, '')
        .slice(0, 40) || 'scan';
    const downloadBlob = (blob, filename) => {
        const objectUrl = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = objectUrl;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(objectUrl), 1500);
    };
    const inferExtFromBlob = (blob, fallback = 'jpg') => {
        const type = String(blob?.type || '').toLowerCase();
        if (type.includes('png')) return 'png';
        if (type.includes('webp')) return 'webp';
        if (type.includes('pdf')) return 'pdf';
        return fallback;
    };
    const handleDownloadManualAssets = async (session) => {
        if (!session?._id) return;
        setManualZipDownloading(true);
        try {
            const res = await fetch(`/api/scans/session-zip/${session._id}`);
            if (!res.ok) {
                const data = await res.json().catch(() => ({}));
                throw new Error(data?.error || "Téléchargement du zip impossible");
            }
            const blob = await res.blob();
            const base = sanitizeFilePart(session?.title || 'session');
            downloadBlob(blob, `${base}_session.zip`);
            setStatus("Zip de la session téléchargé.");
        } catch (e) {
            alert(String(e?.message || "Téléchargement du zip impossible"));
        } finally {
            setManualZipDownloading(false);
        }
    };
    const handleCopyManualAssetsToClipboard = async (session) => {
        if (!navigator?.clipboard?.write || typeof ClipboardItem === 'undefined') {
            alert("Copie d'images non supportée sur ce navigateur.");
            return;
        }
        setManualCopyingClipboard(true);
        try {
            const rows = [
                ...(Array.isArray(session?.subjectUrls) ? session.subjectUrls : []).map((url, idx) => ({ url, label: `sujet ${idx + 1}` })),
                ...(Array.isArray(session?.copyUrls) ? session.copyUrls : []).map((url, idx) => ({ url, label: `copie ${idx + 1}` }))
            ];
            if (rows.length === 0) {
                alert("Aucune image à copier.");
                return;
            }

            const items = [];
            for (const row of rows) {
                try {
                    const res = await fetch(row.url);
                    const blob = await res.blob();
                    const type = String(blob?.type || '').toLowerCase();
                    if (!type.startsWith('image/')) continue;
                    items.push(new ClipboardItem({ [blob.type || 'image/png']: blob }));
                } catch (_) {}
            }

            if (items.length === 0) {
                alert("Aucune image exploitable n'a pu être copiée.");
                return;
            }

            await navigator.clipboard.write(items);
            setStatus(`${items.length} image(s) copiée(s) dans le presse-papiers. Teste ensuite Cmd/Ctrl+V dans ChatGPT.`);
        } catch (e) {
            alert("Le navigateur a refusé la copie multiple d'images. Le téléchargement reste la solution fiable.");
        } finally {
            setManualCopyingClipboard(false);
        }
    };

    const handleDeleteSession = async (id) => {
        if(!confirm("Supprimer cette session ?")) return;
        await fetch(`/api/scans/sessions/${id}`, { method: 'DELETE' });
        loadSessions();
    };
    const handleAssignSessionClass = async (sessionId, classId) => {
        const selected = classes.find((c) => String(c._id) === String(classId));
        await fetch(`/api/scans/sessions/${sessionId}/classroom`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                classId: selected?._id || null,
                className: selected?.name || ''
            })
        });
        await loadSessions();
    };

    const openManualGrading = async (session) => {
        setGradingSession(session);
        setSelectedGradingStudentId('');
        setSelectedAssetUrls([]);
        const firstCopy = getGroupedCopies(session)[0];
        const firstCopyUrl = firstCopy?.pageUrls?.[0] || firstCopy?.url || '';
        setPreviewAsset(firstCopyUrl ? {
            url: firstCopyUrl,
            label: `${firstCopy.studentName || `Copie ${firstCopy.copyIndex}`} — feuille 1/${firstCopy.pageUrls?.length || 1}`
        } : null);
        setGradingLoading(true);
        try {
            const res = await fetch('/api/admin/students');
            if (!res.ok) throw new Error('Impossible de charger les élèves.');
            const rows = await res.json();
            const classId = String(session?.classId || normalizedGlobalClassId || '');
            const filtered = (Array.isArray(rows) ? rows : []).filter((student) => {
                if (!classId) return true;
                if (String(student?.classId || '') === classId) return true;
                return (student?.assignedGroups || []).some((id) => String(id?._id || id) === classId);
            });
            filtered.sort((a, b) => String(a?.firstName || '').localeCompare(String(b?.firstName || ''), 'fr', { sensitivity: 'base' }) ||
                String(a?.lastName || '').localeCompare(String(b?.lastName || ''), 'fr', { sensitivity: 'base' }));
            setGradingStudents(filtered);
        } catch (e) {
            setStatus(e.message || 'Impossible de charger les élèves.');
            setGradingStudents([]);
        } finally {
            setGradingLoading(false);
        }
    };

    const saveManualGrade = async (studentId, value) => {
        if (!gradingSession?._id) return;
        const visibleCopy = getGroupedCopies(gradingSession).find((group) => {
            const pages = Array.isArray(group.pageUrls) && group.pageUrls.length > 0 ? group.pageUrls : [group.url].filter(Boolean);
            return pages.includes(previewAsset?.url);
        });
        const visibleCopyUrls = visibleCopy
            ? (Array.isArray(visibleCopy.pageUrls) && visibleCopy.pageUrls.length > 0 ? visibleCopy.pageUrls : [visibleCopy.url].filter(Boolean))
            : [];
        if (visibleCopyUrls.length === 0) {
            setStatus('Sélectionne d’abord la copie de cet élève.');
            return;
        }
        const visibleCopyLayout = visibleCopy?.layout === 'horizontal' ? 'horizontal' : 'vertical';
        const visibleCopyRotation = normalizeCopyRotation(visibleCopy?.rotation);
        const key = `${studentId}-${value}`;
        const previousSession = gradingSession;
        const now = new Date().toISOString();
        const optimisticGrades = [...(gradingSession.manualGrades || [])];
        const existingIndex = optimisticGrades.findIndex((row) => String(row.studentId?._id || row.studentId) === String(studentId));
        if (existingIndex >= 0) optimisticGrades[existingIndex] = { ...optimisticGrades[existingIndex], value, gradedAt: now, copyUrls: visibleCopyUrls, copyLayout: visibleCopyLayout, copyRotation: visibleCopyRotation, copyIndex: visibleCopy.copyIndex };
        else optimisticGrades.push({ studentId, value, gradedAt: now, copyUrls: visibleCopyUrls, copyLayout: visibleCopyLayout, copyRotation: visibleCopyRotation, copyIndex: visibleCopy.copyIndex });
        const optimisticSession = { ...gradingSession, manualGrades: optimisticGrades };
        setGradingSession(optimisticSession);
        setSessions((current) => current.map((row) => row._id === optimisticSession._id ? optimisticSession : row));
        setSavingGradeKey(key);
        try {
            const res = await fetch(`/api/scans/sessions/${gradingSession._id}/manual-grade`, {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ studentId, value, copyUrls: visibleCopyUrls, copyLayout: visibleCopyLayout, copyRotation: visibleCopyRotation, copyIndex: visibleCopy.copyIndex })
            });
            const data = await res.json().catch(() => ({}));
            if (!res.ok) throw new Error(data?.error || "La note n'a pas été enregistrée.");
            setGradingSession(data.session);
            setSessions((current) => current.map((row) => row._id === data.session._id ? data.session : row));
            setStatus(`Copie #${visibleCopy.copyIndex} attribuée à l’élève avec la note ${value}/5.`);
            setSelectedAssetUrls([]);
            const groups = getGroupedCopies(data.session);
            const currentIndex = groups.findIndex((group) => Number(group.copyIndex) === Number(visibleCopy.copyIndex));
            const nextCopy = groups[currentIndex + 1];
            const nextUrl = nextCopy?.pageUrls?.[0] || nextCopy?.url || '';
            if (nextUrl) {
                setPreviewAsset({
                    url: nextUrl,
                    label: `${nextCopy.studentName || `Copie ${nextCopy.copyIndex}`} — feuille 1/${nextCopy.pageUrls?.length || 1}`
                });
            }
        } catch (e) {
            setGradingSession(previousSession);
            setSessions((current) => current.map((row) => row._id === previousSession._id ? previousSession : row));
            setStatus(e.message || "La note n'a pas été enregistrée.");
        } finally {
            setSavingGradeKey('');
        }
    };

    const removeManualGrade = async (studentId) => {
        if (!gradingSession?._id || !studentId) return;
        setSavingGradeKey(`remove-${studentId}`);
        try {
            const res = await fetch(`/api/scans/sessions/${gradingSession._id}/manual-grade/${studentId}`, { method: 'DELETE' });
            const data = await res.json().catch(() => ({}));
            if (!res.ok) throw new Error(data?.error || "L’attribution n’a pas pu être supprimée.");
            setGradingSession(data.session);
            setSessions((current) => current.map((row) => row._id === data.session._id ? data.session : row));
            setStatus('Attribution et note supprimées.');
        } catch (e) {
            setStatus(e.message || "L’attribution n’a pas pu être supprimée.");
        } finally {
            setSavingGradeKey('');
        }
    };

    const startStudentBatch = () => {
        const title = String(prompt('Titre du devoir à scanner :') || '').trim();
        if (!title) return;
        const assignmentId = `teacher_scan_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
        setBatchNumber(1);
        setBatchStudentName('Élève 1');
        setBatchPrompt('');
        setBatchPages([]);
        batchPageIndexRef.current = 1;
        setBatchScan({ title, assignmentId, studentSessionId: `${assignmentId}_1` });
        fetch('/api/admin/students').then((res) => res.ok ? res.json() : []).then((rows) => setBatchStudentChoices(Array.isArray(rows) ? rows.filter((student) => !normalizedGlobalClassId || String(student.classId || '') === normalizedGlobalClassId || (student.assignedGroups || []).some((id) => String(id?._id || id) === normalizedGlobalClassId)) : [])).catch(() => setBatchStudentChoices([]));
        setActiveSession({ _id: `${assignmentId}_1`, title, subjectUrls: [], copyUrls: [] });
        setView('scan');
        setWorkspaceCollapsed(false);
    };

    const createSession = async (isManualOnly = false) => {
        const title = String(prompt(isManualOnly ? "Titre du devoir manuel :" : "Titre de l'évaluation :") || '').trim();
        if (!title) return;
        try {
            const res = await fetch('/api/scans/sessions', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    title,
                    teacherId,
                    classId: globalClassId || null,
                    className: globalClass || '',
                    isManualOnly
                })
            });
            const data = await res.json().catch(() => ({}));
            if (!res.ok || !data?._id) throw new Error(data?.error || "Création de session impossible");
            await loadSessions();
            if (isManualOnly) {
                setActiveSession(null);
                setView('list');
                await openManualGrading(data);
            } else {
                setActiveSession(data);
                setView('scan');
                setWorkspaceCollapsed(false);
            }
        } catch (e) {
            alert(e.message || "Création de session impossible");
        }
    };
    const toggleSessionCollapse = (sessionId) => {
        setCollapsedSessions(prev => ({ ...prev, [sessionId]: !prev[sessionId] }));
    };
    const renderWorkspace = (session) => {
        const uploaded = view === 'sujets' ? (session.subjectUrls || []) : (session.copyUrls || []);
        const showingResultDetail = Boolean(activeResult && !workspaceCollapsed);
        const sessionHasSubject = hasSessionSubject(session);
        const sessionSubjectCount = Array.isArray(session.subjectUrls) ? session.subjectUrls.length : 0;
        const sessionLevel = answerKeyLevelBySession[session._id] || inferLevelFromClass(session.className || globalClass || '', session.answerKeyLevel || '');
        const sessionAnswerKey = typeof answerKeyDraftBySession[session._id] === 'string'
            ? answerKeyDraftBySession[session._id]
            : String(session.answerKey || '');
        const isGeneratingKey = answerKeyGeneratingId === String(session._id);
        const isSavingKey = answerKeySavingId === String(session._id);
        const isUploadingSubject = subjectUploadingId === String(session._id);

        const renderMissingSubjectBanner = () => (
            <div className="subject-required-banner" role="alert">
                <div className="subject-required-copy">
                    <strong>⛔ Sujet obligatoire avant toute correction</strong>
                    <p>Le logiciel refuse les corrections (Albert et ChatGPT) tant qu’au moins une image du sujet n’est pas ajoutée, afin de produire un corrigé de référence adapté au niveau ({sessionLevel}).</p>
                </div>
                <div className="subject-required-actions">
                    <div
                        className={`subject-paste-zone ${isUploadingSubject ? 'is-disabled' : ''}`}
                        tabIndex={isUploadingSubject ? -1 : 0}
                        role="button"
                        aria-label="Coller une image du sujet"
                        onPaste={(event) => handlePasteSubjectImages(session._id, event)}
                    >
                        ⌘V / Ctrl+V<br /><small>Coller l’image</small>
                    </div>
                    <label className={`subject-upload-btn ${isUploadingSubject ? 'is-disabled' : ''}`}>
                        {isUploadingSubject ? 'Envoi du sujet…' : '📎 Importer image(s) du sujet'}
                        <input
                            type="file"
                            accept="image/*"
                            multiple
                            className="hidden"
                            disabled={isUploadingSubject}
                            onChange={(e) => {
                                const files = e.target.files;
                                void handleUploadSubjectFiles(session._id, files);
                                e.target.value = '';
                            }}
                        />
                    </label>
                    <button
                        type="button"
                        className="subject-camera-btn"
                        onClick={() => {
                            setActiveSession(session);
                            setView('sujets');
                            setWorkspaceCollapsed(false);
                        }}
                    >
                        📷 Photographier le sujet
                    </button>
                </div>
            </div>
        );

        const renderAnswerKeyBox = () => (
            <div className="answer-key-panel">
                <div className="answer-key-head">
                    <div>
                        <strong className="answer-key-title">📘 Corrigé de référence adapté au niveau</strong>
                        <p className="answer-key-sub">
                            Albert propose automatiquement un corrigé bienveillant avec un barème clair, adapté au niveau {sessionLevel} (sujet : {sessionSubjectCount} image{sessionSubjectCount > 1 ? 's' : ''}).
                        </p>
                    </div>
                    <div className="answer-key-controls">
                        <label className="answer-key-level-label">
                            Niveau
                            <select
                                className="answer-key-level-select"
                                value={sessionLevel}
                                onChange={(e) => setAnswerKeyLevelBySession((prev) => ({ ...prev, [session._id]: e.target.value }))}
                                disabled={isGeneratingKey}
                            >
                                {LEVEL_OPTIONS.map((lvl) => (
                                    <option key={lvl} value={lvl}>{lvl}</option>
                                ))}
                                {!LEVEL_OPTIONS.includes(sessionLevel) && <option value={sessionLevel}>{sessionLevel}</option>}
                            </select>
                        </label>
                        <button
                            type="button"
                            className="answer-key-gen-btn"
                            onClick={() => handleGenerateAnswerKey(session, { force: true })}
                            disabled={!sessionHasSubject || isGeneratingKey}
                        >
                            {isGeneratingKey
                                ? `⏳ Génération (${sessionLevel})…`
                                : (sessionAnswerKey.trim() ? `↻ Régénérer corrigé (${sessionLevel})` : `✨ Générer corrigé (${sessionLevel})`)}
                        </button>
                    </div>
                </div>
                <textarea
                    className="answer-key-textarea"
                    value={sessionAnswerKey}
                    onChange={(e) => setAnswerKeyDraftBySession((prev) => ({ ...prev, [session._id]: e.target.value }))}
                    placeholder={`Clique sur « ✨ Générer corrigé (${sessionLevel}) » (ou lance directement Albert / ChatGPT : le corrigé sera généré automatiquement depuis le sujet avant la correction).`}
                />
                {sessionAnswerKey.trim() && (
                    <div className="answer-key-footer">
                        <span className="answer-key-status">✅ Corrigé prêt · utilisé par Albert et ChatGPT</span>
                        <button
                            type="button"
                            className="answer-key-save-btn"
                            onClick={() => handleSaveAnswerKey(session._id)}
                            disabled={isSavingKey}
                        >
                            {isSavingKey ? 'Sauvegarde…' : '💾 Sauvegarder modifications'}
                        </button>
                    </div>
                )}
            </div>
        );

        return (
            <div className={`scan-workspace-inline view-${view} ${batchScan ? 'is-batch-workspace' : ''} ${showingResultDetail ? 'is-result-open' : ''}`}>
                {loading && (
                    <div className="scan-loading-overlay">
                        <div className="scan-spinner"></div>
                        <span className="font-black text-white uppercase tracking-widest">{status}</span>
                    </div>
                )}

                {!showingResultDetail && (
                <div className="workspace-header">
                    <button
                        type="button"
                        className="ws-title-box ws-title-toggle"
                        onClick={() => setWorkspaceCollapsed(prev => !prev)}
                        title={workspaceCollapsed ? "Ouvrir le panneau" : "Fermer le panneau"}
                    >
                        <h2 className="ws-title">{session.title}</h2>
                        <span className="ws-subtitle">{view.toUpperCase()}</span>
                    </button>
                    <div className="workspace-actions">
                        {batchScan && <input aria-label="Élève photographié" list="scan-student-options" className="scan-student-name-input" value={batchStudentName} onChange={(e) => setBatchStudentName(e.target.value)} />}
                        {batchScan && <datalist id="scan-student-options">{batchStudentChoices.map((student) => <option key={student._id} value={`${student.firstName || ''} ${student.lastName || ''}`.trim()} />)}</datalist>}
                        <button onClick={() => { setActiveSession(session); setView('sujets'); setWorkspaceCollapsed(false); }} className={`act-btn btn-sujet ${!sessionHasSubject ? 'is-missing-subject' : ''}`}>
                            {sessionHasSubject ? `📄 Sujets (${sessionSubjectCount})` : '⚠️ Sujet requis'}
                        </button>
                        <button onClick={() => { setActiveSession(session); setView('scan'); setWorkspaceCollapsed(false); }} className="act-btn btn-scan">Scan</button>
                        <button onClick={() => { setActiveSession(session); setView('results'); setWorkspaceCollapsed(false); }} className="act-btn btn-results">Résultats</button>
                        <button
                            onClick={() => {
                                setActiveSession(session);
                                setView('ia');
                                setWorkspaceCollapsed(false);
                            }}
                            className="act-btn btn-ia"
                            title="Correction automatique par Albert Vision"
                        >
                            🤖 Albert
                        </button>
                        <button
                            onClick={() => handleLaunchManualMode(session)}
                            className="act-btn btn-manual"
                            title="Mettre toutes les copies sur une page web pour ChatGPT et importer la réponse"
                        >
                            🔗 Page ChatGPT
                        </button>
                        {batchScan ? (
                            <>
                                <button type="button" onClick={() => void finishStudentBatch(true)} className="act-btn btn-next-student" disabled={localQueue.some((item) => item.status === 'uploading')}>Élève suivant →</button>
                                <button type="button" onClick={() => { void (async () => { await finishStudentBatch(false); await publishBatchForAI(); })(); }} className="act-btn btn-publish-scan" disabled={batchPublishing || localQueue.some((item) => item.status === 'uploading')}>Terminer & publier</button>
                            </>
                        ) : <button onClick={() => { setView('list'); setActiveSession(null); setWorkspaceCollapsed(false); }} className="act-btn btn-delete">✕</button>}
                    </div>
                    {localQueue.length > 0 && (
                        <button onClick={handleUploadQueue} className="ws-save-btn">SAUVEGARDER ({localQueue.length})</button>
                    )}
                </div>
                )}

                {!workspaceCollapsed && !showingResultDetail && (
                    <div className="workspace-content">
                        {correctionProgress && String(correctionProgress.sessionId) === String(session._id) && (() => {
                            const prog = correctionProgress;
                            const pct = prog.total > 0 ? Math.min(100, Math.round((prog.completed / prog.total) * 100)) : 0;
                            const endTs = prog.active ? progressNow : (prog.finishedAt || progressNow);
                            const totalElapsedMs = Math.max(0, endTs - prog.startedAt);
                            const copyElapsedMs = prog.active ? Math.max(0, progressNow - prog.copyStartedAt) : 0;
                            const avgMsPerCopy = prog.completed > 0 ? totalElapsedMs / prog.completed : 0;
                            const remainingCount = Math.max(0, prog.total - prog.completed);
                            const etaMs = prog.active && avgMsPerCopy > 0 ? avgMsPerCopy * remainingCount : 0;
                            const cardTone = prog.active
                                ? 'is-running'
                                : (prog.failed > 0 || prog.cancelled ? 'is-warning' : 'is-success');
                            return (
                                <div className={`albert-progress-card ${cardTone}`} role="status" aria-live="polite">
                                    <div className="albert-progress-head">
                                        <div className="albert-progress-title-wrap">
                                            <span className={`albert-progress-dot ${prog.active ? 'is-pulsing' : ''}`} />
                                            <div>
                                                <strong className="albert-progress-title">
                                                    {prog.active
                                                        ? (prog.cancelling ? 'Arrêt en cours…' : '🤖 Correction Albert Vision en cours…')
                                                        : prog.cancelled
                                                            ? `⏹ Correction interrompue (${prog.completed}/${prog.total})`
                                                            : prog.failed > 0
                                                                ? `⚠️ Correction terminée avec ${prog.failed} erreur(s)`
                                                                : `✅ Correction Albert terminée (${prog.succeeded}/${prog.total})`}
                                                </strong>
                                                <div className="albert-progress-sub">
                                                    {prog.active ? (
                                                        prog.currentIndex === 0 ? (
                                                            <>
                                                                <b>{prog.currentLabel}</b> • attente réponse Albert : <b>{formatDurationSec(copyElapsedMs)}</b>
                                                            </>
                                                        ) : (
                                                            <>
                                                                Copie <b>{prog.currentIndex}/{prog.total}</b> ({prog.currentLabel}) • attente réponse Albert : <b>{formatDurationSec(copyElapsedMs)}</b>
                                                            </>
                                                        )
                                                    ) : (
                                                        <>
                                                            Durée totale : <b>{formatDurationSec(totalElapsedMs)}</b>
                                                        </>
                                                    )}
                                                </div>
                                            </div>
                                        </div>
                                        <div className="albert-progress-actions">
                                            {prog.active ? (
                                                <button
                                                    type="button"
                                                    className="albert-progress-stop-btn"
                                                    onClick={handleStopCorrection}
                                                    disabled={prog.cancelling}
                                                >
                                                    {prog.cancelling ? 'Arrêt…' : '⏹ Arrêter'}
                                                </button>
                                            ) : (
                                                <>
                                                    {view !== 'results' && prog.succeeded > 0 && (
                                                        <button
                                                            type="button"
                                                            className="albert-progress-results-btn"
                                                            onClick={() => setView('results')}
                                                        >
                                                            📊 Voir résultats ({prog.succeeded})
                                                        </button>
                                                    )}
                                                    <button
                                                        type="button"
                                                        className="albert-progress-close-btn"
                                                        onClick={() => setCorrectionProgress(null)}
                                                        title="Fermer la barre de progression"
                                                    >
                                                        ✕
                                                    </button>
                                                </>
                                            )}
                                        </div>
                                    </div>

                                    <div className="albert-progress-bar-track" aria-label={`Progression ${pct}%`}>
                                        <div
                                            className={`albert-progress-bar-fill ${prog.active ? 'is-animated' : ''}`}
                                            style={{ width: `${prog.active ? Math.max(pct, 4) : pct}%` }}
                                        />
                                    </div>

                                    <div className="albert-progress-meta">
                                        <span><strong>{prog.completed} / {prog.total}</strong> copie(s) ({pct}%)</span>
                                        <span className="albert-meta-badges">
                                            <span className="albert-badge-ok">✓ {prog.succeeded} réussie(s)</span>
                                            {prog.failed > 0 && <span className="albert-badge-err">✕ {prog.failed} échec(s)</span>}
                                            <span className="albert-badge-time">⏱ {formatDurationSec(totalElapsedMs)}</span>
                                            {prog.active && etaMs > 0 && (
                                                <span className="albert-badge-eta">~{formatDurationSec(etaMs)} restantes</span>
                                            )}
                                        </span>
                                    </div>

                                    {prog.logs.length > 0 && (
                                        <div className="albert-progress-logs">
                                            {prog.logs.map((entry) => (
                                                <div key={entry.index} className={`albert-log-row ${entry.ok ? 'ok' : 'err'}`}>
                                                    <span className="albert-log-icon">{entry.ok ? '✓' : '✕'}</span>
                                                    <span className="albert-log-main">
                                                        <strong>{entry.index === 0 ? 'Étape 0' : `Copie ${entry.index}`}</strong> · {entry.studentName}
                                                        {entry.ok
                                                            ? ` — ${entry.grade}${entry.score20 !== null ? ` (${entry.score20}/20)` : ''}`
                                                            : ` — ${entry.error}`}
                                                    </span>
                                                    <span className="albert-log-time">{formatDurationSec(entry.durationMs)}</span>
                                                </div>
                                            ))}
                                        </div>
                                    )}
                                </div>
                            );
                        })()}
                        {(view === 'sujets' || view === 'scan') && (
                            <div className="camera-view">
                                {view === 'sujets' && (
                                    <div className="subject-file-upload-bar">
                                        <div>
                                            <strong>📄 Sujet du devoir ({sessionSubjectCount} image{sessionSubjectCount > 1 ? 's' : ''})</strong>
                                            <span>Obligatoire pour générer le corrigé adapté au niveau et autoriser les corrections Albert / ChatGPT.</span>
                                        </div>
                                        <div className="subject-upload-actions">
                                            <div
                                                className={`subject-paste-zone ${isUploadingSubject ? 'is-disabled' : ''}`}
                                                tabIndex={isUploadingSubject ? -1 : 0}
                                                role="button"
                                                aria-label="Coller une image du sujet"
                                                onPaste={(event) => handlePasteSubjectImages(session._id, event)}
                                            >
                                                ⌘V / Ctrl+V<br /><small>Coller l’image</small>
                                            </div>
                                            <label className={`subject-upload-btn ${isUploadingSubject ? 'is-disabled' : ''}`}>
                                                {isUploadingSubject ? 'Envoi en cours…' : '📎 Importer image(s) du sujet'}
                                                <input
                                                    type="file"
                                                    accept="image/*"
                                                    multiple
                                                    className="hidden"
                                                    disabled={isUploadingSubject}
                                                    onChange={(e) => {
                                                        const files = e.target.files;
                                                        void handleUploadSubjectFiles(session._id, files);
                                                        e.target.value = '';
                                                    }}
                                                />
                                            </label>
                                        </div>
                                    </div>
                                )}
                                {batchScan && <div className="scan-batch-tools"><strong>{batchScan.title} · Série {batchNumber} · {batchPages.length} page(s)</strong><label>Consigne de correction du devoir<textarea value={batchPrompt} onChange={(e) => setBatchPrompt(e.target.value)} placeholder="Critères, attentes, barème et remarques à transmettre à l’IA…" /></label></div>}
                                <div className="cam-wrapper">
                                    <video
                                        ref={videoRef}
                                        autoPlay
                                        playsInline
                                        className="cam-video"
                                        onLoadedMetadata={() => {
                                            setCameraReady(true);
                                            setCameraError("");
                                        }}
                                    />
                                    <button onClick={handleCapture} className="cam-trigger" />
                                    <canvas ref={canvasRef} className="hidden" />
                                </div>
                                {!cameraReady && (
                                    <button
                                        type="button"
                                        className="act-btn btn-scan"
                                        onClick={() => {
                                            setCameraError("");
                                            setCameraRequestNonce((prev) => prev + 1);
                                        }}
                                    >
                                        Activer caméra
                                    </button>
                                )}
                                {cameraError && <div className="camera-error">{cameraError}</div>}
                                <div className="capture-strip custom-scrollbar">
                                    {localQueue.length === 0 && view === 'scan' && (
                                        <div className="capture-empty">Les captures apparaissent ici avant envoi.</div>
                                    )}
                                    {localQueue.map(img => (
                                        <div key={img.id} className="capture-thumb">
                                            <img src={img.url} />
                                            <button onClick={() => handleRemoveQueued(img.id)} className="thumb-del">✕</button>
                                        </div>
                                    ))}
                                </div>
                                <div className="uploaded-strip custom-scrollbar">
                                    {uploaded.length > 0 && (() => {
                                        const workspacePreviewGroup = view !== 'sujets' && previewAsset?.url
                                            ? getGroupedCopies(session).find((group) => group.url === previewAsset.url || (group.pageUrls || []).includes(previewAsset.url))
                                            : null;
                                        const workspacePreviewUrls = workspacePreviewGroup?.pageUrls?.length ? workspacePreviewGroup.pageUrls : [];
                                        const workspaceCanGroup = selectedAssetUrls.length >= 2;
                                        const workspaceCanSwitch = !workspaceCanGroup && workspacePreviewUrls.length > 1;
                                        const workspaceCanOrient = workspaceCanGroup || workspaceCanSwitch;
                                        const workspaceActiveLayout = workspacePreviewGroup?.layout === 'horizontal' ? 'horizontal' : 'vertical';
                                        return (
                                            <div className="asset-selection-toolbar">
                                                <div className="asset-selection-text">
                                                    {workspaceCanGroup
                                                        ? `${selectedAssetUrls.length} images sélectionnées — choisis leur sens de reconstitution.`
                                                        : workspaceCanSwitch
                                                            ? `Copie #${workspacePreviewGroup.copyIndex} (${workspacePreviewUrls.length} photos · ${workspaceActiveLayout === 'horizontal' ? 'horizontale' : 'verticale'})`
                                                            : "Shift + clic (ou +) sur plusieurs photos pour les regrouper en une même copie."}
                                                </div>
                                                {view !== 'sujets' && (
                                                    <div className="copy-group-actions">
                                                        <button
                                                            type="button"
                                                            className={workspaceCanSwitch && workspaceActiveLayout === 'vertical' ? 'is-current-layout' : ''}
                                                            disabled={groupingCopies || !workspaceCanOrient}
                                                            title={workspaceCanOrient ? 'Reconstituer à la verticale' : 'Sélectionne au moins 2 images avec Shift + clic ou +'}
                                                            onClick={() => workspaceCanGroup ? groupSelectedCopies('vertical', session) : groupSelectedCopies('vertical', session, workspacePreviewUrls)}
                                                        >
                                                            ↕ Vertical
                                                        </button>
                                                        <button
                                                            type="button"
                                                            className={workspaceCanSwitch && workspaceActiveLayout === 'horizontal' ? 'is-current-layout' : ''}
                                                            disabled={groupingCopies || !workspaceCanOrient}
                                                            title={workspaceCanOrient ? 'Reconstituer à l’horizontale' : 'Sélectionne au moins 2 images avec Shift + clic ou +'}
                                                            onClick={() => workspaceCanGroup ? groupSelectedCopies('horizontal', session) : groupSelectedCopies('horizontal', session, workspacePreviewUrls)}
                                                        >
                                                            ↔ Horizontal
                                                        </button>
                                                        {workspacePreviewGroup?.manualGroupId && !workspaceCanGroup && (
                                                            <button type="button" className="ungroup" disabled={groupingCopies} onClick={() => ungroupCopy(workspacePreviewGroup.manualGroupId, session)}>Séparer</button>
                                                        )}
                                                        {selectedAssetUrls.length > 0 && (
                                                            <button type="button" className="asset-selection-clear" onClick={clearAssetSelection}>Effacer ({selectedAssetUrls.length})</button>
                                                        )}
                                                    </div>
                                                )}
                                                {view === 'sujets' && selectedAssetUrls.length > 0 && (
                                                    <button type="button" className="asset-selection-clear" onClick={clearAssetSelection}>Effacer</button>
                                                )}
                                            </div>
                                        );
                                    })()}
                                    {view === 'sujets' ? (
                                        uploaded.map((url, idx) => (
                                            <div
                                                key={`${url}-${idx}`}
                                                className={`capture-thumb uploaded selectable ${selectedAssetUrls.includes(url) ? 'selected' : ''}`}
                                                onClick={() => toggleAssetSelection(url, `Sujet — image ${idx + 1}`)}
                                                tabIndex={0}
                                                onKeyDown={(e) => {
                                                    if (e.key === 'Enter' || e.key === ' ') {
                                                        e.preventDefault();
                                                        toggleAssetSelection(url, `Sujet — image ${idx + 1}`);
                                                    }
                                                }}
                                            >
                                                <img src={url} draggable={false} />
                                                <button onClick={(e) => { e.stopPropagation(); handleDeleteUploaded(url, 'SUBJECT'); }} className="thumb-del">✕</button>
                                                {selectedAssetUrls.includes(url) && <div className="capture-selected-badge">Sélectionnée</div>}
                                            </div>
                                        ))
                                    ) : (
                                        getGroupedCopies(session).map((group) => {
                                            const pages = Array.isArray(group.pageUrls) && group.pageUrls.length > 0
                                                ? group.pageUrls
                                                : [group.url].filter(Boolean);
                                            const isMulti = pages.length > 1;
                                            return (
                                                <div key={`copy-group-${group.copyIndex}-${group.url}`} className={`copy-student-group ${isMulti ? 'is-multipage' : ''}`}>
                                                    <div className="copy-student-banner">
                                                        <span className="copy-student-banner-name">
                                                            <b>#{group.copyIndex}</b> {group.studentName || `Copie ${group.copyIndex}`}
                                                        </span>
                                                        <span className={`copy-student-banner-pages ${isMulti ? 'multi' : ''}`}>
                                                            {isMulti ? `📄 ${pages.length} feuilles regroupées` : '1 feuille'}
                                                        </span>
                                                    </div>
                                                    <div className="copy-student-pages">
                                                        {pages.map((url, pIdx) => {
                                                            const selectedOrder = selectedAssetUrls.indexOf(url);
                                                            const pageLabel = `${group.studentName || `Copie ${group.copyIndex}`} — feuille ${pIdx + 1}/${pages.length}`;
                                                            return (
                                                                <div
                                                                    key={`${url}-${pIdx}`}
                                                                    className={`capture-thumb uploaded selectable ${selectedOrder >= 0 ? 'selected' : ''}`}
                                                                    onMouseDown={(event) => { if (event.shiftKey) event.preventDefault(); }}
                                                                    onClick={(event) => toggleAssetSelection(url, pageLabel, event.shiftKey || event.metaKey || event.ctrlKey)}
                                                                    tabIndex={0}
                                                                    onKeyDown={(e) => {
                                                                        if (e.key === 'Enter' || e.key === ' ') {
                                                                            e.preventDefault();
                                                                            toggleAssetSelection(url, pageLabel, e.shiftKey || e.metaKey || e.ctrlKey);
                                                                        }
                                                                    }}
                                                                >
                                                                    {isMulti && <div className="copy-page-pill">{group.layout === 'horizontal' ? '↔' : '↕'} {pIdx + 1}/{pages.length}</div>}
                                                                    <img src={url} draggable={false} alt={`${group.studentName || `Copie ${group.copyIndex}`} — Feuille ${pIdx + 1}`} />
                                                                    <button
                                                                        type="button"
                                                                        className={`scan-copy-select-toggle is-workspace ${selectedOrder >= 0 ? 'is-selected' : ''}`}
                                                                        title={selectedOrder >= 0 ? 'Retirer de la sélection' : 'Ajouter à la même copie'}
                                                                        onClick={(e) => {
                                                                            e.stopPropagation();
                                                                            toggleAssetInMultiSelection(url, pageLabel);
                                                                        }}
                                                                    >
                                                                        {selectedOrder >= 0 ? `✓ ${selectedOrder + 1}` : '+'}
                                                                    </button>
                                                                    <button onClick={(e) => { e.stopPropagation(); handleDeleteUploaded(url, 'COPY'); }} className="thumb-del">✕</button>
                                                                </div>
                                                            );
                                                        })}
                                                    </div>
                                                </div>
                                            );
                                        })
                                    )}
                                    {batchPages.map((page, idx) => <div key={page._id} className="capture-thumb uploaded"><img src={page.imageUrl} alt={`Page ${idx + 1} de ${batchStudentName}`} /></div>)}
                                    {uploaded.length === 0 && (
                                        <div className="capture-empty">
                                            {view === 'sujets' ? 'Aucun sujet enregistré.' : 'Aucune copie enregistrée.'}
                                        </div>
                                    )}
                                </div>
                                {previewAsset?.url && uploaded.includes(previewAsset.url) && (() => {
                                    const previewGroup = getGroupedCopies(session).find((group) => group.url === previewAsset.url || (group.pageUrls || []).includes(previewAsset.url));
                                    const previewUrls = previewGroup?.pageUrls?.length ? previewGroup.pageUrls : [previewAsset.url];
                                    const previewLayout = previewGroup?.layout === 'horizontal' ? 'horizontal' : 'vertical';
                                    const previewRotation = normalizeCopyRotation(previewGroup?.rotation);
                                    return (
                                        <section className="scan-large-preview" aria-label="Aperçu de l'image sélectionnée">
                                            <div className="scan-large-preview-head">
                                                <strong>
                                                    🔎 {previewUrls.length > 1
                                                        ? `${previewGroup?.studentName || `Copie ${previewGroup?.copyIndex}`} — ${previewUrls.length} photos (${previewLayout === 'horizontal' ? '↔ horizontal' : '↕ vertical'}${previewRotation ? ` · ${formatCopyRotation(previewRotation)}` : ''})`
                                                        : `${previewAsset.label}${previewRotation ? ` (${formatCopyRotation(previewRotation)})` : ''}`}
                                                </strong>
                                                <div className="scan-preview-head-actions">
                                                    {view !== 'sujets' && previewUrls.length > 1 && (
                                                        <>
                                                            <button type="button" className={`scan-layout-chip ${previewLayout === 'vertical' ? 'is-active' : ''}`} disabled={groupingCopies} onClick={() => groupSelectedCopies('vertical', session, previewUrls, 270)}>↕ Vertical</button>
                                                            <button type="button" className={`scan-layout-chip ${previewLayout === 'horizontal' ? 'is-active' : ''}`} disabled={groupingCopies} onClick={() => groupSelectedCopies('horizontal', session, previewUrls, 0)}>↔ Horizontal</button>
                                                        </>
                                                    )}
                                                    {view !== 'sujets' && (
                                                        <>
                                                            <button type="button" className="scan-layout-chip" disabled={groupingCopies} title="Pivoter de 90° vers la gauche" onClick={() => groupSelectedCopies(previewLayout, session, previewUrls, normalizeCopyRotation(previewRotation - 90))}>↺ -90°</button>
                                                            <button type="button" className="scan-layout-chip" disabled={groupingCopies} title="Pivoter de 90° vers la droite" onClick={() => groupSelectedCopies(previewLayout, session, previewUrls, normalizeCopyRotation(previewRotation + 90))}>↻ +90°</button>
                                                        </>
                                                    )}
                                                    <button type="button" className="scan-preview-close" onClick={() => setPreviewAsset(null)} aria-label="Fermer l'aperçu">✕</button>
                                                </div>
                                            </div>
                                            <ReconstructedCopyViewer
                                                urls={previewUrls}
                                                label={previewAsset.label}
                                                layout={previewLayout}
                                                rotation={previewRotation}
                                            />
                                        </section>
                                    );
                                })()}
                            </div>
                        )}

                        {view === 'results' && (() => {
                            const list = Array.isArray(session.corrections) ? session.corrections : [];
                            const albertCount = list.filter((c) => Boolean(getAiVariant(c, 'albert'))).length;
                            const chatgptCount = list.filter((c) => Boolean(getAiVariant(c, 'chatgpt'))).length;
                            const hasBoth = albertCount > 0 && chatgptCount > 0;
                            const effectiveMode = resultsViewMode === 'auto'
                                ? (hasBoth ? 'compare' : (albertCount > 0 ? 'albert' : (chatgptCount > 0 ? 'chatgpt' : 'albert')))
                                : resultsViewMode;
                            return (
                            <div className="results-view">
                                <div className="results-head results-head-flex">
                                    <div>
                                        <h3 className="results-title">Copies corrigées ({list.length})</h3>
                                        <p className="results-sub">Clique sur une copie pour lire le détail ou comparer Albert et ChatGPT côte à côte.</p>
                                    </div>
                                    <div className="results-source-switch">
                                        <button
                                            type="button"
                                            className={`results-source-btn ${effectiveMode === 'compare' ? 'active' : ''}`}
                                            onClick={() => setResultsViewMode('compare')}
                                            disabled={!hasBoth}
                                            title={hasBoth ? 'Comparer Albert et ChatGPT côte à côte' : 'Lance Albert et importe ChatGPT pour comparer'}
                                        >
                                            ⚖️ Comparer
                                        </button>
                                        <button
                                            type="button"
                                            className={`results-source-btn ${effectiveMode === 'albert' ? 'active' : ''}`}
                                            onClick={() => setResultsViewMode('albert')}
                                        >
                                            🤖 Albert ({albertCount})
                                        </button>
                                        <button
                                            type="button"
                                            className={`results-source-btn ${effectiveMode === 'chatgpt' ? 'active' : ''}`}
                                            onClick={() => setResultsViewMode('chatgpt')}
                                        >
                                            💬 ChatGPT ({chatgptCount})
                                        </button>
                                    </div>
                                </div>
                                <div className="results-grid">
                                    {list.map((corr, i) => {
                                        const albertVar = getAiVariant(corr, 'albert');
                                        const chatgptVar = getAiVariant(corr, 'chatgpt');
                                        const primary = effectiveMode === 'chatgpt'
                                            ? (chatgptVar || albertVar || corr)
                                            : (albertVar || chatgptVar || corr);
                                        return (
                                        <div key={i} className="res-card" onClick={() => {
                                            setModalCompareMode(albertVar && chatgptVar ? 'compare' : (chatgptVar && effectiveMode === 'chatgpt' ? 'chatgpt' : (albertVar ? 'albert' : 'chatgpt')));
                                            setActiveResult(corr);
                                        }}>
                                            <div className="res-card-top">
                                                <span className="res-name">{primary.studentName || corr.studentName}{(primary.studentClass || corr.studentClass) ? ` • ${primary.studentClass || corr.studentClass}` : ''}</span>
                                                <div className="res-grades-pair">
                                                    {albertVar && (
                                                        <span className={`res-grade ${gradeClass(albertVar)}`} title="Note Albert Vision">
                                                            🤖 {gradeLabel(albertVar)}
                                                        </span>
                                                    )}
                                                    {chatgptVar && (
                                                        <span className={`res-grade ${gradeClass(chatgptVar)}`} title="Note ChatGPT">
                                                            💬 {gradeLabel(chatgptVar)}
                                                        </span>
                                                    )}
                                                    {!albertVar && !chatgptVar && (
                                                        <span className={`res-grade ${gradeClass(corr)}`}>{gradeLabel(corr)}</span>
                                                    )}
                                                </div>
                                            </div>
                                            <div className="res-card-actions">
                                                <button
                                                    type="button"
                                                    className="res-retry-btn"
                                                    onClick={(e) => {
                                                        e.stopPropagation();
                                                        handleReCorrectOne(session._id, corr.originalUrl, 'albert');
                                                    }}
                                                    disabled={!sessionHasSubject || reCorrectingUrl === corr.originalUrl}
                                                    title={sessionHasSubject ? "Relancer Albert Vision sur cette copie uniquement" : "Ajoute d'abord le sujet du devoir"}
                                                >
                                                    {reCorrectingUrl === corr.originalUrl ? 'Albert…' : '🤖 Albert ↻'}
                                                </button>
                                                {chatgptVar && Array.isArray(chatgptVar.qualityFlags) && chatgptVar.qualityFlags.includes('IMAGE_VERIFIED') && (
                                                    <span className="res-verify-chip is-ok" title="ChatGPT a confirmé le code visuel présent dans l'image de cette copie">✓ Image vérifiée</span>
                                                )}
                                                {chatgptVar && Array.isArray(chatgptVar.qualityFlags) && chatgptVar.qualityFlags.includes('IMAGE_UNVERIFIED') && (
                                                    <span className="res-verify-chip is-warn" title="ChatGPT n'a pas confirmé le code visuel : vérifie la transcription avant de valider">⚠️ Non vérifiée</span>
                                                )}
                                                {resolvePageUrlsForCorrection(session, corr).length > 1 && (
                                                    <span className="res-pages-chip" title="Copie multi-pages corrigée en un seul devoir">
                                                        📄 {resolvePageUrlsForCorrection(session, corr).length} pages
                                                    </span>
                                                )}
                                            </div>
                                            {effectiveMode === 'compare' && albertVar && chatgptVar ? (
                                                <div className="res-compare-snippets">
                                                    <div className="res-snippet-line"><strong>🤖 Albert :</strong> {albertVar.appreciation}</div>
                                                    <div className="res-snippet-line"><strong>💬 ChatGPT :</strong> {chatgptVar.appreciation}</div>
                                                </div>
                                            ) : (
                                                <p className="res-text">{primary.appreciation}</p>
                                            )}
                                        </div>
                                        );
                                    })}
                                    {list.length === 0 && (
                                        <div className="results-empty">Aucune copie corrigée. Lance <strong>🤖 Albert</strong> ou génère la <strong>🔗 Page ChatGPT</strong> pour importer une correction.</div>
                                    )}
                                </div>
                            </div>
                            );
                        })()}

                        {view === 'ia' && (
                            <div className="ia-menu-panel">
                                <div className="ia-albert-banner">
                                    <strong>🤖 Correction IA par Albert Vision</strong>
                                    <p>Albert génère d’abord un corrigé adapté au niveau ({sessionLevel}) à partir du sujet, puis corrige toutes les copies de ce devoir par rapport à ce corrigé. Si tu importes aussi une correction ChatGPT, les deux IA s’appuient sur le même corrigé pour une comparaison juste dans <b>Résultats</b>.</p>
                                </div>
                                {!sessionHasSubject ? renderMissingSubjectBanner() : renderAnswerKeyBox()}
                                <button
                                    onClick={() => handleLaunchCorrection(session._id, 'albert')}
                                    className="ia-run-btn"
                                    disabled={!sessionHasSubject || Boolean(correctionProgress?.active) || isGeneratingKey}
                                    title={!sessionHasSubject ? "Ajoute d'abord le sujet du devoir" : "Lancer la correction Albert Vision"}
                                >
                                    {!sessionHasSubject
                                        ? '⛔ Sujet requis pour corriger avec Albert'
                                        : (correctionProgress?.active && String(correctionProgress.sessionId) === String(session._id)
                                            ? `⏳ Correction Albert en cours (${correctionProgress.completed}/${correctionProgress.total})…`
                                            : `🤖 Corriger les ${getGroupedCopies(session).length} copie(s) avec Albert`)}
                                </button>
                                <textarea
                                    className="ia-instructions-input"
                                    value={iaDraftBySession[session._id] || ''}
                                    onChange={(e) => setIaDraftBySession(prev => ({ ...prev, [session._id]: e.target.value }))}
                                    placeholder="Consignes de correction pour cette session (barème, exigences, feedback attendu par question...)"
                                />
                                <div className="ia-menu-actions">
                                    <button className="ia-save-btn" onClick={() => handleSaveAIInstructions(session._id)}>Sauvegarder consignes</button>
                                </div>
                            </div>
                        )}

                        {view === 'manual' && (() => {
                            const shareInfo = shareBySession[session._id] || null;
                            const currentMaskPct = Number(maskTopPctBySession[session._id] ?? shareInfo?.maskTopPct ?? 12);
                            const { allCopies: groupedForAnon, batches, activeBatch } = getActiveBatchState(session, shareInfo);
                            const isMultiBatch = Boolean(activeBatch?.isMultiBatch);
                            const displayedShareUrl = resolveBatchShareUrl(shareInfo, activeBatch);
                            const visibleCorrespondence = isMultiBatch ? (activeBatch?.copies || []) : groupedForAnon;
                            return (
                            <div className="manual-b-panel">
                                {!sessionHasSubject ? renderMissingSubjectBanner() : renderAnswerKeyBox()}
                                {sessionHasSubject && isMultiBatch && (
                                    <div className="chatgpt-batch-panel">
                                        <div className="chatgpt-batch-head">
                                            <div>
                                                <strong>📦 Découpage automatique en {batches.length} lots (max {CHATGPT_BATCH_SIZE} copies / lot)</strong>
                                                <p>Comme il y a <b>{groupedForAnon.length} copies</b> (&gt; {CHATGPT_BATCH_SIZE}), le devoir est découpé automatiquement pour éviter les coupures JSON et les erreurs de chargement dans ChatGPT. Chaque lot collé s’ajoute aux résultats sans effacer les autres.</p>
                                            </div>
                                            <span className="chatgpt-batch-progress">
                                                {groupedForAnon.filter((c) => batches.some((b) => b.copies.some((bc) => bc.copyIndex === c.copyIndex && bc.hasChatGpt))).length}/{groupedForAnon.length} corrigées ChatGPT
                                            </span>
                                        </div>
                                        <div className="chatgpt-batch-tabs">
                                            {batches.map((b) => (
                                                <button
                                                    key={b.batchNumber}
                                                    type="button"
                                                    className={`chatgpt-batch-tab ${b.batchNumber === activeBatch.batchNumber ? 'active' : ''} ${b.isComplete ? 'done' : ''}`}
                                                    disabled={shareLoading}
                                                    onClick={() => handleSelectBatch(session, b.batchNumber)}
                                                >
                                                    <span className="chatgpt-batch-tab-title">
                                                        {b.isComplete ? '✅ ' : ''}Lot {b.batchNumber} · Copies {b.from}–{b.to}
                                                    </span>
                                                    <span className="chatgpt-batch-tab-count">{b.importedCount}/{b.totalInBatch}</span>
                                                </button>
                                            ))}
                                        </div>
                                    </div>
                                )}
                                {sessionHasSubject && (
                                    <div className="anon-privacy-panel">
                                        <div className="anon-privacy-head">
                                            <div>
                                                <strong>🛡️ Anonymisation automatique des copies pour ChatGPT</strong>
                                                <p>Un bandeau masque le haut de chaque copie (zone nom) et aucun nom d’élève n’apparaît sur la page ou dans le prompt (remplacés par <b>Élève #1…#{groupedForAnon.length}</b>). À l’import du JSON, les vrais noms sont rétablis automatiquement.</p>
                                            </div>
                                            <div className="anon-mask-controls">
                                                <label className="anon-mask-label">
                                                    Bandeau nom
                                                    <select
                                                        className="anon-mask-select"
                                                        value={currentMaskPct}
                                                        disabled={shareLoading}
                                                        onChange={(e) => {
                                                            const nextPct = Number(e.target.value);
                                                            setMaskTopPctBySession((prev) => ({ ...prev, [session._id]: nextPct }));
                                                            void handleEnsureSharePage(session, { copyPrompt: false, maskTopPct: nextPct, batchNumber: activeBatch?.batchNumber || 1 });
                                                        }}
                                                    >
                                                        <option value={12}>12% (standard)</option>
                                                        <option value={16}>16% (large)</option>
                                                        <option value={20}>20% (très large)</option>
                                                        <option value={25}>25% (haut complet)</option>
                                                        <option value={0}>0% (aucun bandeau)</option>
                                                    </select>
                                                </label>
                                            </div>
                                        </div>
                                        {visibleCorrespondence.length > 0 && (
                                            <div className="anon-correspondence-list" title="Table privée visible uniquement par toi — jamais envoyée à ChatGPT">
                                                <span className="anon-correspondence-kicker">
                                                    {isMultiBatch
                                                        ? `Correspondance privée du Lot ${activeBatch.batchNumber} (copies ${activeBatch.from}–${activeBatch.to} · jamais envoyée à ChatGPT) :`
                                                        : 'Correspondance privée (jamais envoyée à ChatGPT) :'}
                                                </span>
                                                <div className="anon-correspondence-chips">
                                                    {visibleCorrespondence.map((g) => (
                                                        <span key={g.copyIndex} className="anon-chip">
                                                            <b>#{g.copyIndex}</b> → {g.studentName}{g.pageCount > 1 ? ` (${g.pageCount} p.)` : ''}{g.hasChatGpt ? ' ✅' : ''}
                                                        </span>
                                                    ))}
                                                </div>
                                            </div>
                                        )}
                                    </div>
                                )}
                                <div className="manual-b-top">
                                    <div>
                                        <div className="manual-b-kicker">
                                            {isMultiBatch
                                                ? `🔗 Page anonymisée · Lot ${activeBatch.batchNumber}/${batches.length} (Copies ${activeBatch.from}–${activeBatch.to})`
                                                : '🔗 Page anonymisée · ChatGPT'}
                                        </div>
                                        <h3 className="manual-b-title">
                                            {isMultiBatch
                                                ? `Lot ${activeBatch.batchNumber} : ${activeBatch.totalInBatch} copie(s) anonymisée(s) (n°${activeBatch.from} à n°${activeBatch.to})`
                                                : 'Toutes les copies anonymisées sur une page unique'}
                                        </h3>
                                        <p className="manual-b-text">
                                            {isMultiBatch
                                                ? `Le corrigé (${sessionLevel}), les sujets (${sessionSubjectCount}) et uniquement les ${activeBatch.totalInBatch} copie(s) du Lot ${activeBatch.batchNumber} (sur ${groupedForAnon.length}) sont prêts sur cette page. Colle le prompt dans ChatGPT, puis recolle le JSON ici : les vrais noms seront reconvertis automatiquement et tu passeras au lot suivant.`
                                                : `Le corrigé adapté au niveau (${sessionLevel}), les sujets (${sessionSubjectCount}) et toutes les copies anonymisées (${groupedForAnon.length} copie(s)${(session.copyUrls?.length || 0) > groupedForAnon.length ? ` · ${session.copyUrls.length} pages` : ''}) sont réunis sur une page web partageable. Colle le prompt + corrigé + lien dans ChatGPT, puis recolle le JSON ici : les vrais noms seront reconvertis automatiquement dans Résultats.`}
                                        </p>
                                    </div>
                                    <div className="manual-b-actions">
                                        <button
                                            className="manual-b-btn primary"
                                            onClick={() => handleCopyManualPrompt(session)}
                                            disabled={!sessionHasSubject || shareLoading || isGeneratingKey}
                                        >
                                            {shareLoading
                                                ? 'Création de la page…'
                                                : (isMultiBatch ? `📋 Copier prompt Lot ${activeBatch.batchNumber} (${activeBatch.from}–${activeBatch.to})` : '📋 Copier prompt + corrigé + lien')}
                                        </button>
                                        <button
                                            className="manual-b-btn"
                                            onClick={() => handleEnsureSharePage(session, { copyPrompt: false, openPage: true, batchNumber: activeBatch?.batchNumber || 1 })}
                                            disabled={!sessionHasSubject || shareLoading || isGeneratingKey}
                                        >
                                            🌐 {isMultiBatch ? `Ouvrir la page Lot ${activeBatch.batchNumber}` : 'Ouvrir la page des copies'}
                                        </button>
                                        <button
                                            className="manual-b-btn"
                                            onClick={() => window.open('https://chatgpt.com/', 'conda-scan-b', 'popup=yes,width=980,height=820,left=80,top=60')}
                                            disabled={!sessionHasSubject}
                                        >
                                            💬 Ouvrir ChatGPT
                                        </button>
                                        <button className="manual-b-btn" onClick={() => handleDownloadManualAssets(session)} disabled={!sessionHasSubject || manualZipDownloading}>
                                            {manualZipDownloading ? 'Zip...' : '📦 Zip (secours)'}
                                        </button>
                                        {isDesktopMode && (
                                            <button className="manual-b-btn" onClick={() => handleCopyManualAssetsToClipboard(session)} disabled={!sessionHasSubject || manualCopyingClipboard}>
                                                {manualCopyingClipboard ? 'Copie...' : '🖼️ Copier images'}
                                            </button>
                                        )}
                                    </div>
                                </div>
                                {displayedShareUrl && (
                                    <div className="manual-share-banner">
                                        <div className="manual-share-banner-meta">
                                            <span className="manual-share-badge">
                                                {isMultiBatch
                                                    ? `Lot ${activeBatch.batchNumber}/${batches.length} · Copies ${activeBatch.from}–${activeBatch.to}`
                                                    : `Page active · ${shareInfo.copyCount} copie(s)`}
                                                {Number.isFinite(Number(shareInfo.totalImages)) ? ` · ✅ ${shareInfo.readyCount}/${shareInfo.totalImages} images en cache rapide` : ''}
                                                {shareInfo.hasVerificationCodes ? ' · 🛡️ code visuel anti-invention' : ''}
                                            </span>
                                            <a href={displayedShareUrl} target="_blank" rel="noopener noreferrer" className="manual-share-url">
                                                {displayedShareUrl}
                                            </a>
                                        </div>
                                        <button
                                            type="button"
                                            className="manual-b-btn"
                                            onClick={async () => {
                                                try {
                                                    await navigator.clipboard.writeText(displayedShareUrl);
                                                    setShareFeedback('✅ Lien direct de la page copié.');
                                                } catch (_) {}
                                            }}
                                        >
                                            Copier lien seul
                                        </button>
                                    </div>
                                )}
                                {(manualPreparing || shareFeedback) && (
                                    <div className="manual-b-hint">
                                        {manualPreparing ? 'Création de la page des copies et copie du prompt en cours…' : shareFeedback}
                                    </div>
                                )}
                                <textarea
                                    className="manual-b-prompt"
                                    value={manualPromptBySession[session._id] || buildManualPrompt(session, shareInfo, activeBatch?.batchNumber || 1)}
                                    onChange={(e) => setManualPromptBySession(prev => ({ ...prev, [session._id]: e.target.value }))}
                                />
                                <textarea
                                    className="manual-b-import"
                                    value={manualImportBySession[session._id] || ''}
                                    onChange={(e) => setManualImportBySession(prev => ({ ...prev, [session._id]: e.target.value }))}
                                    placeholder={isMultiBatch
                                        ? `Colle ici la réponse JSON de ChatGPT pour le Lot ${activeBatch.batchNumber} (copies ${activeBatch.from}–${activeBatch.to}) — fusionne sans effacer les autres lots ni Albert`
                                        : 'Colle ici la réponse JSON de ChatGPT (ex: {"corrections":[...]}) — n’efface pas les corrections Albert'}
                                />
                                <div className="manual-b-actions">
                                    <button className="manual-b-btn success" onClick={() => handleImportManualResults(session._id)} disabled={!sessionHasSubject || manualImporting}>
                                        {manualImporting
                                            ? 'Import...'
                                            : (isMultiBatch ? `✅ Importer le Lot ${activeBatch.batchNumber} (copies ${activeBatch.from}–${activeBatch.to})` : '✅ Importer les corrections ChatGPT')}
                                    </button>
                                </div>
                            </div>
                            );
                        })()}
                    </div>
                )}

                {activeResult && !workspaceCollapsed && (() => {
                    const albertVar = getAiVariant(activeResult, 'albert');
                    const chatgptVar = getAiVariant(activeResult, 'chatgpt');
                    const hasBoth = Boolean(albertVar && chatgptVar);
                    const effectiveModalMode = modalCompareMode === 'compare'
                        ? (hasBoth ? 'compare' : (albertVar ? 'albert' : 'chatgpt'))
                        : (modalCompareMode === 'chatgpt' && chatgptVar ? 'chatgpt' : (albertVar ? 'albert' : 'chatgpt'));
                    const singleVar = effectiveModalMode === 'chatgpt' ? (chatgptVar || activeResult) : (albertVar || activeResult);
                    const sharedTabs = getTranscriptTabs(singleVar);

                    const renderCorrectionColumn = (item, heading) => {
                        if (!item) return null;
                        const tabs = getTranscriptTabs(item);
                        const current = tabs.find(t => t.key === transcriptView) || tabs[0];
                        const isHtmlLegacy = current?.key === 'orthography_corrected' && String(current?.text || '').includes('<span');
                        const safeText = String(current?.text || '').trim() || "[vide]";
                        return (
                            <div className="v132-compare-col">
                                <div className="v132-compare-col-head">
                                    <strong>{heading}</strong>
                                    <span className={`v132-grade-badge ${gradeClass(item)}`}>{gradeLabel(item)}</span>
                                </div>
                                <h4 className="v132-label">APPRÉCIATION</h4>
                                <div className="v132-appreciation-box">{item.appreciation || "Pas d'appréciation."}</div>
                                <div className="v132-quality-row">
                                    <span className="v132-quality-chip">{confidenceLabel(item)}</span>
                                    {Array.isArray(item.qualityFlags) && item.qualityFlags.length > 0 && (
                                        <span className="v132-quality-flags">{item.qualityFlags.join(' • ')}</span>
                                    )}
                                </div>
                                {transcriptView === 'orthography_corrected' && (
                                    <>
                                        <h4 className="v132-label mt-6">✍️ ORTHOGRAPHE</h4>
                                        {Array.isArray(item.spellingMistakes) && item.spellingMistakes.length > 0 ? (
                                            <ul className="v132-spelling-list">
                                                {item.spellingMistakes.map((m, idx) => (
                                                    <li key={`${m.wrong}-${m.correct}-${idx}`} className="v132-spelling-item">
                                                        <span className="wrong">{m.wrong || '...'}</span>
                                                        <span className="arrow">→</span>
                                                        <span className="correct">{m.correct || '...'}</span>
                                                    </li>
                                                ))}
                                            </ul>
                                        ) : (
                                            <div className="v132-empty-spelling">Aucune faute détectée.</div>
                                        )}
                                    </>
                                )}
                                {transcriptView === 'content_feedback' && Array.isArray(item.questionFeedback) && item.questionFeedback.length > 0 && (
                                    <>
                                        <h4 className="v132-label">📌 FEEDBACK PAR QUESTION</h4>
                                        <ul className="v132-feedback-list">
                                            {item.questionFeedback.map((fb, idx) => (
                                                <li key={`${idx}-${fb}`} className="v132-feedback-item">{fb}</li>
                                            ))}
                                        </ul>
                                    </>
                                )}
                                <h4 className="v132-label">📝 {current?.label || 'TRANSCRIPTION'}</h4>
                                {isHtmlLegacy ? (
                                    <div className="v132-main-text" dangerouslySetInnerHTML={{ __html: safeText }} />
                                ) : (
                                    <div className="v132-main-text">{safeText}</div>
                                )}
                            </div>
                        );
                    };

                    return (
                    <div className="v132-correction-overlay">
                        <div className={`v132-modal-window ${effectiveModalMode === 'compare' ? 'is-compare-wide' : ''}`}>
                            <button className="v132-close-btn" onClick={() => setActiveResult(null)}>✕</button>
                            <div className="v132-image-container custom-scrollbar">
                                {(() => {
                                    const pages = resolvePageUrlsForCorrection(session, activeResult);
                                    return (
                                        <div className="v132-pages-stack">
                                            {pages.map((url, pIdx) => (
                                                <div key={`${url}-${pIdx}`} className="v132-page-item">
                                                    {pages.length > 1 && (
                                                        <div className="v132-page-badge">Page {pIdx + 1} / {pages.length}</div>
                                                    )}
                                                    <img src={url} className="v132-copy-img" alt={`Page ${pIdx + 1}`} />
                                                </div>
                                            ))}
                                        </div>
                                    );
                                })()}
                            </div>
                            <div className="v132-text-panel custom-scrollbar">
                                <div className="v132-info-row">
                                    <h3 className="v132-student-name">{activeResult.studentName}{activeResult.studentClass ? ` • ${activeResult.studentClass}` : ''}</h3>
                                    <div className="v132-info-actions">
                                        {hasBoth && (
                                            <div className="results-source-switch compact">
                                                <button type="button" className={`results-source-btn ${effectiveModalMode === 'compare' ? 'active' : ''}`} onClick={() => setModalCompareMode('compare')}>⚖️ Comparer</button>
                                                <button type="button" className={`results-source-btn ${effectiveModalMode === 'albert' ? 'active' : ''}`} onClick={() => setModalCompareMode('albert')}>🤖 Albert</button>
                                                <button type="button" className={`results-source-btn ${effectiveModalMode === 'chatgpt' ? 'active' : ''}`} onClick={() => setModalCompareMode('chatgpt')}>💬 ChatGPT</button>
                                            </div>
                                        )}
                                        {!hasBoth && (
                                            <div className={`v132-grade-badge ${gradeClass(singleVar)}`}>{gradeLabel(singleVar)}</div>
                                        )}
                                        <button className="v132-close-btn-inline" onClick={() => setActiveResult(null)}>✕</button>
                                    </div>
                                </div>
                                <div className="v132-content-box">
                                    <div className="v132-transcript-tabs">
                                        {sharedTabs.map(tab => (
                                            <button
                                                key={tab.key}
                                                type="button"
                                                className={`v132-transcript-tab ${transcriptView === tab.key ? 'active' : ''}`}
                                                onClick={() => setTranscriptView(tab.key)}
                                            >
                                                {tab.label}
                                            </button>
                                        ))}
                                    </div>
                                    {effectiveModalMode === 'compare' && hasBoth ? (
                                        <div className="v132-compare-grid">
                                            {renderCorrectionColumn(albertVar, '🤖 Albert Vision')}
                                            {renderCorrectionColumn(chatgptVar, '💬 ChatGPT')}
                                        </div>
                                    ) : (
                                        renderCorrectionColumn(
                                            singleVar,
                                            effectiveModalMode === 'chatgpt' ? '💬 ChatGPT' : '🤖 Albert Vision'
                                        )
                                    )}
                                </div>
                            </div>
                        </div>
                    </div>
                    );
                })()}
            </div>
        );
    };

    const visibleSessions = sessions.filter((session) => {
        if (!normalizedGlobalClassId) return true;
        const sessionClassId = String(session?.classId?._id || session?.classId || '').trim();
        const sessionClassName = String(session?.className || '').trim().toLocaleLowerCase('fr');
        const activeClassName = String(globalClass || '').trim().toLocaleLowerCase('fr');
        const matchesId = sessionClassId === normalizedGlobalClassId;
        const matchesName = Boolean(sessionClassName && activeClassName && sessionClassName === activeClassName);
        return matchesId || matchesName;
    });

    return (
        <div className="scan-page animate-in fade-in">
            <div className="flex justify-between items-center mb-10">
                <div>
                    <h2 className="text-4xl font-black text-slate-800 uppercase tracking-tighter">{correctionWorkspace ? 'Corriger les devoirs ✍️' : 'Correction Vision 📸'}</h2>
                    <p className="text-sm font-bold text-slate-400 uppercase tracking-widest">{correctionWorkspace ? 'Corriger avec Albert Vision et/ou ouvrir la page des copies pour ChatGPT afin de comparer les deux IA' : 'Scanner et corriger via le Drive Pro'}</p>
                    {globalClass && <p className="scan-class-context">Classe active: {globalClass}</p>}
                </div>
                {!correctionWorkspace && <div className="scan-create-actions">
                    <button onClick={startStudentBatch} className="scan-create-btn student-batch">📸 NOUVEAU DEVOIR PAR ÉLÈVE</button>
                    <button onClick={() => createSession(false)} className="scan-create-btn primary">
                        + NOUVELLE SESSION
                    </button>
                    <button onClick={() => createSession(true)} className="scan-create-btn manual">
                        ✋ MANUEL
                    </button>
                </div>}
            </div>

            <div className="sessions-list">
                {visibleSessions.map(s => {
                    const isCollapsed = !!collapsedSessions[s._id];
                    const isActiveWorkspace = activeSession?._id === s._id && view !== 'list';
                    return (
                    <div key={s._id} className={`session-card ${isActiveWorkspace ? 'is-active-workspace' : ''}`}>
                        {!isActiveWorkspace && (
                            <>
                                <div className="session-card-top">
                                    <div className="session-card-title-row">
                                        <h3 className="s-title">{s.title}</h3>
                                        <button
                                            onClick={() => toggleSessionCollapse(s._id)}
                                            className="session-collapse-btn"
                                            title={isCollapsed ? "Ouvrir" : "Fermer"}
                                        >
                                            {isCollapsed ? "+" : "−"}
                                        </button>
                                    </div>
                                    <div className="session-card-actions">
                                        {!s.isManualOnly && (
                                            <button
                                                onClick={() => { setActiveSession(s); setView('sujets'); setWorkspaceCollapsed(false); }}
                                                className={`act-btn btn-sujet ${!hasSessionSubject(s) ? 'is-missing-subject' : ''}`}
                                                title={hasSessionSubject(s) ? 'Voir ou ajouter des pages du sujet' : 'Sujet obligatoire pour corriger'}
                                            >
                                                {hasSessionSubject(s) ? `📄 Sujets (${s.subjectUrls.length})` : '⚠️ Sujet requis'}
                                            </button>
                                        )}
                                        {!correctionWorkspace && !s.isManualOnly && <button onClick={() => { setActiveSession(s); setView('scan'); }} className="act-btn btn-scan">Scan</button>}
                                        {!s.isManualOnly && <button onClick={() => { setActiveSession(s); setView('results'); }} className="act-btn btn-results">Résultats</button>}
                                        <button onClick={() => openManualGrading(s)} className="act-btn btn-quick-grade">Manuel</button>
                                        {!s.isManualOnly && <button
                                            onClick={() => {
                                                setActiveSession(s);
                                                setView('ia');
                                                setWorkspaceCollapsed(false);
                                            }}
                                            className="act-btn btn-ia"
                                            title="Correction automatique par Albert Vision"
                                        >
                                            🤖 Albert
                                        </button>}
                                        {!s.isManualOnly && (
                                            <button
                                                onClick={() => handleLaunchManualMode(s)}
                                                className="act-btn btn-manual"
                                                title="Générer une page web avec toutes les copies pour ChatGPT et importer la réponse"
                                            >
                                                🔗 Page ChatGPT
                                            </button>
                                        )}
                                        <button onClick={() => handleDeleteSession(s._id)} className="act-btn btn-delete">✕</button>
                                    </div>
                                </div>
                                {!isCollapsed && (
                                    <div className="session-card-info">
                                        <div className="s-meta">
                                            <span className="s-date">{new Date(s.date).toLocaleDateString()}</span>
                                            <span className="s-divider">•</span>
                                            <span className={`s-class-tag ${s.classId ? 'assigned' : 'unassigned'}`}>{s.className || 'Classe non définie'}</span>
                                            <span className="s-divider">•</span>
                                            <span className="s-count">
                                                {getGroupedCopies(s).length} COPIES{(s.copyUrls?.length || 0) > getGroupedCopies(s).length ? ` (${s.copyUrls.length} PAGES)` : ''}
                                            </span>
                                            {!s.isManualOnly && (
                                                <>
                                                    <span className="s-divider">•</span>
                                                    <span className={`s-subject-tag ${hasSessionSubject(s) ? 'has-subject' : 'no-subject'}`}>
                                                        {hasSessionSubject(s) ? `${s.subjectUrls.length} SUJET${s.subjectUrls.length > 1 ? 'S' : ''}` : 'SANS SUJET'}
                                                    </span>
                                                </>
                                            )}
                                            {String(s.answerKey || '').trim() && (
                                                <>
                                                    <span className="s-divider">•</span>
                                                    <span className="s-answerkey-tag">📘 CORRIGÉ {s.answerKeyLevel || ''}</span>
                                                </>
                                            )}
                                        </div>
                                        {isDesktopMode && (
                                            <div className="session-class-assign">
                                                <label htmlFor={`scan-class-${s._id}`} className="session-class-label">Classe</label>
                                                <select
                                                    id={`scan-class-${s._id}`}
                                                    className="session-class-select"
                                                    value={String(s.classId || '')}
                                                    onChange={(e) => handleAssignSessionClass(s._id, e.target.value)}
                                                >
                                                    <option value="">Non attribuée</option>
                                                    {classes.map((cls) => (
                                                        <option key={cls._id} value={cls._id}>{cls.name}</option>
                                                    ))}
                                                </select>
                                            </div>
                                        )}
                                    </div>
                                )}
                            </>
                        )}
                        {isActiveWorkspace && renderWorkspace(s)}
                    </div>
                )})}
                {visibleSessions.length === 0 && (
                    <div className="scan-empty-state">
                        {globalClass ? `Aucun scan pour ${globalClass}.` : 'Aucun scan.'}
                    </div>
                )}
            </div>
            {gradingSession && (
                <div className="scan-grading-overlay" onClick={() => setGradingSession(null)}>
                    <section className="scan-grading-modal" onClick={(event) => event.stopPropagation()}>
                        <header className="scan-grading-header">
                            <div>
                                <div className="scan-grading-kicker">Notation manuelle · {gradingSession.className || globalClass || 'Classe'}</div>
                                <h2>{gradingSession.title || 'Devoir'}</h2>
                                <time>Date du devoir : {new Date(gradingSession.date).toLocaleDateString('fr-FR')}</time>
                            </div>
                            <button type="button" onClick={() => setGradingSession(null)} aria-label="Fermer">✕</button>
                        </header>
                        {getGroupedCopies(gradingSession).length > 0 && (() => {
                            const gradingGroups = getGroupedCopies(gradingSession);
                            const activePreviewGroup = previewAsset?.url
                                ? gradingGroups.find((group) => group.url === previewAsset.url || (group.pageUrls || []).includes(previewAsset.url))
                                : null;
                            const previewUrls = activePreviewGroup?.pageUrls?.length
                                ? activePreviewGroup.pageUrls
                                : (previewAsset?.url ? [previewAsset.url] : []);
                            const activeLayout = activePreviewGroup?.layout === 'horizontal' ? 'horizontal' : 'vertical';
                            const activeRotation = normalizeCopyRotation(activePreviewGroup?.rotation);
                            const canGroupSelection = selectedAssetUrls.length >= 2;
                            const canSwitchActiveLayout = !canGroupSelection && previewUrls.length > 1;
                            const canOrient = canGroupSelection || canSwitchActiveLayout;
                            const handleApplyOrientation = (layout) => {
                                const defaultRotation = layout === 'vertical' ? 270 : 0;
                                if (canGroupSelection) return groupSelectedCopies(layout, gradingSession, null, defaultRotation);
                                if (canSwitchActiveLayout) return groupSelectedCopies(layout, gradingSession, previewUrls, defaultRotation);
                            };
                            const handleRotatePreview = (delta) => {
                                if (previewUrls.length === 0) return;
                                const nextAngle = normalizeCopyRotation(activeRotation + delta);
                                return groupSelectedCopies(activeLayout, gradingSession, previewUrls, nextAngle);
                            };
                            return (
                                <div className="scan-grading-copies">
                                    <div className="scan-grading-group-toolbar">
                                        <span>
                                            {canGroupSelection
                                                ? `${selectedAssetUrls.length} images sélectionnées — choisis le sens de reconstitution :`
                                                : canSwitchActiveLayout
                                                    ? `Copie #${activePreviewGroup.copyIndex} reconstituée (${previewUrls.length} photos · ${activeLayout === 'horizontal' ? 'horizontale' : 'verticale'}${activeRotation ? ` · ${formatCopyRotation(activeRotation)}` : ''})`
                                                    : 'Shift + clic (ou bouton +) sur plusieurs photos pour les assembler en une seule copie.'}
                                        </span>
                                        <div className="scan-grading-group-actions">
                                            <button
                                                type="button"
                                                className={canSwitchActiveLayout && activeLayout === 'vertical' ? 'is-current-layout' : ''}
                                                disabled={groupingCopies || !canOrient}
                                                title={canOrient ? 'Pivoter à la verticale et empiler en défilement continu' : 'Sélectionne au moins 2 images avec Shift + clic ou +'}
                                                onClick={() => handleApplyOrientation('vertical')}
                                            >
                                                ↕ Vertical
                                            </button>
                                            <button
                                                type="button"
                                                className={canSwitchActiveLayout && activeLayout === 'horizontal' ? 'is-current-layout' : ''}
                                                disabled={groupingCopies || !canOrient}
                                                title={canOrient ? 'Reconstituer côte à côte à l’horizontale' : 'Sélectionne au moins 2 images avec Shift + clic ou +'}
                                                onClick={() => handleApplyOrientation('horizontal')}
                                            >
                                                ↔ Horizontal
                                            </button>
                                            {activePreviewGroup?.manualGroupId && previewUrls.length > 1 && !canGroupSelection && (
                                                <button
                                                    type="button"
                                                    className="ungroup"
                                                    disabled={groupingCopies}
                                                    onClick={() => ungroupCopy(activePreviewGroup.manualGroupId, gradingSession)}
                                                >
                                                    Séparer
                                                </button>
                                            )}
                                            {selectedAssetUrls.length > 0 && (
                                                <button type="button" className="clear" onClick={clearAssetSelection}>
                                                    Effacer ({selectedAssetUrls.length})
                                                </button>
                                            )}
                                        </div>
                                    </div>
                                    <div className="scan-grading-copy-tabs custom-scrollbar">
                                        {gradingGroups.flatMap((group) => {
                                            const pages = Array.isArray(group.pageUrls) && group.pageUrls.length > 0 ? group.pageUrls : [group.url].filter(Boolean);
                                            const assignedGrade = (gradingSession.manualGrades || []).find((grade) =>
                                                (grade.copyUrls || []).some((url) => pages.includes(String(url)))
                                            );
                                            const assignedStudent = assignedGrade && gradingStudents.find((student) => String(student._id) === String(assignedGrade.studentId?._id || assignedGrade.studentId));
                                            return pages.map((url, pageIndex) => {
                                                const selectedOrder = selectedAssetUrls.indexOf(url);
                                                const isInActiveGroup = activePreviewGroup
                                                    ? (activePreviewGroup.pageUrls || [activePreviewGroup.url]).includes(url)
                                                    : previewAsset?.url === url;
                                                const label = `${group.studentName || `Copie ${group.copyIndex}`} — feuille ${pageIndex + 1}/${pages.length}`;
                                                return (
                                                    <div
                                                        key={`${url}-${pageIndex}`}
                                                        className={`scan-copy-tab ${isInActiveGroup ? 'is-active' : ''} ${selectedOrder >= 0 ? 'is-selected-for-group' : ''} ${pages.length > 1 ? 'is-grouped-page' : ''}`}
                                                        role="button"
                                                        tabIndex={0}
                                                        onMouseDown={(event) => { if (event.shiftKey) event.preventDefault(); }}
                                                        onClick={(event) => {
                                                            toggleAssetSelection(url, label, event.shiftKey || event.metaKey || event.ctrlKey);
                                                        }}
                                                        onKeyDown={(event) => {
                                                            if (event.key === 'Enter' || event.key === ' ') {
                                                                event.preventDefault();
                                                                toggleAssetSelection(url, label, event.shiftKey || event.metaKey || event.ctrlKey);
                                                            }
                                                        }}
                                                    >
                                                        <button
                                                            type="button"
                                                            className={`scan-copy-select-toggle ${selectedOrder >= 0 ? 'is-selected' : ''}`}
                                                            title={selectedOrder >= 0 ? 'Retirer de la sélection' : 'Ajouter à la même copie'}
                                                            aria-label={selectedOrder >= 0 ? `Retirer cette photo de la sélection (position ${selectedOrder + 1})` : 'Ajouter cette photo à la sélection multiple'}
                                                            onClick={(event) => {
                                                                event.stopPropagation();
                                                                toggleAssetInMultiSelection(url, label);
                                                            }}
                                                        >
                                                            {selectedOrder >= 0 ? `✓ ${selectedOrder + 1}` : '+'}
                                                        </button>
                                                        <img src={url} alt="" draggable={false} />
                                                        <span>
                                                            #{group.copyIndex} · {pages.length > 1 ? `${group.layout === 'horizontal' ? '↔' : '↕'} ${pageIndex + 1}/${pages.length}` : '1/1'}
                                                        </span>
                                                        {assignedStudent && pageIndex === 0 && (
                                                            <span className="scan-copy-assignment">
                                                                <b>{assignedStudent.firstName} {assignedStudent.lastName}</b>
                                                                <button
                                                                    type="button"
                                                                    title="Supprimer cette attribution"
                                                                    aria-label={`Supprimer l’attribution à ${assignedStudent.firstName} ${assignedStudent.lastName}`}
                                                                    disabled={!!savingGradeKey}
                                                                    onClick={(event) => {
                                                                        event.stopPropagation();
                                                                        removeManualGrade(String(assignedStudent._id));
                                                                    }}
                                                                >✕</button>
                                                            </span>
                                                        )}
                                                    </div>
                                                );
                                            });
                                        })}
                                    </div>
                                    {previewAsset?.url ? (
                                        <div className="scan-grading-copy-preview">
                                            <div className="scan-grading-preview-head">
                                                <strong>
                                                    {previewUrls.length > 1
                                                        ? `${activePreviewGroup?.studentName || `Copie ${activePreviewGroup?.copyIndex}`} — ${previewUrls.length} photos reconstituées (${activeLayout === 'horizontal' ? '↔ horizontal' : '↕ vertical'}${activeRotation ? ` · ${formatCopyRotation(activeRotation)}` : ''})`
                                                        : `${previewAsset.label}${activeRotation ? ` (${formatCopyRotation(activeRotation)})` : ''}`}
                                                </strong>
                                                <div className="scan-preview-head-actions">
                                                    {previewUrls.length > 1 && (
                                                        <>
                                                            <button
                                                                type="button"
                                                                className={`scan-layout-chip ${activeLayout === 'vertical' ? 'is-active' : ''}`}
                                                                disabled={groupingCopies}
                                                                onClick={() => groupSelectedCopies('vertical', gradingSession, previewUrls, 270)}
                                                            >
                                                                ↕ Vertical
                                                            </button>
                                                            <button
                                                                type="button"
                                                                className={`scan-layout-chip ${activeLayout === 'horizontal' ? 'is-active' : ''}`}
                                                                disabled={groupingCopies}
                                                                onClick={() => groupSelectedCopies('horizontal', gradingSession, previewUrls, 0)}
                                                            >
                                                                ↔ Horizontal
                                                            </button>
                                                        </>
                                                    )}
                                                    <button
                                                        type="button"
                                                        className="scan-layout-chip"
                                                        disabled={groupingCopies}
                                                        title="Pivoter de 90° vers la gauche"
                                                        onClick={() => handleRotatePreview(-90)}
                                                    >
                                                        ↺ -90°
                                                    </button>
                                                    <button
                                                        type="button"
                                                        className="scan-layout-chip"
                                                        disabled={groupingCopies}
                                                        title="Pivoter de 90° vers la droite"
                                                        onClick={() => handleRotatePreview(90)}
                                                    >
                                                        ↻ +90°
                                                    </button>
                                                </div>
                                            </div>
                                            <ReconstructedCopyViewer
                                                urls={previewUrls}
                                                label={previewAsset.label}
                                                layout={activeLayout}
                                                rotation={activeRotation}
                                            />
                                        </div>
                                    ) : (
                                        <div className="scan-grading-copy-hint">Clique sur une copie pour l'afficher en grand avant de noter.</div>
                                    )}
                                </div>
                            );
                        })()}
                        <div className="scan-grading-help">Affiche la copie, puis touche un élève et attribue immédiatement une note de 1 à 5.</div>
                        <div className="scan-grading-grid">
                            {gradingLoading && <div className="scan-grading-empty">Chargement de la classe…</div>}
                            {!gradingLoading && gradingStudents.map((student) => {
                                const studentId = String(student._id);
                                const grade = (gradingSession.manualGrades || []).find((row) => String(row.studentId?._id || row.studentId) === studentId);
                                const selected = selectedGradingStudentId === studentId;
                                return (
                                    <article key={studentId} className={`scan-student-grade ${selected ? 'is-selected' : ''} ${grade ? 'is-graded' : ''}`}>
                                        <button className="scan-student-select" type="button" onClick={() => setSelectedGradingStudentId(selected ? '' : studentId)}>
                                            <span>{student.firstName} {student.lastName}</span>
                                            <strong>{grade ? `${grade.value}/5` : '—'}</strong>
                                        </button>
                                        {selected && (
                                            <div className="scan-grade-buttons" aria-label={`Noter ${student.firstName}`}>
                                                {[1, 2, 3, 4, 5].map((value) => (
                                                    <button
                                                        key={value}
                                                        type="button"
                                                        className={Number(grade?.value) === value ? 'is-current' : ''}
                                                        disabled={!!savingGradeKey}
                                                        onClick={() => saveManualGrade(studentId, value)}
                                                    >
                                                        {savingGradeKey === `${studentId}-${value}` ? '…' : value}
                                                    </button>
                                                ))}
                                            </div>
                                        )}
                                        <small>{new Date(gradingSession.date).toLocaleDateString('fr-FR')}</small>
                                    </article>
                                );
                            })}
                            {!gradingLoading && gradingStudents.length === 0 && <div className="scan-grading-empty">Aucun élève trouvé dans cette classe.</div>}
                        </div>
                    </section>
                </div>
            )}
        </div>
    );
}
