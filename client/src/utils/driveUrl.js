const API_PROXY_RE = /\/api\/(?:prof\/)?structure\/proxy\/([^/?#]+)/i;
const API_RAW_RE = /\/api\/proxy\/([^/?#]+)/i;
const GOOGLE_FILE_RE = /drive\.google\.com\/file\/d\/([^/?#]+)/i;
const GOOGLE_UC_RE = /[?&]id=([^&#]+)/i;
const DEFAULT_BACKEND_ORIGIN = 'https://hgeoentraineur.onrender.com';

function getBackendOrigin() {
    if (typeof window === 'undefined') return '';
    const origin = String(window.location.origin || '').trim();
    const host = String(window.location.hostname || '').trim().toLowerCase();
    if (host.includes('vercel.app')) return DEFAULT_BACKEND_ORIGIN;
    return origin;
}

export function extractDriveFileId(url) {
    if (!url || typeof url !== 'string') return null;

    const raw = url.trim();
    if (!raw) return null;

    let match = raw.match(API_RAW_RE);
    if (match?.[1]) return decodeURIComponent(match[1]);

    match = raw.match(API_PROXY_RE);
    if (match?.[1]) return decodeURIComponent(match[1]);

    match = raw.match(GOOGLE_FILE_RE);
    if (match?.[1]) return decodeURIComponent(match[1]);

    if (raw.includes('googleusercontent.com') || raw.includes('googleapis.com') || raw.includes('drive.google.com/uc')) {
        match = raw.match(GOOGLE_UC_RE);
        if (match?.[1]) return decodeURIComponent(match[1]);
    }

    return null;
}

export function resolveDriveAssetUrl(url) {
    if (!url || typeof url !== 'string') return "";

    const raw = url.trim();
    if (!raw) return "";
    if (raw.startsWith('blob:') || raw.startsWith('data:')) return raw;
    if (raw.startsWith('/api/proxy/')) return raw;
    if (raw.startsWith('/uploads/')) return raw;

    const id = extractDriveFileId(raw);
    if (!id) {
        // A YouTube or direct HTTPS link is already playable and is not a
        // malformed Drive URL. Only warn for values that actually claim to be
        // Drive links, otherwise the console is flooded during publication.
        if (/drive\.google\.com|googleusercontent\.com|googleapis\.com/i.test(raw)) {
            console.warn(`[driveUrl] Unable to extract fileId from: ${raw}`);
        }
        return raw;
    }
    return `/api/proxy/${id}`;
}

export function resolveDriveVideoUrl(url) {
    if (!url || typeof url !== 'string') return "";
    const raw = url.trim();
    if (!raw) return "";
    if (raw.startsWith('blob:') || raw.startsWith('data:')) return raw;
    if (raw.startsWith('/api/proxy/')) return raw;

    const id = extractDriveFileId(raw);
    if (!id) return raw;

    // For video playback, prefer direct Google file stream when possible.
    // This avoids routing all bytes through the app proxy (can stutter on small servers).
    return `https://drive.google.com/uc?export=download&id=${encodeURIComponent(id)}`;
}

export function resolveBackendAssetUrl(url) {
    if (!url || typeof url !== 'string') return "";
    const raw = url.trim();
    if (!raw) return "";
    if (/^https?:\/\//i.test(raw) || raw.startsWith('blob:') || raw.startsWith('data:')) return raw;
    if (raw.startsWith('/uploads/')) {
        const backendOrigin = getBackendOrigin();
        return backendOrigin ? `${backendOrigin}${raw}` : raw;
    }
    return raw;
}

export function resolveDirectApiUrl(apiPath) {
    const cleanPath = String(apiPath || '').trim();
    if (!cleanPath || /^https?:\/\//i.test(cleanPath)) return cleanPath;
    if (typeof window === 'undefined') return cleanPath;
    const host = String(window.location.hostname || '').trim().toLowerCase();
    const isLocal = host === 'localhost'
        || host === '127.0.0.1'
        || /^192\.168\.|^10\.|^172\.(?:1[6-9]|2\d|3[0-1])\./.test(host);
    if (isLocal || host.includes('onrender.com')) return cleanPath;
    return `${DEFAULT_BACKEND_ORIGIN}${cleanPath.startsWith('/') ? cleanPath : `/${cleanPath}`}`;
}

export async function postMediaUpload(apiPath, formData) {
    const directUrl = resolveDirectApiUrl(apiPath);
    let response;
    try {
        response = await fetch(directUrl, { method: 'POST', body: formData });
    } catch (directError) {
        if (directUrl !== apiPath) {
            response = await fetch(apiPath, { method: 'POST', body: formData });
        } else {
            throw directError;
        }
    }

    const rawText = await response.text();
    let result = null;
    try {
        result = rawText ? JSON.parse(rawText) : null;
    } catch (_) {
        result = null;
    }

    if (!response.ok || !result || !result.url) {
        if (result?.error) throw new Error(result.error);
        if (response.status === 413) {
            throw new Error('Vidéo trop volumineuse pour le serveur (limite 100 Mo). Compresse légèrement le fichier MP4 et réessaie.');
        }
        if ([502, 503, 504, 524].includes(response.status)) {
            throw new Error(`Le serveur met trop de temps à répondre (HTTP ${response.status}). Patiente quelques secondes et réessaie.`);
        }
        throw new Error(`Import impossible (HTTP ${response.status || 'réseau'}).`);
    }

    return result;
}
