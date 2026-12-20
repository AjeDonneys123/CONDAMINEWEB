const text = (value) => String(value || '').trim();
const subjectUrls = (session) => [...new Set((Array.isArray(session?.subjectUrls) ? session.subjectUrls : []).map(text).filter(Boolean))];

function verifiedSubjectLinks(session, rows) {
    const links = subjectUrls(session);
    if (links.length) return links;
    const teacherId = text(session?.teacherId);
    const classId = text(session?.classId);
    const term = Number(session?.term);
    if (!teacherId || !classId || ![1, 2, 3].includes(term)) return [];
    const copies = new Set((session.copyUrls || []).map(text).filter(Boolean));
    const copyRows = (rows || []).filter((row) => copies.has(text(row.imageUrl))
        && text(row.teacherId) === teacherId && text(row.classId) === classId && Number(row.term) === term);
    if (!copyRows.length || copyRows.some(row => !text(row.assignmentInstanceId))) return [];
    if (new Set(copyRows.map((row) => text(row.imageUrl))).size !== copies.size) return [];
    const assignmentIds = new Set(copyRows.map(row => text(row.assignmentInstanceId)));
    if (assignmentIds.size !== 1) return [];
    const assignment = [...assignmentIds][0];
    if (session.classroomAssignmentKey && text(session.classroomAssignmentKey) !== `${classId}::${assignment}`) return [];
    return [...new Set(copyRows.flatMap((row) => {
        const url = text(row.correctionPromptImageUrl);
        const match = /^\/api\/structure\/proxy\/([\w-]+)$/.exec(url);
        return match && match[1] === text(row.correctionPromptImageDriveId) && !copies.has(url) ? [url] : [];
    }))];
}

async function rebuildMissingSubjectLinks(session, { ScanSession, ClassroomScan, scanRows } = {}) {
    if (!session || subjectUrls(session).length || !session.teacherId || !session.classId || !session.copyUrls?.length) return session;
    const rows = scanRows || await ClassroomScan.find(
        { imageUrl: { $in: session.copyUrls }, teacherId: session.teacherId, classId: session.classId, term: session.term },
        'imageUrl teacherId classId term assignmentInstanceId correctionPromptImageUrl correctionPromptImageDriveId'
    ).lean();
    const links = verifiedSubjectLinks(session, rows);
    if (!links.length) return session;
    // Do not append recovered candidates if a teacher added a different subject in the meantime.
    const stored = await ScanSession.findOneAndUpdate(
        { _id: session._id, teacherId: session.teacherId, classId: session.classId, term: session.term,
            archived: { $ne: true }, $or: [{ subjectUrls: { $exists: false } }, { subjectUrls: { $size: 0 } }] },
        { $addToSet: { subjectUrls: { $each: links } } }, { new: true }
    ).lean();
    return stored || session;
}

async function saveScanUpload({ sessionId, type, file }, { ScanSession, ProfDrive, isSessionId }) {
    const fail = (status, message) => Object.assign(new Error(message), { status });
    if (!file || !isSessionId(sessionId) || !['SUBJECT', 'COPY'].includes(type)) {
        throw fail(400, 'Impossible d’enregistrer : fichier, type ou session invalide.');
    }
    const filter = { _id: sessionId, archived: { $ne: true } };
    if (!await ScanSession.exists(filter)) throw fail(404, 'Session introuvable. Le fichier n’a pas été envoyé.');
    const folderId = await ProfDrive.getOrCreateFolder('SCANS');
    const driveFile = await ProfDrive.uploadFile(file.originalname, file.path, folderId);
    const url = `/api/structure/proxy/${driveFile.id}`;
    const field = type === 'SUBJECT' ? 'subjectUrls' : 'copyUrls';
    const saved = await ScanSession.findOneAndUpdate(filter, { $addToSet: { [field]: url } }, { new: true })
        .select('_id subjectUrls').lean();
    if (!saved) throw fail(409, 'Fichier reçu mais pas rattaché : la session a changé pendant l’envoi.');
    return { url, ...(type === 'SUBJECT' ? { subjectUrls: subjectUrls(saved) } : {}) };
}

module.exports = { verifiedSubjectLinks, rebuildMissingSubjectLinks, saveScanUpload };
