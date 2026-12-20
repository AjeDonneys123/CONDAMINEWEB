const fetch = require('node-fetch');
const { transcribeAlbertPages } = require('./albert.ocr');
const { logGeminiUsage } = require('../services/aiUsage.service');
const { assertAiWithinFreeTier } = require('../services/aiGuard.service');

const resolveGeminiApiKey = () => {
    const candidates = [
        process.env.GEMINI_API_KEY,
        process.env.GOOGLE_API_KEY,
        process.env.GOOGLE_AI_API_KEY
    ];
    for (const raw of candidates) {
        const key = String(raw || '').trim();
        if (key) return key;
    }
    return '';
};

const resolveGeminiModel = () => String(process.env.GEMINI_MODEL || 'gemini-flash-latest').trim();
const resolveAlbertApiKey = () => String(process.env.ALBERT_API_KEY || process.env.ALBERT_API_Key || process.env.ALBERT_TOKEN || '').trim();
const resolveAlbertBaseUrl = () => String(process.env.ALBERT_API_BASE_URL || 'https://albert.api.etalab.gouv.fr').trim().replace(/\/$/, '');
const resolveGroqApiKey = () => String(process.env.GROQ_API_KEY || '').trim();
const resolveGroqModel = () => String(process.env.GROQ_MODEL || 'qwen/qwen3.8-27b').trim();
let cachedAlbertModel = '';

const promptToText = (prompt) => Array.isArray(prompt)
    ? prompt.map((part) => String(part?.text || '')).join('\n\n').trim()
    : String(prompt || '').trim();

const pickAlbertModel = (models = []) => {
    const ids = (Array.isArray(models) ? models : [])
        .map((model) => String(model?.id || model?.name || '').trim())
        .filter(Boolean);
    const preferredPatterns = [
        /gemma-4-31b-it/i,
        /deepseek-v4-flash/i,
        /gpt-oss-120b/i,
        /chat|instruct|llama|mistral|qwen|gemma/i
    ];
    return preferredPatterns.map((pattern) => ids.find((id) => pattern.test(id))).find(Boolean) || ids[0] || '';
};

const resolveAlbertModel = async (apiKey, baseUrl, signal = undefined) => {
    const explicit = String(process.env.ALBERT_MODEL || '').trim();
    if (explicit) return explicit;
    if (cachedAlbertModel) return cachedAlbertModel;
    const response = await fetch(`${baseUrl}/v1/models`, {
        headers: { Authorization: `Bearer ${apiKey}` },
        ...(signal ? { signal } : {})
    });
    if (!response.ok) {
        const errText = await response.text().catch(() => '');
        throw new Error(`ALBERT_MODELS_HTTP_${response.status}: ${errText.slice(0, 300)}`);
    }
    const data = await response.json();
    cachedAlbertModel = pickAlbertModel(data?.data || data?.models || data);
    if (!cachedAlbertModel) throw new Error('ALBERT_MODEL introuvable: aucun modele disponible.');
    return cachedAlbertModel;
};

const AIEngine = {
    transcribeAlbertPages: (images) => transcribeAlbertPages(images, {
        apiKey: resolveAlbertApiKey(),
        baseUrl: resolveAlbertBaseUrl(),
        fetchImpl: fetch
    }),

    normalizeKeys: (obj) => {
        if (typeof obj !== 'object' || obj === null) return obj;
        if (Array.isArray(obj)) return obj.map(AIEngine.normalizeKeys);
        return Object.keys(obj).reduce((acc, key) => {
            acc[key.toLowerCase().trim()] = AIEngine.normalizeKeys(obj[key]);
            return acc;
        }, {});
    },

    sanitizeJSON: (text) => {
        if (!text) return null;
        const tryParse = (candidate) => {
            if (!candidate) return null;
            try { return JSON.parse(candidate); } catch (_) { return null; }
        };
        const repairJsonLike = (candidate) => String(candidate || '')
            .replace(/,\s*([}\]])/g, '$1') // trailing commas
            .replace(/\u0000/g, '')
            .trim();
        try {
            // Nettoyage agressif des balises Markdown et espaces
            let clean = text.replace(/```json/g, '').replace(/```/g, '').trim();
            const objStart = clean.indexOf('{');
            const objEnd = clean.lastIndexOf('}');
            if (objStart !== -1 && objEnd !== -1 && objEnd > objStart) {
                const rawObject = clean.substring(objStart, objEnd + 1);
                const parsedObject = tryParse(rawObject) || tryParse(repairJsonLike(rawObject));
                if (parsedObject) return AIEngine.normalizeKeys(parsedObject);
            }
            const arrStart = clean.indexOf('[');
            const arrEnd = clean.lastIndexOf(']');
            if (arrStart !== -1 && arrEnd !== -1 && arrEnd > arrStart) {
                const rawArray = clean.substring(arrStart, arrEnd + 1);
                const parsedArray = tryParse(rawArray) || tryParse(repairJsonLike(rawArray));
                if (parsedArray) return AIEngine.normalizeKeys(parsedArray);
            }
            return null;
        } catch (e) {
            console.error("❌ Erreur de parsing JSON IA:", e.message);
            return null;
        }
    },

    askAlbert: async (prompt, systemInstruction = "", options = {}) => {
        const apiKey = resolveAlbertApiKey();
        if (!apiKey) {
            if (options?.throwOnError) throw new Error('ALBERT_API_KEY manquante sur le serveur.');
            return "ERROR_KEY";
        }
        const baseUrl = resolveAlbertBaseUrl();
        const userText = promptToText(prompt);
        const inlineImages = Array.isArray(prompt)
            ? prompt
                .filter((part) => part?.inlineData?.data)
                .map((part) => {
                    const mime = String(part.inlineData.mimeType || 'image/jpeg').trim();
                    return `data:${mime};base64,${String(part.inlineData.data).trim()}`;
                })
            : [];
        const extraImages = Array.isArray(options?.images)
            ? options.images.map((url) => String(url || '').trim()).filter(Boolean)
            : [];
        const allImages = [...extraImages, ...inlineImages];
        if (!userText && allImages.length === 0) return "";
        const defaultTimeout = allImages.length > 0 ? 90000 : 60000;
        const timeoutMs = Number(options?.timeoutMs || process.env.ALBERT_API_TIMEOUT_MS || defaultTimeout);
        const effectiveTimeoutMs = Number.isFinite(timeoutMs) ? timeoutMs : defaultTimeout;
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), effectiveTimeoutMs);
        try {
            const model = String(options?.model || '').trim() || await resolveAlbertModel(apiKey, baseUrl, controller.signal);
            options.onStatus?.({
                phase: 'request',
                model,
                message: `Connexion a Albert (${model})...`
            });
            const buildBody = (includeJsonFormat) => {
                const payload = {
                    model,
                    messages: [
                        ...(String(systemInstruction || '').trim() ? [{ role: 'system', content: String(systemInstruction || '') }] : []),
                        {
                            role: 'user',
                            content: allImages.length > 0
                                ? [
                                    { type: 'text', text: userText || 'Analyse cette image.' },
                                    ...allImages.map((url) => ({ type: 'image_url', image_url: { url } }))
                                ]
                                : userText
                        }
                    ],
                    temperature: Number(options?.temperature ?? process.env.ALBERT_API_TEMPERATURE ?? 0.2),
                    max_tokens: Number(options?.maxOutputTokens ?? options?.numPredict ?? process.env.ALBERT_API_MAX_TOKENS ?? (allImages.length > 0 ? 2200 : 900))
                };
                if (includeJsonFormat && options?.responseMimeType === 'application/json') {
                    payload.response_format = { type: 'json_object' };
                }
                return payload;
            };
            const sendAlbert = async (includeJsonFormat) => fetch(`${baseUrl}/v1/chat/completions`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    Authorization: `Bearer ${apiKey}`
                },
                signal: controller.signal,
                body: JSON.stringify(buildBody(includeJsonFormat))
            });
            let response = await sendAlbert(true);
            if (!response.ok && (response.status === 400 || response.status === 422) && options?.responseMimeType === 'application/json') {
                response = await sendAlbert(false);
            }
            if (!response.ok) {
                const errText = await response.text().catch(() => '');
                throw new Error(`ALBERT_HTTP_${response.status}: ${errText.slice(0, 500)}`);
            }
            const data = await response.json();
            return String(data?.choices?.[0]?.message?.content || data?.choices?.[0]?.text || '').trim() || "[]";
        } catch (e) {
            const isTimeout = e?.name === 'AbortError' || /abort/i.test(String(e?.message || ''));
            const readable = isTimeout
                ? `Délai dépassé : Albert n'a pas répondu en ${Math.round(effectiveTimeoutMs / 1000)}s.`
                : String(e?.message || 'Erreur réseau Albert');
            console.error('AI Albert Error:', readable);
            if (options?.throwOnError) throw new Error(readable);
            return "[]";
        } finally {
            clearTimeout(timeout);
        }
    },

    askGroq: async (prompt, systemInstruction = "", options = {}) => {
        const apiKey = resolveGroqApiKey();
        if (!apiKey) throw new Error('GROQ_API_KEY manquante');
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), Number(options?.timeoutMs || 45000));
        try {
            const body = {
                model: String(options?.model || resolveGroqModel()),
                messages: [
                    ...(String(systemInstruction || '').trim() ? [{ role: 'system', content: String(systemInstruction) }] : []),
                    { role: 'user', content: promptToText(prompt) }
                ],
                temperature: Number(options?.temperature ?? 0.15),
                max_tokens: Number(options?.maxOutputTokens ?? 2400)
            };
            if (options?.responseMimeType === 'application/json') body.response_format = { type: 'json_object' };
            const response = await fetch('https://api.groq.com/openai/v1/chat/completions', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
                signal: controller.signal,
                body: JSON.stringify(body)
            });
            if (!response.ok) {
                const detail = await response.text().catch(() => '');
                throw new Error(`GROQ_HTTP_${response.status}: ${detail.slice(0, 400)}`);
            }
            const data = await response.json();
            return String(data?.choices?.[0]?.message?.content || '').trim();
        } finally {
            clearTimeout(timeout);
        }
    },

    askStream: async (prompt, systemInstruction = "", options = {}) => {
        await assertAiWithinFreeTier({ teacherId: String(options?.teacherId || '').trim() });
        const apiKey = resolveGeminiApiKey();
        if (!apiKey) throw new Error('GEMINI_API_KEY manquante');
        const model = resolveGeminiModel();
        const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:streamGenerateContent?alt=sse`;
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), Number(options?.timeoutMs || 90000));
        let answer = '';
        try {
            const response = await fetch(url, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
                signal: controller.signal,
                body: JSON.stringify({
                    contents: [{ role: 'user', parts: Array.isArray(prompt) ? prompt : [{ text: prompt }] }],
                    systemInstruction: { parts: [{ text: systemInstruction }] },
                    generationConfig: {
                        temperature: Number(options?.temperature ?? 0.25),
                        maxOutputTokens: Number(options?.maxOutputTokens ?? 1800)
                    }
                })
            });
            if (!response.ok) throw new Error(`GEMINI_STREAM_HTTP_${response.status}`);
            let buffer = '';
            for await (const chunk of response.body) {
                buffer += chunk.toString('utf8');
                const events = buffer.split('\n\n');
                buffer = events.pop() || '';
                for (const event of events) {
                    const payload = event.split('\n').find((line) => line.startsWith('data: '))?.slice(6);
                    if (!payload) continue;
                    const data = JSON.parse(payload);
                    const text = (data.candidates?.[0]?.content?.parts || []).map((part) => part.text || '').join('');
                    if (!text) continue;
                    answer += text;
                    await options.onText?.(answer, text);
                }
            }
            if (!answer.trim()) throw new Error('EMPTY_STREAM_RESPONSE');
            return answer.trim();
        } finally {
            clearTimeout(timeout);
        }
    },

    ask: async (prompt, systemInstruction = "", options = {}) => {
        const provider = String(options?.provider || process.env.AI_PROVIDER || 'gemini').toLowerCase().trim();
        if (provider === 'albert') {
            return (await AIEngine.askAlbert(prompt, systemInstruction, options)) || "[]";
        }
        if (provider === 'groq' || provider === 'qwen') {
            return (await AIEngine.askGroq(prompt, systemInstruction, options)) || "[]";
        }
        await assertAiWithinFreeTier({ teacherId: String(options?.teacherId || '').trim() });
        const apiKey = resolveGeminiApiKey();
        if (!apiKey) return "ERROR_KEY";

        const parts = Array.isArray(prompt) ? prompt : [{ text: prompt }];
        const model = resolveGeminiModel();
        const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 35000);
        
        try {
            const response = await fetch(url, { 
                method: 'POST', 
                headers: {
                    'Content-Type': 'application/json',
                    'x-goog-api-key': apiKey
                },
                signal: controller.signal,
                body: JSON.stringify({
                    contents: [{ role: "user", parts: parts }],
                    systemInstruction: { parts: [{ text: systemInstruction }] },
                    ...(options?.googleSearch ? { tools: [{ google_search: {} }] } : {}),
                    generationConfig: {
                        temperature: Number(options?.temperature ?? 0.2),
                        maxOutputTokens: Number(options?.maxOutputTokens ?? options?.numPredict ?? 4096),
                        ...(Number.isFinite(Number(options?.thinkingBudget)) ? { thinkingConfig: { thinkingBudget: Number(options.thinkingBudget) } } : {}),
                        ...(options?.responseMimeType ? { responseMimeType: String(options.responseMimeType) } : {})
                    }
                }) 
            });
            clearTimeout(timeout);
            const data = await response.json();
            if (data.error) throw new Error(data.error.message);
            let text = (data.candidates?.[0]?.content?.parts || [])
                .map((part) => String(part?.text || ''))
                .join('')
                .trim() || "[]";
            if (options?.googleSearch) {
                const groundingChunks = data.candidates?.[0]?.groundingMetadata?.groundingChunks || [];
                const groundedSources = [];
                const seenUris = new Set();
                const seenTitles = new Set();
                groundingChunks.forEach((chunk) => {
                    const uri = String(chunk?.web?.uri || '').trim();
                    const title = String(chunk?.web?.title || '').trim();
                    const titleKey = title.toLowerCase().replace(/^www\./, '').trim();
                    if (!/^https?:\/\//i.test(uri) || seenUris.has(uri) || (titleKey && seenTitles.has(titleKey))) return;
                    seenUris.add(uri);
                    if (titleKey) seenTitles.add(titleKey);
                    groundedSources.push({ uri, title: title || 'Source consultée' });
                });
                if (groundedSources.length) {
                    const orderedSources = groundedSources.sort((left, right) => {
                        const leftWikipedia = /wikipedia/i.test(`${left.title} ${left.uri}`) ? 0 : 1;
                        const rightWikipedia = /wikipedia/i.test(`${right.title} ${right.uri}`) ? 0 : 1;
                        return leftWikipedia - rightWikipedia;
                    });
                    const sourceList = orderedSources
                        .slice(0, Math.max(1, Number(options?.maxGroundedSources || 5)))
                        .map((source, index) => `${index + 1}. ${source.title}\n${source.uri}`)
                        .join('\n\n');
                    text = `${text}\n\nSources réellement consultées par Gemini :\n${sourceList}`;
                }
            }
            await logGeminiUsage({
                teacherId: String(options?.teacherId || '').trim(),
                source: 'central',
                model,
                usageMetadata: data?.usageMetadata,
                route: String(options?.route || '').trim(),
                feature: String(options?.feature || '').trim(),
                prompt,
                systemInstruction,
                responseText: text,
                status: 'success'
            });
            return text;
        } catch (e) { 
            clearTimeout(timeout);
            console.error("AI Core Error:", e.message);
            await logGeminiUsage({
                teacherId: String(options?.teacherId || '').trim(),
                source: 'central',
                model,
                route: String(options?.route || '').trim(),
                feature: String(options?.feature || '').trim(),
                prompt,
                systemInstruction,
                status: 'error',
                errorMessage: e.message || 'AI core error'
            });
            return "[]"; 
        }
    }
};

module.exports = AIEngine;
