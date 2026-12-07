// @signatures: SERVER_BOOT_ID, GlobalInfrastructure
const express = require('express');
const mongoose = require('mongoose');
const dotenv = require('dotenv');
const path = require('path');
const fetch = require('node-fetch');

// Charger .env AVANT les modules qui initialisent Google Drive / IA au require.
dotenv.config();

const { getAiGuardStatus } = require('./services/aiGuard.service');
const AIEngine = require('./core/ai.engine');
const ProfDrive = require('./prof/core/drive.prof');

const app = express();
app.set('trust proxy', 1);
const port = process.env.PORT || 3000;
const host = process.env.HOST || '0.0.0.0';
const SERVER_BOOT_ID = Date.now();
let shuttingDown = false;
let mongoRetryTimer = null;

process.on('uncaughtException', (err) => {
    console.error('💥 UNCAUGHT EXCEPTION:', err?.stack || err?.message || err);
});

process.on('unhandledRejection', (reason) => {
    console.error('💥 UNHANDLED REJECTION:', reason?.stack || reason?.message || reason);
});

console.log("------------------------------------------------");
console.log("🚀 KERNEL V88 : STABILIZATION RECOVERY");
console.log("------------------------------------------------");

app.use(express.json({ limit: '70mb' }));
app.use(express.urlencoded({ extended: true, limit: '70mb' }));

// CORS pour autoriser les uploads vidéo directs depuis Vercel/localhost vers Render
// (évite la limite ~4.5 Mo du proxy Vercel sur les fichiers MP4).
app.use('/api', (req, res, next) => {
    const origin = String(req.headers.origin || '').trim();
    if (origin) {
        res.setHeader('Access-Control-Allow-Origin', origin);
        res.setHeader('Vary', 'Origin');
        res.setHeader('Access-Control-Allow-Credentials', 'true');
    } else {
        res.setHeader('Access-Control-Allow-Origin', '*');
    }
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Requested-With, Range');
    res.setHeader('Access-Control-Expose-Headers', 'Content-Length, Content-Range, Accept-Ranges');
    if (req.method === 'OPTIONS') return res.sendStatus(204);
    return next();
});

// 1. CHARGEMENT MODÈLES CRITIQUE
try {
    console.log("📦 Chargement des Modèles...");
    require('./prof/models/prof.models');
    require('./models/Enrollment');
    require('./models/AcademicYear');
    require('./web5e/models.web5e');
    console.log("✅ Modèles chargés.");
} catch (e) {
    console.error("💥 ERREUR CRITIQUE MODÈLES :", e.message);
}

// 2. ROUTES SYSTÈME
app.get('/api/check-deploy', (req, res) => res.json({ status: "OK", bootId: SERVER_BOOT_ID }));
app.get(['/privacy-gpt', '/privacy'], (_req, res) => {
    res.type('html').send(`<!doctype html>
<html lang="fr">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Politique de confidentialité - CondaWeb GPT</title>
  <style>
    body { font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; line-height: 1.55; max-width: 820px; margin: 0 auto; padding: 32px 18px; color: #172033; }
    h1 { font-size: 28px; }
    h2 { margin-top: 28px; font-size: 18px; }
    p, li { font-size: 15px; }
    code { background: #eef2ff; padding: 2px 5px; border-radius: 6px; }
  </style>
</head>
<body>
  <h1>Politique de confidentialité - CondaWeb GPT</h1>
  <p>Dernière mise à jour : 20 juillet 2026.</p>

  <h2>Données utilisées</h2>
  <p>Le GPT CondaWeb utilise un numéro CondaWeb fourni par l'utilisateur pour récupérer depuis CondaWeb le contexte nécessaire à une révision : identité scolaire minimale, classe, fiche récente, questions éventuelles et statut de validation.</p>

  <h2>Finalité</h2>
  <p>Ces données servent uniquement à permettre au tuteur GPT d'aider l'utilisateur à réviser une fiche et à renvoyer une validation d'apprentissage à CondaWeb lorsque la fiche est maîtrisée.</p>

  <h2>Données envoyées à CondaWeb</h2>
  <p>Lors d'une validation, le GPT peut envoyer à CondaWeb : numéro CondaWeb, nom si connu, classe, type de validation, message court, résumé du travail, points à renforcer, erreurs observées et score indicatif.</p>

  <h2>Conservation</h2>
  <p>Les validations et retours GPT sont enregistrés dans CondaWeb afin que le professeur puisse suivre les apprentissages. Les conversations tenues dans ChatGPT restent gérées par les conditions et paramètres de confidentialité de ChatGPT/OpenAI.</p>

  <h2>Partage</h2>
  <p>CondaWeb ne vend pas ces données. Elles sont utilisées dans le cadre pédagogique CondaWeb et accessibles au professeur concerné.</p>

  <h2>Contact</h2>
  <p>Pour toute demande concernant ces données, contacter JP Vuillet à l'adresse utilisée dans CondaWeb : <code>vuillet.jean@condamine.edu.ec</code>.</p>
</body>
</html>`);
});

app.get(['/ia/slide', '/api/ia/slide'], async (req, res) => {
    const presentationId = String(req.query.presentationId || '').trim();
    const objectId = String(req.query.objectId || '').trim();
    const requestedSlideNumber = Math.max(0, Math.floor(Number(req.query.slideNumber || 0)));
    const title = String(req.query.title || 'Cours CondaWeb').trim().slice(0, 180);
    if (!/^[a-zA-Z0-9_-]+$/.test(presentationId)) return res.status(400).send('Présentation invalide');
    const escapeHtml = (value = '') => String(value).replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
    const safeTitle = escapeHtml(title);
    let slides = [];
    try {
      const manifest = await ProfDrive.getGoogleSlidesManifest(presentationId, [], '', false);
        slides = (manifest?.slides || []).map((slide) => ({
            slideNumber: Number(slide?.slideNumber || 0),
            objectId: String(slide?.objectId || ''),
            text: String(slide?.text || '').trim().slice(0, 20000)
        }));
    } catch (error) {
        console.warn('[ia/slide] Présentation indisponible:', error.message);
    }
    if (!slides.length && requestedSlideNumber > 0) slides = [{ slideNumber: requestedSlideNumber, objectId, text: '' }];
    const slidesHtml = slides.map((slide) => {
        const imageParams = new URLSearchParams({ presentationId, slideNumber: String(slide.slideNumber) });
        if (slide.objectId) imageParams.set('pageObjectId', slide.objectId);
        const imageUrl = `${req.protocol}://${req.get('host')}/api/learning/slides/thumbnail?${imageParams.toString()}`;
        return `<article class="slide-card"><h2>Diapositive ${slide.slideNumber}</h2><img class="slide" loading="lazy" src="${escapeHtml(imageUrl)}" alt="Diapositive ${slide.slideNumber} du cours ${safeTitle}" /><section class="text"><strong>Texte extrait :</strong><p>${slide.text ? escapeHtml(slide.text) : 'Aucun texte extractible : analyse directement l’image.'}</p></section></article>`;
    }).join('');
    res.type('html').send(`<!doctype html>
<html lang="fr">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${safeTitle} — présentation complète</title>
  <meta name="description" content="Présentation complète du cours ${safeTitle}, publiée pour créer une fiche de révision avec une IA." />
  <meta property="og:title" content="${safeTitle} — présentation complète" />
  <style>
    body{margin:0;background:#f8fafc;color:#172033;font-family:system-ui,-apple-system,sans-serif}main{max-width:1200px;margin:0 auto;padding:32px 18px}header{margin-bottom:22px}h1{margin:0;font-size:clamp(26px,4vw,48px)}h2{margin:0 0 14px}p{font-size:17px;line-height:1.55}.slide-card{margin:26px 0;padding:22px;border-radius:24px;background:#fff;box-shadow:0 16px 45px #0f172a16}.slide{display:block;width:100%;height:auto;border-radius:16px;background:#fff}.hint,.text{margin-top:18px;padding:18px;border-radius:16px;background:#ede9fe;font-weight:700}.text{background:#f1f5f9}
  </style>
</head>
<body><main>
  <header><div>COURS CONDAWEB · ${slides.length} DIAPOSITIVES</div><h1>${safeTitle}</h1><section class="hint"><strong>Instruction pour l’IA :</strong> lis toute cette présentation dans l’ordre. Analyse les images et le texte extrait, puis crée une fiche de révision fidèle, structurée et adaptée à un élève. N’ajoute aucune information absente sans la signaler.</section></header>
  ${slidesHtml || '<section class="hint">La présentation n’a pas pu être chargée.</section>'}
</main></body></html>`);
});
app.get('/api/system/latest-commit', (req, res) => {
    try {
        const repoDir = path.resolve(__dirname, '..');
        let sha = process.env.VERCEL_GIT_COMMIT_SHA ? String(process.env.VERCEL_GIT_COMMIT_SHA).slice(0, 8) : '';
        let name = process.env.VERCEL_GIT_COMMIT_MESSAGE ? String(process.env.VERCEL_GIT_COMMIT_MESSAGE).trim().split('\n')[0] : '';
        if (!sha) {
            const { execSync } = require('child_process');
            sha = execSync('git rev-parse --short HEAD', { cwd: repoDir }).toString().trim().slice(0, 8);
        }
        if (!name) {
            const { execSync } = require('child_process');
            name = execSync('git log -1 --pretty=%s', { cwd: repoDir }).toString().trim();
        }
        res.json({ commitName: name || sha || 'local', commitSha: sha });
    } catch (_) {
        res.json({ commitName: '', commitSha: '' });
    }
});

app.get('/api/system/apply-status', async (req, res) => {
    try {
        const ai = await getAiGuardStatus({});
        if (ai.blocked) {
            return res.json({
                status: 'ERROR',
                message: "Quota IA gratuit consommé: génération bloquée.",
                details: `${ai.spentUsd.toFixed(4)}$ / ${ai.budgetUsd.toFixed(2)}$ aujourd'hui`
            });
        }
        if (ai.warning) {
            return res.json({
                status: 'WARNING',
                message: "Quota IA presque consommé aujourd'hui.",
                details: `${ai.remainingUsd.toFixed(3)}$ restants (${ai.remainingPct.toFixed(1)}%)`
            });
        }
        return res.json({ status: "OK", message: "Kernel Stable" });
    } catch (_) {
        return res.json({ status: "OK", message: "Kernel Stable" });
    }
});

app.get('/api/system/ai-status', async (req, res) => {
    const provider = String(process.env.AI_PROVIDER || 'gemini').toLowerCase().trim();
    const model = String(process.env.GEMINI_MODEL || 'gemini-flash-latest').trim();
    return res.json({
        ok: true,
        status: 'OK',
        provider,
        localAi: false,
        model,
        message: provider === 'gemini' ? 'IA Gemini active.' : `Fournisseur IA actif: ${provider}.`
    });
});

app.post('/api/system/ai-diagnostic', async (req, res) => {
    const startedAt = Date.now();
    const maskSecret = (value) => {
        const str = String(value || '').trim();
        if (!str) return { present: false, length: 0, preview: '' };
        return { present: true, length: str.length };
    };
    const maskUrl = (url) => {
        if (!url) return '';
        try {
            const u = new URL(url);
            return `${u.protocol}//${u.hostname}${u.port ? `:${u.port}` : ''}`;
        } catch (_) {
            return String(url).replace(/(https?:\/\/)([^/@]+@)?/i, '$1');
        }
    };
    const runStep = async (label, fn) => {
        const t0 = Date.now();
        try {
            const data = await fn();
            return { label, ok: true, ms: Date.now() - t0, ...data };
        } catch (e) {
            return {
                label,
                ok: false,
                ms: Date.now() - t0,
                error: String(e?.message || e || 'Erreur inconnue').slice(0, 1000)
            };
        }
    };
    const timeoutSignal = (ms) => {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), ms);
        return { signal: controller.signal, clear: () => clearTimeout(timeout) };
    };

    const provider = String(process.env.AI_PROVIDER || '').toLowerCase().trim() || 'gemini';
    const geminiKey = String(process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || process.env.GOOGLE_AI_API_KEY || '').trim();
    const geminiModel = String(process.env.GEMINI_MODEL || 'gemini-flash-latest').trim();
    const correctionPrompt = [
        'Réponds uniquement en JSON strict.',
        'Corrige cette mini-réponse DNB et renvoie un JSON court avec exactement les clés suivantes:',
        '{"score":0,"max_score":20,"score_label":"0/20","grade":"A|B|C","copie_annotee":[{"extrait_eleve":"","correction":"","conseil":"","statut":"bon|partiel|faux"}],"bareme":[{"item":"","points":0,"max":0,"comment":""}],"attentes":[""],"reussites":[""],"manques":[""],"feedback_fond":""}',
        'Important: maximum 1 élément par tableau et phrases courtes.',
        '',
        'Consigne: Relevez un extrait qui définit une gigafactory.',
        'Correction attendue: usine de fabrication de batteries et de leurs composants.',
        'Réponse élève: ces usines de fabrication de batteries et de leurs composants'
    ].join('\n');

    const steps = [];
    steps.push(await runStep('Configuration serveur', async () => ({
        provider,
        gemini: {
            key: maskSecret(geminiKey),
            model: geminiModel
        }
    })));

    steps.push(await runStep('Gemini JSON correction', async () => {
        if (!geminiKey) throw new Error('GEMINI_API_KEY / GOOGLE_API_KEY absent');
        const timer = timeoutSignal(35000);
        try {
            const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(geminiModel)}:generateContent`;
            const response = await fetch(url, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'x-goog-api-key': geminiKey
                },
                signal: timer.signal,
                body: JSON.stringify({
                    generationConfig: { temperature: 0, maxOutputTokens: 4096, responseMimeType: 'application/json' },
                    systemInstruction: { parts: [{ text: 'Tu es un correcteur DNB. Tu réponds uniquement en JSON strict.' }] },
                    contents: [{ role: 'user', parts: [{ text: correctionPrompt }] }]
                })
            });
            const data = await response.json().catch(async () => ({ raw: await response.text().catch(() => '') }));
            if (!response.ok) throw new Error(`HTTP ${response.status}: ${JSON.stringify(data).slice(0, 1000)}`);
            const candidate = data?.candidates?.[0] || {};
            const raw = String(candidate?.content?.parts?.map((p) => p?.text || '').join('\n') || '').trim();
            const parsed = AIEngine.sanitizeJSON(raw);
            return {
                model: geminiModel,
                finishReason: candidate?.finishReason || '',
                rawLength: raw.length,
                rawPreview: raw.slice(0, 1800),
                parsedOk: !!parsed,
                parsed
            };
        } finally {
            timer.clear();
        }
    }));

    res.json({
        ok: steps.every((step) => step.ok),
        generatedAt: new Date().toISOString(),
        totalMs: Date.now() - startedAt,
        steps
    });
});

// 3. PROXY RAW
app.get(['/api/proxy/:id', '/api/structure/proxy/:id', '/api/prof/structure/proxy/:id'], async (req, res) => {
    try {
        const fileId = req.params.id;
        if (!fileId || fileId === 'undefined') {
            return res.status(404).json({ error: "Drive fileId missing" });
        }
        const range = String(req.headers.range || '').trim();
        const upstream = await ProfDrive.getFileResponse(fileId, range);
        const status = upstream.status >= 200 && upstream.status < 600 ? upstream.status : (range ? 206 : 200);

        // Forward key streaming headers so HTML5 video can seek.
        const h = upstream.headers || {};
        if (h['content-type']) res.setHeader('Content-Type', h['content-type']);
        if (h['content-length']) res.setHeader('Content-Length', h['content-length']);
        if (h['content-range']) res.setHeader('Content-Range', h['content-range']);
        if (h['accept-ranges']) res.setHeader('Accept-Ranges', h['accept-ranges']);
        else res.setHeader('Accept-Ranges', 'bytes');
        res.setHeader('Access-Control-Allow-Origin', '*');
        res.status(status);
        upstream.stream.pipe(res);
    } catch (e) {
        const status = e?.response?.status || e?.code || null;
        console.error(`❌ [DRIVE PROXY] fileId=${req.params.id} status=${status || 'unknown'} msg=${e.message}`);
        if (status === 404 || status === '404') {
            return res.status(404).json({ error: "Drive file not found", fileId: req.params.id });
        }
        if (status === 401 || status === 403 || status === '401' || status === '403') {
            return res.status(502).json({ error: "Drive upstream auth error", fileId: req.params.id });
        }
        return res.status(500).json({ error: "Drive proxy failure", fileId: req.params.id });
    }
});

// 4. CHARGEMENT DES SILOS (Avec protection Try/Catch)
const safeLoad = (route, path) => {
    try { app.use(route, require(path)); } 
    catch (e) { console.error(`❌ Échec chargement ${route}:`, e.message); }
};

safeLoad('/api/auth', './prof/auth/auth.prof');
safeLoad('/api/admin', './prof/admin/admin.prof');
safeLoad('/api/homework', './prof/homework/homework.prof');
safeLoad('/api/games', './prof/games/games.prof');
safeLoad('/api/learning', './prof/learning/learning.prof');
safeLoad('/api/controls', './prof/controls/controls.prof');
safeLoad('/api/exposes', './prof/exposes/exposes.prof');
safeLoad('/api/courses', './prof/courses/courses.prof');
safeLoad('/api/prof/training', './prof/training/training.prof.routes');
safeLoad('/api/prof/ai', './prof/ai/ai.prof');
safeLoad('/api/classroom', './prof/classroom/classroom.routes');
safeLoad('/api/lectures', './prof/lectures/lectures.prof');
safeLoad('/api/fiches', './prof/fiches/fiches.prof');
safeLoad('/api/productions', './prof/productions/productions.prof');
safeLoad('/api/comments', './prof/comments/comments.prof');
safeLoad('/api/revisions', './prof/revisions/revisions.prof');
safeLoad('/api/classroom', './prof/classroom/classroom.prof');
safeLoad('/api/scans', './prof/scans/scans.prof');
safeLoad('/api/structure', './prof/structure/structure.prof');
safeLoad('/api/studio', './prof/studio/studio.prof');
safeLoad('/api/training-config', './training/training.routes');

safeLoad('/api/eleve/auth', './eleve/auth/auth.eleve');
safeLoad('/api/eleve/homework', './eleve/homework/homework.eleve');
safeLoad('/api/eleve/classroom', './eleve/classroom/classroom.eleve');
safeLoad('/api/eleve/games', './eleve/games/games.eleve');
safeLoad('/api/eleve/learning', './eleve/learning/learning.eleve');
safeLoad('/api/eleve/controls', './eleve/controls/controls.eleve');
safeLoad('/api/eleve/control-recovery', './eleve/control-recovery/controlRecovery.eleve');
safeLoad('/api/eleve/exposes', './eleve/exposes/exposes.eleve');
safeLoad('/api/eleve/lectures', './eleve/lectures/lectures.eleve');
safeLoad('/api/eleve/courses', './eleve/courses/courses.eleve');
safeLoad('/api/eleve/fiches', './eleve/fiches/fiches.eleve');
safeLoad('/api/eleve/productions', './eleve/productions/productions.eleve');
safeLoad('/api/eleve/comments', './eleve/comments/comments.eleve');
safeLoad('/api/eleve/revisions', './eleve/revisions/revisions.eleve');
safeLoad('/api/eleve/chat', './eleve/chat/chat.eleve');
safeLoad('/api/eleve/dil', './eleve/dil/dil.eleve');
safeLoad('/api/web5e', './web5e/web5e.routes');

app.use('/uploads', express.static(path.join(process.cwd(), 'public', 'uploads')));

// Gestionnaire d'erreurs JSON global pour /api (évite les réponses HTML <!DOCTYPE html> sur MulterError, etc.)
app.use('/api', (err, _req, res, _next) => {
    if (!err) return res.status(500).json({ ok: false, error: 'Erreur serveur inconnue.' });
    console.error('❌ [API ERROR]:', err?.code || '', err?.message || err);
    if (err.code === 'LIMIT_FILE_SIZE') {
        return res.status(413).json({ ok: false, error: 'Fichier trop volumineux (limite serveur dépassée).' });
    }
    const status = Number(err.status || err.statusCode) || 500;
    return res.status(status >= 400 && status < 600 ? status : 500).json({
        ok: false,
        error: err.message || 'Erreur serveur lors du traitement de la requête.'
    });
});

// 5. DEMARRAGE SERVEUR + RECONNEXION MONGOOSE
const server = app.listen(port, host, () => console.log(`🏁 PRET SUR ${host}:${port}`));
server.on('error', (err) => {
    console.error(`💥 ERREUR DEMARRAGE HTTP ${host}:${port}:`, err.message);
});

const connectMongoWithRetry = async (delayMs = 10000) => {
    try {
        await mongoose.connect(process.env.MONGODB_URI);
        console.log("📂 MongoDB Connecté.");
        try {
            const { ensureEssentialIndexes } = require('./services/dbIndexes.service');
            ensureEssentialIndexes().catch((e) => console.warn('[DBIndexes] Startup warning:', e));
        } catch (e) {
            console.warn('[DBIndexes] Init error:', e);
        }
        try {
            const { ensureTestStudents } = require('./services/testStudents.service');
            ensureTestStudents().catch((e) => console.error('[TestStudents] Startup error:', e));
        } catch (e) {
            console.error('[TestStudents] Init error:', e);
        }
    } catch (err) {
        console.error("❌ Erreur Connexion MongoDB:", err);
        console.log(`⏳ Nouvelle tentative MongoDB dans ${Math.floor(delayMs / 1000)}s...`);
        if (shuttingDown) return;
        mongoRetryTimer = setTimeout(() => connectMongoWithRetry(delayMs), delayMs);
    }
};

connectMongoWithRetry();

const shutdown = async (signal) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`🛑 Arret recu (${signal}). Fermeture propre du serveur...`);
    if (mongoRetryTimer) {
        clearTimeout(mongoRetryTimer);
        mongoRetryTimer = null;
    }
    try {
        await new Promise((resolve) => server.close(() => resolve()));
    } catch (_) {}
    try {
        if (mongoose.connection.readyState !== 0) {
            await mongoose.connection.close(false);
        }
    } catch (_) {}
    process.exit(0);
};

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
