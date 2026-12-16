const plain = (value) => String(value || '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
const norm = (text) => text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const cap = (text, limit = 210) => text.length > limit ? text.slice(0, limit - 1).trimEnd() + '…' : text;
const clue = /\b(manqu\w*|absen\w*|incomplet\w*|imprecis\w*|confond\w*|confusi\w*|insuffisan\w*|erron\w*|incorrect\w*|fauss\w*|oubl\w*|difficul\w*|faibl\w*|amelior\w*|revoir|renforc\w*|consolid\w*|pas|dois|devrais|attention)\b|a (preciser|approfondir|developper|travailler)/;
const noIssue = /\b(aucun\w* erreur|pas d.avis|pas de difficulte|ne manque rien|aucun probleme|pas d.erreur|rien a signaler)\b/;
const exercises = [
    [/crois\w*|confront\w*/, 'Sur deux documents du même sujet, relève un point commun et une différence, puis explique ce que chacun permet d’affirmer.'],
    [/echelle|localis\w*|croquis|legende|espace|carte/, 'Sur une carte muette du sujet, place les deux lieux clés et situe-les l’un par rapport à l’autre.'],
    [/chronolog\w*|date\b|periode|frise/, 'Place trois événements du sujet sur une frise et explique l’ordre obtenu.'],
    [/cau(se|sal)|consequen\w*|effet/, 'Écris une cause et une conséquence en les reliant par « parce que » ou « donc », puis ajoute un fait précis.'],
    [/preuve|justifi\w*|exemple/, 'Choisis un exemple précis du devoir et ajoute une phrase commençant par « Cet exemple montre que… ».'],
    [/cit\w*|source|document|auteur/, 'Relis le document, relève une citation courte et explique en une phrase ce qu’elle montre.'],
    [/argument\w*|plan|structure|organis\w*|paragraphe/, 'Réécris un paragraphe en trois phrases : une idée, un exemple, puis une explication du lien entre les deux.'],
    [/orthograph\w*|accord\b|conjug\w*|syntaxe|ponctu\w*/, 'Réécris deux phrases du devoir en corrigeant le point signalé, puis explique une des corrections.'],
    [/defini\w*|notion|vocabul\w*|terme/, 'Définis la notion signalée sans le cours, puis vérifie ta définition et ajoute un exemple du chapitre.']
];

export function followUpSummary(correction = {}) {
    const candidates = [
        ...(Array.isArray(correction.questionFeedback) ? correction.questionFeedback : []),
        correction.teacherNote,
        correction.appreciation,
        correction.feedback,
    ].flatMap(value => plain(value).split(/(?<=[.;!?])\s+/)).filter(Boolean);
    for (const text of candidates) {
        if (!clue.test(norm(text)) || noIssue.test(norm(text))) continue;
        const rule = exercises.find(([re]) => re.test(norm(text)));
        if (rule) return { weakness: cap(text), exercise: rule[1] };
    }
    const spelling = (Array.isArray(correction.spellingMistakes) ? correction.spellingMistakes : [])
        .find(row => plain(row?.wrong) && plain(row?.correct) && plain(row.wrong) !== plain(row.correct));
    if (spelling) {
        const wrong = cap(plain(spelling.wrong), 60);
        const correct = cap(plain(spelling.correct), 60);
        return { weakness: `Orthographe : « ${wrong} » → « ${correct} ».`, exercise: `Réécris la phrase avec « ${correct} », puis utilise ce mot dans une nouvelle phrase.` };
    }
    const evidenced = candidates.find(text => clue.test(norm(text)) && !noIssue.test(norm(text)));
    return evidenced
        ? { weakness: cap(evidenced), exercise: 'Reprends la réponse concernée, corrige le point signalé, puis explique ce que tu as changé.' }
        : null;
}

export function assignmentRows(homeworks, scans, studentId) {
    const id = String(studentId);
    return [
        ...homeworks.map(row => ({ ...row, key: `devoir-${row._id}`, source: 'Devoir en ligne', correction: row })),
        ...scans.map(row => ({
            ...row, key: `scan-${row._id}`, source: 'Copie scannée',
            correction: (row.corrections || []).find(item => String(item.studentId) === id)
        })),
    ].sort((a, b) => (Date.parse(b.date) || 0) - (Date.parse(a.date) || 0));
}
