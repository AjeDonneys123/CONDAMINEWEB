const decodeHtml = (value = '') => {
  if (typeof document === 'undefined') return String(value || '').replace(/<[^>]+>/g, ' ');
  const node = document.createElement('textarea');
  node.innerHTML = String(value || '');
  return node.value;
};

const cleanText = (value = '') => decodeHtml(String(value || '').replace(/<[^>]+>/g, ' '))
  .replace(/\u00a0/g, ' ')
  .replace(/[ \t]+/g, ' ')
  .trim();

const keywordsFromHtml = (html = '') => {
  const rows = [];
  const source = String(html || '');
  const pattern = /<(?:strong|b)(?:\s[^>]*)?>([\s\S]*?)<\/(?:strong|b)>/gi;
  let match;
  while ((match = pattern.exec(source))) {
    const keyword = cleanText(match[1]);
    if (keyword && !rows.some((item) => item.toLocaleLowerCase('fr') === keyword.toLocaleLowerCase('fr'))) {
      rows.push(keyword);
    }
  }
  return rows;
};

const nonBoldAttackCues = (html = '') => String(html || '')
  .split(/<br\s*\/?>|<\/div>/i)
  .filter((line) => /^\s*(?:<[^>]+>)*\d+\s*[-–—]/i.test(line))
  .map((line, index) => {
    const outsideBold = line
      .replace(/<(?:strong|b)(?:\s[^>]*)?>[\s\S]*?<\/(?:strong|b)>/gi, '|')
      .replace(/<[^>]+>/g, ' ')
      .replace(/^\s*\d+\s*[-–—]\s*/, '');
    const candidates = outsideBold.split('|').map((segment) => {
      const words = segment.match(/[A-Za-zÀ-ÖØ-öø-ÿŒœ]+(?:['’][A-Za-zÀ-ÖØ-öø-ÿŒœ]+)*/g) || [];
      while (words.length && /^(le|la|les|l|un|une|il|elle|est|se)$/i.test(words[0])) words.shift();
      return words;
    }).filter((words) => words.length >= 2 || (words.length === 1 && words[0].length >= 4 && !/^(dans|avec|pour|vers)$/i.test(words[0])));
    if (!candidates.length) return `attaque ${index + 1}`;
    const words = candidates[Math.floor(Math.random() * candidates.length)];
    const size = Math.min(3, words.length);
    const start = Math.floor(Math.random() * Math.max(1, words.length - size + 1));
    return words.slice(start, start + size).join(' ');
  });

const lessonTitleFromSheet = (step = {}, fallback = 'Leçon') => {
  const firstLine = String(step?.sheetText || '').replace(/\r/g, '').split('\n').map((line) => line.trim()).find(Boolean);
  return String(firstLine || step?.title || fallback)
    .replace(/^(?:partie\s+)?[IVXLCDM]+[.\s·:-]+/i, '')
    .replace(/^fiche\s+(?:g[eé]n[eé]rale\s*)?[·:-]\s*/i, '')
    .trim();
};

const parseLessonLines = (text = '', keywords = []) => {
  const mainPoints = [];
  let current = null;
  String(text || '').replace(/\r/g, '').split('\n').forEach((rawLine) => {
    const line = rawLine.trim();
    if (!line) return;
    const mainMatch = line.match(/^(\d+)\s*[-–—]\s*(.+)$/);
    if (mainMatch) {
      current = {
        number: Number(mainMatch[1]),
        text: mainMatch[2].trim(),
        keywords: [],
        subPoints: []
      };
      mainPoints.push(current);
      return;
    }
    const subMatch = line.match(/^[-–—]\s*(.+)$/);
    if (subMatch && current) {
      current.subPoints.push(subMatch[1].trim());
      return;
    }
    if (current) {
      current.text = `${current.text} ${line}`.trim();
    }
  });

  mainPoints.forEach((point) => {
    const haystack = [point.text, ...point.subPoints].join(' ').toLocaleLowerCase('fr');
    point.keywords = keywords.filter((keyword) => haystack.includes(keyword.toLocaleLowerCase('fr')));
  });
  return mainPoints;
};

const sanitizeQuizList = (rows = [], prefix = 'quiz') => (Array.isArray(rows) ? rows : [])
  .map((row, index) => ({
    id: String(row?.id || `${prefix}-${index + 1}`),
    question: String(row?.question || row?.q || '').trim(),
    choices: (Array.isArray(row?.choices) ? row.choices : []).map((choice) => String(choice || '').trim()).filter(Boolean).slice(0, 4),
    correctIndex: Math.max(0, Number(row?.correctIndex || 0))
  }))
  .filter((row) => row.question && row.choices.length >= 2)
  .map((row) => ({
    ...row,
    correctIndex: Math.min(row.choices.length - 1, row.correctIndex)
  }));

const sanitizeQuiz = (step = {}) => sanitizeQuizList(step.quizQuestions, step.id || 'quiz');

const sanitizeEasyQuizFromQuestionStep = (step = {}) => {
  const direct = [
    ...sanitizeQuizList(step.easyQuizQuestions, `${step.id || 'q'}-easy`),
    ...sanitizeQuizList(step.mediumQuizQuestions, `${step.id || 'q'}-medium`)
  ];
  if (direct.length > 0) return direct;
  const pairs = Array.isArray(step.questionAnswerPairs) ? step.questionAnswerPairs : [];
  const allAnswers = [];
  pairs.forEach((pair) => {
    const rawQ = String(pair?.question || '');
    const regex = /\[\[([^\]]+)\]\]/g;
    let m;
    while ((m = regex.exec(rawQ))) {
      const ans = String(m[1] || '').split('|')[0].trim();
      if (ans && !allAnswers.includes(ans)) allAnswers.push(ans);
    }
  });
  const derived = [];
  pairs.forEach((pair, pIdx) => {
    const rawQ = String(pair?.question || '').trim();
    if (!rawQ) return;
    const regex = /\[\[([^\]]+)\]\]/g;
    let match;
    let bIdx = 0;
    while ((match = regex.exec(rawQ))) {
      const expected = String(match[1] || '').split('|')[0].trim();
      const blankChoices = Array.isArray(pair?.blankChoices?.[bIdx])
        ? pair.blankChoices[bIdx].map((c) => String(c || '').split('|')[0].trim()).filter(Boolean)
        : [];
      const prompt = rawQ.replace(/\[\[([^\]]+)\]\]/g, (full, inner, offset) =>
        offset === match.index ? '________' : String(inner || '').split('|')[0].trim()
      );
      const distractors = [...blankChoices, ...allAnswers].filter(
        (cand) => cand && cand.toLowerCase() !== expected.toLowerCase()
      );
      const uniqueDistractors = [...new Set(distractors)].slice(0, 3);
      if (expected && uniqueDistractors.length >= 1) {
        const options = [expected, ...uniqueDistractors];
        const seed = (pIdx * 7 + bIdx * 13 + expected.length) % options.length;
        const rotated = options.map((_, i) => options[(i + seed) % options.length]);
        const correctIndex = rotated.indexOf(expected);
        derived.push({
          id: `${step.id || 'fill'}-${pIdx}-${bIdx}`,
          question: prompt,
          choices: rotated,
          correctIndex: Math.max(0, correctIndex)
        });
      }
      bIdx += 1;
    }
  });
  return derived;
};

const dedupeQuizQuestions = (rows = []) => {
  const seen = new Set();
  const out = [];
  (Array.isArray(rows) ? rows : []).forEach((q) => {
    const key = String(q?.question || '').trim().toLowerCase().replace(/\s+/g, ' ');
    if (!key || seen.has(key)) return;
    seen.add(key);
    out.push(q);
  });
  return out;
};

export function buildGameLearningContext(modules = [], student = {}) {
  const lessons = [];
  const resources = { generalSheets: [], lessonSheets: [], generalVideos: [], sequenceVideos: [] };
  const activeModules = (Array.isArray(modules) ? modules : [])
    .filter((module) => module?.chapterIsActive !== false);
  activeModules.forEach((module) => {
    const chapterId = String(module?.chapterId || module?._id || '');
    const sections = Array.isArray(module?.sections) ? module.sections : [];
    const sectionById = new Map(sections.map((section, index) => [
      String(section?.id || ''),
      { title: String(section?.title || section?.name || `Partie ${index + 1}`).trim(), order: index }
    ]));
    const steps = Array.isArray(module?.steps) ? module.steps : [];
    const firstSectionId = String(sections[0]?.id || 'sec_1');
    let hasGeneralVideo = false;
    steps.forEach((step, index) => {
      const title = String(step?.title || `${step?.type === 'video' ? 'Vidéo' : 'Fiche'} ${index + 1}`).trim();
      if (step?.type === 'sheet' && String(step?.sheetText || step?.sheetUrl || '').trim()) {
        const row = { id: String(step?.id || index), chapterId, sectionId: String(step?.sectionId || ''), title, text: String(step?.sheetText || ''), html: String(step?.sheetTextHtml || ''), url: String(step?.sheetUrl || '') };
        const isGeneralSheet = step?.isGeneralSheetMaster === true
          || /introduction|(?:super)?fiche\s+g[eé]n[eé]rale|plan\s+(?:des|du)/i.test(title)
          || (String(step?.sectionId || '') === firstSectionId && !resources.generalSheets.some((item) => item.chapterId === chapterId));
        (isGeneralSheet ? resources.generalSheets : resources.lessonSheets).push(row);
      }
      if (step?.type === 'video') {
        const url = String(step?.videoUrl || step?.url || step?.sourceUrl || step?.presentationUrl || '').trim();
        if (!url) return;
        const row = { id: String(step?.id || index), chapterId, sectionId: String(step?.sectionId || ''), title, url };
        const isGeneralVideo = !hasGeneralVideo || /introduction|g[eé]n[eé]ral/i.test(title);
        if (isGeneralVideo) hasGeneralVideo = true;
        (isGeneralVideo ? resources.generalVideos : resources.sequenceVideos).push(row);
      }
    });
    const quizzesBySection = new Map();
    const chapterQuiz = [];
    const appendSectionQuiz = (sectionKey, questions = []) => {
      if (!questions.length) return;
      const merged = dedupeQuizQuestions([...(quizzesBySection.get(sectionKey) || []), ...questions]);
      quizzesBySection.set(sectionKey, merged);
      chapterQuiz.push(...questions);
    };
    steps.filter((step) => step?.type === 'quiz').forEach((step) => {
      appendSectionQuiz(String(step?.sectionId || 'module'), sanitizeQuiz(step));
    });
    steps.filter((step) => step?.type === 'question').forEach((step) => {
      appendSectionQuiz(String(step?.sectionId || 'module'), sanitizeEasyQuizFromQuestionStep(step));
    });
    const dedupedChapterQuiz = dedupeQuizQuestions(chapterQuiz);

    const moduleLessonsBefore = lessons.length;
    steps.filter((step) => step?.type === 'sheet' && String(step?.sheetText || '').trim()).forEach((step, index) => {
      const sectionId = String(step?.sectionId || 'module');
      const section = sectionById.get(sectionId);
      const sectionLabel = String(section?.title || step?.title || '').trim();
      if (step?.isGeneralSheetMaster === true
        || /introduction|synth[eè]se\s+finale|(?:super)?fiche\s+g[eé]n[eé]rale|plan\s+(?:des|du)/i.test(sectionLabel)
        || /introduction|(?:super)?fiche\s+g[eé]n[eé]rale|plan\s+(?:des|du)/i.test(String(step?.title || ''))) return;
      const text = String(step.sheetText || '').replace(/\r/g, '').trim();
      const keywords = [
        ...keywordsFromHtml(step?.sheetTextHtml),
        ...(Array.isArray(step?.sheetKeywords) ? step.sheetKeywords.map(cleanText) : [])
      ].filter(Boolean);
      const parsedPoints = parseLessonLines(text, keywords);
      const mainPoints = parsedPoints.length > 0
        ? parsedPoints
        : text.split('\n').map((l) => l.trim()).filter(Boolean).slice(0, 12).map((line, i) => ({
            number: i + 1,
            text: line,
            keywords: [],
            subPoints: []
          }));
      const sectionQuiz = quizzesBySection.get(sectionId)?.length
        ? quizzesBySection.get(sectionId)
        : dedupedChapterQuiz;
      if (!mainPoints.length && !sectionQuiz.length) return;
      const attackCues = nonBoldAttackCues(step?.sheetTextHtml);
      mainPoints.forEach((point, pointIndex) => { point.attackCue = attackCues[pointIndex] || point.text; });
      lessons.push({
        id: `${module?._id || 'module'}:${step?.id || index}`,
        moduleId: String(module?._id || ''),
        chapterId: String(module?.chapterId || module?._id || ''),
        sectionId,
        title: lessonTitleFromSheet(step, section?.title || module?.title || 'Leçon'),
        chapterTitle: String(module?.chapterTitle || module?.title || ''),
        mainPoints,
        // Certains anciens chapitres ont leurs QCM enregistrés au niveau du
        // module (ou avec un ancien sectionId). On conserve la spécialisation
        // par leçon lorsqu'elle existe, puis on replie sur la banque du chapitre
        // afin qu'un combat ne puisse jamais perdre ses QCM.
        quiz: sectionQuiz
      });
    });

    if (lessons.length === moduleLessonsBefore && dedupedChapterQuiz.length > 0) {
      lessons.push({
        id: `${module?._id || 'module'}:lesson`,
        moduleId: String(module?._id || ''),
        chapterId: String(module?.chapterId || module?._id || ''),
        sectionId: String(module?._lessonSectionId || 'module'),
        title: String(module?._displayTitle || module?.title || 'Leçon'),
        chapterTitle: String(module?.chapterTitle || module?.title || ''),
        mainPoints: [],
        quiz: dedupedChapterQuiz
      });
    }
  });

  const chapterMap = new Map(activeModules.map((module) => {
    const chapterId = String(module?.chapterId || module?._id || '');
    return [chapterId, {
      id: chapterId,
      title: String(module?.chapterTitle || module?.title || 'Chapitre'),
      section: String(module?.chapterSection || module?.subject || 'GÉNÉRAL'),
      lessons: []
    }];
  }));
  lessons.forEach((lesson) => {
    const chapterId = String(lesson.chapterId || lesson.moduleId || '');
    if (!chapterMap.has(chapterId)) {
      chapterMap.set(chapterId, {
        id: chapterId,
        title: lesson.chapterTitle || lesson.title || 'Chapitre',
        lessons: []
      });
    }
    chapterMap.get(chapterId).lessons.push(lesson);
  });

  return {
    version: 1,
    student: {
      id: String(student?._id || student?.id || ''),
      level: String(student?.level || student?.classLevel || student?.className || '')
    },
    chapters: [...chapterMap.values()],
    lessons,
    resources
  };
}
