const SUNO_UUID_RE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
const SUNO_HOST_RE = /^(?:www\.|app\.)?suno\.(?:com|ai)$/i;

export function extractRawUrlFromInput(input = '') {
    const trimmed = String(input || '').trim();
    if (!trimmed) return '';
    const iframeSrc = trimmed.match(/<iframe[^>]+src=["']([^"']+)["']/i);
    const candidate = String(iframeSrc?.[1] || trimmed).trim();
    if (/^(?:www\.|app\.)?suno\.(?:com|ai)\//i.test(candidate)) {
        return `https://${candidate}`;
    }
    return candidate;
}

export function parseSunoUrl(input = '') {
    const raw = extractRawUrlFromInput(input);
    if (!raw) return null;
    let parsed;
    try {
        parsed = new URL(raw);
    } catch (_) {
        return null;
    }
    if (!/^https?:$/i.test(parsed.protocol)) return null;
    if (!SUNO_HOST_RE.test(parsed.hostname)) return null;
    const pathname = String(parsed.pathname || '');
    if (/\.(mp3|wav|ogg|m4a|mp4|webm)$/i.test(pathname)) return null;

    const idMatch = pathname.match(/(?:\/(?:song|embed|track))\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i)
        || pathname.match(SUNO_UUID_RE);
    if (idMatch) {
        const songId = (idMatch[1] || idMatch[0]).toLowerCase();
        return {
            kind: 'embed',
            songId,
            embedUrl: `https://suno.com/embed/${songId}`,
            songUrl: `https://suno.com/song/${songId}`
        };
    }

    if (/^\/s\/[a-z0-9_-]{4,40}\/?$/i.test(pathname)) {
        return {
            kind: 'short',
            url: parsed.toString()
        };
    }

    return null;
}

export function getSunoEmbedUrl(mediaOrUrl) {
    const rawUrl = typeof mediaOrUrl === 'string' ? mediaOrUrl : String(mediaOrUrl?.url || '');
    const parsed = parseSunoUrl(rawUrl);
    return parsed?.kind === 'embed' ? parsed.embedUrl : '';
}

export function getSunoSongUrl(mediaOrUrl) {
    const rawUrl = typeof mediaOrUrl === 'string' ? mediaOrUrl : String(mediaOrUrl?.url || '');
    const parsed = parseSunoUrl(rawUrl);
    return parsed?.kind === 'embed' ? parsed.songUrl : '';
}

export function isSunoEmbedMedia(media) {
    if (!media) return false;
    if (String(media.type || '').trim().toLowerCase() === 'suno/embed') {
        return Boolean(getSunoEmbedUrl(media));
    }
    return Boolean(getSunoEmbedUrl(media));
}

