import React, { useEffect, useRef, useState } from 'react';
import './StatusOverview.css';
import { fetchActivityJson, readActivityCache } from '../utils/activityCache';

export default function StatusOverview({ user, onOpenActivity }) {
  const initialParams = new URLSearchParams();
  if (user?.isVisitorPreview === true) { initialParams.set('visitor', '1'); initialParams.set('level', String(user?.currentClass || '')); }
  const statusUrl = `/api/eleve/classroom/status-summary/${user?._id || user?.id}${initialParams.toString() ? `?${initialParams.toString()}` : ''}`;
  const cachedStatus = readActivityCache(statusUrl);
  const [loading, setLoading] = useState(() => cachedStatus === null);
  const [data, setData] = useState(() => cachedStatus || { disciplines: [] });
  const hasLoadedOnceRef = useRef(cachedStatus !== null);
  const userId = user?._id || user?.id;
  const groupByChapter = (items = [], chapters = []) => {
    const sourceItems = Array.isArray(items) ? items : [];
    const hasNamedActivity = sourceItems.some((item) => String(item?.label || item?.title || '').trim().toUpperCase() !== 'APPRENTISSAGE');
    const visibleItems = hasNamedActivity
      ? sourceItems.filter((item) => String(item?.label || item?.title || '').trim().toUpperCase() !== 'APPRENTISSAGE')
      : sourceItems;
    const groups = new Map();
    (chapters || []).forEach((chapter) => {
      const title = String(chapter?.chapterTitle || 'CHAPITRE').trim();
      if (title.toUpperCase() === 'GÉNÉRAL') return;
      const key = String(chapter?.chapterId || title);
      groups.set(key, { key, title, section: chapter?.chapterSection || '', items: [] });
    });
    visibleItems.forEach((item) => {
      const title = String(item?.chapterTitle || 'Autres activités').trim();
      const key = String(item?.chapterId || title);
      if (!groups.has(key)) groups.set(key, { key, title, section: item?.chapterSection || '', items: [] });
      groups.get(key).items.push(item);
    });
    return [...groups.values()]
      .filter((group) => group.items.length > 0)
      .sort((a, b) => a.title.localeCompare(b.title, 'fr', { numeric: true, sensitivity: 'base' }));
  };

  useEffect(() => {
    const load = async () => {
      // Affiche le loader uniquement au tout premier chargement
      if (!hasLoadedOnceRef.current) setLoading(true);
      try {
        if (!userId) {
          if (!hasLoadedOnceRef.current) setData({ disciplines: [] });
          return;
        }
        const params = new URLSearchParams();
        if (user?.isVisitorPreview === true) {
          params.set('visitor', '1');
          params.set('level', String(user?.currentClass || ''));
        }
        const suffix = params.toString() ? `?${params.toString()}` : '';
        const json = await fetchActivityJson(`/api/eleve/classroom/status-summary/${userId}${suffix}`, { force: hasLoadedOnceRef.current });
        setData(json || { disciplines: [] });
        hasLoadedOnceRef.current = true;
      } catch (e) {
        // En cas d'erreur réseau ponctuelle, on garde l'ancien état affiché
        if (!hasLoadedOnceRef.current) setData({ disciplines: [] });
      } finally {
        if (!hasLoadedOnceRef.current) setLoading(false);
        else setLoading(false);
      }
    };
    load();
  }, [userId, user?.isVisitorPreview, user?.currentClass]);

  if (loading) {
    return <div className="status-page">Chargement du statut...</div>;
  }

  const disciplines = (data?.disciplines || []).filter((discipline) => {
    const subject = String(discipline?.subject || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toUpperCase();
    if (!/(HISTOIRE|HIST|GEOGRAPH|\bGEO\b|\bEMC\b|CIVIQUE)/.test(subject)) return false;
    if (Number(discipline?.activities?.total || 0) > 0) return true;
    return (discipline?.activities?.chapters || []).some((chapter) =>
      String(chapter?.chapterTitle || '').trim().toUpperCase() !== 'GÉNÉRAL'
    );
  });
  if (disciplines.length === 0) {
    return (
      <div className="status-page">
        <div className="status-empty">Aucune discipline active pour ta classe/groupe.</div>
      </div>
    );
  }

  return (
    <div className="status-page">
      <div className="status-grid">
        {disciplines.map((d) => (
          <div key={d.subject} className="status-card">
            <div className="status-title">{d.subject}</div>
            <div className="status-teachers">{(d.teachers || []).join(' • ')}</div>

            <div className="status-row">
              <span className="label">Activités</span>
              <span className="value">
                {d.activities?.done || 0}/{d.activities?.total || 0}
              </span>
            </div>

            {((d.activities?.todoItems?.length || 0) > 0 || (d.activities?.chapters?.length || 0) > 0) && (
              <div className="status-todo">
                <div className="mb-1">{Number(d.activities?.todo || 0) > 0 ? 'À faire:' : 'À refaire:'}</div>
                <div className="status-chapter-list">
                  {groupByChapter(d.activities.todoItems, d.activities.chapters).map((chapter) => (
                    <section key={chapter.key} className="status-chapter-folder">
                      <div className="status-chapter-head"><span>📂</span><strong>{chapter.title}</strong></div>
                      <div className="flex flex-wrap gap-2">
                        {chapter.items.map((it, idx) => (
                          <button key={`${it.type}_${it.id}_${idx}`} type="button" className="px-2 py-1 rounded-lg bg-white border border-slate-200 text-[11px] font-black text-blue-700 hover:bg-blue-50" onClick={() => onOpenActivity && onOpenActivity(it)}>
                            {it.label || it.title || 'Activité'}
                          </button>
                        ))}
                      </div>
                    </section>
                  ))}
                </div>
              </div>
            )}

            {(d.activities?.savedItems?.length > 0) && (
              <div className="status-saved">
                <div className="mb-1">À refaire:</div>
                <div className="status-chapter-list">
                  {groupByChapter(d.activities.savedItems).map((chapter) => (
                    <section key={chapter.key} className="status-chapter-folder saved">
                      <div className="status-chapter-head"><span>📂</span><strong>{chapter.title}</strong></div>
                      <div className="flex flex-wrap gap-2">
                        {chapter.items.map((it, idx) => (
                          <button key={`${it.type}_${it.id}_${idx}`} type="button" className="status-saved-btn" onClick={() => onOpenActivity && onOpenActivity(it)}>
                            {it.label || it.title || 'Activité'}
                          </button>
                        ))}
                      </div>
                    </section>
                  ))}
                </div>
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
