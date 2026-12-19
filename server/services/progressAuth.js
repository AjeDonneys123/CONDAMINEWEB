const crypto = require('node:crypto');

const OBJECT_ID = /^[a-f0-9]{24}$/i;
const ROLES = new Set(['teacher', 'student']);
const MAX_AGE_MS = 8 * 60 * 60 * 1000;
const normalizeId = (id) => {
    const candidate = String(id ?? '');
    return OBJECT_ID.test(candidate) ? candidate.toLowerCase() : null;
};

function signingKey() {
    // Do not reuse Google OAuth credentials, visitor secrets or legacy control tokens.
    const secret = String(process.env.PROGRESS_AUTH_SECRET || '').trim();
    return Buffer.byteLength(secret) >= 32
        ? crypto.createHmac('sha256', secret).update('condaweb:progress-auth:v1').digest()
        : null;
}

function googleProgressIdentity({ audience = '', email = '' } = {}) {
    const configured = String(process.env.GOOGLE_CLIENT_ID || '').trim();
    return Boolean(configured && audience === configured && /^[^\s@]+@[^\s@]+$/.test(email));
}

function signProgress(kind, id) {
    const accountId = normalizeId(id);
    const key = signingKey();
    if (!key || !accountId || !ROLES.has(kind)) return '';
    const payload = Buffer.from(JSON.stringify({ purpose: 'progress-v1', kind, sub: accountId, exp: Date.now() + MAX_AGE_MS })).toString('base64url');
    const signature = crypto.createHmac('sha256', key).update(payload).digest('base64url');
    return `${payload}.${signature}`;
}

function verify(kind, token) {
    if (typeof token !== 'string' || !/^[a-zA-Z0-9_-]{1,512}\.[a-zA-Z0-9_-]{43}$/.test(token)) return null;
    const key = signingKey();
    if (!key) return null;
    const [payload, signature] = token.split('.');
    const expected = Buffer.from(crypto.createHmac('sha256', key).update(payload).digest('base64url'));
    if (!crypto.timingSafeEqual(Buffer.from(signature), expected)) return null;
    try {
        const claim = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
        return claim?.purpose === 'progress-v1' && claim.kind === kind &&
            Number.isSafeInteger(claim.exp) && claim.exp > Date.now() &&
            claim.exp <= Date.now() + MAX_AGE_MS ? normalizeId(claim.sub) : null;
    } catch (_) {
        return null;
    }
}

const verifyTeacher = (token) => verify('teacher', token);
const verifyStudent = (token) => verify('student', token);

function matchingClassIds(teacher, student, classrooms, currentYear) {
    if (!teacher || !student || (!currentYear && classrooms.some(room => room.yearId))) return [];
    const personClassId = normalizeId(student.classId);
    const groups = new Set((student.assignedGroups || []).map(normalizeId).filter(Boolean));
    const assigned = new Set((teacher.assignedClasses || []).map(normalizeId).filter(Boolean));
    const currentYearId = normalizeId(currentYear?._id);
    return classrooms.filter(room => {
        const id = normalizeId(room._id);
        return id && assigned.has(id) && (!room.yearId || normalizeId(room.yearId) === currentYearId);
    }).map(room => {
        const id = normalizeId(room._id);
        const isClass = !room.type || room.type === 'CLASS';
        return {
            id,
            direct: room.type === 'GROUP' ? groups.has(id) : isClass && personClassId === id,
            canUseEnrollment: isClass && Boolean(currentYearId) && !personClassId
        };
    });
}

async function studentInTeacherScope(teacherId, studentId) {
    const tid = normalizeId(teacherId);
    const sid = normalizeId(studentId);
    if (!tid || !sid) return false;
    // Use the same models/collections as the app, but never authorize based on a class label or caller-supplied role.
    const mongoose = require('mongoose');
    const { Teacher, Student, Classroom } = require('../prof/models/prof.models');
    const [teacher, student, years] = await Promise.all([
        Teacher.findById(tid, 'assignedClasses').lean(),
        Student.findById(sid, 'classId assignedGroups').lean(),
        mongoose.model('AcademicYear').find({ isCurrent: true }, '_id').limit(2).lean()
    ]);
    if (!teacher?.assignedClasses?.length || !student || years.length > 1) return false;
    const classrooms = await Classroom.find({ _id: { $in: teacher.assignedClasses } }, '_id type yearId').lean();
    const currentYear = years[0];
    const candidates = matchingClassIds(teacher, student, classrooms, currentYear);
    if (candidates.some(row => row.direct)) return true;
    const enrolledClasses = candidates.filter(row => row.canUseEnrollment).map(row => row.id);
    if (!enrolledClasses.length) return false;
    return Boolean(await mongoose.model('Enrollment').exists({
        studentId: sid, classId: { $in: enrolledClasses }, yearId: currentYear._id
    }));
}

module.exports = { signProgress, verifyTeacher, verifyStudent, googleProgressIdentity, studentInTeacherScope, matchingClassIds };
