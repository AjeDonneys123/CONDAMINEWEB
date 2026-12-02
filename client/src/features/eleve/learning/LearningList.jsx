import React, { useEffect, useState } from 'react';
import DashboardFolder from '../components/DashboardFolder';
import LearningWorkspace from './LearningWorkspace';
import './LearningList.css';

const lessonScore = (module) => {
    const sheetId = String(module?._lessonSheetId || '');
    const levels = sheetId ? (module?.completion?.masteryPath?.tierLevels?.[sheetId] || {}) : null;
    if (levels?.hard) return 3;
    if (levels?.medium) return 2;
    if (levels?.easy) return 1;
    const stored = Number(module?.completion?.masteryPath?.difficultyScore);
    if (Number.isFinite(stored)) return Math.max(0, Math.min(3, stored));
    return module?.completion?.completedAt ? 1 : 0;
};

const expandModuleLessons = (module) => {
    const sections = Array.isArray(module?.sections) ? module.sections.filter((section) => section?.visible !== false) : [];
    const steps = Array.isArray(module?.steps) ? module.steps : [];
    const lessons = sections.map((section, sectionIndex) => {
        const sectionId = String(section?.id || '');
        const sectionSteps = steps.filter((step) => String(step?.sectionId || '') === sectionId);
        const sheet = sectionSteps.find((step) => step?.type === 'sheet'
            && step?.isGeneralSheetMaster !== true
            && step?.informationalOnly !== true
            && (/leçon\s*\d+/i.test(String(step?.title || '')) || step?.generalSheetPartIndex !== undefined));
        if (!sheet) return null;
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
            _lessonNumber: lessonNumber,
            title: `Leçon ${lessonNumber} · ${lessonTitle}`,
            steps: sectionSteps.map((step) => step?.type === 'quiz'
                ? { ...step, hiddenFromLearning: false, gameQuestionBank: false, learningDifficulty: 'easy' }
                : step)
        };
    }).filter(Boolean).sort((a, b) => a._lessonNumber - b._lessonNumber);
    return lessons.length ? lessons : [{ ...module, _virtualLessonId: String(module?._id || ''), _lessonNumber: 1 }];
};

const lessonProgress = (module) => {
    if (module?.completion?.completedAt) return 100;
    const total = Math.max(1, (module?.steps || []).filter((step) => step?.hiddenFromLearning !== true && String(step?.type || '') !== 'quiz' && String(step?.type || '') !== 'video').length);
    const done = new Set(module?.completion?.validatedStepIndexes || []).size;
    return Math.max(0, Math.min(100, Math.round((done / total) * 100)));
};

export default function LearningList({ user, openItemId = '', onOpenHandled }) {
    const [modules, setModules] = useState([]);
    const [selected, setSelected] = useState(null);
    const [lastOpenedLessonId, setLastOpenedLessonId] = useState('');
    const [loading, setLoading] = useState(true);

    const loadData = async () => {
        setLoading(true);
        try {
            const id = String(user._id || user.id);
            const visitorQuery = user?.isVisitorPreview ? `?forGames=1&level=${encodeURIComponent(user.currentClass || '')}` : '';
            const res = await fetch(`/api/eleve/learning/list/${id}${visitorQuery}`);
            const rows = res.ok ? await res.json() : [];
            setModules((rows || []).map(m => ({
                ...m,
                title: m.title,
                status: m.completion?.completedAt ? 'done' : 'todo',
                subject: m.chapterSection || m.subject || 'GÉNÉRAL'
            })));
        } catch (e) {
            setModules([]);
        }
        setLoading(false);
    };

    useEffect(() => { loadData(); }, [user]);

    useEffect(() => {
        const targetId = String(openItemId || '').trim();
        if (!targetId || selected) return;
        const target = (modules || []).find((m) => String(m?._id || '') === targetId);
        if (!target) return;
        setSelected(target);
        if (onOpenHandled) onOpenHandled();
    }, [openItemId, modules, selected, onOpenHandled]);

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

    const visibleLessons = modules.flatMap(expandModuleLessons);
    const chapters = [...visibleLessons.reduce((groups, module) => {
        const key = String(module.chapterId || module.chapterTitle || 'chapitre');
        if (!groups.has(key)) groups.set(key, { key, title: module.chapterTitle || 'Chapitre', lessons: [] });
        groups.get(key).lessons.push(module);
        return groups;
    }, new Map()).values()];
    const earnedPoints = visibleLessons.reduce((total, module) => total + lessonScore(module), 0);
    const possiblePoints = visibleLessons.length * 3;
    const grade = possiblePoints > 0 ? Math.round((earnedPoints / possiblePoints) * 200) / 10 : 0;

    return (
        <div className="flex flex-col gap-4">
            <div className="flex justify-end px-4">
                <button onClick={loadData} className="text-[10px] font-black text-blue-500 bg-white px-3 py-1 rounded-xl border border-blue-100">
                    {loading ? '...' : '🔄 ACTUALISER'}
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
                            <span><small>NOTE DU CHAPITRE</small><strong>{grade.toLocaleString('fr-FR', { maximumFractionDigits: 1 })}<b>/20</b></strong></span>
                            <span><small>POINTS OBTENUS</small><strong>{earnedPoints}<b>/{possiblePoints || 0}</b></strong></span>
                        </section>
                        <div className="learning-mobile-intro"><strong>Choisis une leçon</strong><span>Progresse jusqu’au niveau difficile pour obtenir 3/3.</span></div>
                        {chapters.map((chapter, chapterIndex) => {
                            const chapterEarned = chapter.lessons.reduce((total, lesson) => total + lessonScore(lesson), 0);
                            const chapterPossible = chapter.lessons.length * 3;
                            const chapterPct = chapterPossible ? Math.round((chapterEarned / chapterPossible) * 100) : 0;
                            return <section key={chapter.key} className="learning-mobile-chapter">
                                <header><span className="learning-mobile-chapter-number">{chapterIndex + 1}</span><div><small>CHAPITRE</small><strong>{chapter.title}</strong></div><b>{chapterEarned}/{chapterPossible}</b></header>
                                <div className="learning-mobile-progress"><i style={{ width: `${chapterPct}%` }} /></div>
                                <div className="learning-mobile-lessons">
                                    {chapter.lessons.map((lesson, lessonIndex) => {
                                        const score = lessonScore(lesson);
                                        const progress = lessonProgress(lesson);
                                        const openMode = (mode) => {
                                            const lessonId = String(lesson._virtualLessonId || lesson._id || '');
                                            if (lastOpenedLessonId && lastOpenedLessonId !== lessonId && !window.confirm('Veux-tu changer de fiche ?')) return;
                                            setLastOpenedLessonId(lessonId);
                                            setSelected({ ...lesson, requestedDifficulty: mode });
                                        };
                                        return <article key={lesson._virtualLessonId || lesson._id} className="learning-mobile-lesson">
                                            <button type="button" className="learning-mobile-lesson-main" onClick={() => openMode(score >= 2 ? 'hard' : score >= 1 ? 'medium' : 'easy')}>
                                                <span className="learning-mobile-lesson-index">{lesson._lessonNumber || lessonIndex + 1}</span>
                                                <span className="learning-mobile-lesson-copy"><strong>{lesson.title || `Leçon ${lessonIndex + 1}`}</strong><span className="learning-mobile-lesson-bar"><i style={{ width: `${progress}%` }} /></span><small>{progress}% de la leçon</small></span>
                                                <span className="learning-mobile-lesson-score">{score}/3<small>›</small></span>
                                            </button>
                                            <div className="learning-mobile-modes">
                                                <button type="button" className={score >= 1 ? 'is-done easy' : 'easy'} onClick={() => openMode('easy')}>Facile{score >= 1 ? ' ✓' : ''}</button>
                                                <button type="button" className={score >= 2 ? 'is-done medium' : 'medium'} onClick={() => openMode('medium')}>Moyen{score >= 2 ? ' ✓' : ''}</button>
                                                <button type="button" className={score < 1 ? 'hard is-locked' : score >= 3 ? 'hard is-done' : 'hard'} disabled={score < 1} onClick={() => openMode('hard')}>{score < 1 ? '🔒 ' : ''}Difficile{score >= 3 ? ' ✓' : ''}</button>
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
