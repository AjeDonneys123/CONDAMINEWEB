// @signatures: ProfPage, getInitialUser, loadProfileAndClasses
import React, { lazy, Suspense, useState, useEffect, useRef } from 'react';
import ProfHeader from './components/ProfHeader';
import ProfNav from './components/ProfNav';
import ConsoleReporter from './components/ConsoleReporter';
import BugReportWidget from '../shared/BugReportWidget';
import LiveControlCheatAlert from './controls/LiveControlCheatAlert';
import './ProfPage.css';

// Each workspace contains a large editor/game stack. Loading all of them on
// the course-list screen created hundreds of Vite requests before the teacher
// had chosen an area. They now load only when their tab is opened.
const StudentsManager = lazy(() => import('./students/StudentsManager'));
const StudentSkills = lazy(() => import('./students/StudentSkills'));
const ActivityStudio = lazy(() => import('./activities/ActivityStudio'));
const AdminDashboard = lazy(() => import('./admin/AdminDashboard'));
const StudioDashboard = lazy(() => import('./studio/StudioDashboard'));
const ClassroomManager = lazy(() => import('./classroom/ClassroomManager'));
const ScansStudio = lazy(() => import('./scans/ScansStudio'));
const CoursesManager = lazy(() => import('./courses/CoursesManager'));
const TrainingManager = lazy(() => import('./training/TrainingManager'));
const ClassBotsStudio = lazy(() => import('./bots/ClassBotsStudio'));
const ProfAiChat = lazy(() => import('./ai/ProfAiChat'));

export default function ProfPage({ user, onLogout }) {
  const getInitialUser = () => ({ ...user, isDeveloper: user.isDeveloper === true });
  const isPhone = /Android|iPhone|iPod|Mobile/i.test(navigator.userAgent || '') || window.innerWidth < 769;
  const allowedTabs = ['activities', 'exposes', 'classroom', 'scans', 'corriger', 'bots', 'ai', 'studio', 'students', 'student-skills', 'admin', 'training'];
  const urlParams = new URLSearchParams(window.location.search);
  const requestedTab = String(urlParams.get('profTab') || '').trim();
  const requestedClassId = String(urlParams.get('classId') || '').trim();
  const requestedScanAuto = String(urlParams.get('scanAuto') || '').trim() === '1';
  const requestedScanTitle = String(urlParams.get('scanTitle') || '').trim();

  const [liveUser, setLiveUser] = useState(getInitialUser());
  const [tab, setTab] = useState(() => isPhone ? 'exposes' : 'activities');
  const [classes, setClasses] = useState([]);
  const [selectedClassId, setSelectedClassId] = useState(() => {
    try {
      return window.localStorage.getItem('conda-last-prof-class-id') || "";
    } catch (_) {
      return "";
    }
  });
  const [loading, setLoading] = useState(true);
  const [fetchError, setFetchError] = useState(null);
  const [uiStateHydrated, setUiStateHydrated] = useState(false);
  const [activeTerm, setActiveTerm] = useState(() => {
    const saved = Number(window.localStorage.getItem('condaweb-prof-term') || 2);
    return [1, 2, 3].includes(saved) ? saved : 2;
  });
  const [skillDrafts, setSkillDrafts] = useState({});
  const [correctionInbox, setCorrectionInbox] = useState([]);
  const [showCorrectionInbox, setShowCorrectionInbox] = useState(false);
  const pendingExtensionClassRef = useRef(null);
  const classSyncRequestedRef = useRef(false);

  useEffect(() => {
    if (selectedClassId) {
      try {
        window.localStorage.setItem('conda-last-prof-class-id', selectedClassId);
      } catch (_) {}
    }
  }, [selectedClassId]);

  useEffect(() => {
    const onExtensionClassSelected = (event) => {
      if (event.origin !== window.location.origin || event.source !== window) return;
      const detail = event.data?.detail;
      if (event.data?.type !== 'CONDA_EXTENSION_CLASS_SELECTED' || !detail?.classId) return;
      const classId = String(detail.classId);
      pendingExtensionClassRef.current = detail;
      if (!classes.some((item) => String(item._id) === classId)) return;
      pendingExtensionClassRef.current = null;
      setSelectedClassId((current) => String(current) === classId ? current : classId);
    };
    window.addEventListener('message', onExtensionClassSelected);
    return () => window.removeEventListener('message', onExtensionClassSelected);
  }, [classes]);

  useEffect(() => {
    if (classSyncRequestedRef.current) return;
    classSyncRequestedRef.current = true;
    window.postMessage({ type: 'CONDAWEB_CLASS_SYNC_REQUEST' }, window.location.origin);
  }, []);

  useEffect(() => {
    const pending = pendingExtensionClassRef.current;
    if (!pending?.classId) return;
    const matchingClass = classes.find((item) => String(item._id) === String(pending.classId));
    if (!matchingClass) {
      if (classes.length) pendingExtensionClassRef.current = null;
      return;
    }
    pendingExtensionClassRef.current = null;
    setSelectedClassId((current) => String(current) === String(matchingClass._id) ? current : String(matchingClass._id));
  }, [classes]);

  const selectClassFromPhone = (classId) => {
    const id = String(classId || '');
    if (!id || id === String(selectedClassId)) return;
    const selectedClass = classes.find((item) => String(item._id) === id);
    if (!selectedClass) return;
    pendingExtensionClassRef.current = null;
    setSelectedClassId(id);
    window.postMessage({
      type: 'CONDAWEB_CLASS_SELECTED',
      detail: { classId: String(selectedClass._id), className: selectedClass.name || '', teacherId: String(liveUser?._id || liveUser?.id || '') }
    }, window.location.origin);
  };

  useEffect(() => {
    const selectedClass = classes.find((item) => String(item._id) === String(selectedClassId));
    if (!selectedClass) return;
    window.postMessage({
      type: 'CONDAWEB_CLASS_SELECTED',
      detail: {
        classId: String(selectedClass._id),
        className: selectedClass.name || '',
        teacherId: String(liveUser?._id || liveUser?.id || '')
      }
    }, window.location.origin);
  }, [selectedClassId, classes, liveUser?._id, liveUser?.id]);

  const loadProfileAndClasses = async () => {
    setLoading(true);
    setFetchError(null);
    setUiStateHydrated(false);
    try {
        const userId = liveUser.id || liveUser._id;
        const resCls = await fetch('/api/admin/classrooms');
        if (!resCls.ok) throw new Error("Erreur chargement classes");
        const allCls = await resCls.json();
        const resMe = await fetch(`/api/admin/teachers/${userId}?report-silent=true`);
        if (!resMe.ok) throw new Error("Erreur chargement profil");
        const freshProfile = await resMe.json();
        const resUi = await fetch(`/api/auth/ui-state/${userId}`);
        const uiState = resUi.ok ? await resUi.json() : {};
        const isDeveloper = freshProfile?.isDeveloper === true;
        setLiveUser(prev => ({ ...prev, ...freshProfile, isDeveloper }));
        const preferredTab = String(uiState?.lastProfTab || freshProfile?.lastProfTab || '').trim();
        if (allowedTabs.includes(preferredTab) && (!isPhone || ['exposes', 'classroom', 'scans', 'students', 'student-skills', 'training'].includes(preferredTab))) {
            const blockedForRole = (!isDeveloper && (preferredTab === 'studio' || preferredTab === 'admin'));
            if (!blockedForRole) setTab(preferredTab);
        }
        let filteredCls = [];
        const isAdminUser = String(freshProfile?.role || '').toLowerCase() === 'admin';
        if (isAdminUser) {
            filteredCls = allCls;
        } else {
            const assignedIds = freshProfile.assignedClasses || [];
            filteredCls = allCls.filter(c => assignedIds.some(id => String(id) === String(c._id)));
        }
        setClasses(filteredCls);
        if (filteredCls.length > 0) {
            const preferredClassId = String(uiState?.lastProfClassId || freshProfile?.lastProfClassId || selectedClassId || '').trim();
            const forcedClassExists = filteredCls.some(c => String(c._id) === String(requestedClassId));
            const stillExists = filteredCls.some(c => String(c._id) === String(preferredClassId));
            if (requestedClassId && forcedClassExists) setSelectedClassId(requestedClassId);
            else if (preferredClassId && stillExists) setSelectedClassId(preferredClassId);
            else {
              const currentStillExists = filteredCls.some(c => String(c._id) === String(selectedClassId));
              if (!selectedClassId || !currentStillExists) setSelectedClassId(filteredCls[0]._id);
            }
        }
        setUiStateHydrated(true);
    } catch(e) { console.error("Sync Profile Error:", e.message); setFetchError("ÉCHEC CONNEXION"); }
    setLoading(false);
  };

  useEffect(() => { loadProfileAndClasses(); }, []);

  useEffect(() => {
    if (!liveUser.isDeveloper && (tab === 'studio' || tab === 'admin')) {
      setTab('activities');
    }
  }, [liveUser.isDeveloper, tab]);

  useEffect(() => {
    const userId = liveUser.id || liveUser._id;
    if (!userId || !uiStateHydrated || loading) return undefined;
    const timer = setTimeout(() => {
      fetch(`/api/auth/ui-state/${encodeURIComponent(userId)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          lastProfTab: tab === 'student-skills' ? 'students' : tab,
          lastProfClassId: selectedClassId
        })
      }).catch(() => {});
    }, 250);
    return () => clearTimeout(timer);
  }, [liveUser.id, liveUser._id, tab, selectedClassId, uiStateHydrated, loading]);

  const currentClassObj = classes.find(c => String(c._id) === String(selectedClassId));
  const currentClassName = currentClassObj?.name || "";
  const currentLevel = currentClassObj?.level || "";

  useEffect(() => {
    if (!selectedClassId) {
      setCorrectionInbox([]);
      return undefined;
    }
    const loadCorrections = () => fetch(`/api/eleve/control-recovery/submitted-corrections?classId=${encodeURIComponent(selectedClassId)}&className=${encodeURIComponent(currentClassName)}`, { cache: 'no-store' })
      .then((response) => response.ok ? response.json() : { entries: [] })
      .then((data) => setCorrectionInbox(Array.isArray(data.entries) ? data.entries : []))
      .catch(() => setCorrectionInbox([]));
    loadCorrections();
    const timer = setInterval(loadCorrections, 30000);
    return () => clearInterval(timer);
  }, [selectedClassId, currentClassName]);
  const scanLaunchIntent = requestedScanAuto ? {
    autoCreate: true,
    title: requestedScanTitle || `Sprites ${currentClassName || 'Classe'}`,
    requestedAt: `${requestedClassId}:${requestedScanTitle}:${requestedScanAuto}`
  } : null;

  const hideProjectedClassPlan = async () => {
    if (!selectedClassId) return null;
    try {
      const activeResponse = await fetch(`/api/courses/presentation-remote/active?classId=${encodeURIComponent(selectedClassId)}`, { cache: 'no-store' });
      const active = await activeResponse.json().catch(() => ({}));
      if (!activeResponse.ok || !active?.active || !active?.courseId) return null;
      const response = await fetch(`/api/courses/${active.courseId}/presentation-remote/command`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'class_plan_hide' })
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) return null;
      return data.remote;
    } catch (_) {
      return null;
    }
  };

  const handleTabChange = (nextTab) => {
    if (isPhone && tab === 'exposes' && nextTab !== 'exposes') void hideProjectedClassPlan();
    setTab(nextTab);
  };

  const handleTermChange = (term) => {
    const next = [1, 2, 3].includes(Number(term)) ? Number(term) : 2;
    window.localStorage.setItem('condaweb-prof-term', String(next));
    setActiveTerm(next);
    window.dispatchEvent(new CustomEvent('condaweb:term-change', { detail: { term: next } }));
  };

  useEffect(() => {
    if (requestedTab && allowedTabs.includes(requestedTab) && (!isPhone || ['exposes', 'classroom', 'scans', 'students', 'student-skills', 'training'].includes(requestedTab))) {
      const blockedForRole = (!liveUser.isDeveloper && (requestedTab === 'studio' || requestedTab === 'admin'));
      if (!blockedForRole) setTab(requestedTab);
    }
  }, [requestedTab, liveUser.isDeveloper]);

  return (
    <div className="prof-page-container">
      <LiveControlCheatAlert />
      <div className="prof-card shadow-2xl">
        <ProfHeader user={liveUser} onLogout={onLogout} activeTerm={activeTerm} onTermChange={handleTermChange} />
        
        <div className="px-8 py-4 flex gap-2 border-b bg-slate-50/50 overflow-x-auto no-scrollbar items-center min-h-[70px]">
            <span className="text-[10px] font-black text-slate-400 mr-2 uppercase tracking-widest whitespace-nowrap">
                {liveUser.isDeveloper ? '🛠️ MODE ARCHITECTE :' : '📚 MES CLASSES :'}
            </span>
            {loading ? (
                <span className="text-[10px] text-slate-300 font-black animate-pulse">CHARGEMENT EN COURS...</span>
            ) : fetchError ? (
                <button onClick={loadProfileAndClasses} className="bg-red-500 text-white px-4 py-2 rounded-xl font-black text-[10px] shadow-lg animate-bounce flex items-center gap-2 hover:bg-red-600 transition-colors">⚠️ {fetchError} • RÉESSAYER</button>
            ) : classes.length === 0 ? (
                <span className="text-[10px] text-slate-400 font-bold italic bg-slate-100 px-3 py-1 rounded">Aucune classe assignée.</span>
            ) : (
                <>
                    {classes.map(c => (
                        <button key={c._id} onClick={() => selectClassFromPhone(c._id)}
                                className={`px-5 py-2 rounded-xl font-black text-[10px] transition-all whitespace-nowrap border-2 flex items-center gap-2 ${String(selectedClassId) === String(c._id) ? 'bg-indigo-600 border-indigo-600 text-white shadow-lg' : 'bg-white text-slate-400 border-slate-100 hover:border-slate-200'}`}>
                            {c.type === 'GROUP' ? '👥' : '🏫'} {c.name}
                            {c.level && <span className="bg-white/20 px-1 rounded text-[8px] opacity-70">{c.level}</span>}
                        </button>
                    ))}
                </>
            )}
        </div>

        <ProfNav activeTab={tab} onTabChange={handleTabChange} user={liveUser} />
        
        {/* MODIFICATION ICI : On enlève le padding 'p-8' sur mobile (md:p-8) pour que la grille touche les bords */}
        <div className="md:p-8 p-0 bg-white min-h-[600px]">
          {!selectedClassId && !loading && !fetchError ? (
             <div className="flex flex-col items-center justify-center h-[400px] text-slate-300">
                <span className="text-4xl mb-4">👈</span>
                <span className="font-black text-xl uppercase">SÉLECTIONNEZ UNE CLASSE CI-DESSUS</span>
             </div>
          ) : (
             <Suspense fallback={<div className="flex min-h-[400px] items-center justify-center font-black text-slate-400">CHARGEMENT DE L’ESPACE…</div>}>
                {tab === 'activities' && <ActivityStudio globalClass={currentClassName} globalClassId={selectedClassId} globalLevel={currentLevel} user={liveUser} onRefreshRequest={loadProfileAndClasses} />}
                {tab === 'exposes' && <CoursesManager globalClass={currentClassName} globalClassId={selectedClassId} globalLevel={currentLevel} user={liveUser} onRemoteClassChange={selectClassFromPhone} />}
                {tab === 'classroom' && <ClassroomManager key={`${selectedClassId}-t${activeTerm}`} globalClassId={selectedClassId} user={liveUser} activeTerm={activeTerm} />}
                {tab === 'scans' && <ScansStudio key={`scan-${selectedClassId}-t${activeTerm}`} user={liveUser} globalClass={currentClassName} globalClassId={selectedClassId} classes={classes} launchIntent={scanLaunchIntent} activeTerm={activeTerm} />}
                {tab === 'corriger' && <ScansStudio key={`correct-${selectedClassId}-t${activeTerm}`} user={liveUser} globalClass={currentClassName} globalClassId={selectedClassId} classes={classes} correctionWorkspace activeTerm={activeTerm} />}
                {tab === 'studio' && liveUser.isDeveloper && <StudioDashboard user={liveUser} />}
                {tab === 'students' && <StudentsManager key={`${selectedClassId}-t${activeTerm}`} globalClassId={selectedClassId} user={liveUser} activeTerm={activeTerm} />}
                {tab === 'student-skills' && currentClassObj && <StudentSkills key={selectedClassId}
                  classInfo={currentClassObj} profiles={skillDrafts[selectedClassId]}
                  teacherId={liveUser.id || liveUser._id} activeTerm={activeTerm}
                  onUpdate={(update) => setSkillDrafts((current) => ({
                    ...current, [selectedClassId]: update(current[selectedClassId] || {})
                  }))} />}
                {tab === 'training' && <TrainingManager globalClassId={selectedClassId} globalClass={currentClassName} user={liveUser} />}
                {tab === 'bots' && !isPhone && <ClassBotsStudio classId={selectedClassId} className={currentClassName} />}
                {tab === 'ai' && <ProfAiChat user={liveUser} className={currentClassName} />}
                {tab === 'admin' && liveUser.isDeveloper && <AdminDashboard user={liveUser} globalClass={currentClassName} onRefresh={loadProfileAndClasses} />}
             </Suspense>
          )}
        </div>
      </div>
      {liveUser.isDeveloper && <ConsoleReporter user={liveUser} />}
      {correctionInbox.length > 0 && <button type="button" onClick={() => setShowCorrectionInbox(true)} className="fixed bottom-24 right-5 z-[1100] rounded-full border-4 border-white bg-blue-600 px-4 py-3 font-black text-white shadow-2xl" title="Corrections rendues">📸 {correctionInbox.length}</button>}
      {showCorrectionInbox && <div className="fixed inset-0 z-[1200] flex items-end justify-center bg-slate-950/50 p-3 md:items-center" onClick={() => setShowCorrectionInbox(false)}>
        <section className="max-h-[82vh] w-full max-w-xl overflow-y-auto rounded-3xl bg-white p-5 shadow-2xl" onClick={(event) => event.stopPropagation()}>
          <div className="flex items-center justify-between"><h2 className="text-xl font-black text-slate-900">📸 Corrections rendues</h2><button type="button" onClick={() => setShowCorrectionInbox(false)} className="h-10 w-10 rounded-full bg-slate-100 font-black text-slate-500">×</button></div>
          <p className="mt-1 text-sm font-bold text-slate-500">{currentClassName} · {correctionInbox.length} envoi{correctionInbox.length > 1 ? 's' : ''}</p>
          <div className="mt-4 space-y-3">{correctionInbox.map((entry) => <article key={entry.id} className="rounded-2xl border-2 border-slate-100 p-4">
            <strong className="block text-slate-900">{entry.studentName}</strong><span className="text-sm font-bold text-slate-500">{entry.title}</span>
            <div className="mt-3 flex gap-2 overflow-x-auto">{entry.photoUrls.map((url, index) => <a key={`${entry.id}-${index}`} href={url} target="_blank" rel="noreferrer"><img src={url} alt={`Page ${index + 1}`} className="h-24 w-20 rounded-xl border object-cover" /></a>)}</div>
          </article>)}</div>
        </section>
      </div>}
      <BugReportWidget
        user={liveUser}
        isDeveloperMode={liveUser.isDeveloper}
        onOpenDeveloperBugs={() => setTab('admin')}
      />
    </div>
  );
}
