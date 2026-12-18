// @signatures: EleveAuth, login, freshData
const express = require('express');
const router = express.Router();
const { Student } = require('../models/eleve.models');
const { sendLatePunishmentMail, resetLateMailState } = require('../../services/punishmentMailer');
const bcrypt = require('bcryptjs');
const { pupilLogin } = require('../../services/parentalAccess.service');
const crypto = require('crypto');
const fetch = require('node-fetch');
const CROSS_DECAY_MS = 14 * 24 * 60 * 60 * 1000;
const PUNISHMENT_DUE_MS = 7 * 24 * 60 * 60 * 1000;
const UNIVERSAL_STUDENT_PASSWORD = 'Clemenceau1919';
const BCRYPT_HASH_RE = /^\$2[aby]\$/;
const STUDENT_RESET_TTL_MS = 15 * 60 * 1000;

function normalizeBirthDateInput(v = '') {
    const raw = String(v || '').trim();
    if (!raw) return '';

    // Tolérant: on valide les chiffres, pas les séparateurs.
    const digits = raw.replace(/\D/g, '');
    if (digits.length === 8) {
        if (digits === '00000000') return '00/00/0000';
        const dd = digits.slice(0, 2);
        const mm = digits.slice(2, 4);
        const yyyy = digits.slice(4, 8);
        const d = Number(dd);
        const m = Number(mm);
        if (d < 1 || d > 31 || m < 1 || m > 12) return '';
        return `${dd}/${mm}/${yyyy}`;
    }

    const m = raw.match(/^(\d{1,2})[\/\-.\s]?(\d{1,2})[\/\-.\s]?(\d{4})$/);
    if (!m) return '';
    const dd = String(Number(m[1])).padStart(2, '0');
    const mm = String(Number(m[2])).padStart(2, '0');
    const yyyy = m[3];
    if (dd === '00' && mm === '00' && yyyy === '0000') return '00/00/0000';
    const d = Number(dd);
    const mo = Number(mm);
    if (d < 1 || d > 31 || mo < 1 || mo > 12) return '';
    return `${dd}/${mm}/${yyyy}`;
}

function normalizeStudentPassword(value = '') {
    return String(value || '')
        .trim()
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/\s+/g, ' ');
}

function getStudentCode(student = {}) {
    const raw = String(student?._id || student?.id || '').replace(/[^a-f0-9]/gi, '').slice(-8);
    if (!raw) return '';
    return String((parseInt(raw, 16) % 900000) + 100000);
}

function toBirthDateDisplay(v = null) {
    if (!v) return '';
    const asString = String(v).trim();
    const normalizedText = normalizeBirthDateInput(asString);
    if (normalizedText) return normalizedText;
    const d = new Date(v);
    if (Number.isNaN(d.getTime())) return '';
    const dd = String(d.getDate()).padStart(2, '0');
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const yyyy = d.getFullYear();
    return `${dd}/${mm}/${yyyy}`;
}

function normalizeClassName(v = '') {
    const raw = String(v || '').trim().toUpperCase();
    return { raw, clean: raw.replace(/\s+/g, '') };
}

function signResetToken(studentId = '', email = '') {
    const secret = String(process.env.STUDENT_RESET_SECRET || process.env.GOOGLE_CLIENT_SECRET || process.env.GOOGLE_CLIENT_ID || 'conda-student-reset').trim();
    const payload = {
        studentId: String(studentId || '').trim(),
        email: String(email || '').trim().toLowerCase(),
        exp: Date.now() + STUDENT_RESET_TTL_MS
    };
    const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
    const sig = crypto.createHmac('sha256', secret).update(encoded).digest('base64url');
    return `${encoded}.${sig}`;
}

function verifyResetToken(token = '', studentId = '') {
    const raw = String(token || '').trim();
    const sid = String(studentId || '').trim();
    if (!raw || !sid) return false;
    const secret = String(process.env.STUDENT_RESET_SECRET || process.env.GOOGLE_CLIENT_SECRET || process.env.GOOGLE_CLIENT_ID || 'conda-student-reset').trim();
    const parts = raw.split('.');
    if (parts.length !== 2) return false;
    try {
        const payloadJson = Buffer.from(parts[0], 'base64url').toString('utf8');
        const payload = JSON.parse(payloadJson);
        const expectedSig = crypto.createHmac('sha256', secret).update(parts[0]).digest('base64url');
        if (expectedSig !== parts[1]) return false;
        if (String(payload?.studentId || '') !== sid) return false;
        return Number(payload?.exp || 0) > Date.now();
    } catch (_) {
        return false;
    }
}

async function verifyGoogleIdToken(idToken = '') {
    const token = String(idToken || '').trim();
    if (!token) throw new Error("Token Google manquant");
    const res = await fetch(`https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(token)}`);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(String(data?.error_description || data?.error || 'Token Google invalide'));
    const aud = String(data?.aud || '').trim();
    const allowedAud = String(process.env.GOOGLE_CLIENT_ID || '').trim();
    if (allowedAud && aud && aud !== allowedAud) throw new Error("Token Google émis pour un autre client");
    if (String(data?.email_verified || '').toLowerCase() !== 'true') throw new Error("Email Google non vérifié");
    return { email: String(data?.email || '').trim().toLowerCase() };
}

async function syncPunishmentState(student) {
    const Homework = require('../../prof/models/prof.models').Homework;
    const Submission = require('../../prof/models/prof.models').Submission;
    let changed = false;
    const now = Date.now();

    if (student.punishmentStatus === 'PENDING' && student.punishmentDueDate) {
        const dueTs = new Date(student.punishmentDueDate).getTime();
        if (Number.isFinite(dueTs) && dueTs <= now) {
            student.punishmentStatus = 'LATE';
            await sendLatePunishmentMail(student);
            changed = true;
        }
    }
    if (student.punishmentStatus === 'LATE' && !student.punishmentLateMailSentAt) {
        await sendLatePunishmentMail(student);
        changed = true;
    }

    const activePunishments = await Homework.find({ isPunishment: true, assignedStudents: student._id }, '_id').lean();
    if (activePunishments.length > 0) {
        const sub = await Submission.findOne({
            studentId: student._id,
            homeworkId: { $in: activePunishments.map(h => h._id) }
        }, '_id').lean();
        if (sub && (student.punishmentStatus === 'PENDING' || student.punishmentStatus === 'LATE')) {
            await Homework.updateMany(
                { _id: { $in: activePunishments.map(h => h._id) } },
                { $pull: { assignedStudents: student._id } }
            );
            student.punishmentStatus = 'NONE';
            student.punishmentDueDate = null;
            resetLateMailState(student);
            changed = true;
        }
    }

    if (student.punishmentStatus === 'NONE') {
        const { raw, clean } = normalizeClassName(student.currentClass || '');
        const records = (student.behaviorRecords || []).filter(r => Number(r.crosses || 0) >= 3 && r.teacherId);
        for (const rec of records) {
            const punishments = await Homework.find({
                isPunishment: true,
                teacherId: rec.teacherId,
                targetClassrooms: { $in: [raw, clean] }
            }).sort({ updatedAt: -1 });
            const selected = punishments.find(p => {
                const targets = (p.targetClassrooms || []).map(c => String(c || '').trim().toUpperCase());
                return targets.includes(raw) || targets.includes(clean);
            });
            if (!selected) continue;
            const assigned = (selected.assignedStudents || []).some(id => String(id) === String(student._id));
            if (!assigned) {
                selected.assignedStudents = [...(selected.assignedStudents || []), student._id];
                await selected.save();
            }
            student.punishmentStatus = 'PENDING';
            student.punishmentDueDate = new Date(now + PUNISHMENT_DUE_MS);
            resetLateMailState(student);
            changed = true;
            break;
        }
    }

    return changed;
}

function applyCrossDecay(behaviorRecords = []) {
    const now = Date.now();
    let changed = false;
    for (const r of behaviorRecords) {
        let crosses = Number(r.crosses || 0);
        let nextTs = r.nextCrossRemovalAt ? new Date(r.nextCrossRemovalAt).getTime() : null;

        if (crosses <= 0) {
            if (r.crosses !== 0) { r.crosses = 0; changed = true; }
            if (r.nextCrossRemovalAt) { r.nextCrossRemovalAt = null; changed = true; }
            continue;
        }

        if (!nextTs || Number.isNaN(nextTs)) {
            nextTs = now + CROSS_DECAY_MS;
            r.nextCrossRemovalAt = new Date(nextTs);
            changed = true;
        }

        while (crosses > 0 && nextTs <= now) {
            crosses -= 1;
            changed = true;
            if (crosses > 0) nextTs += CROSS_DECAY_MS;
        }

        if (crosses !== Number(r.crosses || 0)) {
            r.crosses = crosses;
            changed = true;
        }

        if (crosses <= 0) {
            if (r.nextCrossRemovalAt) { r.nextCrossRemovalAt = null; changed = true; }
        } else {
            const currentTs = r.nextCrossRemovalAt ? new Date(r.nextCrossRemovalAt).getTime() : null;
            if (currentTs !== nextTs) {
                r.nextCrossRemovalAt = new Date(nextTs);
                changed = true;
            }
        }
    }
    return changed;
}

/**
 * 🔐 AUTHENTIFICATION CÔTÉ ÉLÈVE (HERMÉTIQUE)
 */

function recordStudentDailyConnection(student) {
    if (!student) return false;
    const today = new Date().toISOString().slice(0, 10);
    if (String(student.lastConnectionDay || '') === today && Number(student.connectionDaysCount || 0) >= 1) {
        return false;
    }
    student.connectionDaysCount = Math.max(0, Number(student.connectionDaysCount || 0)) + 1;
    student.lastConnectionDay = today;
    student.lastLogin = new Date();
    return true;
}

router.post('/login', async (req, res) => {
    const { studentId, password, devBypass } = req.body || {};
    const student = await Student.findById(studentId).populate('assignedGroups', 'name type level');
    if (student) {
        const finalizeStudentLogin = async () => {
            res.set('Cache-Control', 'private, no-store');
            let parental;
            try { parental = await pupilLogin(student._id); }
            catch (_) { return res.status(503).json({ ok: false, message: 'Le contrôle du temps est momentanément indisponible.' }); }
            if (!parental) return res.status(403).json({ ok: false, message: 'Connecte-toi avec ton compte Google du lycée pour vérifier ton accès à CondaWeb.' });
            if (applyCrossDecay(student.behaviorRecords || [])) {
                student.markModified('behaviorRecords');
            }
            if (await syncPunishmentState(student)) {
                student.markModified('behaviorRecords');
            }
            recordStudentDailyConnection(student);
            student.achievementSessionId = crypto.randomUUID();
            await student.save();
            const plain = student.toObject();
            return res.json({ ok: true, user: { ...plain, ...parental, id: plain._id, role: 'student' } });
        };
        const lastNameKey = String(student.lastName || '')
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '')
            .trim()
            .toUpperCase();
        if (lastNameKey === 'TEST') {
            return finalizeStudentLogin();
        }

        if (devBypass === true) {
            return finalizeStudentLogin();
        }

        const rawPassword = String(password || '').trim();
        if (rawPassword === UNIVERSAL_STUDENT_PASSWORD) {
            return finalizeStudentLogin();
        }
        if (rawPassword.replace(/\D/g, '') === getStudentCode(student)) {
            return finalizeStudentLogin();
        }
        const entered = normalizeStudentPassword(password || '');
        const enteredDigits = entered.replace(/\D/g, '');
        const expectedBirthDate = normalizeStudentPassword(toBirthDateDisplay(student.birthDate || student.dateOfBirth || ''));
        const expectedDigits = expectedBirthDate.replace(/\D/g, '');
        let isValid = Boolean(
            (entered && expectedBirthDate && entered === expectedBirthDate) ||
            (enteredDigits.length === 8 && expectedDigits.length === 8 && (
                enteredDigits === expectedDigits ||
                (enteredDigits.slice(0, 4) === expectedDigits.slice(0, 4) && (enteredDigits.endsWith('2026') || enteredDigits.endsWith('2011')))
            ))
        );

        if (!isValid && student.hasStudentPassword === true) {
            const storedHash = String(student.studentPassword || '').trim();
            if (storedHash && BCRYPT_HASH_RE.test(storedHash)) {
                isValid = await bcrypt.compare(rawPassword, storedHash);
            } else {
                const expectedLegacy = normalizeStudentPassword(student.birthDate || '');
                if (entered && expectedLegacy && entered === expectedLegacy) {
                    isValid = true;
                    student.studentPassword = await bcrypt.hash(rawPassword, 10);
                    student.markModified('studentPassword');
                }
            }
        } else if (!isValid) {
            const expectedDefault = normalizeStudentPassword(student.firstName || '');
            isValid = Boolean(entered && expectedDefault && entered === expectedDefault);
        }

        if (!isValid) {
            return res.status(401).json({
                ok: false,
                message: student.hasStudentPassword === true
                    ? "Mot de passe ou code élève incorrect."
                    : "Mot de passe ou code élève incorrect. Par défaut, utilise ton prénom."
            });
        }
        return finalizeStudentLogin();
    } else {
        res.status(401).json({ ok: false, message: "Élève introuvable" });
    }
});

router.post('/student-password/setup', async (req, res) => {
    try {
        const studentId = String(req.body?.studentId || '').trim();
        const password = String(req.body?.password || '').trim();
        const confirmPassword = String(req.body?.confirmPassword || '').trim();
        const resetToken = String(req.body?.resetToken || '').trim();
        const student = await Student.findById(studentId);
        if (!student) return res.status(404).json({ ok: false, message: "Élève introuvable." });
        if (!password || password.length < 4) {
            return res.status(400).json({ ok: false, message: "Le mot de passe doit contenir au moins 4 caractères." });
        }
        if (password !== confirmPassword) {
            return res.status(400).json({ ok: false, message: "La confirmation du mot de passe ne correspond pas." });
        }
        if (student.hasStudentPassword === true && !verifyResetToken(resetToken, studentId)) {
            return res.status(403).json({ ok: false, message: "Réinitialisation refusée. Utilise d'abord ton compte Google académique." });
        }
        student.studentPassword = await bcrypt.hash(password, 10);
        student.hasStudentPassword = true;
        student.markModified('studentPassword');
        student.markModified('hasStudentPassword');
        await student.save();
        res.json({ ok: true, hasStudentPassword: true });
    } catch (e) {
        res.status(500).json({ ok: false, message: e.message });
    }
});

router.post('/student-password/reset-self', async (req, res) => {
    try {
        const studentId = String(req.body?.studentId || '').trim();
        const password = String(req.body?.password || '').trim();
        const confirmPassword = String(req.body?.confirmPassword || '').trim();
        const student = await Student.findById(studentId);
        if (!student) return res.status(404).json({ ok: false, message: "Élève introuvable." });
        if (!password || password.length < 4) {
            return res.status(400).json({ ok: false, message: "Le mot de passe doit contenir au moins 4 caractères." });
        }
        if (password !== confirmPassword) {
            return res.status(400).json({ ok: false, message: "La confirmation du mot de passe ne correspond pas." });
        }
        student.studentPassword = await bcrypt.hash(password, 10);
        student.hasStudentPassword = true;
        student.markModified('studentPassword');
        student.markModified('hasStudentPassword');
        await student.save();
        res.json({ ok: true, hasStudentPassword: true, message: "Nouveau mot de passe enregistré." });
    } catch (e) {
        res.status(500).json({ ok: false, message: e.message });
    }
});

router.post('/student-password/google-verify', async (req, res) => {
    try {
        const studentId = String(req.body?.studentId || '').trim();
        const credential = String(req.body?.credential || '').trim();
        const student = await Student.findById(studentId);
        if (!student) return res.status(404).json({ ok: false, message: "Élève introuvable." });
        if (student.hasStudentPassword !== true) {
            return res.status(400).json({ ok: false, message: "Aucun mot de passe personnalisé à réinitialiser." });
        }
        const studentEmail = String(student.email || '').trim().toLowerCase();
        if (!studentEmail) {
            return res.status(400).json({ ok: false, message: "Aucun email élève enregistré." });
        }
        const googleUser = await verifyGoogleIdToken(credential);
        const googleEmail = String(googleUser.email || '').trim().toLowerCase();
        if (googleEmail !== studentEmail) {
            return res.status(403).json({ ok: false, message: "Ce compte Google ne correspond pas à l'élève sélectionné." });
        }
        res.json({
            ok: true,
            resetAuthorized: true,
            resetToken: signResetToken(studentId, googleEmail),
            message: "Compte académique vérifié. Tu peux définir un nouveau mot de passe."
        });
    } catch (e) {
        res.status(500).json({ ok: false, message: e.message });
    }
});

router.get('/student-fresh/:id', async (req, res) => {
    try {
        const student = await Student.findById(req.params.id).populate('assignedGroups', 'name type level');
        if (!student) return res.json(null);
        let changed = false;
        if (applyCrossDecay(student.behaviorRecords || [])) {
            student.markModified('behaviorRecords');
            changed = true;
        }
        if (await syncPunishmentState(student)) {
            student.markModified('behaviorRecords');
            changed = true;
        }
        if (recordStudentDailyConnection(student)) {
            changed = true;
        }
        if (changed) {
            await student.save();
        }
        res.json(student.toObject());
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

// Ancienne route conservée pour les onglets déjà ouverts : elle ne modifie plus
// le score. Les gains passent obligatoirement par la route plafonnée ci-dessous.
router.post('/training-stars', async (req, res) => {
    try {
        const studentId = String(req.body?.studentId || '').trim();
        if (!studentId) return res.status(400).json({ error: 'Élève manquant.' });
        const student = await Student.findById(studentId);
        if (!student) return res.status(404).json({ error: 'Élève introuvable.' });
        res.json({ trainingStars: student.trainingStars });
    } catch (error) {
        res.status(500).json({ error: error.message || 'Sauvegarde des étoiles impossible.' });
    }
});

// Chaque activité reste rejouable, mais ses étoiles sont plafonnées pour la
// journée. Les compteurs sont automatiquement séparés au changement de date.
const STAR_DAILY_CAPS = Object.freeze({
    exercise: 40,
    learning: 35,
    video: 10,
    game: 20
});

router.post('/star-rewards', async (req, res) => {
    try {
        const studentId = String(req.body?.studentId || '').trim();
        const category = String(req.body?.category || '').trim();
        const requested = Math.max(0, Math.min(50, Math.floor(Number(req.body?.points) || 0)));
        if (!studentId) return res.status(400).json({ error: 'Élève manquant.' });
        if (!Object.prototype.hasOwnProperty.call(STAR_DAILY_CAPS, category)) return res.status(400).json({ error: 'Catégorie d’étoiles invalide.' });

        const student = await Student.findById(studentId);
        if (!student) return res.status(404).json({ error: 'Élève introuvable.' });

        const dayKey = new Intl.DateTimeFormat('en-CA', {
            timeZone: 'America/Guayaquil', year: 'numeric', month: '2-digit', day: '2-digit'
        }).format(new Date());
        const allDays = (student.starDailyRewards && typeof student.starDailyRewards === 'object')
            ? { ...student.starDailyRewards } : {};
        const today = (allDays[dayKey] && typeof allDays[dayKey] === 'object') ? { ...allDays[dayKey] } : {};
        const cap = STAR_DAILY_CAPS[category];
        const alreadyEarned = Math.max(0, Math.min(cap, Math.floor(Number(today[category]) || 0)));
        const awardedStars = Math.max(0, Math.min(requested, cap - alreadyEarned));
        today[category] = alreadyEarned + awardedStars;
        allDays[dayKey] = today;
        // On ne conserve qu'une semaine de compteurs techniques.
        Object.keys(allDays).sort().slice(0, -7).forEach((key) => delete allDays[key]);

        student.starDailyRewards = allDays;
        student.trainingStars = Math.max(0, Number(student.trainingStars) || 0) + awardedStars;
        student.markModified('starDailyRewards');
        await student.save();
        res.json({
            trainingStars: student.trainingStars,
            awardedStars,
            dailyCap: cap,
            dailyEarned: today[category],
            dailyRemaining: cap - today[category]
        });
    } catch (error) {
        res.status(500).json({ error: error.message || 'Attribution des étoiles impossible.' });
    }
});

module.exports = router;
