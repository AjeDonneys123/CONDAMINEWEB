const express = require('express');
const mongoose = require('mongoose');
const { LearningModule } = require('../../prof/models/prof.models');

const router = express.Router();

const SUNO_UUID_RE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

const normalizeClassKey = (value = '') => String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');

const academicLevel = (value = '') => {
    const match = normalizeClassKey(value).match(/^(6|5|4|3|2|1)/);
    return match ? match[1] : '';
};

const extractPresentationId = (raw = '') => {
    const value = String(raw || '').trim();
    if (!value) return '';
    const direct = value.match(/\/presentation\/d\/([a-zA-Z0-9_-]+)/);
    if (direct?.[1] && direct[1] !== 'e') return direct[1];
    if (/^[a-zA-Z0-9_-]{20,}$/.test(value)) return value;
    return '';
};

const normalizeSlidesEmbedUrl = (course = {}) => {
    const rawEmbed = String(course?.embedUrl || '').trim();
    const rawSlides = String(course?.slidesUrl || '').trim();
    // Préserver les liens publiés sur le web (/presentation/d/e/2PACX-.../pubembed)
    const pubSource = rawEmbed || rawSlides;
    const pubMatch = pubSource.match(/https?:\/\/docs\.google\.com\/presentation\/d\/e\/([a-zA-Z0-9_-]+)/i);
    if (pubMatch?.[1]) {
        return `https://docs.google.com/presentation/d/e/${encodeURIComponent(pubMatch[1])}/pubembed?start=false&loop=false&delayms=60000`;
    }
    const presentationId = extractPresentationId(course?.presentationId)
        || extractPresentationId(rawSlides)
        || extractPresentationId(rawEmbed);
    if (!presentationId) return '';
    return `https://docs.google.com/presentation/d/${encodeURIComponent(presentationId)}/embed?start=false&loop=false&delayms=60000`;
};

const parseSunoMeta = (rawUrl = '') => {
    const raw = String(rawUrl || '').trim();
    if (!raw) return null;
    const iframeSrc = raw.match(/<iframe[^>]+src=["']([^"']+)["']/i);
    const candidate = String(iframeSrc?.[1] || raw).trim();
    if (!/suno\.(?:com|ai)/i.test(candidate) || /\.(mp3|wav|ogg|m4a|mp4|webm)(?:[?#].*)?$/i.test(candidate)) {
        return null;
    }
    const match = candidate.match(/(?:\/(?:song|embed|track))\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i)
        || candidate.match(SUNO_UUID_RE);
    if (!match) return null;
    const songId = (match[1] || match[0]).toLowerCase();
    return {
        songId,
        embedUrl: `https://suno.com/embed/${songId}`,
        songUrl: `https://suno.com/song/${songId}`
    };
};

const isAudioMediaItem = (media = {}) => {
    if (String(media?.mediaRole || '').toLowerCase() === 'reading') return false;
    const type = String(media?.type || media?.mimeType || media?.sourceType || '').toLowerCase();
    const url = String(media?.url || '').trim();
    if (!url) return false;
    if (type === 'suno/embed' || type === 'suno' || parseSunoMeta(url)) return true;
    return type.startsWith('audio/') || type === 'audio' || /\.(mp3|m4a|aac|wav|ogg|oga|flac)(?:[?#].*)?$/i.test(url);
};

const parseSlideNumbersFocus = (value = '') => {
    const nums = new Set();
    String(value || '').split(/[,;\s]+/).forEach((part) => {
        const range = part.match(/^(\d+)\s*[-–—]\s*(\d+)$/);
        if (range) {
            const start = Math.max(1, Number(range[1]));
            const end = Math.max(start, Number(range[2]));
            for (let n = start; n <= Math.min(end, start + 250); n += 1) nums.add(n);
            return;
        }
        const n = Number(part);
        if (Number.isInteger(n) && n > 0 && n <= 500) nums.add(n);
    });
    return [...nums].sort((a, b) => a - b);
};

const normalizeTitleTokens = (str = '') => String(str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .split(/\s+/)
    .filter((token) => token.length >= 3 && !['cours', 'chapitre', 'sequence', 'partie', 'fiche', 'lecon', 'superfiche', 'les', 'des', 'une', 'pour', 'avec', 'dans'].includes(token));

const extractSuperficheSnippets = (mod = {}) => {
    const snippets = [];
    const seen = new Set();
    const push = (text) => {
        const clean = String(text || '')
            .replace(/\[\[([^|\]]+)\|[^\]]+\]\]/g, '$1')
            .replace(/["“”«»]/g, '')
            .replace(/\s+/g, ' ')
            .trim();
        if (clean.length < 6) return;
        const key = clean.toLowerCase();
        if (seen.has(key)) return;
        seen.add(key);
        snippets.push(clean.slice(0, 120));
    };
    const steps = Array.isArray(mod?.steps) ? mod.steps : [];
    steps.forEach((step) => {
        if (step?.type !== 'sheet' || step?.informationalOnly) return;
        const text = String(step?.sheetText || '').replace(/\r/g, '');
        text.split('\n').forEach((line) => {
            const trimmed = line.trim();
            if (!trimmed) return;
            if (/^(?:(?:partie\s+)?(?:VIII|VII|VI|IV|III|II|IX|X|V|I)\s*[.):\-–—]|le[çc]on\s*\d+)/i.test(trimmed)) {
                push(trimmed);
            }
        });
    });
    return snippets.slice(0, 16);
};

const extractSongsFromModule = (mod = {}) => {
    const rawMedia = [];
    const steps = Array.isArray(mod?.steps) ? mod.steps : [];
    steps.forEach((step, idx) => {
        if (step?.type === 'video' && step?.lessonSongMedia?.url) {
            rawMedia.push({ ...step.lessonSongMedia, id: step.lessonSongMedia.id || `${mod._id}_${idx}_lesson_song` });
        }
        if (Array.isArray(step?.sheetMediaItems) && step.sheetMediaItems.length > 0) {
            step.sheetMediaItems.forEach((item, mIdx) => {
                rawMedia.push({ ...item, id: item?.id || `${mod._id}_${idx}_${mIdx}` });
            });
        }
        if (String(step?.sheetMediaUrl || '').trim()) {
            rawMedia.push({
                id: `${mod._id}_${idx}_legacy`,
                url: step.sheetMediaUrl,
                name: step.sheetMediaName,
                type: step.sheetMediaType,
                startSec: step.sheetMediaStartSec,
                endSec: step.sheetMediaEndSec
            });
        }
    });
    const out = [];
    rawMedia.forEach((media, idx) => {
        if (!isAudioMediaItem(media)) return;
        const suno = parseSunoMeta(media.url);
        out.push({
            id: String(media.id || `song_${mod._id}_${idx}`),
            name: String(media.name || (suno ? 'Chanson Suno' : 'Chanson de la leçon')).trim(),
            url: suno ? suno.embedUrl : String(media.url || '').trim(),
            embedUrl: suno ? suno.embedUrl : '',
            songUrl: suno ? suno.songUrl : '',
            type: suno ? 'suno/embed' : String(media.type || 'audio/mpeg'),
            isSuno: Boolean(suno),
            startSec: Math.max(0, Number(media.startSec || 0)),
            endSec: Math.max(0, Number(media.endSec || 0)),
            moduleTitle: String(mod?.title || '').trim()
        });
    });
    return out;
};

const extractSongsFromCourseScenes = (course = {}) => {
    const raw = [];
    if (Array.isArray(course?.presentationVideoSequences)) {
        raw.push(...course.presentationVideoSequences);
    }
    if (Array.isArray(course?.presentationVideoScenes)) {
        course.presentationVideoScenes.forEach((scene) => {
            if (Array.isArray(scene?.sequences)) raw.push(...scene.sequences);
        });
    }
    const out = [];
    raw.forEach((seq, idx) => {
        if (!isAudioMediaItem(seq)) return;
        const suno = parseSunoMeta(seq.url);
        out.push({
            id: String(seq.id || `course_song_${course._id}_${idx}`),
            name: String(seq.name || (suno ? 'Chanson Suno' : 'Chanson du cours')).trim(),
            url: suno ? suno.embedUrl : String(seq.url || '').trim(),
            embedUrl: suno ? suno.embedUrl : '',
            songUrl: suno ? suno.songUrl : '',
            type: suno ? 'suno/embed' : String(seq.mimeType || 'audio/mpeg'),
            isSuno: Boolean(suno),
            startSec: Math.max(0, Number(seq.startSec || 0)),
            endSec: Math.max(0, Number(seq.endSec || 0)),
            moduleTitle: String(course?.title || '').trim()
        });
    });
    return out;
};

const dedupeSongs = (songs = []) => {
    const seen = new Set();
    return songs.filter((song) => {
        const key = String(song?.embedUrl || song?.url || '').trim().toLowerCase();
        if (!key || seen.has(key)) return false;
        seen.add(key);
        return true;
    });
};

router.get('/list/:studentId', async (req, res) => {
    try {
        const Student = mongoose.model('Student');
        const Classroom = mongoose.model('Classroom');
        const Course = mongoose.model('Course');

        const isVisitor = req.query?.visitor === '1';
        const visitorLevel = academicLevel(req.query?.level);
        const student = isVisitor
            ? { currentClass: req.query?.level || '', assignedGroups: [] }
            : await Student.findById(req.params.studentId, 'currentClass classId assignedGroups').lean();
        if (!student) return res.status(404).json({ error: 'Élève introuvable' });

        const classIds = new Set();
        const classKeys = new Set();
        const addClassId = (value) => {
            const id = String(value || '').trim();
            if (id) classIds.add(id);
        };
        const addClassKey = (value) => {
            const key = normalizeClassKey(value);
            if (key) classKeys.add(key);
        };

        addClassKey(student.currentClass);
        addClassId(student.classId);
        const studentLevel = academicLevel(student.currentClass);

        const lookupIds = [];
        if (student.classId && mongoose.Types.ObjectId.isValid(String(student.classId))) {
            lookupIds.push(student.classId);
        }
        (Array.isArray(student.assignedGroups) ? student.assignedGroups : []).forEach((group) => {
            const id = String(group?._id || group || '').trim();
            if (id) addClassId(id);
            if (mongoose.Types.ObjectId.isValid(id)) lookupIds.push(id);
            else addClassKey(id);
        });

        if (lookupIds.length > 0) {
            const classrooms = await Classroom.find({ _id: { $in: lookupIds } }, 'name').lean();
            classrooms.forEach((cls) => addClassKey(cls?.name));
        }

        const allClasses = await Classroom.find({}, '_id name').lean();
        const classNameById = new Map(allClasses.map((cls) => [String(cls._id), String(cls.name || '')]));
        if (classKeys.size > 0) {
            allClasses.forEach((cls) => {
                if (classKeys.has(normalizeClassKey(cls?.name))) addClassId(cls?._id);
            });
        }

        const [courses, learningModules] = await Promise.all([
            Course.find({ isEnabled: { $ne: false } })
                .select('title description slidesUrl presentationId embedUrl targetClassroomId targetClassroomName targetScope targetLevel sourceCourseId publishedUntilSlide presentationVideoSequences presentationVideoScenes updatedAt date createdAt')
                .sort({ date: -1, createdAt: -1 })
                .lean(),
            LearningModule.find({})
                .select('_id title generalSheetCourseId generalSheetCourseTitle presentationUrl presentationSourceUrl presentationSlidesFocus targetClassrooms steps.id steps.type steps.informationalOnly steps.sheetText steps.sheetMediaUrl steps.sheetMediaName steps.sheetMediaType steps.sheetMediaStartSec steps.sheetMediaEndSec steps.sheetMediaItems steps.lessonSongMedia')
                .lean()
                .catch(() => [])
        ]);

        const moduleIndex = (Array.isArray(learningModules) ? learningModules : []).map((mod) => ({
            mod,
            courseId: String(mod?.generalSheetCourseId || '').trim(),
            presId: extractPresentationId(mod?.presentationUrl) || extractPresentationId(mod?.presentationSourceUrl),
            tokens: new Set(normalizeTitleTokens(`${mod?.title || ''} ${mod?.generalSheetCourseTitle || ''}`)),
            songs: extractSongsFromModule(mod),
            traceEcriteSlides: parseSlideNumbersFocus(mod?.presentationSlidesFocus),
            snippets: extractSuperficheSnippets(mod)
        }));

        const visible = courses
            .filter((course) => {
                const targetId = String(course?.targetClassroomId || '').trim();
                const targetName = course?.targetClassroomName || classNameById.get(targetId) || '';
                const targetScope = String(course?.targetScope || 'LEVEL').toUpperCase();
                if (isVisitor) return targetScope === 'LEVEL' && Boolean(visitorLevel) && academicLevel(course?.targetLevel || targetName) === visitorLevel;
                const exactClassMatch = classIds.has(targetId) || classKeys.has(normalizeClassKey(targetName));
                const sameAcademicLevel = targetScope === 'LEVEL' && Boolean(studentLevel) && academicLevel(course?.targetLevel || targetName) === studentLevel;
                return exactClassMatch || sameAcademicLevel;
            })
            .map((course) => {
                const presentationId = extractPresentationId(course.presentationId)
                    || extractPresentationId(course.slidesUrl)
                    || extractPresentationId(course.embedUrl);
                const embedUrl = normalizeSlidesEmbedUrl(course);
                const courseId = String(course._id);
                const sourceCourseId = String(course.sourceCourseId || '').trim();
                const courseTokens = normalizeTitleTokens(course.title);

                // Relier les superfiches correspondantes pour récupérer chansons Suno et slides TE
                const matchedModules = moduleIndex.filter((entry) => {
                    if (entry.courseId && (entry.courseId === courseId || (sourceCourseId && entry.courseId === sourceCourseId))) {
                        return true;
                    }
                    if (presentationId && entry.presId && entry.presId === presentationId) {
                        return true;
                    }
                    if (courseTokens.length >= 2 && entry.tokens.size >= 2) {
                        const overlap = courseTokens.filter((t) => entry.tokens.has(t)).length;
                        if (overlap >= 2) return true;
                    }
                    return false;
                });

                const songs = dedupeSongs([
                    ...matchedModules.flatMap((entry) => entry.songs),
                    ...extractSongsFromCourseScenes(course)
                ]);
                const traceEcriteSlides = [...new Set(
                    matchedModules.flatMap((entry) => entry.traceEcriteSlides)
                )].sort((a, b) => a - b);
                const superficheSnippets = [...new Set(
                    matchedModules.flatMap((entry) => entry.snippets)
                )].slice(0, 16);

                return {
                    _id: courseId,
                    title: course.title || 'Cours',
                    description: course.description || '',
                    presentationId,
                    slidesUrl: '',
                    embedUrl,
                    publishedUntilSlide: Math.max(0, Math.floor(Number(course.publishedUntilSlide || 0))),
                    updatedAt: course.updatedAt || course.date || course.createdAt || null,
                    songs,
                    traceEcriteSlides,
                    superficheSnippets
                };
            })
            .filter((course) => Boolean(course.embedUrl))
            .sort((a, b) => String(a.title || '').localeCompare(String(b.title || ''), 'fr', { numeric: true, sensitivity: 'base' }));

        res.json(visible);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

module.exports = router;
