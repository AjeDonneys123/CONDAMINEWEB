const crypto = require('node:crypto');
const clean = (value, max = 300) => typeof value === 'string' ? value.trim().slice(0, max) : '';
const fold = (s) => String(s || '').normalize('NFKC').replace(/\s+/gu, ' ').trim().toLowerCase();
const idOk = (v) => /^[a-f\d]{24}$/i.test(String(v || ''));
const sourceKey = (kind, group, copy) => crypto.createHash('sha256').update(JSON.stringify([kind, String(group), String(copy)])).digest('hex');

function redact(raw, person, max = 12000) {
    let value = clean(raw, max).normalize('NFC')
        .replace(/https?:\/\/[^\s]+|[\w.+-]+@[\w.-]+\.[a-z]{2,}/gi, '[masqué]')
        .replace(/^[ \t]*(?:prénom(?:\s*et\s*nom)?|nom(?:\s*et\s*prénom)?|classe)[ \t]*:[^\n]*/gimu, '[masqué]');
    for (const name of [person?.firstName, person?.lastName]) {
        if (!name || !String(name).trim()) continue;
        const escaped = String(name).normalize('NFC').trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        value = value.replace(new RegExp(`(?<![\\p{L}\\p{N}])${escaped}(?![\\p{L}\\p{N}])`, 'giu'), '[masqué]');
    }
    return value.trim();
}

function normalizeDiagnostics(rows, transcript, assignment, { limit = 6 } = {}) {
    if (!Array.isArray(rows)) throw new Error('Réponse diagnostic invalide');
    const out = [];
    const keys = new Set();
    const lines = transcript.split(/\r?\n/);
    for (const row of rows.slice(0, 12)) {
        const category = row?.category;
        const finding = row?.finding;
        if (!['knowledge', 'skill'].includes(category) || !['strength', 'difficulty'].includes(finding)) continue;
        const label = clean(row.label, 100);
        const observation = clean(row.observation, 480);
        const objective = clean(row.objective, 350);
        const quote = clean(row.quote, 400);
        const match = fold(quote);
        if (!label || !observation || (finding === 'difficulty' && !objective) || match.length < 4 || match.includes('[masqué]')) continue;
        const indices = lines.flatMap((line, index) => fold(line).includes(match) ? [index] : []);
        if (!fold(transcript).includes(match)) continue;
        const line = indices.length === 1 ? indices[0] + 1 : null;
        const previousLines = line ? lines.slice(0, line).reverse() : [];
        const marker = (pattern) => previousLines.map(text => text.match(pattern)).find(Boolean)?.[1];
        const page = marker(/^\s*(?:[[({]\s*)?page\s+(\d{1,3})(?:\s*[/\])}]|\s*$)/i);
        const question = marker(/^\s*(?:question|exercice)\s+(\d{1,3}[a-z]?)\b/i);
        const excerpt = line ? (lines[line - 1].includes(quote) ? quote
            : lines[line - 1].trim().length <= 400 ? lines[line - 1].trim() : quote) : quote;
        const key = category + ':' + fold(label) + ':' + match;
        if (keys.has(key)) continue;
        keys.add(key);
        out.push({ category, finding, label, observation, objective, evidence: { assignment, quote: excerpt, line, ...(page ? { page } : {}), ...(question ? { question: `Question / exercice ${question}` } : {}) } });
        if (out.length === limit) break;
    }
    return out;
}

const studentVisible = row => ({
    _id: row._id, category: row.category, finding: row.finding, label: row.label,
    observation: row.observation, objective: row.objective, evidence: row.evidence, status: 'confirmed',
    createdAt: row.createdAt
});

module.exports = { clean, fold, idOk, sourceKey, redact, normalizeDiagnostics, studentVisible };
