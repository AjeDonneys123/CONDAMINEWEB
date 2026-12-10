export const buildStableTierKey = (sectionId = '', tierIndex = 0) => {
    const sec = String(sectionId || '').trim();
    const idx = Number(tierIndex || 0);
    if (!sec || !Number.isInteger(idx) || idx < 1) return '';
    if (sec.startsWith('chapter-review-sec:') || sec.startsWith('part-review-sec:')) return '';
    return `sec:${sec}:t${idx}`;
};

export const getLocalDayKey = (date = new Date()) => {
    const y = date.getFullYear();
    const m = String(date.getMonth() + 1).padStart(2, '0');
    const d = String(date.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
};

export const mergeMasteryObjects = (serverMp, localMp) => {
    const s = serverMp && typeof serverMp === 'object' ? serverMp : {};
    const l = localMp && typeof localMp === 'object' ? localMp : {};

    const mergedLevels = {};
    const applyLevels = (src) => {
        if (!src || typeof src !== 'object') return;
        Object.entries(src).forEach(([k, v]) => {
            if (!k || !v || typeof v !== 'object') return;
            const target = mergedLevels[k] ? { ...mergedLevels[k] } : {};
            Object.entries(v).forEach(([lvl, val]) => {
                if (val === true) target[lvl] = true;
                else if (target[lvl] === undefined && val !== undefined) target[lvl] = val;
            });
            mergedLevels[k] = target;
        });
    };
    applyLevels(s.tierLevels);
    applyLevels(l.tierLevels);

    const mergedDates = {};
    const applyDates = (src) => {
        if (!src || typeof src !== 'object') return;
        Object.entries(src).forEach(([k, v]) => {
            if (!k || !v || typeof v !== 'object') return;
            const base = mergedDates[k] ? { ...mergedDates[k] } : {};
            Object.entries(v).forEach(([lvl, day]) => {
                const clean = String(day || '').trim();
                if (!clean) return;
                if (!base[lvl] || clean < String(base[lvl])) base[lvl] = clean;
            });
            mergedDates[k] = base;
        });
    };
    applyDates(s.tierLevelDates);
    applyDates(l.tierLevelDates);

    const mergedPartReviews = {};
    const applyPartReviews = (src) => {
        if (!src || typeof src !== 'object') return;
        Object.entries(src).forEach(([k, v]) => {
            if (!k || !v || typeof v !== 'object') return;
            const target = mergedPartReviews[k] ? { ...mergedPartReviews[k] } : {};
            Object.entries(v).forEach(([lvl, val]) => {
                if (val === true) target[lvl] = true;
            });
            mergedPartReviews[k] = target;
        });
    };
    applyPartReviews(s.partReviews);
    applyPartReviews(l.partReviews);

    const mergedPartReviewDates = {};
    const applyPartReviewDates = (src) => {
        if (!src || typeof src !== 'object') return;
        Object.entries(src).forEach(([k, v]) => {
            if (!k || !v || typeof v !== 'object') return;
            const base = mergedPartReviewDates[k] ? { ...mergedPartReviewDates[k] } : {};
            Object.entries(v).forEach(([lvl, day]) => {
                const clean = String(day || '').trim();
                if (!clean) return;
                if (!base[lvl] || clean < String(base[lvl])) base[lvl] = clean;
            });
            mergedPartReviewDates[k] = base;
        });
    };
    applyPartReviewDates(s.partReviewDates);
    applyPartReviewDates(l.partReviewDates);

    const mergeBoolMapTrueWins = (a, b) => {
        const out = { ...(a && typeof a === 'object' ? a : {}) };
        if (b && typeof b === 'object') {
            Object.entries(b).forEach(([k, v]) => {
                if (v === true || out[k] !== true) out[k] = v;
            });
        }
        return out;
    };

    const sScore = Number(s.difficultyScore);
    const lScore = Number(l.difficultyScore);
    const mergedScore = Number.isFinite(sScore) || Number.isFinite(lScore)
        ? Math.max(Number.isFinite(sScore) ? sScore : 0, Number.isFinite(lScore) ? lScore : 0)
        : undefined;

    return {
        learned: {},
        validated: {},
        errors: {},
        halfGames: {},
        finalPassed: {},
        attempts: 0,
        ...s,
        ...l,
        learned: { ...(s.learned || {}), ...(l.learned || {}) },
        validated: mergeBoolMapTrueWins(s.validated, l.validated),
        halfGames: mergeBoolMapTrueWins(s.halfGames, l.halfGames),
        finalPassed: mergeBoolMapTrueWins(s.finalPassed, l.finalPassed),
        errors: { ...(s.errors || {}), ...(l.errors || {}) },
        wordsToLearn: { ...(s.wordsToLearn || {}), ...(l.wordsToLearn || {}) },
        studentSunoSongs: { ...(s.studentSunoSongs || {}), ...(l.studentSunoSongs || {}) },
        attempts: Math.max(Number(s.attempts || 0), Number(l.attempts || 0)),
        ...(mergedScore !== undefined ? { difficultyScore: mergedScore } : {}),
        tierLevels: mergedLevels,
        tierLevelDates: mergedDates,
        ...(Object.keys(mergedPartReviews).length > 0 ? { partReviews: mergedPartReviews } : {}),
        ...(Object.keys(mergedPartReviewDates).length > 0 ? { partReviewDates: mergedPartReviewDates } : {})
    };
};

export const hasUnsyncedMasteryDiff = (serverMp, localMp) => {
    if (!localMp || typeof localMp !== 'object') return false;
    const s = serverMp && typeof serverMp === 'object' ? serverMp : {};
    const sLevels = s.tierLevels && typeof s.tierLevels === 'object' ? s.tierLevels : {};
    const lLevels = localMp.tierLevels && typeof localMp.tierLevels === 'object' ? localMp.tierLevels : {};
    for (const [k, v] of Object.entries(lLevels)) {
        if (!v || typeof v !== 'object') continue;
        for (const [lvl, val] of Object.entries(v)) {
            if (val === true && sLevels[k]?.[lvl] !== true) return true;
        }
    }
    const sParts = s.partReviews && typeof s.partReviews === 'object' ? s.partReviews : {};
    const lParts = localMp.partReviews && typeof localMp.partReviews === 'object' ? localMp.partReviews : {};
    for (const [k, v] of Object.entries(lParts)) {
        if (!v || typeof v !== 'object') continue;
        for (const [lvl, val] of Object.entries(v)) {
            if (val === true && sParts[k]?.[lvl] !== true) return true;
        }
    }
    return false;
};

export const isTierBlockValidated = (tierLevels = {}, entry, modeKey = 'easy') => {
    if (!tierLevels || typeof tierLevels !== 'object' || !entry) return false;
    if (typeof entry === 'string') return tierLevels[entry]?.[modeKey] === true;
    const idKey = String(entry.id || '').trim();
    const altKey = String(entry.altKey || '').trim();
    return Boolean(
        (idKey && tierLevels[idKey]?.[modeKey] === true)
        || (altKey && tierLevels[altKey]?.[modeKey] === true)
    );
};

export const getTierBlockDay = (tierLevelDates = {}, entry, modeKey = 'easy') => {
    if (!tierLevelDates || typeof tierLevelDates !== 'object' || !entry) return '';
    if (typeof entry === 'string') return String(tierLevelDates[entry]?.[modeKey] || '').trim();
    const idKey = String(entry.id || '').trim();
    const altKey = String(entry.altKey || '').trim();
    const d1 = idKey ? String(tierLevelDates[idKey]?.[modeKey] || '').trim() : '';
    const d2 = altKey ? String(tierLevelDates[altKey]?.[modeKey] || '').trim() : '';
    if (d1 && d2) return d1 < d2 ? d1 : d2;
    return d1 || d2;
};

export const PART_REVIEW_QUESTION_COUNT = 6;

export const shuffleArray = (items = []) => {
    const arr = Array.isArray(items) ? [...items] : [];
    for (let i = arr.length - 1; i > 0; i -= 1) {
        const j = Math.floor(Math.random() * (i + 1));
        [arr[i], arr[j]] = [arr[j], arr[i]];
    }
    return arr;
};

/**
 * Pioche jusqu'à `maxCount` éléments de façon équilibrée sur tous les blocs
 * (au moins 1 par bloc quand c'est possible), puis mélange l'ordre final.
 */
export const sampleBalancedRandom = (buckets = [], maxCount = PART_REVIEW_QUESTION_COUNT) => {
    const cleanBuckets = (Array.isArray(buckets) ? buckets : [])
        .map((bucket) => shuffleArray(Array.isArray(bucket) ? bucket : []))
        .filter((bucket) => bucket.length > 0);
    if (cleanBuckets.length === 0) return [];
    const target = Math.max(1, Number(maxCount) || PART_REVIEW_QUESTION_COUNT);
    const orderedBuckets = shuffleArray(cleanBuckets);
    const picked = [];
    let round = 0;
    while (picked.length < target) {
        let addedInRound = false;
        for (let b = 0; b < orderedBuckets.length && picked.length < target; b += 1) {
            if (round < orderedBuckets[b].length) {
                picked.push(orderedBuckets[b][round]);
                addedInRound = true;
            }
        }
        if (!addedInRound) break;
        round += 1;
    }
    return shuffleArray(picked);
};

export const isPartReviewPassed = (masteryPath = {}, sectionId = '', modeKey = 'easy') => {
    const sec = String(sectionId || '').trim();
    if (!sec || !masteryPath || typeof masteryPath !== 'object') return false;
    return Boolean(
        masteryPath.partReviews?.[sec]?.[modeKey] === true
        || masteryPath.tierLevels?.[`part-review:${sec}`]?.[modeKey] === true
    );
};

export const getPartReviewDay = (masteryPath = {}, sectionId = '', modeKey = 'easy') => {
    const sec = String(sectionId || '').trim();
    if (!sec || !masteryPath || typeof masteryPath !== 'object') return '';
    const d1 = String(masteryPath.partReviewDates?.[sec]?.[modeKey] || '').trim();
    const d2 = String(masteryPath.tierLevelDates?.[`part-review:${sec}`]?.[modeKey] || '').trim();
    if (d1 && d2) return d1 < d2 ? d1 : d2;
    return d1 || d2;
};

export const buildPartReviewLesson = (lesson, requestedDifficulty = 'easy', options = {}) => {
    if (!lesson) return null;
    const maxQuestions = Math.max(1, Number(options?.maxQuestions || PART_REVIEW_QUESTION_COUNT));
    const partSectionId = String(lesson._lessonSectionId || lesson._virtualLessonId || lesson._id || 'part').trim();
    const displayTitle = String(lesson._displayTitle || lesson.title || 'Leçon').trim();
    const reviewSectionId = `part-review-sec:${partSectionId}`;
    const reviewTierKey = `part-review:${partSectionId}`;
    const attemptNonce = `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;

    const rawSteps = Array.isArray(lesson.steps) ? lesson.steps : [];
    const scopedSteps = lesson._lessonSectionId
        ? rawSteps.filter((step) => !step?.sectionId || String(step.sectionId) === String(lesson._lessonSectionId))
        : rawSteps;
    const orderedSteps = [...scopedSteps].sort((a, b) => {
        const at = Number(a?.tierIndex || 0);
        const bt = Number(b?.tierIndex || 0);
        if (at !== bt && at > 0 && bt > 0) return at - bt;
        const ao = Number(a?.order);
        const bo = Number(b?.order);
        if (Number.isFinite(ao) && Number.isFinite(bo)) return ao - bo;
        return 0;
    });

    const sheetTexts = [];
    const sheetHtmls = [];
    const easyBucketsMap = new Map();
    const mediumBucketsMap = new Map();
    const seenEasyKeys = new Set();
    const seenMediumKeys = new Set();
    const fillPairs = [];
    const seenPairKeys = new Set();

    const pushToBucket = (map, bucketKey, item) => {
        if (!map.has(bucketKey)) map.set(bucketKey, []);
        map.get(bucketKey).push(item);
    };

    orderedSteps.forEach((step, sIdx) => {
        const blockBucketKey = String(step?.autoLinkedSheetId || step?.tierIndex || `step_${sIdx}`);
        if (step?.type === 'sheet' && step?.isGeneralSheetMaster !== true && step?.informationalOnly !== true) {
            const txt = String(step?.sheetText || '').trim();
            const html = String(step?.sheetTextHtml || '').trim();
            if (txt) sheetTexts.push(txt);
            if (html) sheetHtmls.push(html);
        }
        if (step?.type === 'quiz') {
            (Array.isArray(step?.quizQuestions) ? step.quizQuestions : []).forEach((q, qIdx) => {
                const qText = String(q?.question || '').trim();
                const key = qText.toLowerCase().replace(/\s+/g, ' ');
                if (!qText || seenEasyKeys.has(key)) return;
                seenEasyKeys.add(key);
                pushToBucket(easyBucketsMap, blockBucketKey, { ...q, id: `part_q_${sIdx}_${qIdx}` });
            });
        }
        if (step?.type === 'question') {
            (Array.isArray(step?.easyQuizQuestions) ? step.easyQuizQuestions : []).forEach((q, qIdx) => {
                const qText = String(q?.question || '').trim();
                const key = qText.toLowerCase().replace(/\s+/g, ' ');
                if (!qText || seenEasyKeys.has(key)) return;
                seenEasyKeys.add(key);
                pushToBucket(easyBucketsMap, blockBucketKey, { ...q, id: `part_eq_${sIdx}_${qIdx}` });
            });
            (Array.isArray(step?.mediumQuizQuestions) ? step.mediumQuizQuestions : []).forEach((q, qIdx) => {
                const qText = String(q?.question || '').trim();
                const key = qText.toLowerCase().replace(/\s+/g, ' ');
                if (!qText || seenMediumKeys.has(key)) return;
                seenMediumKeys.add(key);
                pushToBucket(mediumBucketsMap, blockBucketKey, { ...q, id: `part_mq_${sIdx}_${qIdx}` });
            });
            (Array.isArray(step?.questionAnswerPairs) ? step.questionAnswerPairs : []).forEach((pair, pIdx) => {
                const pText = String(pair?.question || '').trim();
                const key = pText.toLowerCase().replace(/\s+/g, ' ');
                if (!pText || seenPairKeys.has(key)) return;
                seenPairKeys.add(key);
                fillPairs.push({ ...pair, id: `part_pair_${sIdx}_${pIdx}`, _blockBucketKey: blockBucketKey });
            });
        }
    });

    const easyQuestions = sampleBalancedRandom([...easyBucketsMap.values()], maxQuestions);
    const mediumQuestions = sampleBalancedRandom([...mediumBucketsMap.values()], maxQuestions);

    if (easyQuestions.length === 0 && mediumQuestions.length === 0 && fillPairs.length === 0) return null;

    const reviewSheetStep = {
        id: reviewTierKey,
        type: 'sheet',
        title: `Fiche complète · ${displayTitle}`,
        sectionId: reviewSectionId,
        sheetText: sheetTexts.join('\n\n'),
        sheetTextHtml: sheetHtmls.join('<hr style="margin:14px 0;border:0;border-top:1px solid #e2e8f0;" />'),
        tierIndex: 1,
        tierTotal: 1,
        order: 0
    };
    const reviewQuestionStep = {
        id: `part-review-q:${partSectionId}:${attemptNonce}`,
        type: 'question',
        title: `Toute la leçon · ${displayTitle}`,
        sectionId: reviewSectionId,
        autoLinkedSheetId: reviewTierKey,
        learningDifficulty: requestedDifficulty || (easyQuestions.length > 0 ? 'easy' : 'medium'),
        easyQuizQuestions: easyQuestions,
        mediumQuizQuestions: mediumQuestions,
        questionAnswerPairs: fillPairs,
        maxRandomCards: maxQuestions,
        tierIndex: 1,
        tierTotal: 1,
        order: 1
    };

    const sourceSnapshot = lesson._sourceLessonForPartReview || {
        ...lesson,
        steps: scopedSteps
    };

    return {
        ...lesson,
        _virtualLessonId: `${lesson._id}:part-review:${partSectionId}`,
        _lessonSectionId: reviewSectionId,
        _partReviewSectionId: partSectionId,
        _lessonSheetId: reviewTierKey,
        _lessonTierKeys: [reviewTierKey],
        _lessonTierEntries: [{ id: reviewTierKey, altKey: '' }],
        _isPartReview: true,
        _isChapterReview: false,
        _partReviewMaxQuestions: maxQuestions,
        _sourceLessonForPartReview: sourceSnapshot,
        _displayTitle: `Toute la leçon · ${displayTitle}`,
        title: `Toute la leçon · ${displayTitle}`,
        requestedDifficulty: requestedDifficulty || 'easy',
        sections: [{ id: reviewSectionId, name: `Toute la leçon · ${displayTitle}`, visible: true }],
        steps: [reviewSheetStep, reviewQuestionStep]
    };
};
