// @signatures: ActivityStudio, fetchJson, handleDeleteItem, loadData
import React, { useState, useEffect } from 'react';
import HomeworkStudio from '../homework/HomeworkStudio';
import GameStudio from '../games/GameStudio';
import LearningStudio from '../learning/LearningStudio';
import ExposeStudio from '../exposes/ExposeStudio';
import LectureStudio from '../lectures/LectureStudio';
import FicheStudio from '../fiches/FicheStudio';
import CommentStudio from '../comments/CommentStudio';
import ProductionStudio from '../productions/ProductionStudio';
import RevisionStudio from '../revisions/RevisionStudio';
import ControlStudio from '../controls/ControlStudio';
import TrainingAssignmentStudio from '../training/TrainingAssignmentStudio';
import ProfStudioFolder from '../components/ProfStudioFolder';

export default function ActivityStudio({ globalClass, globalClassId, globalLevel, user, onRefreshRequest }) {
    const [activities, setActivities] = useState([]);
    const [chapters, setChapters] = useState([]);
    const [allStudents, setAllStudents] = useState([]);
    const [allClasses, setAllClasses] = useState([]); // Ajouté
    const [editingItem, setEditingItem] = useState(null);
    const [loading, setLoading] = useState(false);
    const levelKey = (value = '') => String(value || '').trim().toUpperCase().match(/^[1-6T]/)?.[0] || '';
    const defaultTargetClassrooms = allClasses
        .filter((classroom) => levelKey(classroom.level || classroom.name) === levelKey(globalLevel || globalClass))
        .map((classroom) => classroom.name);

    const loadData = async () => {
        setLoading(true);
        try {
            const teacherId = String(user?._id || user?.id || '').trim();
            const fetchJson = async (url, fallback = []) => {
                try {
                    const res = await fetch(url);
                    return res.ok ? await res.json() : fallback;
                } catch (_) {
                    return fallback;
                }
            };

            const [hw, gm, lrn, ex, lec, fic, comments, prod, rev, controls, cp, sts, cls] = await Promise.all([
                fetchJson('/api/homework/all'),
                fetchJson('/api/games/all'),
                fetchJson('/api/learning/all'),
                fetchJson('/api/exposes/all'),
                fetchJson('/api/lectures/all'),
                fetchJson('/api/fiches/all'),
                fetchJson('/api/comments/all'),
                fetchJson('/api/productions/all'),
                fetchJson('/api/revisions/all'),
                fetchJson('/api/controls/all'),
                fetchJson(`/api/structure/chapters?teacherId=${encodeURIComponent(teacherId)}&classContext=${encodeURIComponent(globalClass || '')}&_=${Date.now()}`),
                fetchJson('/api/admin/students'),
                fetchJson('/api/admin/classrooms') // Ajouté
            ]);
            
            const trainingById = new Map();
            (cls || []).forEach((classroom) => {
                const classroomAssignments = Array.isArray(classroom?.trainingAssignments) && classroom.trainingAssignments.length
                    ? classroom.trainingAssignments
                    : (classroom?.activeTrainingAssignment ? [classroom.activeTrainingAssignment] : []);
                classroomAssignments.forEach((assignment) => {
                if (!assignment?.id || !Array.isArray(assignment.items) || assignment.items.length === 0) return;
                const id = String(assignment.id);
                const assignmentSection = String(assignment.items?.[0]?.section || '').toUpperCase();
                const fallbackChapter = (cp || []).find((chapter) => !chapter.isArchived && (!assignmentSection || String(chapter.section || '').toUpperCase().includes(assignmentSection)));
                const previous = trainingById.get(id) || {
                    _id: id,
                    title: assignment.title || 'Nouvel entraînement',
                    chapterId: assignment.chapterId || fallbackChapter?._id || '',
                    actType: 'training',
                    typeLabel: '🏋️ ENTRAÎNEMENT',
                    targetClassrooms: [],
                    assignedStudents: [],
                    isAllClass: true,
                    items: assignment.items,
                    assignedAt: assignment.assignedAt
                };
                previous.targetClassrooms.push(classroom.name);
                if (Array.isArray(assignment.assignedStudentIds) && assignment.assignedStudentIds.length > 0) {
                    previous.isAllClass = false;
                    previous.assignedStudents.push(...assignment.assignedStudentIds);
                }
                trainingById.set(id, previous);
                });
            });
            setActivities([
                ...(hw || []).map(x => ({...x, actType: 'homework', typeLabel: '📝 DM'})), 
                ...(gm || []).map(x => ({...x, actType: 'game', typeLabel: '🎮 JEU'})),
                ...(lrn || []).map(x => ({...x, actType: 'learning', typeLabel: '🧠 APP'})),
                ...(ex || []).map(x => ({...x, actType: 'expose', typeLabel: '🗣️ EXP'})),
                ...(lec || []).map(x => ({...x, actType: 'lecture', typeLabel: '📖 LEC'})),
                ...(fic || []).map(x => ({...x, actType: 'fiche', typeLabel: '🗂️ FIC'})),
                ...(comments || []).map(x => ({...x, actType: 'comment', typeLabel: '🧾 COM'})),
                ...(prod || []).map(x => ({...x, actType: 'production', typeLabel: '🏗️ PROD'})),
                ...(rev || []).map(x => ({...x, actType: 'revision', typeLabel: '🧩 REV'})),
                ...(controls || []).map(x => ({...x, actType: 'control', typeLabel: '📝 CTRL'})),
                ...trainingById.values()
            ]);
            setChapters(cp || []);
            setAllStudents(sts || []);
            setAllClasses(cls || []); // Stocké
        } catch (e) { console.error("ActivityStudio Load Error", e); }
        setLoading(false);
    };

    useEffect(() => { loadData(); }, [globalClass]);

    const handleDeleteItem = async (id, type, title = '') => {
        const itemTypeLabel = type === 'expose'
            ? 'cet exposé'
            : type === 'learning'
                ? 'cet apprentissage'
                : type === 'lecture'
                    ? 'cette lecture'
                    : type === 'comment'
                        ? 'ce commentaire'
                    : type === 'production'
                        ? 'cette production'
                    : type === 'fiche'
                        ? 'cette fiche'
                        : type === 'revision'
                            ? 'cette révision'
                    : type === 'game'
                        ? 'ce jeu'
                        : type === 'homework'
                            ? 'ce devoir'
                            : 'cet élément';
        const targetLabel = String(title || '').trim();
        const message = targetLabel
            ? `⚠️ Confirmer la suppression de ${itemTypeLabel} : "${targetLabel}" ?`
            : `⚠️ Confirmer la suppression de ${itemTypeLabel} ?`;
        if (!confirm(message)) return;
        
        let url;
        if (type === 'game') url = `/api/games/${id}`;
        else if (type === 'homework') url = `/api/homework/${id}`;
        else if (type === 'learning') url = `/api/learning/${id}`;
        else if (type === 'expose') url = `/api/exposes/${id}`;
        else if (type === 'lecture') url = `/api/lectures/${id}`;
        else if (type === 'comment') url = `/api/comments/${id}`;
        else if (type === 'fiche') url = `/api/fiches/${id}`;
        else if (type === 'production') url = `/api/productions/${id}`;
        else if (type === 'revision') url = `/api/revisions/${id}`;
        else if (type === 'control') url = `/api/controls/${id}`;
        else if (type === 'training') url = `/api/prof/training/assignment/${id}`;
        else if (type === 'scan') url = `/api/scans/sessions/${id}`;
        else url = `/api/structure/chapters/${id}`;

        const res = await fetch(url, { method: 'DELETE' });
        if (res.ok) loadData();
        else {
            const payload = await res.json().catch(() => ({}));
            alert(payload?.error || "Erreur suppression");
        }
    };

    if (editingItem) {
        const activeSectionName = editingItem.section || editingItem.data?.subject || "GÉNÉRAL";
        const props = {
            initialData: editingItem.data,
            chapters,
            allClasses, // Transmis
            allStudents, // Transmis
            globalClass,
            globalClassId,
            globalLevel,
            targetLevel: globalLevel, 
            user,
            targetSection: activeSectionName,
            onClose: () => { setEditingItem(null); loadData(); }
        };
        if (editingItem.type === 'homework') return <HomeworkStudio {...props} />;
        if (editingItem.type === 'learning') return <LearningStudio {...props} />;
        if (editingItem.type === 'expose') return <ExposeStudio {...props} />;
        if (editingItem.type === 'lecture') return <LectureStudio {...props} />;
        if (editingItem.type === 'comment') return <CommentStudio {...props} />;
        if (editingItem.type === 'fiche') return <FicheStudio {...props} />;
        if (editingItem.type === 'production') return <ProductionStudio {...props} />;
        if (editingItem.type === 'revision') return <RevisionStudio {...props} />;
        if (editingItem.type === 'control') return <ControlStudio {...props} />;
        if (editingItem.type === 'training') return <TrainingAssignmentStudio {...props} />;
        return <GameStudio {...props} />;
    }

    return (
        <div className="space-y-8 animate-in fade-in relative">
            <ProfStudioFolder 
                chapters={chapters} 
                items={activities} 
                studentsRef={allStudents}
                allClasses={allClasses} // Transmis
                classFilter={globalClass}
                levelFilter={globalLevel}
                user={user}
                onEditItem={(it, sectionContext) => setEditingItem({type: it.actType, data: it, section: sectionContext})}
                onCreateActivity={(type, section, chapterId) => setEditingItem({
                    type,
                    section,
                    data: {
                        chapterId: String(chapterId || ''),
                        subject: section || 'GÉNÉRAL',
                        targetClassrooms: defaultTargetClassrooms.length ? defaultTargetClassrooms : (globalClass ? [globalClass] : []),
                        assignedStudents: [],
                        isAllClass: true
                    }
                })}
                onDeleteItem={handleDeleteItem}
                onRefresh={() => { loadData(); if(onRefreshRequest) onRefreshRequest(); }}
            />
        </div>
    );
}
