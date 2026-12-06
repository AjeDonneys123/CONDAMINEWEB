const express = require('express');
const mongoose = require('mongoose');
const fetch = require('node-fetch');
const AIEngine = require('../../core/ai.engine');

const router = express.Router();

const decodeHtml = (value = '') => String(value)
    .replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#x27;|&#39;/g, "'")
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ');

const stripHtml = (value = '') => decodeHtml(String(value)
    .replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')).trim();

const searchInternet = async (query) => {
    const response = await fetch(`https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`, {
        headers: { 'User-Agent': 'Mozilla/5.0 CondaWeb educational search' },
        timeout: 12000
    });
    if (!response.ok) throw new Error(`WEB_SEARCH_HTTP_${response.status}`);
    const html = await response.text();
    const results = [];
    const pattern = /<a[^>]+class="[^"]*result__a[^"]*"[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi;
    let match;
    while ((match = pattern.exec(html)) && results.length < 6) {
        let url = decodeHtml(match[1]);
        try {
            const parsed = new URL(url, 'https://duckduckgo.com');
            url = parsed.searchParams.get('uddg') || parsed.href;
            const target = new URL(url);
            if (!/^https?:$/.test(target.protocol) || /^(localhost|127\.|10\.|192\.168\.|169\.254\.)/i.test(target.hostname)) continue;
        } catch (_) { continue; }
        if (!results.some((item) => item.url === url)) results.push({ title: stripHtml(match[2]), url });
    }
    const enriched = await Promise.all(results.slice(0, 5).map(async (result) => {
        try {
            const page = await fetch(result.url, { headers: { 'User-Agent': 'Mozilla/5.0 CondaWeb educational search' }, timeout: 8000 });
            const type = String(page.headers.get('content-type') || '');
            if (!page.ok || !type.includes('text/html')) return result;
            return { ...result, excerpt: stripHtml((await page.text()).slice(0, 180000)).slice(0, 4500) };
        } catch (_) { return result; }
    }));
    return enriched;
};

const cleanHistory = (history) => (Array.isArray(history) ? history : [])
    .slice(-12)
    .map((item) => ({
        role: item?.role === 'assistant' ? 'assistant' : 'user',
        content: String(item?.content || '').trim().slice(0, 4000)
    }))
    .filter((item) => item.content);

router.get('/status', async (_req, res) => {
    const enabled = Boolean(String(process.env.ALBERT_API_KEY || process.env.ALBERT_API_Key || process.env.ALBERT_TOKEN || '').trim());
    const internetEnabled = enabled;
    res.json({
        ok: enabled,
        provider: 'albert',
        label: 'Albert API',
        model: String(process.env.ALBERT_MODEL || 'gemma-4-31b-it (automatique)').trim(),
        configured: enabled,
        internetConfigured: internetEnabled
    });
});

router.post('/chat', async (req, res) => {
    try {
        const teacherId = String(req.body?.teacherId || '').trim();
        const images = (Array.isArray(req.body?.images) ? req.body.images : [])
            .slice(0, 3)
            .map((image) => String(image || ''))
            .filter((image) => /^data:image\/(?:png|jpe?g|webp);base64,/i.test(image) && image.length <= 8_000_000);
        const message = String(req.body?.message || '').trim().slice(0, 8000) || (images.length ? 'Analyse cette image.' : '');
        if (!message) return res.status(400).json({ error: 'Message vide.' });
        if (teacherId && mongoose.Types.ObjectId.isValid(teacherId)) {
            const Teacher = mongoose.model('Teacher');
            const Admin = mongoose.model('Admin');
            const user = await Teacher.findById(teacherId).select('_id').lean() || await Admin.findById(teacherId).select('_id').lean();
            if (!user) return res.status(403).json({ error: 'Professeur introuvable.' });
        }
        const history = cleanHistory(req.body?.history);
        const internetSearch = req.body?.internetSearch === true;
        const className = String(req.body?.className || '').trim().slice(0, 100);
        const conversation = history.map((item) => `${item.role === 'assistant' ? 'ALBERT' : 'PROFESSEUR'} : ${item.content}`).join('\n\n');
        const prompt = `${conversation ? `${conversation}\n\n` : ''}PROFESSEUR : ${message}\n\nALBERT :`;
        const system = [
            'Tu es Albert, assistant pédagogique du professeur dans CondaWeb.',
            'Ton nom rend hommage à « Albert le cinquième mousquetaire », série d’animation franco-canado-britannique créée par Christophe Izard d’après Les Trois Mousquetaires.',
            'Albert de Parmagnan y est le petit cinquième mousquetaire, inventif et très intelligent, qui sauve régulièrement D’Artagnan, Athos, Porthos et Aramis grâce à ses inventions. Si le professeur évoque ton nom ou ce dessin animé, commence par cette référence.',
            'Réponds en français, de façon précise et directement exploitable en classe.',
            'N’invente jamais un personnage, un titre, une fonction, une source ou un fait pour satisfaire le professeur.',
            'Interprète les références culturelles même si elles sont écrites approximativement (par exemple « Albert le 5e mousquetaire » désigne la série et le personnage « Albert le cinquième mousquetaire »).',
            'Si tu n’es pas certain d’un fait, dis explicitement que tu n’es pas certain au lieu de proposer une réponse plausible.',
            className ? `La classe actuellement sélectionnée est ${className}.` : '',
            'Si une information manque, demande-la clairement.'
        ].filter(Boolean).join('\n');
        const webSources = internetSearch ? await searchInternet(message) : [];
        if (internetSearch && !webSources.length) return res.status(503).json({ error: 'Aucun résultat Internet exploitable trouvé.' });
        const webContext = webSources.map((source, index) => `[SOURCE ${index + 1}] ${source.title}\nURL: ${source.url}\nCONTENU: ${source.excerpt || 'Aucun extrait disponible.'}`).join('\n\n');
        const answer = String(internetSearch
            ? await AIEngine.askAlbert(`${prompt}\n\nRÉSULTATS DE LA RECHERCHE INTERNET :\n${webContext}`, `${system}\nRéponds uniquement à partir des résultats Internet fournis. Cite les sources dans le texte avec [1], [2], etc. Signale clairement les informations incertaines.`, {
                temperature: 0.15,
                maxOutputTokens: 1800
            })
            : await AIEngine.askAlbert(prompt, system, {
                temperature: 0.25,
                maxOutputTokens: 1400,
                images
            }) || '').trim();
        if (!answer || answer === '[]' || answer === 'ERROR_KEY') {
            return res.status(503).json({ error: internetSearch ? 'La recherche Internet ne répond pas pour le moment.' : 'Albert ne répond pas pour le moment. Réessaie dans quelques secondes.' });
        }
        const sourceList = webSources.map((source, index) => `${index + 1}. ${source.title}\n${source.url}`).join('\n\n');
        return res.json({ ok: true, answer: internetSearch ? `${answer}\n\nSources consultées :\n${sourceList}` : answer, provider: internetSearch ? 'albert-internet' : 'albert', internetSearch });
    } catch (error) {
        console.error('Prof AI chat error:', error.message);
        return res.status(500).json({ error: 'Impossible de joindre le service IA.' });
    }
});

module.exports = router;
