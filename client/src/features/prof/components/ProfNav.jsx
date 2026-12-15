import React from 'react';

export default function ProfNav({ activeTab, onTabChange, user }) {
  const allTabs = {
      activities: { id: 'activities', label: '⚡ ACTIVITÉS', color: 'bg-purple-600', hideOnMobile: true },
      exposes: { id: 'exposes', label: '📚 COURS', color: 'bg-rose-600' },
      classroom: { id: 'classroom', label: '🎓 CLASSE', color: 'bg-emerald-600' },
      scans: { id: 'scans', label: '📸 SCAN', color: 'bg-orange-500', hideOnDesktop: true },
      corriger: { id: 'corriger', label: '✍️ CORRIGER', color: 'bg-teal-600', hideOnMobile: true },
      bots: { id: 'bots', label: '🤖 BOTS', color: 'bg-cyan-700', hideOnMobile: true },
      ai: { id: 'ai', label: '✨ CHAT IA', color: 'bg-cyan-600' },
      training: { id: 'training', label: '🏋️ ENTRAÎNEMENT', color: 'bg-indigo-500' },
      studio: { id: 'studio', label: '🎬 STUDIO', color: 'bg-pink-600', hideOnMobile: true }, 
      students: { id: 'students', label: '📝 CONTRÔLES', color: 'bg-blue-600' },
      studentSkills: { id: 'student-skills', label: '👥 ÉLÈVES', color: 'bg-indigo-600' },
      admin: { id: 'admin', label: '⚙️ DEV', color: 'bg-slate-900', hideOnMobile: true }
  };

  let tabs = [];

  if (user.isDeveloper) {
      tabs = [allTabs.activities, allTabs.exposes, allTabs.classroom, allTabs.scans, allTabs.corriger, allTabs.bots, allTabs.ai, allTabs.training, allTabs.studio, allTabs.students, allTabs.studentSkills, allTabs.admin];
  } else if (user.role === 'admin') {
      tabs = [ { id: 'admin', label: '🛡️ ADMIN', color: 'bg-slate-800' } ];
  } else {
      tabs = [allTabs.activities, allTabs.exposes, allTabs.classroom, allTabs.scans, allTabs.corriger, allTabs.bots, allTabs.ai, allTabs.training, allTabs.students, allTabs.studentSkills];
  }
  return (
    <div className="flex flex-col border-b sticky top-0 z-30 bg-white">
      <div className="flex gap-2 md:gap-4 p-2 md:p-6 overflow-x-auto no-scrollbar justify-between md:justify-start">
      {tabs.map(t => (
        <button 
            key={t.id} 
            aria-pressed={activeTab === t.id}
            onClick={() => onTabChange(t.id)} 
            className={`
                /* MODIF : Flex-1 pour équilibrer sur mobile, min-width réduit */
                flex-1 md:flex-none min-w-[30%] md:min-w-[120px] 
                py-3 md:py-4 rounded-xl md:rounded-2xl 
                font-black text-[10px] md:text-xs transition-all 
                ${activeTab === t.id ? t.color + ' text-white shadow-md scale-100' : 'bg-slate-50 text-slate-400 hover:bg-slate-100'}
                ${t.hideOnMobile ? 'hidden md:block' : ''} 
                ${t.hideOnDesktop ? 'md:hidden' : ''}
            `}
        >
            {t.label}
        </button>
      ))}
      </div>
    </div>
  );
}
