const decodeHtml = (value = '') => String(value || '')
    .replace(/&#(\d+);/g, (_match, code) => String.fromCodePoint(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_match, code) => String.fromCodePoint(Number.parseInt(code, 16)))
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'");

const htmlText = (value = '') => decodeHtml(String(value || '')
    .replace(/<br\s*\/?\s*>/gi, '\n')
    .replace(/<[^>]+>/g, ''));

const quoteMarkedHtml = (blockHtml = '') => {
    const placeholders = [];
    const store = (innerHtml) => {
        const value = htmlText(innerHtml).replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim();
        if (!value) return '';
        const token = `\uE000${placeholders.length}\uE001`;
        placeholders.push(`"${value.replace(/^["“”«»]+|["“”«»]+$/g, '').trim()}"`);
        return token;
    };
    let marked = String(blockHtml || '');
    // A placeholder prevents a nested <span> from creating a second blank.
    marked = marked.replace(/<(strong|b|u)\b[^>]*>([\s\S]*?)<\/\1>/gi, (_all, _tag, inner) => store(inner));
    marked = marked.replace(/<span\b([^>]*)>([\s\S]*?)<\/span>/gi, (all, attrs, inner) => {
        if (/data-expected-word\s*=\s*["']true["']/i.test(attrs)
            || /font-weight\s*:\s*(?:bold|[6-9]00)/i.test(attrs)) return store(inner);
        return all;
    });
    let text = htmlText(marked);
    placeholders.forEach((replacement, index) => {
        text = text.replace(`\uE000${index}\uE001`, replacement);
    });
    return text.replace(/\u00a0/g, ' ').replace(/[ \t]+/g, ' ').trim();
};

const sheetToFillBlankText = (sheet = {}) => {
    const fallback = String(sheet?.sheetText || '').replace(/\r/g, '').trim();
    const html = String(sheet?.sheetTextHtml || '').trim();
    if (!html) return fallback;
    const blocks = [];
    const blockRegex = /<(div|p|li|h[1-6])\b[^>]*>([\s\S]*?)<\/\1>/gi;
    let match;
    while ((match = blockRegex.exec(html))) blocks.push(match[2]);
    if (!blocks.length) blocks.push(html);
    const lines = blocks.map((block) => {
        const plain = htmlText(block).replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim();
        // Les titres de parties sont structurants, même lorsqu'ils sont gras.
        if (/^(?:partie\s+)?(?:VIII|VII|VI|IV|III|II|IX|X|V|I)(?:\s*[.):\-–—]\s*|\s+).+/i.test(plain)) return plain;
        return quoteMarkedHtml(block);
    }).filter(Boolean);
    return lines.join('\n').replace(/\n{3,}/g, '\n\n').trim() || fallback;
};

const romanValue = (value = '') => {
    const roman = String(value || '').toUpperCase();
    const values = { I: 1, V: 5, X: 10 };
    let total = 0;
    for (let i = 0; i < roman.length; i += 1) {
        const currentValue = values[roman[i]] || 0;
        const nextValue = values[roman[i + 1]] || 0;
        total += currentValue < nextValue ? -currentValue : currentValue;
    }
    return total;
};

const htmlToSimpleBlocks = (html = '', plainText = '') => {
    const rawHtml = String(html || '').trim();
    if (rawHtml) {
        const blocks = [];
        const normalized = rawHtml.replace(/\r/g, '');
        const blockRegex = /<(div|p|li|h[1-6])\b[^>]*>([\s\S]*?)<\/\1>/gi;
        let match;
        while ((match = blockRegex.exec(normalized))) {
            const inner = String(match[2] || '');
            const subParts = inner.split(/<br\s*\/?>/gi);
            subParts.forEach((part) => {
                const text = htmlText(part).replace(/\u00a0/g, ' ').replace(/[ \t]+/g, ' ').trim();
                if (text) blocks.push({ text, html: part });
            });
        }
        if (blocks.length > 0) return blocks;
        const brParts = normalized.split(/<br\s*\/?>/gi);
        brParts.forEach((part) => {
            const text = htmlText(part).replace(/\u00a0/g, ' ').replace(/[ \t]+/g, ' ').trim();
            if (text) blocks.push({ text, html: part });
        });
        if (blocks.length > 0) return blocks;
    }
    return String(plainText || '')
        .replace(/\r/g, '')
        .split('\n')
        .map((line) => line.replace(/\u00a0/g, ' ').trim())
        .filter(Boolean)
        .map((text) => ({ text, html: text }));
};

const isChoiceBoldHtml = (html = '') => {
    const s = String(html || '');
    if (/<(?:strong|b)\b/i.test(s)) return true;
    if (/data-expected-word\s*=\s*["']true["']/i.test(s)) return true;
    if (/<span\b[^>]*font-weight\s*:\s*(?:bold|[6-9]00)/i.test(s)) return true;
    return false;
};

const isEasySectionHeader = (text = '') => /^[❓🟢🔵🟣⚡📚📌✅=\-\s]*(?:(?:PARTIE\s+\d+\s*[:\-–—]\s*)?(?:NIVEAU\s+FACILE\b|QCM(?:\s+DE\s+R[ÉE]VISION)?\b))/i.test(String(text || '').trim());
const isMediumSectionHeader = (text = '') => /^[❓🟢🔵🟣⚡📚📌✅=\-\s]*(?:(?:PARTIE\s+\d+\s*[:\-–—]\s*)?NIVEAU\s+MOYEN\b)/i.test(String(text || '').trim());
const isMediumFillHeader = (text = '') => /NIVEAU\s+MOYEN\b[^\n]*TEXTE\s+[AÀ]\s+TROUS/i.test(String(text || '').trim());

const splitArrayIntoBuckets = (items = [], count = 1) => {
    const safeCount = Math.max(1, Number(count || 1));
    const list = Array.isArray(items) ? items : [];
    const buckets = Array.from({ length: safeCount }, () => []);
    if (!list.length) return buckets;
    const base = Math.floor(list.length / safeCount);
    const extra = list.length % safeCount;
    let cursor = 0;
    for (let i = 0; i < safeCount; i += 1) {
        const size = base + (i < extra ? 1 : 0);
        buckets[i] = list.slice(cursor, cursor + size);
        cursor += size;
    }
    return buckets;
};

const parseAutonomousQuizBlocksServer = (sourceBlocks = [], idPrefix = 'sf', skipFillSection = false) => {
    const groupsByLesson = new Map();
    const byTier = new Map();
    let currentLessonKey = '1';
    let currentTierKey = '';
    let activeQuestion = null;
    let seq = 0;

    const ensureLessonList = (lessonKey) => {
        const key = String(lessonKey || '1');
        if (!groupsByLesson.has(key)) groupsByLesson.set(key, []);
        return groupsByLesson.get(key);
    };
    const pushChoice = (choiceText, html) => {
        if (!activeQuestion || activeQuestion.choices.length >= 4) return false;
        const cleanChoice = String(choiceText || '').trim();
        if (!cleanChoice) return false;
        const choiceIndex = activeQuestion.choices.length;
        activeQuestion.choices.push(cleanChoice);
        if (isChoiceBoldHtml(html)) activeQuestion.correctIndex = choiceIndex;
        return true;
    };

    if (skipFillSection) return { groupsByLesson, byTier };

    for (const block of sourceBlocks) {
        const text = String(block?.text || '').trim();
        if (!text) continue;
        if (/^={2,}\s*FIN\s+FICHE\b/i.test(text)) break;
        const groupMatch = text.match(/^(?:={2,}\s*)?(?:LE[CÇ]ON|PARTIE|SECTION)\s+([IVX]+|\d+)\s*(?:[:\-–—]\s*)?(.*)$/i);
        if (groupMatch) {
            const rawKey = String(groupMatch[1] || '1');
            currentLessonKey = /^\d+$/.test(rawKey) ? String(Number(rawKey)) : String(romanValue(rawKey));
            const rest = String(groupMatch[2] || '').trim();
            const tierMatch = rest.match(/(?:TIERS|BLOC(?:\s+D['’]APPRENTISSAGE)?)\s*(\d+)\b/i);
            currentTierKey = tierMatch ? `${currentLessonKey}:${Number(tierMatch[1])}` : '';
            ensureLessonList(currentLessonKey);
            activeQuestion = null;
            continue;
        }
        const standaloneTier = text.match(/^(?:={2,}\s*)?(?:TIERS|BLOC(?:\s+D['’]APPRENTISSAGE)?)\s*(\d+)\b/i);
        if (standaloneTier) {
            currentTierKey = `${currentLessonKey}:${Number(standaloneTier[1])}`;
            activeQuestion = null;
            continue;
        }
        if (/^CHOIX\s*:/i.test(text)) continue;

        const letterChoiceMatch = text.match(/^(?:[-–—•▪◦*]\s*)?([A-D])\s*[.)\-]\s*(.+)$/i);
        if (letterChoiceMatch && activeQuestion) {
            pushChoice(letterChoiceMatch[2], block.html);
            continue;
        }
        const bulletChoiceMatch = text.match(/^[-–—•▪◦*]\s+(.+)$/);
        if (bulletChoiceMatch && activeQuestion && activeQuestion.choices.length < 4) {
            pushChoice(bulletChoiceMatch[1], block.html);
            continue;
        }
        const numberedMatch = text.match(/^\d+\s*[.)\-]\s*(.+)$/);
        if (numberedMatch) {
            const body = String(numberedMatch[1] || '').trim();
            const looksLikeNumberedChoice = Boolean(
                activeQuestion
                && activeQuestion.choices.length < 4
                && /\?\s*$/.test(activeQuestion.question)
                && !/\?\s*$/.test(body)
            );
            if (looksLikeNumberedChoice) {
                pushChoice(body, block.html);
                continue;
            }
            seq += 1;
            activeQuestion = { id: `${idPrefix}_${seq}`, question: body, choices: [], correctIndex: -1 };
            ensureLessonList(currentLessonKey).push(activeQuestion);
            if (currentTierKey) {
                const tierList = byTier.get(currentTierKey) || [];
                tierList.push(activeQuestion);
                byTier.set(currentTierKey, tierList);
            }
        }
    }

    const cleanList = (list = []) => list
        .filter((q) => String(q?.question || '').trim() && Array.isArray(q?.choices) && q.choices.length >= 2)
        .map((q) => ({
            id: String(q.id || ''),
            question: String(q.question || '').trim().slice(0, 500),
            choices: [...q.choices, '', '', '', ''].slice(0, 4).map((c) => String(c || '').trim().slice(0, 260)),
            correctIndex: q.correctIndex >= 0 && q.correctIndex < q.choices.length ? q.correctIndex : 0
        }));

    const cleanedByLesson = new Map();
    groupsByLesson.forEach((list, key) => {
        const cleaned = cleanList(list);
        if (cleaned.length > 0) cleanedByLesson.set(key, cleaned);
    });
    const cleanedByTier = new Map();
    byTier.forEach((list, key) => {
        const cleaned = cleanList(list);
        if (cleaned.length > 0) cleanedByTier.set(key, cleaned);
    });
    return { groupsByLesson: cleanedByLesson, byTier: cleanedByTier };
};

const extractMasterSuperficheQuestions = (masterSheet = {}) => {
    const blocks = htmlToSimpleBlocks(masterSheet?.sheetTextHtml || '', masterSheet?.sheetText || '');
    if (!blocks.length) return null;
    const qcmStart = blocks.findIndex((b) => isEasySectionHeader(b.text));
    const mediumStart = blocks.findIndex((b, idx) => idx > Math.max(-1, qcmStart) && isMediumSectionHeader(b.text));
    if (qcmStart < 0 && mediumStart < 0) return null;
    const mediumIsLegacyFill = mediumStart >= 0 && isMediumFillHeader(blocks[mediumStart]?.text || '');
    const easyBlocks = qcmStart >= 0 ? blocks.slice(qcmStart + 1, mediumStart >= 0 ? mediumStart : blocks.length) : [];
    const mediumBlocks = mediumStart >= 0 ? blocks.slice(mediumStart + 1) : [];
    const easy = parseAutonomousQuizBlocksServer(easyBlocks, 'sf_easy', false);
    const medium = parseAutonomousQuizBlocksServer(mediumBlocks, 'sf_med', mediumIsLegacyFill);
    if (easy.groupsByLesson.size === 0 && medium.groupsByLesson.size === 0) return null;
    return { easy, medium };
};

const isOnlyAutoFillBlanksList = (list = []) => {
    const valid = (Array.isArray(list) ? list : [])
        .filter((q) => String(q?.question || '').trim() && Array.isArray(q?.choices) && q.choices.filter((c) => String(c || '').trim()).length >= 2);
    if (valid.length === 0) return true;
    return valid.every((q) => /_{3,}/.test(String(q.question || '')));
};

const synchronizeMasterSuperficheQuestions = (steps = []) => {
    const masterSheet = steps.find((s) => s?.type === 'sheet' && s?.isGeneralSheetMaster === true);
    if (!masterSheet) return { steps, changed: false };
    const extracted = extractMasterSuperficheQuestions(masterSheet);
    if (!extracted) return { steps, changed: false };

    const sheetsById = new Map(steps
        .filter((s) => s?.type === 'sheet' && String(s?.id || '').trim())
        .map((s) => [String(s.id), s]));

    // Group non-plan question steps by lessonNumber (in order of appearance).
    const lessonOrderBySection = new Map();
    let nextInferredLesson = 1;
    const inferLessonNumber = (step, linkedSheet) => {
        if (Number.isInteger(Number(linkedSheet?.generalSheetPartIndex)) && Number(linkedSheet?.generalSheetPartIndex) >= 0) {
            return Number(linkedSheet.generalSheetPartIndex) + 1;
        }
        const titleStr = `${String(linkedSheet?.title || '')} ${String(step?.title || '')}`;
        const lessonMatch = titleStr.match(/le[cç]on\s*(\d+)/i);
        if (lessonMatch) return Number(lessonMatch[1]);
        const secId = String(step?.sectionId || linkedSheet?.sectionId || '');
        if (secId) {
            if (!lessonOrderBySection.has(secId)) {
                lessonOrderBySection.set(secId, nextInferredLesson);
                nextInferredLesson += 1;
            }
            return lessonOrderBySection.get(secId);
        }
        return 1;
    };

    const questionEntries = [];
    const entriesByLesson = new Map();
    steps.forEach((step, idx) => {
        if (step?.type !== 'question') return;
        if (step?.autoLinkedSheetMode === 'plan' || step?.autoRevisionKind === 'plan') return;
        const linkedId = String(step?.autoLinkedSheetId || '').trim()
            || String(step?.sourceSheetUrl || '').replace(/^sheet:/, '').trim();
        const linkedSheet = sheetsById.get(linkedId) || null;
        if (linkedSheet?.informationalOnly === true || linkedSheet?.isGeneralSheetMaster === true) return;
        const lessonNumber = inferLessonNumber(step, linkedSheet);
        const entry = { idx, step, linkedSheet, lessonNumber };
        questionEntries.push(entry);
        const list = entriesByLesson.get(String(lessonNumber)) || [];
        list.push(entry);
        entriesByLesson.set(String(lessonNumber), list);
    });

    if (questionEntries.length === 0) return { steps, changed: false };

    let changed = false;
    const nextSteps = [...steps];

    const pickQuestionsForLessonEntries = (parsedBucket, lessonKey, entries) => {
        const allLessonQuestions = parsedBucket.groupsByLesson.get(lessonKey) || [];
        if (allLessonQuestions.length === 0) return entries.map(() => []);
        const explicitPerEntry = entries.map((entry, pos) => {
            const tierIdx = Number(entry.step?.tierIndex || entry.linkedSheet?.tierIndex || (pos + 1));
            return parsedBucket.byTier.get(`${lessonKey}:${tierIdx}`) || [];
        });
        const allHaveExplicit = explicitPerEntry.every((list) => list.length > 0);
        if (allHaveExplicit) return explicitPerEntry;
        // If only a subset of tiers had explicit headers (e.g. only Bloc 1 header for a 2-bloc lesson),
        // fill missing tiers cleanly by splitting the lesson questions across all tiers.
        const anyExplicit = explicitPerEntry.some((list) => list.length > 0);
        const buckets = splitArrayIntoBuckets(allLessonQuestions, entries.length);
        if (!anyExplicit) return buckets;
        const explicitCount = explicitPerEntry.filter((l) => l.length > 0).length;
        if (explicitCount < entries.length && explicitPerEntry.reduce((a, l) => a + l.length, 0) >= allLessonQuestions.length) {
            return buckets;
        }
        return explicitPerEntry.map((list, idx) => (list.length > 0 ? list : buckets[idx] || []));
    };

    entriesByLesson.forEach((entries, lessonKey) => {
        const easyForEntries = pickQuestionsForLessonEntries(extracted.easy, lessonKey, entries);
        const mediumForEntries = pickQuestionsForLessonEntries(extracted.medium, lessonKey, entries);
        entries.forEach((entry, pos) => {
            const current = nextSteps[entry.idx];
            const patch = {};
            const targetEasy = easyForEntries[pos] || [];
            const targetMedium = mediumForEntries[pos] || [];
            if (targetEasy.length > 0 && isOnlyAutoFillBlanksList(current.easyQuizQuestions)) {
                patch.easyQuizQuestions = targetEasy.map((q, qIdx) => ({
                    ...q,
                    id: `sf_e_${entry.idx + 1}_${qIdx + 1}`
                }));
            }
            if (targetMedium.length > 0 && isOnlyAutoFillBlanksList(current.mediumQuizQuestions)) {
                patch.mediumQuizQuestions = targetMedium.map((q, qIdx) => ({
                    ...q,
                    id: `sf_m_${entry.idx + 1}_${qIdx + 1}`
                }));
            }
            if (Object.keys(patch).length > 0) {
                changed = true;
                nextSteps[entry.idx] = { ...current, ...patch };
            }
        });
    });

    return { steps: nextSteps, changed };
};

const synchronizeLinkedSheetQuestions = (rawSteps = []) => {
    const steps = (Array.isArray(rawSteps) ? rawSteps : []).map((step) => ({ ...step }));
    const sheetsById = new Map(steps
        .filter((step) => step?.type === 'sheet' && String(step?.id || '').trim())
        .map((step) => [String(step.id), step]));
    let changed = false;
    const syncedFillSteps = steps.map((step) => {
        if (step?.type !== 'question') return step;
        const linkedId = String(step?.autoLinkedSheetId || '').trim()
            || String(step?.sourceSheetUrl || '').replace(/^sheet:/, '').trim();
        const sheet = sheetsById.get(linkedId);
        if (!sheet || step?.autoLinkedSheetMode === 'plan' || step?.autoRevisionKind === 'plan') return step;
        const question = sheetToFillBlankText(sheet);
        if (!question) return step;
        const current = String(step?.questionAnswerPairs?.[0]?.question || '').trim();
        if (current === question) return step;
        changed = true;
        return {
            ...step,
            autoLinkedSheetId: linkedId,
            autoLinkedSheetMode: 'full',
            autoRevisionKind: 'full',
            sourceKind: 'sheet',
            sourceSheetUrl: `sheet:${linkedId}`,
            questionCount: 1,
            questionAnswerPairs: [{
                question,
                answer: '',
                expectedKeywords: [],
                generatedByAi: false,
                validationType: 'fill_blanks',
                blankChoices: Array.isArray(step?.questionAnswerPairs?.[0]?.blankChoices)
                    ? step.questionAnswerPairs[0].blankChoices
                    : []
            }]
        };
    });
    const superficheSynced = synchronizeMasterSuperficheQuestions(syncedFillSteps);
    return {
        steps: superficheSynced.steps,
        changed: changed || superficheSynced.changed
    };
};

module.exports = {
    sheetToFillBlankText,
    synchronizeLinkedSheetQuestions,
    extractMasterSuperficheQuestions
};
