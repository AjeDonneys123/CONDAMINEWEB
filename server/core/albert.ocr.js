const LIGHTONOCR_MODEL = 'lightonai/LightOnOCR-3-4B';

function readPage(body) {
    const pages = body?.pages;
    if (!Array.isArray(pages) || pages.length !== 1 || pages[0]?.index !== 0 || typeof pages[0].markdown !== 'string') {
        throw new Error('Réponse LightOnOCR invalide.');
    }
    if (body.model && body.model.toLowerCase() !== LIGHTONOCR_MODEL.toLowerCase()) {
        throw new Error('Albert n’a pas utilisé le modèle LightOnOCR attendu.');
    }
    const text = pages[0].markdown.trim();
    if (!/[\p{L}\p{N}]/u.test(text.replace(/\[(?:illisible|illegible|unreadable|incompris|[^\]]*\?)\]/gi, ''))) {
        throw new Error('LightOnOCR n’a pas pu lire cette page.');
    }
    return text;
}

async function transcribeAlbertPages(images, { apiKey, baseUrl, fetchImpl, timeoutMs = 55000 }) {
    if (!apiKey) throw new Error('Clé Albert manquante sur le serveur.');
    if (!Array.isArray(images) || images.length === 0 || images.some((image) => !image)) {
        throw new Error('Une page de la copie est manquante.');
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const texts = Array(images.length);
    let cursor = 0;
    const worker = async () => {
        while (cursor < images.length && !controller.signal.aborted) {
            const index = cursor++;
            try {
                const response = await fetchImpl(`${baseUrl}/v1/ocr`, {
                    method: 'POST',
                    headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        model: LIGHTONOCR_MODEL,
                        document: { type: 'image_url', image_url: `data:image/jpeg;base64,${images[index]}` }
                    }),
                    signal: controller.signal
                });
                if (!response.ok) throw new Error(`Albert OCR : HTTP ${response.status}.`);
                texts[index] = readPage(await response.json());
            } catch (error) {
                throw new Error(`Page ${index + 1} : ${error.name === 'AbortError' ? 'délai LightOnOCR dépassé.' : error.message}`);
            }
        }
    };
    try {
        await Promise.all(Array.from({ length: Math.min(images.length, 2) }, worker));
        if (controller.signal.aborted) throw new Error('Délai LightOnOCR dépassé.');
        return texts.map((value, index) => images.length === 1 ? value : `--- Page ${index + 1} ---\n${value}`).join('\n\n');
    } finally {
        clearTimeout(timer);
        controller.abort();
    }
}

module.exports = { LIGHTONOCR_MODEL, transcribeAlbertPages };
