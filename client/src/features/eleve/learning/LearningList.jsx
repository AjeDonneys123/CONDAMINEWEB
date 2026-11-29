import React, { useEffect, useState } from 'react';
import DashboardFolder from '../components/DashboardFolder';
import LearningWorkspace from './LearningWorkspace';
import './LearningList.css';

const lessonScore = (module) => {
    const stored = Number(module?.completion?.masteryPath?.difficultyScore);
    if (Number.isFinite(stored)) return Math.max(0, Math.min(3, stored));
    return module?.completion?.completedAt ? 1 : 0;
};

const lessonProgress = (module) => {
    if (module?.completion?.completedAt) return 100;
    const total = Math.max(1, (module?.steps || []).filter((step) => step?.hiddenFromLearning !== true && String(step?.type || '') !== 'quiz').length);
    const done = new Set(module?.completion?.validatedStepIndexes || []).size;
    return Math.max(0, Math.min(100, Math.round((done / total) * 100)));
};

export default function LearningList({ user, openItemId = '', onOpenHandled }) {
    const [modules, setModules] = useState([]);
    const [selected, setSelected] = useState(null);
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

    const chapters = [...modules.reduce((groups, module) => {
        const key = String(module.chapterId || module.chapterTitle || 'chapitre');
        if (!groups.has(key)) groups.set(key, { key, title: module.chapterTitle || 'Chapitre', lessons: [] });
        groups.get(key).lessons.push(module);
        return groups;
    }, new Map()).values()];
    const earnedPoints = modules.reduce((total, module) => total + lessonScore(module), 0);
    const possiblePoints = modules.length * 3;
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
                                        return <button key={lesson._id} type="button" onClick={() => setSelected(lesson)}>
                                            <span className="learning-mobile-lesson-index">{lessonIndex + 1}</span>
                                            <span className="learning-mobile-lesson-copy"><strong>{lesson.title || `Leçon ${lessonIndex + 1}`}</strong><span className="learning-mobile-lesson-bar"><i style={{ width: `${progress}%` }} /></span><small>{progress}% de la leçon</small></span>
                                            <span className="learning-mobile-lesson-score">{score}/3<small>›</small></span>
                                        </button>;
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
