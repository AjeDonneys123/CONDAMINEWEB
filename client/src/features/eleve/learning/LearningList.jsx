import React, { Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react';
import DashboardFolder from '../components/DashboardFolder';
import LearningWorkspace from './LearningWorkspace';
import './LearningList.css';
import { fetchActivityJson, invalidateActivityCache, readActivityCache } from '../utils/activityCache';
import {
    buildPartReviewLesson,
    buildStableTierKey,
    getLocalDayKey,
    getTierBlockDay,
    hasUnsyncedMasteryDiff,
    isPartReviewPassed,
    isTierBlockValidated,
    mergeMasteryObjects
} from './learningPartReview';

const GamesGrid = lazy(() => import('../games/GamesGrid'));
const LESSON_ALLOWED_GAMES = ['condagame', 'starship', 'forest', 'zombie'];

const CONFETTI_PIECES = [
    { x: -78, y: -52, rot: -140, color: '#22c55e', delay: 0 },
    { x: -56, y: -70, rot: 120, color: '#3b82f6', delay: 40 },
    { x: -32, y: -62, rot: -95, color: '#8b5cf6', delay: 20 },
    { x: -12, y: -76, rot: 165, color: '#f59e0b', delay: 60 },
    { x: 10, y: -72, rot: -150, color: '#ec4899', delay: 30 },
    { x: 34, y: -64, rot: 130, color: '#16a34a', delay: 50 },
    { x: 58, y: -68, rot: -115, color: '#2563eb', delay: 10 },
    { x: 80, y: -50, rot: 145, color: '#7c3aed', delay: 70 },
    { x: -68, y: -26, rot: 110, color: '#fbbf24', delay: 80 },
    { x: -42, y: -34, rot: -160, color: '#34d399', delay: 55 },
    { x: -18, y: -42, rot: 95, color: '#60a5fa', delay: 90 },
    { x: 20, y: -40, rot: -135, color: '#a78bfa', delay: 45 },
    { x: 46, y: -32, rot: 155, color: '#f43f5e', delay: 75 },
    { x: 70, y: -24, rot: -120, color: '#f59e0b', delay: 35 },
    { x: -24, y: -82, rot: 180, color: '#22c55e', delay: 100 },
    { x: 26, y: -80, rot: -175, color: '#8b5cf6', delay: 85 }
];

const getLocalMasteryStorageKey = (user) =>
    `condaweb_learning_mastery_v1:${String(user?._id || user?.id || 'visitor').replace(/[^a-zA-Z0-9_-]/g, '_')}`;

const getAnimSnapshotKey = (user) =>
    `condaweb_learning_anim_snapshot_v1:${String(user?._id || user?.id || 'visitor').replace(/[^a-zA-Z0-9_-]/g, '_')}`;

const readLocalMasteryMap = (user) => {
    if (typeof window === 'undefined') return {};
    try {
        const raw = window.localStorage.getItem(getLocalMasteryStorageKey(user));
        const parsed = raw ? JSON.parse(raw) : {};
        return parsed && typeof parsed === 'object' ? parsed : {};
    } catch (_) {
        return {};
    }
};

const getLessonModeStats = (module) => {
    const masteryPath = module?.completion?.masteryPath || {};
    const tierLevels = masteryPath?.tierLevels && typeof masteryPath.tierLevels === 'object' ? masteryPath.tierLevels : {};
    const tierLevelDates = masteryPath?.tierLevelDates && typeof masteryPath.tierLevelDates === 'object' ? masteryPath.tierLevelDates : {};
    const tierEntries = Array.isArray(module?._lessonTierEntries) && module._lessonTierEntries.length > 0
        ? module._lessonTierEntries
        : (Array.isArray(module?._lessonTierKeys) && module._lessonTierKeys.length > 0
            ? module._lessonTierKeys.map((id) => ({ id: String(id), altKey: '' }))
            : (module?._lessonSheetId ? [{ id: String(module._lessonSheetId), altKey: '' }] : []));

    const hasTrackedData = tierEntries.some((entry) => {
        const l1 = entry.id ? tierLevels[entry.id] : null;
        const l2 = entry.altKey ? tierLevels[entry.altKey] : null;
        return (l1 && typeof l1 === 'object' && Object.keys(l1).length > 0)
            || (l2 && typeof l2 === 'object' && Object.keys(l2).length > 0);
    });

    // La progression est sauvegardée uniquement à la fin d'un bloc complet (tierLevels[key][mode] === true).
    const computeMode = (modeKey, legacyDone) => {
        if (tierEntries.length > 0 && hasTrackedData) {
            const completedBlocks = tierEntries.filter((entry) => isTierBlockValidated(tierLevels, entry, modeKey)).length;
            const done = completedBlocks >= tierEntries.length || legacyDone;
            if (done) {
                const days = tierEntries
                    .map((entry) => getTierBlockDay(tierLevelDates, entry, modeKey))
                    .filter(Boolean)
                    .sort();
                const completedDay = days.length > 0 ? days[days.length - 1] : '';
                return { pct: 100, done: true, points: 1, completedDay };
            }
            return {
                pct: Math.max(0, Math.min(99, Math.round((completedBlocks / tierEntries.length) * 100))),
                done: false,
                points: 0,
                completedDay: ''
            };
        }
        return legacyDone
            ? { pct: 100, done: true, points: 1, completedDay: '' }
            : { pct: 0, done: false, points: 0, completedDay: '' };
    };

    const storedScore = Number(masteryPath?.difficultyScore);
    const legacyScore = Number.isFinite(storedScore)
        ? Math.max(0, Math.min(3, storedScore))
        : (module?.completion?.completedAt ? 1 : 0);

    const easy = computeMode('easy', legacyScore >= 1);
    const medium = computeMode('medium', legacyScore >= 2);
    const hard = computeMode('hard', legacyScore >= 3);
    const total = easy.points + medium.points + hard.points;
    const todayKey = getLocalDayKey();
    const completedLevelToday = [easy, medium, hard].some((m) => m.done && m.completedDay === todayKey);
    return { easy, medium, hard, total, completedLevelToday };
};

const lessonScore = (module) => getLessonModeStats(module).total;

const expandModuleLessons = (module) => {
    const sections = Array.isArray(module?.sections) ? module.sections.filter((section) => section?.visible !== false) : [];
    const steps = Array.isArray(module?.steps) ? module.steps : [];
    const lessons = sections.map((section, sectionIndex) => {
        const sectionId = String(section?.id || '');
        const sectionSteps = steps.filter((step) => String(step?.sectionId || '') === sectionId);
        const sectionSheets = sectionSteps.filter((step) => step?.type === 'sheet'
            && step?.isGeneralSheetMaster !== true
            && step?.informationalOnly !== true);
        const sheet = sectionSheets.find((step) => /leçon\s*\d+/i.test(String(step?.title || '')) || step?.generalSheetPartIndex !== undefined)
            || sectionSheets[0];
        if (!sheet) return null;
        const lessonTierEntries = [];
        const seenTierIds = new Set();
        sectionSheets.forEach((s) => {
            const id = String(s?.id || '').trim();
            if (!id || seenTierIds.has(id)) return;
            seenTierIds.add(id);
            lessonTierEntries.push({
                id,
                altKey: buildStableTierKey(sectionId, s?.tierIndex)
            });
        });
        const lessonTierKeys = lessonTierEntries.map((e) => e.id);
        const match = String(sheet.title || '').match(/leçon\s*(\d+)\s*[·:\-]?\s*(.*)$/i);
        const lessonNumber = Number(match?.[1]) || Number(sheet.generalSheetPartIndex) + 1 || sectionIndex + 1;
        const sheetHeading = String(sheet.sheetText || '').split(/\n+/).map((line) => line.trim()).find((line) => /^(?:VIII|VII|VI|IV|III|II|IX|X|V|I)[.):\-–—]\s*.+/i.test(line));
        const headingTitle = String(sheetHeading || '').replace(/^(?:VIII|VII|VI|IV|III|II|IX|X|V|I)[.):\-–—]\s*/i, '').trim();
        const sectionTitle = String(section?.name || '').replace(/^leçon\s*\d+\s*[·:\-]?\s*/i, '').trim();
        const lessonTitle = String(match?.[2] || '').trim() || headingTitle || sectionTitle || `Leçon ${lessonNumber}`;
        return {
            ...module,
            _virtualLessonId: `${module._id}:${sectionId}`,
            _lessonSectionId: sectionId,
            _lessonSheetId: String(sheet.id || ''),
            _lessonTierKeys: lessonTierKeys.length > 0 ? lessonTierKeys : [String(sheet.id || '')].filter(Boolean),
            _lessonTierEntries: lessonTierEntries.length > 0 ? lessonTierEntries : (sheet.id ? [{ id: String(sheet.id), altKey: buildStableTierKey(sectionId, sheet?.tierIndex) }] : []),
            _lessonNumber: lessonNumber,
            _displayTitle: lessonTitle,
            title: `Leçon ${lessonNumber} · ${lessonTitle}`,
            steps: sectionSteps.map((step) => step?.type === 'quiz'
                ? { ...step, hiddenFromLearning: false, gameQuestionBank: false, learningDifficulty: 'easy' }
                : step)
        };
    }).filter(Boolean).sort((a, b) => a._lessonNumber - b._lessonNumber);
    if (lessons.length) return lessons;
    const fallbackSheetObjs = steps
        .filter((step) => step?.type === 'sheet' && step?.isGeneralSheetMaster !== true && step?.informationalOnly !== true)
        .filter((step) => String(step?.id || '').trim());
    const fallbackSheets = [...new Set(fallbackSheetObjs.map((s) => String(s.id)))];
    return [{
        ...module,
        _virtualLessonId: String(module?._id || ''),
        _lessonSheetId: fallbackSheets[0] || '',
        _lessonTierKeys: fallbackSheets,
        _lessonTierEntries: fallbackSheetObjs.map((s) => ({ id: String(s.id), altKey: buildStableTierKey(s.sectionId, s.tierIndex) })),
        _lessonNumber: 1,
        _displayTitle: module?.title || 'Leçon 1'
    }];
};

const buildChapterReviewLesson = (chapterKey, chapterTitle, chapterLessons = []) => {
    if (!Array.isArray(chapterLessons) || chapterLessons.length < 2) return null;
    const base = chapterLessons[0];
    const reviewSectionId = `chapter-review-sec:${chapterKey}`;
    const reviewTierKey = `chapter-review:${chapterKey}`;
    const sheetTexts = [];
    const sheetHtmls = [];
    const easyQuestions = [];
    const seenQuizKeys = new Set();
    const mediumQuestions = [];
    const seenMediumKeys = new Set();
    const fillPairs = [];
    const seenPairKeys = new Set();

    chapterLessons.forEach((lesson, lIdx) => {
        const lSteps = Array.isArray(lesson?.steps) ? lesson.steps : [];
        lSteps.forEach((step, sIdx) => {
            if (step?.type === 'sheet' && step?.isGeneralSheetMaster !== true && step?.informationalOnly !== true) {
                const txt = String(step?.sheetText || '').trim();
                const html = String(step?.sheetTextHtml || '').trim();
                if (txt) sheetTexts.push(txt);
                if (html) sheetHtmls.push(html);
            }
            if (step?.type === 'quiz') {
                (Array.isArray(step?.quizQuestions) ? step.quizQuestions : []).forEach((q, qIdx) => {
                    const qText = String(q?.question || '').trim();
                    const key = qText.toLowerCase().replace(/\s+/g, ' ');
                    if (!qText || seenQuizKeys.has(key)) return;
                    seenQuizKeys.add(key);
                    easyQuestions.push({ ...q, id: `rev_q_${lIdx}_${sIdx}_${qIdx}` });
                });
            }
            if (step?.type === 'question') {
                (Array.isArray(step?.easyQuizQuestions) ? step.easyQuizQuestions : []).forEach((q, qIdx) => {
                    const qText = String(q?.question || '').trim();
                    const key = qText.toLowerCase().replace(/\s+/g, ' ');
                    if (!qText || seenQuizKeys.has(key)) return;
                    seenQuizKeys.add(key);
                    easyQuestions.push({ ...q, id: `rev_eq_${lIdx}_${sIdx}_${qIdx}` });
                });
                (Array.isArray(step?.mediumQuizQuestions) ? step.mediumQuizQuestions : []).forEach((q, qIdx) => {
                    const qText = String(q?.question || '').trim();
                    const key = qText.toLowerCase().replace(/\s+/g, ' ');
                    if (!qText || seenMediumKeys.has(key)) return;
                    seenMediumKeys.add(key);
                    mediumQuestions.push({ ...q, id: `rev_mq_${lIdx}_${sIdx}_${qIdx}` });
                });
                (Array.isArray(step?.questionAnswerPairs) ? step.questionAnswerPairs : []).forEach((pair, pIdx) => {
                    const pText = String(pair?.question || '').trim();
                    const key = pText.toLowerCase().replace(/\s+/g, ' ');
                    if (!pText || seenPairKeys.has(key)) return;
                    seenPairKeys.add(key);
                    fillPairs.push({ ...pair, id: `rev_pair_${lIdx}_${sIdx}_${pIdx}` });
                });
            }
        });
    });

    if (easyQuestions.length === 0 && mediumQuestions.length === 0 && fillPairs.length === 0) return null;

    const reviewSheetStep = {
        id: reviewTierKey,
        type: 'sheet',
        title: `Fiche complète · ${chapterTitle}`,
        sectionId: reviewSectionId,
        sheetText: sheetTexts.join('\n\n'),
        sheetTextHtml: sheetHtmls.join('<hr style="margin:14px 0;border:0;border-top:1px solid #e2e8f0;" />'),
        tierIndex: 1,
        tierTotal: 1,
        order: 0
    };
    const reviewQuestionStep = {
        id: `chapter-review-q:${chapterKey}`,
        type: 'question',
        title: 'Réviser tout le chapitre',
        sectionId: reviewSectionId,
        autoLinkedSheetId: reviewTierKey,
        learningDifficulty: easyQuestions.length > 0 ? 'easy' : 'medium',
        easyQuizQuestions: easyQuestions,
        mediumQuizQuestions: mediumQuestions,
        questionAnswerPairs: fillPairs,
        tierIndex: 1,
        tierTotal: 1,
        order: 1
    };

    return {
        ...base,
        _virtualLessonId: `${base._id}:chapter-review:${chapterKey}`,
        _lessonSectionId: reviewSectionId,
        _lessonSheetId: reviewTierKey,
        _lessonTierKeys: [reviewTierKey],
        _lessonNumber: '📚',
        _isChapterReview: true,
        _displayTitle: 'Réviser tout le chapitre',
        title: `Réviser tout le chapitre · ${chapterTitle}`,
        sections: [{ id: reviewSectionId, name: 'Réviser tout le chapitre', visible: true }],
        steps: [reviewSheetStep, reviewQuestionStep]
    };
};

export default function LearningList({ user, openItemId = '', onOpenHandled }) {
    const learningUrl = `/api/eleve/learning/list/${String(user._id || user.id)}${user?.isVisitorPreview ? `?forGames=1&level=${encodeURIComponent(user.currentClass || '')}` : ''}`;
    const cachedModules = readActivityCache(learningUrl);
    const [modules, setModules] = useState(() => Array.isArray(cachedModules) ? cachedModules : []);
    const [selected, setSelected] = useState(null);
    const [selectedGamesLesson, setSelectedGamesLesson] = useState(null);
    const [lastOpenedLessonId, setLastOpenedLessonId] = useState('');
    const [loading, setLoading] = useState(() => !Array.isArray(cachedModules));
    const [displayPcts, setDisplayPcts] = useState({});
    const [litStars, setLitStars] = useState({});
    const [justUnlocked, setJustUnlocked] = useState({});
    const [justUnlockedGames, setJustUnlockedGames] = useState({});
    const [confettiLessons, setConfettiLessons] = useState({});
    const animTimersRef = useRef([]);

    const loadData = async () => {
        setLoading(true);
        try {
            const rows = await fetchActivityJson(learningUrl, { force: true });
            const localMap = readLocalMasteryMap(user);
            const studentId = String(user?._id || user?.id || '').trim();
            const canSyncServer = !user?.isVisitor && !user?.isVisitorPreview && /^[0-9a-fA-F]{24}$/.test(studentId);
            const pendingSyncs = [];
            const mapped = (rows || []).map((m) => {
                const localMp = localMap[String(m._id)];
                const mergedMastery = localMp ? mergeMasteryObjects(m.completion?.masteryPath, localMp) : m.completion?.masteryPath;
                if (canSyncServer && localMp && hasUnsyncedMasteryDiff(m.completion?.masteryPath, localMp)) {
                    pendingSyncs.push({ moduleId: String(m._id), masteryPath: mergedMastery });
                }
                const mergedCompletion = localMp
                    ? { ...(m.completion || {}), masteryPath: mergedMastery }
                    : m.completion;
                return {
                    ...m,
                    completion: mergedCompletion,
                    title: m.title,
                    status: mergedCompletion?.completedAt ? 'done' : 'todo',
                    subject: m.chapterSection || m.subject || 'GÉNÉRAL'
                };
            });
            setModules(mapped);
            // Auto-rattrapage des sauvegardes locales restées sur le téléphone (ex: coupure réseau mobile).
            if (pendingSyncs.length > 0) {
                void Promise.allSettled(pendingSyncs.map((entry) => fetch('/api/eleve/learning/progress', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        moduleId: entry.moduleId,
                        studentId,
                        masteryPath: entry.masteryPath
                    })
                }))).then(() => invalidateActivityCache('/api/eleve/learning/list/'));
            }
        } catch (e) {
            setModules([]);
        }
        setLoading(false);
    };

    useEffect(() => { loadData(); }, [learningUrl]);

    useEffect(() => {
        const onOnline = () => { void loadData(); };
        window.addEventListener('online', onOnline);
        return () => window.removeEventListener('online', onOnline);
    }, [learningUrl]);

    useEffect(() => {
        const targetId = String(openItemId || '').trim();
        if (!targetId || selected) return;
        const target = (modules || []).find((m) => String(m?._id || '') === targetId);
        if (!target) return;
        setSelected(target);
        if (onOpenHandled) onOpenHandled();
    }, [openItemId, modules, selected, onOpenHandled]);

    const visibleLessons = useMemo(() => modules.flatMap(expandModuleLessons), [modules]);

    const chapters = useMemo(() => {
        const grouped = [...visibleLessons.reduce((groups, module) => {
            const key = String(module.chapterId || module.chapterTitle || 'chapitre');
            if (!groups.has(key)) groups.set(key, { key, title: module.chapterTitle || 'Chapitre', lessons: [] });
            groups.get(key).lessons.push(module);
            return groups;
        }, new Map()).values()];
        return grouped.map((chapter) => {
            const reviewLesson = buildChapterReviewLesson(chapter.key, chapter.title, chapter.lessons);
            return reviewLesson
                ? { ...chapter, lessons: [...chapter.lessons, reviewLesson] }
                : chapter;
        });
    }, [visibleLessons]);

    const allDisplayLessons = useMemo(() => chapters.flatMap((chapter) => chapter.lessons), [chapters]);

    // Détecte les changements de progression pour lancer les animations fluides (300-500ms),
    // l'illumination d'étoile par point obtenu, le déverrouillage de Difficile et les confettis (3/3 uniquement).
    useEffect(() => {
        if (selected || selectedGamesLesson || allDisplayLessons.length === 0 || typeof window === 'undefined') return;
        const snapKey = getAnimSnapshotKey(user);
        let prevSnap = {};
        try {
            const raw = window.sessionStorage.getItem(snapKey);
            if (raw) prevSnap = JSON.parse(raw) || {};
        } catch (_) {
            prevSnap = {};
        }

        const nextSnap = {};
        const startPcts = {};
        const targetPcts = {};
        const newLit = {};
        const newUnlocked = {};
        const newUnlockedGames = {};
        const newConfetti = {};
        let hasAnimatedFill = false;

        allDisplayLessons.forEach((lesson) => {
            const lid = String(lesson._virtualLessonId || lesson._id || '');
            const stats = getLessonModeStats(lesson);
            const hardLocked = (stats.total < 1 && !stats.hard.done) || (!stats.hard.done && stats.completedLevelToday);
            const prev = prevSnap[lid];
            nextSnap[lid] = {
                easyPct: stats.easy.pct,
                mediumPct: stats.medium.pct,
                hardPct: stats.hard.pct,
                easyDone: stats.easy.done,
                mediumDone: stats.medium.done,
                hardDone: stats.hard.done,
                total: stats.total,
                hardLocked
            };
            targetPcts[lid] = { easy: stats.easy.pct, medium: stats.medium.pct, hard: stats.hard.pct };

            if (prev) {
                const easyChanged = stats.easy.pct > (prev.easyPct || 0);
                const medChanged = stats.medium.pct > (prev.mediumPct || 0);
                const hardChanged = stats.hard.pct > (prev.hardPct || 0);
                if (easyChanged || medChanged || hardChanged) {
                    hasAnimatedFill = true;
                    startPcts[lid] = {
                        easy: prev.easyPct || 0,
                        medium: prev.mediumPct || 0,
                        hard: prev.hardPct || 0
                    };
                } else {
                    startPcts[lid] = targetPcts[lid];
                }
                if (stats.easy.done && !prev.easyDone) {
                    newLit[`${lid}:easy`] = true;
                    newUnlockedGames[lid] = true;
                }
                if (stats.medium.done && !prev.mediumDone) newLit[`${lid}:medium`] = true;
                if (stats.hard.done && !prev.hardDone) newLit[`${lid}:hard`] = true;
                if (prev.hardLocked === true && !hardLocked) newUnlocked[lid] = true;
                if ((prev.total || 0) < 3 && stats.total === 3) newConfetti[lid] = true;
            } else {
                startPcts[lid] = targetPcts[lid];
            }
        });

        try {
            window.sessionStorage.setItem(snapKey, JSON.stringify(nextSnap));
        } catch (_) {}

        animTimersRef.current.forEach((t) => window.clearTimeout(t));
        animTimersRef.current = [];

        if (hasAnimatedFill) {
            setDisplayPcts(startPcts);
            const raf = window.requestAnimationFrame(() => {
                const t = window.setTimeout(() => setDisplayPcts(targetPcts), 40);
                animTimersRef.current.push(t);
            });
            animTimersRef.current.push(raf);
        } else {
            setDisplayPcts(targetPcts);
        }

        if (Object.keys(newLit).length > 0) {
            setLitStars(newLit);
            animTimersRef.current.push(window.setTimeout(() => setLitStars({}), 1200));
        }
        if (Object.keys(newUnlocked).length > 0) {
            setJustUnlocked(newUnlocked);
            animTimersRef.current.push(window.setTimeout(() => setJustUnlocked({}), 1500));
        }
        if (Object.keys(newUnlockedGames).length > 0) {
            setJustUnlockedGames(newUnlockedGames);
            animTimersRef.current.push(window.setTimeout(() => setJustUnlockedGames({}), 1600));
        }
        if (Object.keys(newConfetti).length > 0) {
            setConfettiLessons(newConfetti);
            animTimersRef.current.push(window.setTimeout(() => setConfettiLessons({}), 2200));
        }

        return () => {
            animTimersRef.current.forEach((t) => window.clearTimeout(t));
            animTimersRef.current = [];
        };
    }, [allDisplayLessons, selected, selectedGamesLesson, user]);

    if (selectedGamesLesson) {
        return (
            <Suspense fallback={
                <div className="mx-4 flex min-h-[300px] flex-col items-center justify-center rounded-3xl border-2 border-amber-100 bg-white/80 text-center">
                    <div className="text-5xl animate-pulse">🎮</div>
                    <div className="mt-4 text-sm font-black uppercase tracking-wide text-amber-700">Chargement des jeux…</div>
                </div>
            }>
                <GamesGrid
                    user={user}
                    lockedLesson={selectedGamesLesson}
                    allowedGames={LESSON_ALLOWED_GAMES}
                    onBack={() => {
                        setSelectedGamesLesson(null);
                        loadData();
                    }}
                />
            </Suspense>
        );
    }

    if (selected) {
        return (
            <LearningWorkspace
                module={selected}
                user={user}
                onQuit={() => {
                    setSelected(null);
                    loadData();
                }}
            />
        );
    }

    const earnedPoints = allDisplayLessons.reduce((total, module) => total + lessonScore(module), 0);
    const possiblePoints = allDisplayLessons.length * 3;
    const grade = possiblePoints > 0 ? Math.round((earnedPoints / possiblePoints) * 200) / 10 : 0;

    return (
        <div className="flex flex-col gap-3">
            <div className="flex justify-end px-4">
                <button type="button" onClick={loadData} className="learning-mobile-refresh-btn">
                    {loading ? '…' : '🔄 Actualiser'}
                </button>
            </div>
            {loading && modules.length === 0 ? (
                <div className="mx-4 flex min-h-[320px] flex-col items-center justify-center rounded-3xl border-2 border-emerald-100 bg-white/70 text-center">
                    <div className="text-5xl animate-pulse">🧠</div>
                    <div className="mt-4 text-sm font-black uppercase tracking-wide text-emerald-700">Chargement des apprentissages…</div>
                </div>
            ) : (
                <>
                    <div className="learning-desktop-list"><DashboardFolder items={modules} type="learning" onSelect={setSelected} /></div>
                    <main className="learning-mobile-home">
                        <section className="learning-mobile-score">
                            <div className="learning-mobile-score-item">
                                <span className="learning-mobile-score-icon is-trophy" aria-hidden="true">🏆</span>
                                <span className="learning-mobile-score-text">
                                    <small>Note du chapitre</small>
                                    <strong>{grade.toLocaleString('fr-FR', { maximumFractionDigits: 1 })}<b>/20</b></strong>
                                </span>
                            </div>
                            <div className="learning-mobile-score-item">
                                <span className="learning-mobile-score-icon is-star" aria-hidden="true">⭐</span>
                                <span className="learning-mobile-score-text">
                                    <small>Points obtenus</small>
                                    <strong>{earnedPoints}<b>/{possiblePoints || 0}</b></strong>
                                </span>
                            </div>
                        </section>

                        <div className="learning-mobile-intro">
                            <span className="learning-mobile-intro-icon" aria-hidden="true">🎯</span>
                            <div>
                                <strong>Choisis une leçon</strong>
                                <span>Complète les trois niveaux pour obtenir 3/3.</span>
                            </div>
                        </div>

                        {chapters.map((chapter, chapterIndex) => {
                            const chapterEarned = chapter.lessons.reduce((total, lesson) => total + lessonScore(lesson), 0);
                            const chapterPossible = chapter.lessons.length * 3;
                            const chapterPct = chapterPossible ? Math.round((chapterEarned / chapterPossible) * 100) : 0;
                            const cleanChapterTitle = String(chapter.title || '').replace(/^CH(?:AP(?:ITRE)?)?\.?\s*\d+\s*[:·\-]\s*/i, '').trim() || chapter.title;
                            return <section key={chapter.key} className="learning-mobile-chapter">
                                <header>
                                    <span className="learning-mobile-chapter-number">{chapterIndex + 1}</span>
                                    <div>
                                        <small>CHAP. {chapterIndex + 1} :</small>
                                        <strong>{cleanChapterTitle}</strong>
                                    </div>
                                    <b>{chapterEarned}/{chapterPossible}</b>
                                </header>
                                <div className="learning-mobile-progress" title={`Progression du chapitre : ${chapterPct}%`}>
                                    <i style={{ width: `${chapterPct}%` }} />
                                </div>
                                <div className="learning-mobile-lessons">
                                    {chapter.lessons.map((lesson, lessonIndex) => {
                                        const lid = String(lesson._virtualLessonId || lesson._id || '');
                                        const modes = getLessonModeStats(lesson);
                                        const shown = displayPcts[lid] || { easy: modes.easy.pct, medium: modes.medium.pct, hard: modes.hard.pct };
                                        const score = modes.total;
                                        const dailyLockedForNewLevel = modes.completedLevelToday && score < 3;
                                        const easyDailyLocked = !modes.easy.done && dailyLockedForNewLevel;
                                        const mediumDailyLocked = !modes.medium.done && dailyLockedForNewLevel;
                                        const hardPrereqLocked = score < 1 && !modes.hard.done;
                                        const hardDailyLocked = !hardPrereqLocked && !modes.hard.done && dailyLockedForNewLevel;
                                        const hardLocked = hardPrereqLocked || hardDailyLocked;
                                        const gamesUnlocked = modes.easy.done;
                                        const isHardJustUnlocked = Boolean(justUnlocked[lid]) && !hardLocked;
                                        const isGamesJustUnlocked = Boolean(justUnlockedGames[lid]);
                                        const showConfetti = Boolean(confettiLessons[lid]);
                                        const openPartReview = (mode) => {
                                            const partLesson = buildPartReviewLesson(lesson, mode);
                                            if (!partLesson) return;
                                            setLastOpenedLessonId(lid);
                                            setSelected(partLesson);
                                        };
                                        const isMultiBlockPart = !lesson._isChapterReview && (lesson._lessonTierKeys || []).length >= 2;
                                        const unlockedPartModes = [
                                            ...(modes.easy.done ? [{ key: 'easy', label: 'Facile', passed: isPartReviewPassed(lesson.completion?.masteryPath, lesson._lessonSectionId, 'easy') }] : []),
                                            ...(modes.medium.done ? [{ key: 'medium', label: 'Moyen', passed: isPartReviewPassed(lesson.completion?.masteryPath, lesson._lessonSectionId, 'medium') }] : []),
                                            ...(modes.hard.done ? [{ key: 'hard', label: 'Difficile', passed: isPartReviewPassed(lesson.completion?.masteryPath, lesson._lessonSectionId, 'hard') }] : [])
                                        ];
                                        const partReviewUnlocked = unlockedPartModes.length > 0;
                                        const openMode = (mode) => {
                                            if (mode === 'easy' && easyDailyLocked) return;
                                            if (mode === 'medium' && mediumDailyLocked) return;
                                            if (mode === 'hard' && hardLocked) return;
                                            if (lastOpenedLessonId && lastOpenedLessonId !== lid && !window.confirm('Veux-tu changer de fiche ?')) return;
                                            setLastOpenedLessonId(lid);
                                            setSelected({ ...lesson, requestedDifficulty: mode });
                                        };
                                        const nextRecommendedMode = dailyLockedForNewLevel
                                            ? (modes.hard.done ? 'hard' : modes.medium.done ? 'medium' : 'easy')
                                            : (!modes.easy.done ? 'easy' : !modes.medium.done ? 'medium' : 'hard');
                                        const segments = [
                                            { key: 'easy', pct: shown.easy, done: modes.easy.done, justLit: Boolean(litStars[`${lid}:easy`]) },
                                            { key: 'medium', pct: shown.medium, done: modes.medium.done, justLit: Boolean(litStars[`${lid}:medium`]) },
                                            { key: 'hard', pct: shown.hard, done: modes.hard.done, justLit: Boolean(litStars[`${lid}:hard`]) }
                                        ];
                                        return <article key={lid} className={`learning-mobile-lesson${score === 3 ? ' is-mastered' : ''}${lesson._isChapterReview ? ' is-chapter-review' : ''}`}>
                                            {showConfetti && (
                                                <div className="learning-lesson-confetti" aria-hidden="true">
                                                    {CONFETTI_PIECES.map((piece, pIdx) => (
                                                        <span
                                                            key={pIdx}
                                                            style={{
                                                                '--cx': `${piece.x}px`,
                                                                '--cy': `${piece.y}px`,
                                                                '--cr': `${piece.rot}deg`,
                                                                '--cd': `${piece.delay}ms`,
                                                                background: piece.color
                                                            }}
                                                        />
                                                    ))}
                                                </div>
                                            )}
                                            <button type="button" className="learning-mobile-lesson-main" onClick={() => openMode(nextRecommendedMode)}>
                                                <span className="learning-mobile-lesson-index">{lesson._lessonNumber || lessonIndex + 1}</span>
                                                <span className="learning-mobile-lesson-copy">
                                                    <span className="learning-mobile-lesson-head">
                                                        <strong>{lesson._displayTitle || lesson.title || `Leçon ${lessonIndex + 1}`}</strong>
                                                        <span className="learning-mobile-lesson-score">
                                                            <span className="learning-lesson-mini-stars" aria-hidden="true">
                                                                {segments.map((seg) => (
                                                                    <i key={seg.key} className={`${seg.done ? 'is-lit' : ''}${seg.justLit ? ' is-pop' : ''}`}>★</i>
                                                                ))}
                                                            </span>
                                                            {score}/3<small>›</small>
                                                        </span>
                                                    </span>
                                                    <span className="learning-mobile-mode-bars" aria-label={`Facile ${modes.easy.points}/1, Moyen ${modes.medium.points}/1, Difficile ${modes.hard.points}/1`}>
                                                        {segments.map((seg) => (
                                                            <span
                                                                key={seg.key}
                                                                className={`learning-mobile-mode-seg is-${seg.key}${seg.done ? ' is-full' : ''}${seg.pct >= 55 ? ' is-high' : ''}${seg.justLit ? ' is-just-lit' : ''}`}
                                                            >
                                                                <i className="learning-mobile-seg-fill" style={{ width: `${seg.pct}%` }} />
                                                                <span className="learning-mobile-seg-label">
                                                                    {seg.done && <b className="learning-seg-star" aria-hidden="true">★</b>}
                                                                    +1 pt
                                                                </span>
                                                            </span>
                                                        ))}
                                                    </span>
                                                </span>
                                            </button>
                                            <div className="learning-mobile-modes">
                                                <button
                                                    type="button"
                                                    disabled={easyDailyLocked}
                                                    className={modes.easy.done ? 'is-done easy' : easyDailyLocked ? 'easy is-daily-locked' : 'easy'}
                                                    onClick={() => openMode('easy')}
                                                >
                                                    {easyDailyLocked ? '⏳ ' : ''}Facile{modes.easy.done ? ' ✓' : ''}
                                                </button>
                                                <button
                                                    type="button"
                                                    disabled={mediumDailyLocked}
                                                    className={modes.medium.done ? 'is-done medium' : mediumDailyLocked ? 'medium is-daily-locked' : 'medium'}
                                                    onClick={() => openMode('medium')}
                                                >
                                                    {mediumDailyLocked ? '⏳ ' : ''}Moyen{modes.medium.done ? ' ✓' : ''}
                                                </button>
                                                <button
                                                    type="button"
                                                    className={hardPrereqLocked ? 'hard is-locked' : hardDailyLocked ? 'hard is-daily-locked' : modes.hard.done ? 'hard is-done' : `hard${isHardJustUnlocked ? ' is-just-unlocked' : ''}`}
                                                    disabled={hardLocked}
                                                    onClick={() => openMode('hard')}
                                                >
                                                    {hardPrereqLocked ? '🔒 ' : hardDailyLocked ? '⏳ ' : isHardJustUnlocked ? '🔓 ' : ''}Difficile{modes.hard.done ? ' ✓' : ''}
                                                </button>
                                            </div>
                                            {dailyLockedForNewLevel && (
                                                <div className="learning-mobile-daily-note">
                                                    ⏳ 1 niveau validé aujourd’hui · Reviens demain pour le suivant !
                                                </div>
                                            )}
                                            {isMultiBlockPart && (
                                                <div className="learning-mobile-part-review-row">
                                                    {!partReviewUnlocked ? (
                                                        <button
                                                            type="button"
                                                            disabled
                                                            className="learning-mobile-part-review-btn is-locked"
                                                        >
                                                            <span aria-hidden="true">🔒</span>
                                                            <strong>Toute la partie</strong>
                                                            <small>Valide tous les blocs pour débloquer</small>
                                                        </button>
                                                    ) : unlockedPartModes.length === 1 ? (
                                                        <button
                                                            type="button"
                                                            onClick={() => openPartReview(unlockedPartModes[0].key)}
                                                            className={`learning-mobile-part-review-btn is-unlocked${unlockedPartModes[0].passed ? ' is-passed' : ''}`}
                                                        >
                                                            <span aria-hidden="true">{unlockedPartModes[0].passed ? '🌟' : '🎯'}</span>
                                                            <strong>Toute la partie ({unlockedPartModes[0].label})</strong>
                                                            <small>{unlockedPartModes[0].passed ? 'Validée ✓ · Refaire →' : 'Être interrogé →'}</small>
                                                        </button>
                                                    ) : (
                                                        <div className="learning-mobile-part-review-box">
                                                            <div className="learning-mobile-part-review-title">
                                                                <span aria-hidden="true">🎯</span>
                                                                <strong>Être interrogé sur toute la partie</strong>
                                                            </div>
                                                            <div className="learning-mobile-part-review-pills">
                                                                {unlockedPartModes.map((pm) => (
                                                                    <button
                                                                        key={pm.key}
                                                                        type="button"
                                                                        onClick={() => openPartReview(pm.key)}
                                                                        className={`learning-mobile-part-pill is-${pm.key}${pm.passed ? ' is-passed' : ''}`}
                                                                    >
                                                                        {pm.label}{pm.passed ? ' ✓' : ' →'}
                                                                    </button>
                                                                ))}
                                                            </div>
                                                        </div>
                                                    )}
                                                </div>
                                            )}
                                            <div className="learning-mobile-games-row">
                                                <button
                                                    type="button"
                                                    disabled={!gamesUnlocked}
                                                    onClick={() => setSelectedGamesLesson(lesson)}
                                                    className={`learning-mobile-games-btn${gamesUnlocked ? ' is-unlocked' : ' is-locked'}${isGamesJustUnlocked ? ' is-just-unlocked' : ''}`}
                                                >
                                                    <span aria-hidden="true">{gamesUnlocked ? (isGamesJustUnlocked ? '🔓' : '🎮') : '🔒'}</span>
                                                    <strong>Jeux</strong>
                                                    <small>{gamesUnlocked ? 'Mario · Starship · Forêt · Zombie →' : 'Termine Facile pour débloquer'}</small>
                                                </button>
                                            </div>
                                        </article>;
                                    })}
                                </div>
                            </section>;
                        })}
                    </main>
                </>
            )}
        </div>
    );
}
