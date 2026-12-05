const express = require('express');
const mongoose = require('mongoose');
const AIEngine = require('../../core/ai.engine');

const router = express.Router();

const cleanHistory = (history) => (Array.isArray(history) ? history : [])
    .slice(-12)
    .map((item) => ({
        role: item?.role === 'assistant' ? 'assistant' : 'user',
        content: String(item?.content || '').trim().slice(0, 4000)
    }))
    .filter((item) => item.content);

router.get('/status', async (_req, res) => {
    const enabled = Boolean(String(process.env.ALBERT_API_KEY || process.env.ALBERT_API_Key || process.env.ALBERT_TOKEN || '').trim());
    res.json({
        ok: enabled,
        provider: 'albert',
        label: 'Albert API',
        model: String(process.env.ALBERT_MODEL || 'gemma-4-31b-it (automatique)').trim(),
        configured: enabled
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
        const answer = String(await AIEngine.askAlbert(prompt, system, {
            temperature: 0.25,
            maxOutputTokens: 1400,
            images
        }) || '').trim();
        if (!answer || answer === '[]' || answer === 'ERROR_KEY') {
            return res.status(503).json({ error: 'Albert ne répond pas pour le moment. Réessaie dans quelques secondes.' });
        }
        return res.json({ ok: true, answer, provider: 'albert' });
    } catch (error) {
        console.error('Prof Albert chat error:', error.message);
        return res.status(500).json({ error: 'Impossible de joindre Albert API.' });
    }
});

module.exports = router;
