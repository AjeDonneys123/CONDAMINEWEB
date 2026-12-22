// @signatures: ProfScansRouter, sessions, upload
const express = require('express');
const router = express.Router();
const crypto = require('crypto');
const mongoose = require('mongoose');
const { ScanSession, Student, ClassroomScan, Classroom } = require('../models/prof.models');
const ProfDrive = require('../core/drive.prof');
const ScanAI = require('../../domains/scans/ai/scan.ai');
const MistakeService = require('../../services/mistake.service');
const multer = require('multer');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Readable } = require('stream');
const StructureDrive = require('../../domains/structure/experts/structure.drive');
let sharpLib = null;
try {
    sharpLib = require('sharp');
} catch (_) {
    sharpLib = null;
}

const ScanSessionShare = mongoose.models.ScanSessionShare || mongoose.model('ScanSessionShare', new mongoose.Schema({
    token: { type: String, required: true, unique: true, index: true },
    sessionId: { type: mongoose.Schema.Types.ObjectId, ref: 'ScanSession', required: true, index: true },
    imageCodes: { type: mongoose.Schema.Types.Mixed, default: () => ({}) },
    maskTopPct: { type: Number, default: 12, min: 0, max: 35 },
    anonymousMap: { type: mongoose.Schema.Types.Mixed, default: () => ({}) },
    createdAt: { type: Date, default: Date.now },
    expiresAt: { type: Date, required: true, index: { expires: 0 } }
}));

const DEFAULT_ANONYMIZE_MASK_TOP_PCT = 12;

function sanitizeMaskTopPct(value) {
    if (value === undefined || value === null || value === '') return DEFAULT_ANONYMIZE_MASK_TOP_PCT;
    const n = Number(value);
    if (!Number.isFinite(n)) return DEFAULT_ANONYMIZE_MASK_TOP_PCT;
    return Math.max(0, Math.min(35, Math.round(n)));
}

function anonymizeShareTitle(title = '', copiesMeta = []) {
    let raw = String(title || 'Devoir').trim();
    if (!raw) return 'Devoir';
    // Strip auto-generated " · Prénom NOM, ..." suffixes from ClassroomScan sync titles
    if (raw.includes('·')) {
        const [head, ...restParts] = raw.split('·');
        const rest = restParts.join('·').trim();
        const hasKnownNameInRest = (Array.isArray(copiesMeta) ? copiesMeta : []).some((c) => {
            const name = String(c?.studentName || '').trim();
            if (!name || !c?.hasKnownStudent) return false;
            const tokens = name.split(/\s+/).filter((t) => t.length >= 3);
            return tokens.some((t) => rest.toLowerCase().includes(t.toLowerCase()));
        });
        if (hasKnownNameInRest || /\(\+\d+\)/.test(rest)) {
            raw = head.trim() || 'Devoir';
        }
    }
    // Strip any remaining known student names from the title
    (Array.isArray(copiesMeta) ? copiesMeta : []).forEach((c) => {
        if (!c?.hasKnownStudent || !c?.studentName) return;
        const escaped = String(c.studentName).trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        if (escaped) raw = raw.replace(new RegExp(escaped, 'ig'), '').trim();
    });
    return raw.replace(/[\s·\-–—,]+$/g, '').trim() || 'Devoir';
}

function buildAnonymousMapFromCopies(copiesMeta = []) {
    const out = {};
    (Array.isArray(copiesMeta) ? copiesMeta : []).forEach((copy) => {
        const idx = Number(copy?.copyIndex || 0);
        if (!idx) return;
        out[String(idx)] = {
            copyIndex: idx,
            anonymousLabel: `Élève #${idx}`,
            primaryUrl: String(copy.url || ''),
            pageUrls: Array.isArray(copy.pageUrls) ? copy.pageUrls : [String(copy.url || '')].filter(Boolean),
            pageCount: Math.max(1, Number(copy.pageCount || copy.pageUrls?.length || 1)),
            studentId: copy.studentId || null,
            studentName: copy.hasKnownStudent ? String(copy.studentName || '').trim() : '',
            hasKnownStudent: Boolean(copy.hasKnownStudent)
        };
    });
    return out;
}

function isAnonymousPlaceholderName(name = '') {
    const clean = norm(name);
    if (!clean || clean === 'inconnu' || clean === 'anonyme') return true;
    return /^(?:eleve|anonyme|copie|etudiant|student)\s*n?\s*#?\s*\d+$/.test(clean)
        || /^#?\d+$/.test(clean);
}

const SHARE_CACHE_DIR = path.join(os.tmpdir(), 'conda-scan-share-cache');
try { fs.mkdirSync(SHARE_CACHE_DIR, { recursive: true }); } catch (_) {}
const shareImageMemCache = new Map(); // cacheKey -> { buf, ts }
const shareImageInFlight = new Map(); // cacheKey -> Promise<Buffer>
const SHARE_MEM_CACHE_MAX = 120;
const CHATGPT_BATCH_SIZE = 6;
const VERIFY_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function makeImageVerificationCode() {
    const bytes = crypto.randomBytes(4);
    let out = '';
    for (let i = 0; i < 4; i += 1) {
        out += VERIFY_ALPHABET[bytes[i] % VERIFY_ALPHABET.length];
    }
    return out;
}

function normalizeVerificationCode(value = '') {
    return String(value || '').toUpperCase().replace(/[^A-Z0-9]/g, '').trim();
}

function ensureShareImageCodes(existingCodes = {}, copyCount = 0) {
    const next = { ...(existingCodes && typeof existingCodes === 'object' ? existingCodes : {}) };
    let changed = false;
    for (let i = 0; i < copyCount; i += 1) {
        const key = `copy:${i}`;
        if (!normalizeVerificationCode(next[key])) {
            next[key] = makeImageVerificationCode();
            changed = true;
        }
    }
    return { codes: next, changed };
}

// 5x7 pixel-bitmap font so verification banners render crisply on any OS
// (macOS, Render Linux, Docker) with zero system font dependency.
const PIXEL_FONT_5X7 = {
    '0': ['01110','10001','10011','10101','11001','10001','01110'],
    '1': ['00100','01100','00100','00100','00100','00100','01110'],
    '2': ['01110','10001','00001','00110','01000','10000','11111'],
    '3': ['11110','00001','00001','01110','00001','00001','11110'],
    '4': ['00010','00110','01010','10010','11111','00010','00010'],
    '5': ['11111','10000','11110','00001','00001','10001','01110'],
    '6': ['01110','10000','11110','10001','10001','10001','01110'],
    '7': ['11111','00001','00010','00100','01000','01000','01000'],
    '8': ['01110','10001','10001','01110','10001','10001','01110'],
    '9': ['01110','10001','10001','01111','00001','00001','01110'],
    'A': ['01110','10001','10001','11111','10001','10001','10001'],
    'B': ['11110','10001','10001','11110','10001','10001','11110'],
    'C': ['01110','10001','10000','10000','10000','10001','01110'],
    'D': ['11100','10010','10001','10001','10001','10010','11100'],
    'E': ['11111','10000','10000','11110','10000','10000','11111'],
    'F': ['11111','10000','10000','11110','10000','10000','10000'],
    'G': ['01110','10001','10000','10111','10001','10001','01110'],
    'H': ['10001','10001','10001','11111','10001','10001','10001'],
    'I': ['01110','00100','00100','00100','00100','00100','01110'],
    'J': ['00111','00010','00010','00010','10010','10010','01100'],
    'K': ['10001','10010','10100','11000','10100','10010','10001'],
    'L': ['10000','10000','10000','10000','10000','10000','11111'],
    'M': ['10001','11011','10101','10001','10001','10001','10001'],
    'N': ['10001','11001','10101','10011','10001','10001','10001'],
    'O': ['01110','10001','10001','10001','10001','10001','01110'],
    'P': ['11110','10001','10001','11110','10000','10000','10000'],
    'Q': ['01110','10001','10001','10001','10101','10010','01101'],
    'R': ['11110','10001','10001','11110','10100','10010','10001'],
    'S': ['01111','10000','10000','01110','00001','00001','11110'],
    'T': ['11111','00100','00100','00100','00100','00100','00100'],
    'U': ['10001','10001','10001','10001','10001','10001','01110'],
    'V': ['10001','10001','10001','10001','10001','01010','00100'],
    'W': ['10001','10001','10001','10001','10101','11011','10001'],
    'X': ['10001','10001','01010','00100','01010','10001','10001'],
    'Y': ['10001','10001','01010','00100','00100','00100','00100'],
    'Z': ['11111','00001','00010','00100','01000','10000','11111'],
    ':': ['00000','00100','00100','00000','00100','00100','00000'],
    '-': ['00000','00000','00000','11111','00000','00000','00000'],
    '#': ['01010','11111','01010','01010','11111','01010','00000'],
    '/': ['00001','00010','00010','00100','01000','01000','10000'],
    ' ': ['00000','00000','00000','00000','00000','00000','00000']
};

function buildVerificationBannerSvg(leftText = '', rightText = '', width = 1200, height = 48) {
    const safeWidth = Math.max(320, Math.min(2400, Number(width || 1200)));
    const scale = safeWidth >= 700 ? 4 : 3;
    const topPad = Math.floor((height - 7 * scale) / 2);
    const renderGlyphs = (raw, startX, fill) => {
        const str = String(raw || '').toUpperCase();
        const rects = [];
        let cursorX = startX;
        for (const ch of str) {
            const glyph = PIXEL_FONT_5X7[ch] || PIXEL_FONT_5X7[' '];
            for (let row = 0; row < 7; row += 1) {
                for (let col = 0; col < 5; col += 1) {
                    if (glyph[row][col] === '1') {
                        rects.push(`<rect x="${cursorX + col * scale}" y="${topPad + row * scale}" width="${scale}" height="${scale}" fill="${fill}"/>`);
                    }
                }
            }
            cursorX += 6 * scale;
        }
        return rects.join('');
    };
    const rightLenPx = String(rightText || '').length * 6 * scale;
    const rightX = Math.max(16, safeWidth - rightLenPx - 18);
    return Buffer.from(
        `<svg xmlns="http://www.w3.org/2000/svg" width="${safeWidth}" height="${height}">`
        + `<rect width="${safeWidth}" height="${height}" fill="#0f172a"/>`
        + `<rect x="0" y="${height - 3}" width="${safeWidth}" height="3" fill="#38bdf8"/>`
        + renderGlyphs(leftText, 18, '#f8fafc')
        + renderGlyphs(rightText, rightX, '#fde047')
        + `</svg>`
    );
}

function buildRedactionOverlaySvg(labelText = 'NOM MASQUE', width = 1200, height = 160) {
    const safeWidth = Math.max(320, Math.min(2400, Number(width || 1200)));
    const safeHeight = Math.max(36, Math.min(800, Number(height || 160)));
    const scale = safeWidth >= 700 ? 4 : 3;
    const str = String(labelText || 'NOM MASQUE').toUpperCase();
    const totalTextPx = str.length * 6 * scale;
    const startX = Math.max(16, Math.floor((safeWidth - totalTextPx) / 2));
    const topPad = Math.max(8, Math.floor((safeHeight - 7 * scale) / 2));
    const rects = [];
    let cursorX = startX;
    for (const ch of str) {
        const glyph = PIXEL_FONT_5X7[ch] || PIXEL_FONT_5X7[' '];
        for (let row = 0; row < 7; row += 1) {
            for (let col = 0; col < 5; col += 1) {
                if (glyph[row][col] === '1') {
                    rects.push(`<rect x="${cursorX + col * scale}" y="${topPad + row * scale}" width="${scale}" height="${scale}" fill="#94a3b8"/>`);
                }
            }
        }
        cursorX += 6 * scale;
    }
    return Buffer.from(
        `<svg xmlns="http://www.w3.org/2000/svg" width="${safeWidth}" height="${safeHeight}">`
        + `<rect width="${safeWidth}" height="${safeHeight}" fill="#1e293b"/>`
        + `<rect x="0" y="${safeHeight - 3}" width="${safeWidth}" height="3" fill="#475569"/>`
        + rects.join('')
        + `</svg>`
    );
}

function shareCacheKey(token, kind, idx, code = '', maskTopPct = DEFAULT_ANONYMIZE_MASK_TOP_PCT, anonLabel = '') {
    const safeToken = String(token || '').replace(/[^a-zA-Z0-9_-]/g, '');
    const safeKind = kind === 'subject' ? 'subject' : 'copy';
    const safeCode = normalizeVerificationCode(code) || 'plain';
    const safeMask = safeKind === 'copy' ? `m${sanitizeMaskTopPct(maskTopPct)}` : 'm0';
    const safeAnon = safeKind === 'copy' && anonLabel ? `_${String(anonLabel).replace(/[^a-zA-Z0-9]/g, '')}` : '';
    return `${safeToken}_${safeKind}_${idx}_${safeCode}_${safeMask}${safeAnon}`;
}

function readShareCacheBuffer(key) {
    const mem = shareImageMemCache.get(key);
    if (mem?.buf) {
        mem.ts = Date.now();
        return mem.buf;
    }
    const diskPath = path.join(SHARE_CACHE_DIR, `${key}.jpg`);
    try {
        if (fs.existsSync(diskPath)) {
            const buf = fs.readFileSync(diskPath);
            if (buf && buf.length > 0) {
                writeShareMemCache(key, buf);
                return buf;
            }
        }
    } catch (_) {}
    return null;
}

function writeShareMemCache(key, buf) {
    if (!buf || !buf.length) return;
    shareImageMemCache.set(key, { buf, ts: Date.now() });
    if (shareImageMemCache.size > SHARE_MEM_CACHE_MAX) {
        let oldestKey = null;
        let oldestTs = Infinity;
        for (const [k, entry] of shareImageMemCache.entries()) {
            if (entry.ts < oldestTs) {
                oldestTs = entry.ts;
                oldestKey = k;
            }
        }
        if (oldestKey) shareImageMemCache.delete(oldestKey);
    }
}

function writeShareCacheBuffer(key, buf) {
    if (!buf || !buf.length) return;
    writeShareMemCache(key, buf);
    const diskPath = path.join(SHARE_CACHE_DIR, `${key}.jpg`);
    try { fs.writeFileSync(diskPath, buf); } catch (_) {}
}

async function downloadDriveBufferWithRetry(driveId) {
    let lastErr = null;
    for (let attempt = 0; attempt < 2; attempt += 1) {
        try {
            let stream = null;
            try {
                stream = await ProfDrive.getFileStream(driveId);
            } catch (_) {
                stream = await StructureDrive.getFileStream(driveId);
            }
            const buf = await streamToBuffer(stream);
            if (buf && buf.length > 0) return buf;
            throw new Error('Image Drive vide');
        } catch (e) {
            lastErr = e;
            if (attempt === 0) await new Promise((r) => setTimeout(r, 350));
        }
    }
    throw lastErr || new Error('Téléchargement Drive impossible');
}

async function getOrBuildShareImageBuffer({
    token,
    session,
    kind,
    idx,
    code = '',
    maskTopPct = DEFAULT_ANONYMIZE_MASK_TOP_PCT,
    anonNumber = null,
    pageTag = '',
    classroomUrlSet = null
}) {
    const list = kind === 'subject'
        ? (Array.isArray(session?.subjectUrls) ? session.subjectUrls : [])
        : (Array.isArray(session?.copyUrls) ? session.copyUrls : []);
    if (!Number.isInteger(idx) || idx < 0 || idx >= list.length) {
        const err = new Error('Image introuvable');
        err.status = 404;
        throw err;
    }
    const targetUrl = String(list[idx] || '').trim();
    const driveId = proxyUrlToDriveId(targetUrl);
    if (!driveId) {
        const err = new Error('Drive ID introuvable');
        err.status = 404;
        throw err;
    }
    const verifCode = kind === 'copy' ? normalizeVerificationCode(code) : '';
    const safeMaskPct = kind === 'copy' ? sanitizeMaskTopPct(maskTopPct) : 0;
    const studentNum = Number.isInteger(Number(anonNumber)) && Number(anonNumber) > 0 ? Number(anonNumber) : (idx + 1);
    const leftBannerLabel = pageTag ? `ELEVE #${studentNum} ${pageTag}` : `ELEVE #${studentNum}`;
    const cacheKey = shareCacheKey(token, kind, idx, verifCode, safeMaskPct, leftBannerLabel);
    const cached = readShareCacheBuffer(cacheKey);
    if (cached) return cached;

    if (shareImageInFlight.has(cacheKey)) {
        return shareImageInFlight.get(cacheKey);
    }

    const workPromise = (async () => {
        const rawBuf = await downloadDriveBufferWithRetry(driveId);
        let outBuf = rawBuf;
        if (sharpLib) {
            try {
                const isClassroomCopy = kind === 'copy' && (
                    classroomUrlSet instanceof Set
                        ? classroomUrlSet.has(targetUrl)
                        : Boolean(await ClassroomScan.exists({ imageUrl: targetUrl }))
                );
                const meta = await sharpLib(rawBuf, { failOnError: false }).metadata();
                let pipeline = sharpLib(rawBuf, { failOnError: false }).rotate();
                if (isClassroomCopy && Number(meta?.width || 0) > Number(meta?.height || 0)) {
                    pipeline = sharpLib(rawBuf, { failOnError: false }).rotate(-90);
                }
                const resized = await pipeline
                    .resize({ width: 1500, height: 1500, fit: 'inside', withoutEnlargement: true })
                    .toBuffer({ resolveWithObject: true });

                const imgWidth = resized.info.width || 1200;
                const imgHeight = resized.info.height || 1500;

                if (kind === 'copy') {
                    const bannerHeight = 48;
                    const maskHeight = safeMaskPct > 0
                        ? Math.max(40, Math.round((imgHeight * safeMaskPct) / 100))
                        : 0;
                    let workingBuf = resized.data;
                    if (maskHeight > 0) {
                        workingBuf = await sharpLib(workingBuf, { failOnError: false })
                            .composite([{
                                input: buildRedactionOverlaySvg(
                                    `NOM MASQUE - ELEVE #${studentNum}`,
                                    imgWidth,
                                    maskHeight
                                ),
                                top: 0,
                                left: 0
                            }])
                            .toBuffer();
                    }
                    let finalPipe = sharpLib(workingBuf, { failOnError: false });
                    if (verifCode) {
                        finalPipe = finalPipe
                            .extend({
                                top: bannerHeight,
                                bottom: 0,
                                left: 0,
                                right: 0,
                                background: '#0f172a'
                            })
                            .composite([{
                                input: buildVerificationBannerSvg(
                                    leftBannerLabel,
                                    `CODE ${verifCode}`,
                                    imgWidth,
                                    bannerHeight
                                ),
                                top: 0,
                                left: 0
                            }]);
                    }
                    outBuf = await finalPipe.jpeg({ quality: 84 }).toBuffer();
                } else {
                    outBuf = await sharpLib(resized.data, { failOnError: false })
                        .jpeg({ quality: 84 })
                        .toBuffer();
                }
            } catch (sharpErr) {
                console.warn('[scans share image] sharp pipeline error:', sharpErr?.message || sharpErr);
                outBuf = rawBuf;
            }
        }
        writeShareCacheBuffer(cacheKey, outBuf);
        return outBuf;
    })();

    shareImageInFlight.set(cacheKey, workPromise);
    try {
        return await workPromise;
    } finally {
        shareImageInFlight.delete(cacheKey);
    }
}

function buildCopyMetaByUrlIndex(copiesMeta = []) {
    const map = new Map();
    (Array.isArray(copiesMeta) ? copiesMeta : []).forEach((copy) => {
        const pages = Array.isArray(copy.pages) && copy.pages.length > 0
            ? copy.pages
            : [{ pageNumber: 1, urlIndex: copy.copyIndex - 1 }];
        pages.forEach((p) => {
            map.set(Number(p.urlIndex), {
                anonNumber: Number(copy.copyIndex),
                pageTag: pages.length > 1 ? `P${p.pageNumber}/${pages.length}` : ''
            });
        });
    });
    return map;
}

function resolveBatchSlice(copiesMeta = [], rawFrom = null, rawTo = null) {
    const list = Array.isArray(copiesMeta) ? copiesMeta : [];
    const total = list.length;
    if (total === 0) {
        return { isSliced: false, from: 1, to: 0, copies: [], urlIndexSet: null };
    }
    const parsedFrom = Number(rawFrom);
    const parsedTo = Number(rawTo);
    const hasFrom = Number.isInteger(parsedFrom) && parsedFrom >= 1;
    const hasTo = Number.isInteger(parsedTo) && parsedTo >= 1;
    if (!hasFrom && !hasTo) {
        return { isSliced: false, from: 1, to: total, copies: list, urlIndexSet: null };
    }
    const from = Math.max(1, Math.min(total, hasFrom ? parsedFrom : 1));
    const to = Math.max(from, Math.min(total, hasTo ? parsedTo : total));
    const isSliced = !(from === 1 && to === total);
    const copies = isSliced
        ? list.filter((c) => Number(c.copyIndex) >= from && Number(c.copyIndex) <= to)
        : list;
    const urlIndexSet = isSliced
        ? new Set(
            copies.flatMap((c) => (Array.isArray(c.pages) && c.pages.length > 0
                ? c.pages.map((p) => Number(p.urlIndex)).filter((n) => Number.isInteger(n) && n >= 0)
                : [Number(c.copyIndex) - 1]))
        )
        : null;
    return { isSliced, from, to, copies, urlIndexSet };
}

async function prewarmShareSessionImages({
    token,
    session,
    imageCodes = {},
    maskTopPct = DEFAULT_ANONYMIZE_MASK_TOP_PCT,
    copiesMeta = null,
    onlyCopyUrlIndexes = null
}) {
    const subjects = Array.isArray(session?.subjectUrls) ? session.subjectUrls : [];
    const copies = Array.isArray(session?.copyUrls) ? session.copyUrls : [];
    const classroomScans = copies.length > 0
        ? await ClassroomScan.find({ imageUrl: { $in: copies } }, 'imageUrl').lean().catch(() => [])
        : [];
    const classroomUrlSet = new Set(classroomScans.map((s) => String(s?.imageUrl || '').trim()).filter(Boolean));
    const resolvedMeta = Array.isArray(copiesMeta) ? copiesMeta : await loadCopyMetaForSession(session);
    const metaByIdx = buildCopyMetaByUrlIndex(resolvedMeta);
    const tasks = [
        ...subjects.map((_u, idx) => ({ kind: 'subject', idx, code: '', anonNumber: null, pageTag: '' })),
        ...copies
            .map((_u, idx) => {
                if (onlyCopyUrlIndexes instanceof Set && !onlyCopyUrlIndexes.has(idx)) return null;
                const info = metaByIdx.get(idx) || { anonNumber: idx + 1, pageTag: '' };
                return {
                    kind: 'copy',
                    idx,
                    code: imageCodes[`copy:${idx}`] || '',
                    anonNumber: info.anonNumber,
                    pageTag: info.pageTag
                };
            })
            .filter(Boolean)
    ];
    let readyCount = 0;
    const failedImages = [];
    const concurrency = 5;
    let cursor = 0;
    const worker = async () => {
        while (cursor < tasks.length) {
            const current = tasks[cursor];
            cursor += 1;
            try {
                await getOrBuildShareImageBuffer({
                    token,
                    session,
                    kind: current.kind,
                    idx: current.idx,
                    code: current.code,
                    maskTopPct,
                    anonNumber: current.anonNumber,
                    pageTag: current.pageTag,
                    classroomUrlSet
                });
                readyCount += 1;
            } catch (e) {
                failedImages.push({
                    kind: current.kind,
                    index: current.idx + 1,
                    error: String(e?.message || 'Erreur image')
                });
            }
        }
    };
    await Promise.all(Array.from({ length: Math.min(concurrency, Math.max(1, tasks.length)) }, worker));
    return {
        totalImages: tasks.length,
        readyCount,
        failedImages
    };
}

function resolvePublicOrigin(req) {
    const envBase = String(process.env.PUBLIC_BASE_URL || process.env.RENDER_EXTERNAL_URL || '').trim().replace(/\/+$/, '');
    if (envBase && /^https?:\/\//i.test(envBase)) return envBase;
    const rawHost = String(req.get('x-forwarded-host') || req.get('host') || '').split(',')[0].trim();
    const rawProto = String(req.get('x-forwarded-proto') || req.protocol || 'https').split(',')[0].trim().toLowerCase();
    const isLocal = /^(localhost|127\.0\.0\.1)(:\d+)?$/i.test(rawHost);
    const proto = isLocal ? (rawProto || 'http') : 'https';
    return `${proto}://${rawHost}`;
}

function escapeShareHtml(value = '') {
    return String(value || '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#039;');
}

const upload = multer({ dest: 'public/uploads/temp' });
const defaultAiInstructions = `Objectif prioritaire: comprendre le sens réel de ce que l'élève a écrit.
Ne pas corriger l'orthographe pour l'instant.
Rester proche des mots originaux quand ils sont lisibles.`;

/**
 * 📸 BLOC PROF : LOGIQUE SCANS (/api/scans)
 */

const TERM2_START_DATE = new Date('2026-11-30T00:00:00.000Z');

function buildClassroomAssignmentKey(scan = {}) {
    const classPart = String(scan.classId || scan.className || 'no-class').trim();
    const assignmentPart = String(scan.assignmentInstanceId || '').trim()
        || `hw_${Math.max(1, Number(scan.homeworkNumber) || 1)}`;
    return `${classPart}::${assignmentPart}`;
}

async function syncClassroomScansToSessions({ teacherId = '', classId = '', term = 1 } = {}) {
    const safeTeacherId = String(teacherId || '').trim();
    const safeClassId = String(classId || '').trim();
    const validClassObjectId = safeClassId && mongoose.Types.ObjectId.isValid(safeClassId) ? safeClassId : '';

    if (term === 2) {
        // Les scans de classe créés depuis le début du T2 (30 nov. 2026) sans term explicite
        // avaient hérité de la valeur par défaut term: 1 ; on les rattache au T2.
        await ClassroomScan.updateMany(
            { createdAt: { $gte: TERM2_START_DATE }, $or: [{ term: { $exists: false } }, { term: 1 }] },
            { $set: { term: 2 } }
        );
    }

    const scopeClauses = [];
    if (safeTeacherId) scopeClauses.push({ teacherId: safeTeacherId });
    if (validClassObjectId) scopeClauses.push({ classId: validClassObjectId });

    if (safeTeacherId && Classroom) {
        try {
            const ownedClasses = await Classroom.find({ teacherId: safeTeacherId }, '_id').lean();
            const ownedIds = ownedClasses.map((c) => c._id).filter(Boolean);
            if (ownedIds.length > 0) scopeClauses.push({ classId: { $in: ownedIds } });
        } catch (_) {}
    }

    if (scopeClauses.length === 0) return;

    const scanQuery = {
        $and: [
            { $or: scopeClauses },
            term === 1
                ? { $or: [{ term: 1 }, { term: { $exists: false } }] }
                : { term }
        ]
    };

    const scans = await ClassroomScan.find(scanQuery)
        .sort({ createdAt: 1, pageIndex: 1 })
        .lean();

    if (!scans.length) return;

    const classNameById = new Map();
    const missingClassIds = Array.from(new Set(
        scans
            .filter((s) => s.classId && !String(s.className || '').trim())
            .map((s) => String(s.classId))
            .filter((id) => mongoose.Types.ObjectId.isValid(id))
    ));
    if (missingClassIds.length > 0 && Classroom) {
        try {
            const classDocs = await Classroom.find({ _id: { $in: missingClassIds } }, 'name').lean();
            classDocs.forEach((c) => classNameById.set(String(c._id), String(c.name || '').trim()));
        } catch (_) {}
    }

    const groups = new Map();
    for (const scan of scans) {
        const url = String(scan.imageUrl || '').trim();
        if (!url) continue;
        const key = buildClassroomAssignmentKey(scan);
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(scan);
    }

    const keys = Array.from(groups.keys());
    const existingSessions = await ScanSession.find({ classroomAssignmentKey: { $in: keys } });
    const existingByKey = new Map(existingSessions.map((s) => [String(s.classroomAssignmentKey), s]));

    for (const [key, list] of groups.entries()) {
        const first = list[0];
        const copyUrls = [];
        const seenCopy = new Set();
        const subjectUrls = [];
        const seenSubject = new Set();
        const studentNames = [];
        const seenStudents = new Set();

        let assignmentName = '';
        let correctionPrompt = '';
        let resolvedClassId = null;
        let resolvedClassName = '';
        let resolvedTeacherId = safeTeacherId;
        let homeworkNumber = 0;

        for (const scan of list) {
            const img = String(scan.imageUrl || '').trim();
            if (img && !seenCopy.has(img)) {
                seenCopy.add(img);
                copyUrls.push(img);
            }
            const promptImg = String(scan.correctionPromptImageUrl || '').trim();
            if (promptImg && !seenSubject.has(promptImg)) {
                seenSubject.add(promptImg);
                subjectUrls.push(promptImg);
            }
            const sName = String(scan.studentName || '').trim();
            if (sName && !seenStudents.has(sName.toLowerCase())) {
                seenStudents.add(sName.toLowerCase());
                studentNames.push(sName);
            }
            if (!assignmentName && String(scan.assignmentName || '').trim()) {
                assignmentName = String(scan.assignmentName).trim();
            }
            if (!correctionPrompt && String(scan.correctionPrompt || '').trim()) {
                correctionPrompt = String(scan.correctionPrompt).trim();
            }
            if (!resolvedClassId && scan.classId) resolvedClassId = scan.classId;
            if (!resolvedClassName && String(scan.className || '').trim()) {
                resolvedClassName = String(scan.className).trim();
            }
            if (!resolvedTeacherId && String(scan.teacherId || '').trim()) {
                resolvedTeacherId = String(scan.teacherId).trim();
            }
            if (!homeworkNumber && Number(scan.homeworkNumber) > 0) {
                homeworkNumber = Number(scan.homeworkNumber);
            }
        }

        if (!resolvedClassName && resolvedClassId) {
            resolvedClassName = classNameById.get(String(resolvedClassId)) || '';
        }

        const studentSummary = studentNames.length > 0
            ? (studentNames.length <= 3
                ? studentNames.join(', ')
                : `${studentNames.slice(0, 3).join(', ')} (+${studentNames.length - 3})`)
            : '';
        const defaultTitle = assignmentName
            || `Devoir ${homeworkNumber || 1}${studentSummary ? ` · ${studentSummary}` : ''}`;

        const existing = existingByKey.get(key);
        if (!existing) {
            await ScanSession.create({
                title: defaultTitle,
                teacherId: resolvedTeacherId || safeTeacherId,
                term,
                classId: resolvedClassId || null,
                className: resolvedClassName,
                date: first.createdAt || new Date(),
                copyUrls,
                subjectUrls,
                aiInstructions: correctionPrompt || defaultAiInstructions,
                classroomAssignmentKey: key,
                isManualOnly: false
            });
            continue;
        }

        if (existing.archived) continue;

        let dirty = false;
        const currentCopies = Array.isArray(existing.copyUrls) ? existing.copyUrls : [];
        const currentCopySet = new Set(currentCopies);
        const missingCopies = copyUrls.filter((u) => !currentCopySet.has(u));
        if (missingCopies.length > 0) {
            existing.copyUrls = [...currentCopies, ...missingCopies];
            dirty = true;
        }

        const currentSubjects = Array.isArray(existing.subjectUrls) ? existing.subjectUrls : [];
        const currentSubjectSet = new Set(currentSubjects);
        const missingSubjects = subjectUrls.filter((u) => !currentSubjectSet.has(u));
        if (missingSubjects.length > 0) {
            existing.subjectUrls = [...currentSubjects, ...missingSubjects];
            dirty = true;
        }

        if (!existing.classId && resolvedClassId) {
            existing.classId = resolvedClassId;
            dirty = true;
        }
        if (!existing.className && resolvedClassName) {
            existing.className = resolvedClassName;
            dirty = true;
        }
        if (!existing.teacherId && (resolvedTeacherId || safeTeacherId)) {
            existing.teacherId = resolvedTeacherId || safeTeacherId;
            dirty = true;
        }
        if (assignmentName && existing.title !== assignmentName && /^Devoir \d+/.test(String(existing.title || ''))) {
            existing.title = assignmentName;
            dirty = true;
        }
        if (existing.term !== term && Number(first.term || 1) === term) {
            existing.term = term;
            dirty = true;
        }

        if (dirty) await existing.save();
    }
}

router.get('/sessions', async (req, res) => {
    const teacherId = String(req.query?.teacherId || '').trim();
    const classId = String(req.query?.classId || '').trim();
    const syncClassId = String(req.query?.syncClassId || classId || '').trim();
    const includeUnassigned = String(req.query?.includeUnassigned || '').trim() === '1';
    const query = { archived: { $ne: true } };
    const term = [1, 2, 3].includes(Number(req.query?.term)) ? Number(req.query.term) : 1;
    query.term = term;
    if (term === 2) {
        const start = new Date(); start.setHours(0, 0, 0, 0);
        const end = new Date(start); end.setDate(end.getDate() + 1);
        await ScanSession.updateMany({ date: { $gte: start, $lt: end }, $or: [{ term: { $exists: false } }, { term: 1 }] }, { $set: { term: 2 } });
    }
    try {
        await syncClassroomScansToSessions({ teacherId, classId: syncClassId, term });
    } catch (syncErr) {
        console.warn('⚠️ [SCANS] Sync ClassroomScan -> ScanSession:', syncErr.message);
    }
    if (teacherId) query.teacherId = teacherId;
    if (classId) {
        query.$or = [{ classId }];
        if (includeUnassigned) query.$or.push({ $or: [{ classId: null }, { classId: { $exists: false } }, { classId: '' }] });
    } else if (!includeUnassigned) {
        query.$or = [{ classId: null }, { classId: { $exists: false } }, { classId: '' }];
    }
    const sessionsList = await ScanSession.find(query).sort({ date: -1 }).lean();
    const allCopyUrls = [...new Set(sessionsList.flatMap((s) => (Array.isArray(s.copyUrls) ? s.copyUrls : [])).map((u) => String(u || '').trim()).filter(Boolean))];
    const scanByUrl = new Map();
    if (allCopyUrls.length > 0) {
        const scans = await ClassroomScan.find({ imageUrl: { $in: allCopyUrls } }).lean();
        scans.forEach((scan) => {
            const url = String(scan.imageUrl || '').trim();
            if (url && !scanByUrl.has(url)) scanByUrl.set(url, scan);
        });
    }
    res.json(sessionsList.map((s) => ({
        ...s,
        groupedCopies: groupCopiesWithScanMap(s, scanByUrl)
    })));
});

router.post('/sessions', async (req, res) => {
    try {
        const { title, teacherId, classId, className, isManualOnly } = req.body || {};
        const term = [1, 2, 3].includes(Number(req.body?.term)) ? Number(req.body.term) : 1;
        const created = await ScanSession.create({
            title,
            term,
            teacherId,
            classId: classId || null,
            className: String(className || '').trim(),
            isManualOnly: isManualOnly === true,
            aiInstructions: defaultAiInstructions
        });
        res.json(created);
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

router.put('/sessions/:id/classroom', async (req, res) => {
    try {
        const classId = req.body?.classId || null;
        const className = String(req.body?.className || '').trim();
        const updated = await ScanSession.findByIdAndUpdate(
            req.params.id,
            { $set: { classId: classId || null, className } },
            { new: true }
        );
        if (!updated) return res.status(404).json({ error: "Session introuvable" });
        res.json(updated);
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

router.put('/sessions/:id/instructions', async (req, res) => {
    try {
        const aiInstructions = String(req.body?.aiInstructions || '').trim();
        const updated = await ScanSession.findByIdAndUpdate(
            req.params.id,
            { $set: { aiInstructions } },
            { new: true }
        );
        if (!updated) return res.status(404).json({ error: "Session introuvable" });
        res.json(updated);
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

router.put('/sessions/:id/manual-grade', async (req, res) => {
    try {
        const value = Number(req.body?.value);
        const studentId = String(req.body?.studentId || '').trim();
        const requestedCopyUrls = [...new Set((Array.isArray(req.body?.copyUrls) ? req.body.copyUrls : [])
            .map((url) => String(url || '').trim()).filter(Boolean))];
        const copyLayout = req.body?.copyLayout === 'horizontal' ? 'horizontal' : 'vertical';
        const copyRotation = normalizeCopyRotation(req.body?.copyRotation);
        const copyIndex = Number.isInteger(Number(req.body?.copyIndex)) ? Number(req.body.copyIndex) : null;
        if (!studentId || !Number.isInteger(value) || value < 1 || value > 5) {
            return res.status(400).json({ error: 'Élève ou note invalide (1 à 5).' });
        }
        const [session, student] = await Promise.all([
            ScanSession.findById(req.params.id),
            Student.findById(studentId)
        ]);
        if (!session) return res.status(404).json({ error: 'Devoir introuvable.' });
        if (!student) return res.status(404).json({ error: 'Élève introuvable.' });
        const sessionCopyUrls = new Set((session.copyUrls || []).map(String));
        const copyUrls = requestedCopyUrls.filter((url) => sessionCopyUrls.has(url));
        if (copyUrls.length === 0) return res.status(400).json({ error: 'Sélectionne la copie visible avant d’attribuer la note.' });
        const alreadyAssigned = (session.manualGrades || []).find((row) =>
            String(row.studentId) !== studentId && (row.copyUrls || []).some((url) => copyUrls.includes(String(url)))
        );
        if (alreadyAssigned) return res.status(409).json({ error: 'Cette copie est déjà attribuée à un autre élève.' });

        const belongsToClass = !session.classId ||
            String(student.classId || '') === String(session.classId) ||
            (student.assignedGroups || []).some((id) => String(id) === String(session.classId));
        if (!belongsToClass) return res.status(400).json({ error: "Cet élève n'appartient pas à la classe du devoir." });

        const now = new Date();
        const sessionGrade = (session.manualGrades || []).find((row) => String(row.studentId) === studentId);
        if (sessionGrade) {
            sessionGrade.value = value;
            sessionGrade.gradedAt = now;
            sessionGrade.copyUrls = copyUrls;
            sessionGrade.copyLayout = copyLayout;
            sessionGrade.copyRotation = copyRotation;
            sessionGrade.copyIndex = copyIndex;
        } else {
            session.manualGrades.push({ studentId, value, gradedAt: now, copyUrls, copyLayout, copyRotation, copyIndex });
        }

        const studentGrade = (student.manualScanGrades || []).find((row) => String(row.sessionId) === String(session._id));
        const gradePayload = {
            sessionId: session._id,
            title: String(session.title || 'Devoir Scan'),
            value,
            assignmentDate: session.date || now,
            gradedAt: now,
            teacherId: String(session.teacherId || ''),
            copyUrls,
            copyLayout,
            copyRotation,
            copyIndex
        };
        if (studentGrade) Object.assign(studentGrade, gradePayload);
        else student.manualScanGrades.push(gradePayload);

        await Promise.all([session.save(), student.save()]);
        const groupedCopies = await loadCopyMetaForSession(session);
        res.json({ ok: true, session: { ...session.toObject(), groupedCopies }, grade: gradePayload });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

router.delete('/sessions/:id/manual-grade/:studentId', async (req, res) => {
    try {
        const session = await ScanSession.findById(req.params.id);
        if (!session) return res.status(404).json({ error: 'Devoir introuvable.' });
        const studentId = String(req.params.studentId || '').trim();
        const grade = (session.manualGrades || []).find((row) => String(row.studentId) === studentId);
        if (!grade) {
            const groupedCopies = await loadCopyMetaForSession(session);
            return res.json({ ok: true, session: { ...session.toObject(), groupedCopies } });
        }

        session.manualGrades = session.manualGrades.filter((row) => String(row.studentId) !== studentId);
        await Promise.all([
            session.save(),
            Student.updateOne(
                { _id: studentId },
                { $pull: { manualScanGrades: { sessionId: session._id } } }
            )
        ]);
        const groupedCopies = await loadCopyMetaForSession(session);
        res.json({ ok: true, session: { ...session.toObject(), groupedCopies } });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

router.delete('/sessions/:id', async (req, res) => {
    try {
        const existing = await ScanSession.findById(req.params.id);
        if (!existing) return res.json({ ok: true });
        if (existing.classroomAssignmentKey) {
            existing.archived = true;
            await existing.save();
        } else {
            await ScanSession.findByIdAndDelete(req.params.id);
        }
        res.json({ ok: true });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

router.post('/upload', upload.single('file'), async (req, res) => {
    const { sessionId, type } = req.body;
    const folderId = await ProfDrive.getOrCreateFolder("SCANS");
    const driveFile = await ProfDrive.uploadFile(req.file.originalname, req.file.path, folderId);
    const url = `/api/structure/proxy/${driveFile.id}`;
    
    const update = type === 'SUBJECT' ? { $push: { subjectUrls: url } } : { $push: { copyUrls: url } };
    await ScanSession.findByIdAndUpdate(sessionId, update);
    res.json({ url });
});

router.post('/upload-classroom', upload.single('file'), async (req, res) => {
    try {
        if (!req.file) return res.status(400).json({ error: "Fichier manquant" });

        const folderId = await ProfDrive.getOrCreateFolder("SCANS");
        const driveFile = await ProfDrive.uploadFile(req.file.originalname, req.file.path, folderId);
        const imageUrl = `/api/structure/proxy/${driveFile.id}`;
        const studentId = String(req.body.studentId || '').trim() || null;
        const classId = String(req.body.classId || '').trim() || null;
        const sessionId = String(req.body.sessionId || '').trim() || `session_${Date.now()}`;
        const pageIndex = Math.max(1, Number(req.body.pageIndex) || 1);

        let assignmentInstanceId = String(req.body.assignmentInstanceId || '').trim();
        let homeworkNumber = Number(req.body.homeworkNumber) || 0;
        let assignmentName = '';

        const existingInSession = await ClassroomScan.findOne({ sessionId }).lean();
        if (existingInSession) {
            assignmentInstanceId = existingInSession.assignmentInstanceId || '';
            homeworkNumber = existingInSession.homeworkNumber || 0;
            assignmentName = existingInSession.assignmentName || '';
        } else if (assignmentInstanceId) {
            const existingWithInstance = await ClassroomScan.findOne({ classId, assignmentInstanceId }).lean();
            if (existingWithInstance) {
                homeworkNumber = existingWithInstance.homeworkNumber || 1;
                assignmentName = existingWithInstance.assignmentName || '';
            }
        } else if (classId && mongoose.Types.ObjectId.isValid(classId)) {
            // Rattachement automatique si scanné dans les 10 dernières minutes (même séance de scan pour la classe)
            const recentScan = await ClassroomScan.findOne({
                classId,
                createdAt: { $gte: new Date(Date.now() - 10 * 60 * 1000) }
            }).sort({ createdAt: -1 }).lean();

            if (recentScan) {
                assignmentInstanceId = String(recentScan.assignmentInstanceId || '').trim();
                if (!assignmentInstanceId) assignmentInstanceId = `assignment_legacy_${recentScan.homeworkNumber || 1}`;
                homeworkNumber = recentScan.homeworkNumber || 1;
                assignmentName = recentScan.assignmentName || '';
            }
        }

        if (!assignmentInstanceId) {
            assignmentInstanceId = `assignment_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
        }

        if (!homeworkNumber) {
            const scope = classId && mongoose.Types.ObjectId.isValid(classId)
                ? { classId }
                : (studentId && mongoose.Types.ObjectId.isValid(studentId) ? { studentId } : {});
            const highest = await ClassroomScan.findOne(scope).sort({ homeworkNumber: -1 }).lean();
            homeworkNumber = (highest?.homeworkNumber || 0) + 1;
        }

        const term = [1, 2, 3].includes(Number(req.body?.term))
            ? Number(req.body.term)
            : (Date.now() >= TERM2_START_DATE.getTime() ? 2 : 1);

        const scan = await ClassroomScan.create({
            studentId,
            studentName: String(req.body.studentName || '').trim(),
            classId,
            className: String(req.body.className || '').trim(),
            teacherId: String(req.body.teacherId || '').trim(),
            term,
            imageUrl,
            driveFileId: driveFile.id,
            title: `Page ${pageIndex}`,
            assignmentInstanceId,
            assignmentName,
            sessionId,
            homeworkNumber,
            pageIndex,
            createdAt: new Date()
        });
        try {
            await syncClassroomScansToSessions({
                teacherId: scan.teacherId,
                classId: scan.classId ? String(scan.classId) : '',
                term
            });
        } catch (syncErr) {
            console.warn('⚠️ [SCANS] Sync immédiat après upload-classroom:', syncErr.message);
        }
        try { fs.unlinkSync(req.file.path); } catch (_) {}
        res.json({ ok: true, scan });
    } catch (e) {
        try { if (req.file?.path) fs.unlinkSync(req.file.path); } catch (_) {}
        console.error("Erreur upload scan classroom via prof scans:", e);
        res.status(500).json({ error: e.message });
    }
});

router.post('/delete-file', async (req, res) => {
    try {
        const { sessionId, url, type } = req.body || {};
        if (!sessionId || !url) return res.status(400).json({ error: "sessionId/url manquants" });
        const session = await ScanSession.findById(sessionId);
        if (!session) return res.status(404).json({ error: "Session introuvable" });

        const fileId = String(url).includes('/proxy/') ? String(url).split('/proxy/')[1] : '';
        if (fileId) {
            try {
                await ProfDrive.deleteFile(fileId);
            } catch (e) {
                console.error(`❌ [SCANS] Drive delete fail fileId=${fileId}:`, e.message);
            }
        }

        if (type === 'SUBJECT') {
            await ScanSession.updateOne({ _id: sessionId }, { $pull: { subjectUrls: url } });
        } else {
            await ScanSession.updateOne(
                { _id: sessionId },
                { $pull: { copyUrls: url, corrections: { originalUrl: url } } }
            );
        }
        res.json({ ok: true });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

router.get('/session-zip/:sessionId', async (req, res) => {
    try {
        const session = await ScanSession.findById(req.params.sessionId).lean();
        if (!session) return res.status(404).json({ error: "Session introuvable" });

        const base = sanitizeFilePart(session.title || 'session', 'session');
        const entries = [];
        const subjectUrls = Array.isArray(session.subjectUrls) ? session.subjectUrls : [];
        const copyUrls = Array.isArray(session.copyUrls) ? session.copyUrls : [];

        for (const row of [
            ...subjectUrls.map((url, idx) => ({ url, kind: 'sujet', idx: idx + 1 })),
            ...copyUrls.map((url, idx) => ({ url, kind: 'copie', idx: idx + 1 }))
        ]) {
            const driveId = proxyUrlToDriveId(row.url);
            if (!driveId) continue;
            const driveRes = await ProfDrive.getFileResponse(driveId);
            const fileBuffer = await streamToBuffer(driveRes.stream || Readable.from([]));
            const ext = inferExtFromHeaders(driveRes.headers || {});
            entries.push({
                name: `${base}/${row.kind}s/${String(row.idx).padStart(2, '0')}_${row.kind}.${ext}`,
                data: fileBuffer
            });
        }

        entries.push({
            name: `${base}/manifest_mode_b.txt`,
            data: Buffer.from([
                `Session: ${session.title || 'Sans titre'}`,
                `Date: ${session.date ? new Date(session.date).toISOString() : ''}`,
                '',
                'Sujets:',
                ...subjectUrls.map((url, idx) => `${idx + 1}. ${url}`),
                '',
                'Copies:',
                ...copyUrls.map((url, idx) => `${idx + 1}. ${url}`)
            ].join('\n'), 'utf8')
        });

        const zipBuffer = buildStoredZip(entries);
        res.setHeader('Content-Type', 'application/zip');
        res.setHeader('Content-Disposition', `attachment; filename="${base}_session.zip"`);
        res.setHeader('Content-Length', String(zipBuffer.length));
        res.send(zipBuffer);
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

function norm(v = '') {
    return String(v || '')
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-z0-9 ]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
}

function isLyceeClass(className = '') {
    const c = String(className || '').toUpperCase().replace(/\s+/g, '');
    return /^(2DE|2NDE|1ERE|1ER|PREMIERE|TERM|TERMINALE|TLE)/.test(c);
}

function gradeToScore20(letter = '') {
    const g = String(letter || '').toUpperCase().trim();
    if (g === 'A+') return 19;
    if (g === 'A') return 16;
    if (g === 'B') return 13;
    if (g === 'C') return 8;
    return 10;
}

function sanitizeLetterGrade(grade = '') {
    const g = String(grade || '').toUpperCase().trim();
    if (g === 'A+' || g === 'A' || g === 'B' || g === 'C') return g;
    return 'B';
}

function sanitizeFilePart(value = '', fallback = 'scan') {
    const clean = String(value || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-zA-Z0-9]+/g, '_')
        .replace(/^_+|_+$/g, '')
        .slice(0, 60);
    return clean || fallback;
}

function proxyUrlToDriveId(url = '') {
    return String(url).includes('/proxy/') ? String(url).split('/proxy/')[1].split('?')[0].split('#')[0] : '';
}

async function streamToBuffer(stream) {
    const chunks = [];
    for await (const chunk of stream) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    return Buffer.concat(chunks);
}

function inferExtFromHeaders(headers = {}) {
    const type = String(headers['content-type'] || headers['Content-Type'] || '').toLowerCase();
    if (type.includes('png')) return 'png';
    if (type.includes('webp')) return 'webp';
    if (type.includes('pdf')) return 'pdf';
    if (type.includes('gif')) return 'gif';
    return 'jpg';
}

const CRC32_TABLE = (() => {
    const table = new Uint32Array(256);
    for (let i = 0; i < 256; i += 1) {
        let c = i;
        for (let k = 0; k < 8; k += 1) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
        table[i] = c >>> 0;
    }
    return table;
})();

function crc32(buffer) {
    let crc = 0xffffffff;
    for (let i = 0; i < buffer.length; i += 1) crc = CRC32_TABLE[(crc ^ buffer[i]) & 0xff] ^ (crc >>> 8);
    return (crc ^ 0xffffffff) >>> 0;
}

function buildStoredZip(entries = []) {
    const localParts = [];
    const centralParts = [];
    let offset = 0;

    entries.forEach((entry, index) => {
        const nameBuf = Buffer.from(String(entry.name || `file_${index + 1}`), 'utf8');
        const dataBuf = Buffer.isBuffer(entry.data) ? entry.data : Buffer.from(entry.data || '');
        const crc = crc32(dataBuf);

        const local = Buffer.alloc(30);
        local.writeUInt32LE(0x04034b50, 0);
        local.writeUInt16LE(20, 4);
        local.writeUInt16LE(0, 6);
        local.writeUInt16LE(0, 8);
        local.writeUInt16LE(0, 10);
        local.writeUInt16LE(0, 12);
        local.writeUInt32LE(crc, 14);
        local.writeUInt32LE(dataBuf.length, 18);
        local.writeUInt32LE(dataBuf.length, 22);
        local.writeUInt16LE(nameBuf.length, 26);
        local.writeUInt16LE(0, 28);
        localParts.push(local, nameBuf, dataBuf);

        const central = Buffer.alloc(46);
        central.writeUInt32LE(0x02014b50, 0);
        central.writeUInt16LE(20, 4);
        central.writeUInt16LE(20, 6);
        central.writeUInt16LE(0, 8);
        central.writeUInt16LE(0, 10);
        central.writeUInt16LE(0, 12);
        central.writeUInt16LE(0, 14);
        central.writeUInt32LE(crc, 16);
        central.writeUInt32LE(dataBuf.length, 20);
        central.writeUInt32LE(dataBuf.length, 24);
        central.writeUInt16LE(nameBuf.length, 28);
        central.writeUInt16LE(0, 30);
        central.writeUInt16LE(0, 32);
        central.writeUInt16LE(0, 34);
        central.writeUInt16LE(0, 36);
        central.writeUInt32LE(0, 38);
        central.writeUInt32LE(offset, 42);
        centralParts.push(central, nameBuf);

        offset += local.length + nameBuf.length + dataBuf.length;
    });

    const centralDir = Buffer.concat(centralParts);
    const localDir = Buffer.concat(localParts);
    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0);
    end.writeUInt16LE(0, 4);
    end.writeUInt16LE(0, 6);
    end.writeUInt16LE(entries.length, 8);
    end.writeUInt16LE(entries.length, 10);
    end.writeUInt32LE(centralDir.length, 12);
    end.writeUInt32LE(localDir.length, 16);
    end.writeUInt16LE(0, 20);
    return Buffer.concat([localDir, centralDir, end]);
}

function stripMarkdownFences(raw = '') {
    const txt = String(raw || '').trim();
    const fenced = txt.match(/```(?:json)?\s*([\s\S]*?)```/i);
    return fenced ? String(fenced[1] || '').trim() : txt;
}

function isPromptTemplateRow(row = null) {
    if (!row || typeof row !== 'object') return false;
    const literal = String(row?.literalTranscription || row?.literal_final || '').trim().toLowerCase();
    const corrected = String(row?.transcription || row?.orthography_corrected || '').trim().toLowerCase();
    const appreciation = String(row?.appreciation || row?.comment || row?.feedback || '').trim().toLowerCase();
    const code = normalizeVerificationCode(row?.imageCode || row?.code || row?.verificationCode || '');
    const hasPlaceholderText = literal.includes('texte fidèle complet de la copie, pas un résumé')
        || literal.includes('texte fidele complet de la copie, pas un resume')
        || corrected.includes('texte complet corrigé, pas un résumé')
        || corrected.includes('texte complet corrige, pas un resume')
        || appreciation === 'commentaire global précis'
        || appreciation === 'commentaire global precis';
    const hasPlaceholderCode = code === 'XXXX' || code === 'CODE_LU_SUR_L_IMAGE';
    return hasPlaceholderText || (hasPlaceholderCode && (appreciation.length < 30 || hasPlaceholderText));
}

function getParsedCorrectionRows(parsed) {
    if (Array.isArray(parsed)) return parsed;
    if (Array.isArray(parsed?.corrections)) return parsed.corrections;
    if (parsed && typeof parsed === 'object' && (
        parsed.copyIndex !== undefined
        || parsed.literalTranscription !== undefined
        || parsed.transcription !== undefined
        || parsed.grade !== undefined
    )) {
        return [parsed];
    }
    return [];
}

function escapeControlCharsInJsonStrings(input = '') {
    const str = String(input || '');
    let out = '';
    let inString = false;
    let escaped = false;
    for (let i = 0; i < str.length; i += 1) {
        const ch = str[i];
        if (inString) {
            if (escaped) {
                out += ch;
                escaped = false;
                continue;
            }
            if (ch === '\\') {
                out += ch;
                escaped = true;
                continue;
            }
            if (ch === '"') {
                inString = false;
                out += ch;
                continue;
            }
            if (ch === '\n') {
                out += '\\n';
                continue;
            }
            if (ch === '\r') {
                out += '\\r';
                continue;
            }
            if (ch === '\t') {
                out += '\\t';
                continue;
            }
            if (ch.charCodeAt(0) < 0x20) {
                out += ' ';
                continue;
            }
            out += ch;
        } else {
            if (ch === '"') inString = true;
            out += ch;
        }
    }
    return out;
}

function sanitizeJsonText(raw = '', { normalizeCurlyQuotes = false, normalizeLooseKeys = false } = {}) {
    let txt = String(raw || '')
        .replace(/[\uFEFF\u200B-\u200D\u2060]/g, '')
        .replace(/[\u00A0\u202F\u2007\u2009\u1680\u2000-\u200A\u205F\u3000]/g, ' ')
        .trim();
    if (normalizeCurlyQuotes) {
        txt = txt.replace(/[\u201C\u201D\u201E\u201F]/g, '"');
    }
    txt = escapeControlCharsInJsonStrings(txt);
    txt = txt.replace(/,(\s*[}\]])/g, '$1');
    if (normalizeLooseKeys) {
        txt = txt
            .replace(/([{,]\s*)'([^'\\\r\n]+)'(\s*:)/g, '$1"$2"$3')
            .replace(/([{,]\s*)([A-Za-z_][A-Za-z0-9_]*)(\s*:)/g, '$1"$2"$3');
    }
    return txt;
}

function tryParseFlexibleJson(raw = '') {
    const trimmed = String(raw || '').trim();
    if (!trimmed) return null;
    const attempts = [
        () => trimmed,
        () => sanitizeJsonText(trimmed),
        () => sanitizeJsonText(trimmed, { normalizeCurlyQuotes: true }),
        () => sanitizeJsonText(trimmed, { normalizeCurlyQuotes: true, normalizeLooseKeys: true })
    ];
    for (const make of attempts) {
        try {
            const candidate = make();
            if (!candidate) continue;
            return JSON.parse(candidate);
        } catch (_) {}
    }
    return null;
}

function extractAllTopLevelJsonCandidates(raw = '') {
    const txt = sanitizeJsonText(raw, { normalizeCurlyQuotes: false });
    const candidates = [];
    let i = 0;
    while (i < txt.length) {
        const ch = txt[i];
        if (ch !== '{' && ch !== '[') {
            i += 1;
            continue;
        }
        const openCh = ch;
        const closeCh = ch === '{' ? '}' : ']';
        let depth = 0;
        let inString = false;
        let escaped = false;
        let end = -1;
        for (let j = i; j < txt.length; j += 1) {
            const c = txt[j];
            if (inString) {
                if (escaped) {
                    escaped = false;
                } else if (c === '\\') {
                    escaped = true;
                } else if (c === '"') {
                    inString = false;
                }
                continue;
            }
            if (c === '"') {
                inString = true;
            } else if (c === openCh) {
                depth += 1;
            } else if (c === closeCh) {
                depth -= 1;
                if (depth === 0) {
                    end = j;
                    break;
                }
            }
        }
        if (end > i) {
            const slice = txt.slice(i, end + 1);
            const parsed = tryParseFlexibleJson(slice);
            if (parsed && getParsedCorrectionRows(parsed).length > 0) {
                candidates.push(parsed);
            }
            i = end + 1;
        } else {
            i += 1;
        }
    }
    return candidates;
}

function extractIndividualCorrectionObjects(raw = '') {
    const txt = sanitizeJsonText(raw, { normalizeCurlyQuotes: true });
    const rows = [];
    let idx = 0;
    while (idx < txt.length) {
        const start = txt.indexOf('{', idx);
        if (start < 0) break;
        let depth = 0;
        let inString = false;
        let escaped = false;
        let end = -1;
        for (let j = start; j < txt.length; j += 1) {
            const c = txt[j];
            if (inString) {
                if (escaped) escaped = false;
                else if (c === '\\') escaped = true;
                else if (c === '"') inString = false;
                continue;
            }
            if (c === '"') inString = true;
            else if (c === '{') depth += 1;
            else if (c === '}') {
                depth -= 1;
                if (depth === 0) {
                    end = j;
                    break;
                }
            }
        }
        if (end > start) {
            const parsed = tryParseFlexibleJson(txt.slice(start, end + 1));
            if (parsed && typeof parsed === 'object' && !Array.isArray(parsed) && parsed.copyIndex !== undefined && (parsed.grade !== undefined || parsed.literalTranscription !== undefined || parsed.transcription !== undefined)) {
                rows.push(parsed);
                idx = end + 1;
                continue;
            }
        }
        idx = start + 1;
    }
    return rows;
}

function extractJsonPayload(raw = '') {
    const txt = String(raw || '').trim();
    const parsedCandidates = [];

    const fencedMatches = Array.from(txt.matchAll(/```(?:json)?\s*([\s\S]*?)```/gi));
    for (const m of fencedMatches) {
        const block = String(m[1] || '').trim();
        if (!block) continue;
        const parsed = tryParseFlexibleJson(block);
        if (parsed && getParsedCorrectionRows(parsed).length > 0) {
            parsedCandidates.push(parsed);
        }
    }

    const balancedCandidates = extractAllTopLevelJsonCandidates(txt);
    for (const cand of balancedCandidates) {
        parsedCandidates.push(cand);
    }

    // Also try with curly quotes normalized before brace scanning (e.g. `{“corrections”: ...}`)
    if (parsedCandidates.length === 0 && /[\u201C\u201D]/.test(txt)) {
        const curlyNormalized = sanitizeJsonText(txt, { normalizeCurlyQuotes: true });
        for (const cand of extractAllTopLevelJsonCandidates(curlyNormalized)) {
            parsedCandidates.push(cand);
        }
    }

    if (parsedCandidates.length > 0) {
        const nonTemplate = parsedCandidates.filter((cand) => {
            const rows = getParsedCorrectionRows(cand);
            return rows.length > 0 && !rows.every((r) => isPromptTemplateRow(r));
        });
        if (nonTemplate.length > 0) {
            return nonTemplate[nonTemplate.length - 1];
        }
        throw new Error("Tu as collé le prompt d'exemple au lieu de la réponse JSON de ChatGPT ! Copie uniquement la réponse JSON générée par ChatGPT puis recolle-la ici.");
    }

    const cleaned = stripMarkdownFences(raw);
    const direct = tryParseFlexibleJson(cleaned);
    if (direct && getParsedCorrectionRows(direct).length > 0) {
        return direct;
    }

    const objStart = cleaned.indexOf('{');
    const objEnd = cleaned.lastIndexOf('}');
    if (objStart >= 0 && objEnd > objStart) {
        const parsedObj = tryParseFlexibleJson(cleaned.slice(objStart, objEnd + 1));
        if (parsedObj && getParsedCorrectionRows(parsedObj).length > 0) {
            return parsedObj;
        }
    }

    const arrStart = cleaned.indexOf('[');
    const arrEnd = cleaned.lastIndexOf(']');
    if (arrStart >= 0 && arrEnd > arrStart) {
        const parsedArr = tryParseFlexibleJson(cleaned.slice(arrStart, arrEnd + 1));
        if (parsedArr && getParsedCorrectionRows(parsedArr).length > 0) {
            return parsedArr;
        }
    }

    // Last resort: recover complete individual copy objects even if outer JSON wrapper was truncated or surrounded by prose
    const recoveredRows = extractIndividualCorrectionObjects(txt).filter((r) => !isPromptTemplateRow(r));
    if (recoveredRows.length > 0) {
        return { corrections: recoveredRows };
    }

    console.warn('[manual-import] JSON parse failed. Head:', txt.slice(0, 220));
    throw new Error("Format JSON invalide ou incomplet dans le texte collé. Vérifie que tu as bien copié tout le bloc JSON de ChatGPT (du premier '{' jusqu'au dernier '}') sans guillemets cassés.");
}

function hasUsableTranscription(value = '') {
    const txt = String(value || '').trim();
    if (txt.length < 12) return false;
    const lowered = txt.toLowerCase();
    const banned = [
        'texte manuscrit difficilement lisible',
        'copie difficilement lisible',
        'reponses globalement pertinentes',
        'resume global',
        'contenu general',
        'idee generale'
    ];
    return !banned.some(pattern => lowered.includes(pattern));
}

function buildManualImportPayload(raw = '', session, groupedCopies = null) {
    const parsed = extractJsonPayload(raw);
    const rows = getParsedCorrectionRows(parsed).filter((row) => !isPromptTemplateRow(row));
    if (!Array.isArray(rows) || rows.length === 0) {
        const rawRows = getParsedCorrectionRows(parsed);
        if (rawRows.length > 0 && rawRows.every((r) => isPromptTemplateRow(r))) {
            throw new Error("Tu as collé le prompt d'exemple au lieu de la réponse JSON de ChatGPT ! Copie uniquement la réponse JSON générée par ChatGPT puis recolle-la ici.");
        }
        throw new Error("Aucune correction exploitable trouvée");
    }

    const groups = Array.isArray(groupedCopies) && groupedCopies.length > 0
        ? groupedCopies
        : (Array.isArray(session?.copyUrls) ? session.copyUrls : []).map((url, idx) => ({
            copyIndex: idx + 1,
            url,
            pageUrls: [url],
            pageCount: 1,
            pages: [{ pageNumber: 1, urlIndex: idx, url }]
        }));

    return rows.map((row, idx) => {
        const copyIndex = Number(row?.copyIndex);
        let group = (Number.isInteger(copyIndex) && copyIndex >= 1 && copyIndex <= groups.length)
            ? groups[copyIndex - 1]
            : null;
        if (!group && row?.originalUrl) {
            const rawUrl = String(row.originalUrl).trim();
            group = groups.find((g) => g.url === rawUrl || (g.pageUrls || []).includes(rawUrl)) || null;
        }
        if (!group) group = groups[idx] || null;
        if (!group || !group.url) {
            throw new Error(`Copie introuvable pour l'entrée ${idx + 1}`);
        }
        const safeIndex = group.copyIndex;
        const copyUrl = String(group.url).trim();
        const imageCode = normalizeVerificationCode(row?.imageCode || row?.code || row?.verificationCode || '');
        const isDeclaredInaccessible = imageCode === 'INACCESSIBLE'
            || String(row?.grade || '').trim() === '?'
            || /inaccessible|erreur d'acc[eè]s|non v[eé]rifiable/i.test(String(row?.appreciation || ''));
        const literal = String(row?.literalTranscription || row?.literal_final || '').trim();
        const corrected = String(row?.transcription || row?.orthography_corrected || '').trim();
        if (!isDeclaredInaccessible && (!hasUsableTranscription(literal) || !hasUsableTranscription(corrected))) {
            throw new Error(`Transcription insuffisante pour la copie ${safeIndex}. Demande a ChatGPT une vraie transcription ligne par ligne.`);
        }
        return {
            copyIndex: safeIndex,
            copyUrl,
            pageUrls: Array.isArray(group.pageUrls) && group.pageUrls.length > 0 ? group.pageUrls : [copyUrl],
            pageCount: Math.max(1, Number(group.pageCount || group.pageUrls?.length || 1)),
            pages: Array.isArray(group.pages) ? group.pages : [{ pageNumber: 1, urlIndex: safeIndex - 1, url: copyUrl }],
            imageCode,
            isDeclaredInaccessible,
            aiResult: {
                studentName: String(row?.studentName || row?.eleve || group.studentName || 'Inconnu').trim() || 'Inconnu',
                grade: row?.grade,
                score20: row?.score20,
                appreciation: String(row?.appreciation || row?.comment || row?.feedback || '').trim(),
                transcription: corrected,
                literalTranscription: literal,
                questionFeedback: Array.isArray(row?.questionFeedback)
                    ? row.questionFeedback.map(x => String(x || '').trim()).filter(Boolean)
                    : [],
                spellingMistakes: Array.isArray(row?.spellingMistakes)
                    ? row.spellingMistakes
                        .map(m => ({
                            wrong: String(m?.wrong || '').trim(),
                            correct: String(m?.correct || '').trim()
                        }))
                        .filter(m => m.wrong || m.correct)
                    : [],
                transcriptionVariants: {
                    literal_final: {
                        label: 'Transcription fidèle',
                        text: String(row?.literalTranscription || row?.literal_final || '').trim()
                    },
                    orthography_corrected: {
                        label: 'Orthographe corrigée',
                        text: String(row?.transcription || row?.orthography_corrected || '').trim()
                    },
                    content_feedback: {
                        label: 'Feedback fond',
                        text: Array.isArray(row?.questionFeedback)
                            ? row.questionFeedback.map(x => String(x || '').trim()).filter(Boolean).join('\n')
                            : String(row?.appreciation || row?.comment || row?.feedback || '').trim()
                    }
                },
                qualityFlags: ['MANUAL_IMPORT'],
                ocrConfidence: null
            }
        };
    });
}

function inferCorrectionSource(entry = {}) {
    const explicit = String(entry?.source || '').trim().toLowerCase();
    if (explicit === 'albert' || explicit === 'chatgpt' || explicit === 'gemini') return explicit;
    const flags = Array.isArray(entry?.qualityFlags) ? entry.qualityFlags : [];
    if (flags.includes('MANUAL_IMPORT')) return 'chatgpt';
    if (flags.includes('ALBERT_VISION') || flags.includes('ALBERT_ERROR')) return 'albert';
    return 'gemini';
}

function extractComparisonSnapshot(entry = {}, source = 'albert') {
    return {
        source,
        correctedAt: entry?.correctedAt || new Date().toISOString(),
        studentName: String(entry?.studentName || 'Inconnu'),
        studentId: entry?.studentId || null,
        studentClass: String(entry?.studentClass || ''),
        isLycee: Boolean(entry?.isLycee),
        grade: String(entry?.grade || 'B'),
        score20: Number.isFinite(Number(entry?.score20)) ? Number(entry.score20) : null,
        appreciation: String(entry?.appreciation || "Pas d'avis."),
        transcription: String(entry?.transcription || '...'),
        literalTranscription: String(entry?.literalTranscription || ''),
        spellingMistakes: Array.isArray(entry?.spellingMistakes) ? entry.spellingMistakes : [],
        questionFeedback: Array.isArray(entry?.questionFeedback) ? entry.questionFeedback : [],
        transcriptionVariants: entry?.transcriptionVariants || null,
        qualityFlags: Array.isArray(entry?.qualityFlags) ? entry.qualityFlags : [],
        ocrConfidence: Number.isFinite(Number(entry?.ocrConfidence)) ? Number(entry.ocrConfidence) : null,
        mistakes: Array.isArray(entry?.mistakes) ? entry.mistakes : (Array.isArray(entry?.spellingMistakes) ? entry.spellingMistakes : [])
    };
}

function mergeCorrectionBySource(existingEntry, newEntry, source = 'albert') {
    const aiResults = existingEntry?.aiResults && typeof existingEntry.aiResults === 'object'
        ? { ...existingEntry.aiResults }
        : {};
    if (existingEntry && Object.keys(aiResults).length === 0) {
        const prevSource = inferCorrectionSource(existingEntry);
        aiResults[prevSource] = extractComparisonSnapshot(existingEntry, prevSource);
    }
    aiResults[source] = extractComparisonSnapshot(newEntry, source);
    const resolvedPageUrls = (Array.isArray(newEntry?.pageUrls) && newEntry.pageUrls.length > 0)
        ? newEntry.pageUrls
        : (Array.isArray(existingEntry?.pageUrls) && existingEntry.pageUrls.length > 0
            ? existingEntry.pageUrls
            : [String(newEntry?.originalUrl || existingEntry?.originalUrl || '')].filter(Boolean));
    return {
        ...newEntry,
        pageUrls: resolvedPageUrls,
        pageCount: Math.max(1, resolvedPageUrls.length),
        source,
        correctedAt: aiResults[source].correctedAt,
        aiResults
    };
}

const MISSING_SUBJECT_ERROR = "Correction refusée : aucun sujet n’est enregistré pour ce devoir. Ajoute d’abord au moins une image du sujet (onglet Sujets).";

function hasSessionSubject(session = null) {
    return Array.isArray(session?.subjectUrls) && session.subjectUrls.filter((u) => String(u || '').trim()).length > 0;
}

function inferLevelLabel(className = '', explicitLevel = '') {
    const manual = String(explicitLevel || '').trim();
    if (manual) return manual;
    const raw = String(className || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().trim();
    if (!raw) return 'Collège';
    if (/\b6(?:E|EME)?\b|^6[A-Z]/.test(raw)) return '6e';
    if (/\b5(?:E|EME)?\b|^5[A-Z]/.test(raw)) return '5e';
    if (/\b4(?:E|EME)?\b|^4[A-Z]/.test(raw)) return '4e';
    if (/\b3(?:E|EME)?\b|^3[A-Z]/.test(raw)) return '3e';
    if (/\b2(?:DE|NDE)?\b|^2[A-Z]|SECONDE/.test(raw)) return '2de';
    if (/\b1(?:RE|ERE)?\b|^1[A-Z]|PREMIERE/.test(raw)) return '1re';
    if (/\bT(?:ERM|ERMINALE)?\b|^T[A-Z]/.test(raw)) return 'Terminale';
    return String(className || '').trim() || 'Collège';
}

async function ensureSessionAnswerKey(session, { force = false, level = '' } = {}) {
    if (!session?._id) throw new Error('Session introuvable');
    if (!hasSessionSubject(session)) {
        const err = new Error(MISSING_SUBJECT_ERROR);
        err.status = 400;
        throw err;
    }
    const resolvedLevel = inferLevelLabel(session.className || '', level || session.answerKeyLevel || '');
    const existingKey = String(session.answerKey || '').trim();
    if (!force && existingKey) {
        return {
            answerKey: existingKey,
            answerKeyLevel: String(session.answerKeyLevel || resolvedLevel).trim() || resolvedLevel,
            generated: false,
            session
        };
    }
    const generatedKey = await ScanAI.generateAnswerKey(session.subjectUrls || [], {
        levelLabel: resolvedLevel,
        className: String(session.className || '').trim(),
        title: String(session.title || '').trim(),
        instructions: String(session.aiInstructions || '').trim(),
        teacherId: String(session.teacherId || '').trim()
    });
    const updated = await ScanSession.findByIdAndUpdate(
        session._id,
        {
            $set: {
                answerKey: generatedKey,
                answerKeyLevel: resolvedLevel,
                answerKeyUpdatedAt: new Date()
            }
        },
        { new: true }
    ).lean();
    return {
        answerKey: generatedKey,
        answerKeyLevel: resolvedLevel,
        generated: true,
        session: updated || { ...session, answerKey: generatedKey, answerKeyLevel: resolvedLevel }
    };
}

async function buildCorrectionForCopy(session, copyUrl, roster, students, options = {}) {
    const pageUrls = (Array.isArray(options?.pageUrls) && options.pageUrls.length > 0)
        ? options.pageUrls.map((u) => String(u || '').trim()).filter((u) => u.includes('/proxy/'))
        : (String(copyUrl || '').includes('/proxy/') ? [String(copyUrl).trim()] : []);
    if (pageUrls.length === 0) return null;
    const primaryUrl = pageUrls[0];
    let linkedScan = null;
    let studentNameHint = String(options?.studentNameHint || '').trim();
    try {
        linkedScan = await ClassroomScan.findOne({ imageUrl: { $in: pageUrls } }).lean();
        if (linkedScan) {
            if (linkedScan.studentId) {
                const byId = roster.find((s) => String(s.id) === String(linkedScan.studentId));
                if (byId?.fullName) studentNameHint = byId.fullName;
            }
            if (!studentNameHint && linkedScan.studentName) {
                studentNameHint = String(linkedScan.studentName).trim();
            }
        }
    } catch (_) {}

    const provider = String(options?.provider || 'albert').toLowerCase().trim();
    const answerKey = String(options?.answerKey ?? session?.answerKey ?? '').trim();
    const levelLabel = inferLevelLabel(session?.className || '', options?.levelLabel || session?.answerKeyLevel || '');
    const aiResult = await ScanAI.correctCopy(
        primaryUrl,
        session.subjectUrls || [],
        session.aiInstructions || '',
        students,
        {
            teacherId: String(session.teacherId || '').trim(),
            provider,
            isClassroomScan: Boolean(linkedScan),
            studentNameHint,
            answerKey,
            levelLabel,
            pageUrls
        }
    );
    let studentName = String(aiResult.studentName || studentNameHint || 'Inconnu').trim();
    const n = norm(studentName);
    let matched = n && n !== 'inconnu'
        ? (roster.find(s => s.fullNameNorm === n) || roster.find(s => s.fullNameNorm.includes(n) || n.includes(s.fullNameNorm)))
        : null;
    if (!matched && linkedScan) {
        if (linkedScan.studentId) {
            matched = roster.find((s) => String(s.id) === String(linkedScan.studentId)) || null;
        }
        if (!matched && linkedScan.studentName) {
            const ln = norm(linkedScan.studentName);
            matched = roster.find((s) => s.fullNameNorm === ln)
                || roster.find((s) => s.fullNameNorm.includes(ln) || ln.includes(s.fullNameNorm))
                || null;
        }
        if (matched?.fullName) studentName = matched.fullName;
        else if (linkedScan.studentName) studentName = String(linkedScan.studentName).trim();
    }
    const studentClass = matched?.className || '';
    const studentId = matched?.id || null;
    const lycee = isLyceeClass(studentClass);
    const letter = sanitizeLetterGrade(aiResult.grade || 'B');
    const score20 = lycee
        ? (Number.isFinite(Number(aiResult.score20)) ? Number(aiResult.score20) : gradeToScore20(letter))
        : (Number.isFinite(Number(aiResult.score20)) ? Number(aiResult.score20) : null);

    return {
        originalUrl: primaryUrl,
        pageUrls,
        pageCount: pageUrls.length,
        source: String(aiResult.source || provider),
        studentName: studentName || "Inconnu",
        studentId,
        studentClass,
        isLycee: lycee,
        grade: letter,
        score20,
        appreciation: aiResult.appreciation || "Pas d'avis.",
        transcription: aiResult.transcription || "...",
        literalTranscription: aiResult.literalTranscription || "",
        spellingMistakes: Array.isArray(aiResult.spellingMistakes) ? aiResult.spellingMistakes : [],
        questionFeedback: Array.isArray(aiResult.questionFeedback) ? aiResult.questionFeedback : [],
        transcriptionVariants: (aiResult && typeof aiResult.transcriptionVariants === 'object' && aiResult.transcriptionVariants)
            ? aiResult.transcriptionVariants
            : {
                literal_final: { label: 'Transcription fidèle', text: aiResult.literalTranscription || aiResult.transcription || "..." },
                orthography_corrected: { label: 'Orthographe corrigée', text: aiResult.transcription || "..." },
                content_feedback: { label: 'Feedback fond', text: Array.isArray(aiResult.questionFeedback) && aiResult.questionFeedback.length ? aiResult.questionFeedback.join('\n') : (aiResult.appreciation || "Pas d'avis.") }
            },
        qualityFlags: Array.isArray(aiResult.qualityFlags) ? aiResult.qualityFlags : [],
        ocrConfidence: Number.isFinite(Number(aiResult.ocrConfidence)) ? Number(aiResult.ocrConfidence) : null,
        mistakes: Array.isArray(aiResult.spellingMistakes) ? aiResult.spellingMistakes : []
    };
}

function buildCorrectionFromAiResult(aiResult, copyUrl, roster) {
    const studentName = String(aiResult?.studentName || 'Inconnu').trim();
    const n = norm(studentName);
    const matched = roster.find(s => s.fullNameNorm === n)
        || roster.find(s => s.fullNameNorm.includes(n) || n.includes(s.fullNameNorm));
    const studentClass = matched?.className || '';
    const studentId = matched?.id || null;
    const lycee = isLyceeClass(studentClass);
    const letter = sanitizeLetterGrade(aiResult?.grade || 'B');
    const score20 = lycee
        ? (Number.isFinite(Number(aiResult?.score20)) ? Number(aiResult.score20) : gradeToScore20(letter))
        : (Number.isFinite(Number(aiResult?.score20)) ? Number(aiResult.score20) : null);

    return {
        originalUrl: copyUrl,
        source: String(aiResult?.source || 'chatgpt'),
        studentName: studentName || "Inconnu",
        studentId,
        studentClass,
        isLycee: lycee,
        grade: letter,
        score20,
        appreciation: aiResult?.appreciation || "Pas d'avis.",
        transcription: aiResult?.transcription || "...",
        literalTranscription: aiResult?.literalTranscription || "",
        spellingMistakes: Array.isArray(aiResult?.spellingMistakes) ? aiResult.spellingMistakes : [],
        questionFeedback: Array.isArray(aiResult?.questionFeedback) ? aiResult.questionFeedback : [],
        transcriptionVariants: (aiResult && typeof aiResult.transcriptionVariants === 'object' && aiResult.transcriptionVariants)
            ? aiResult.transcriptionVariants
            : {
                literal_final: { label: 'Transcription fidèle', text: aiResult?.literalTranscription || aiResult?.transcription || "..." },
                orthography_corrected: { label: 'Orthographe corrigée', text: aiResult?.transcription || "..." },
                content_feedback: { label: 'Feedback fond', text: Array.isArray(aiResult?.questionFeedback) && aiResult.questionFeedback.length ? aiResult.questionFeedback.join('\n') : (aiResult?.appreciation || "Pas d'avis.") }
            },
        qualityFlags: Array.isArray(aiResult?.qualityFlags) ? aiResult.qualityFlags : [],
        ocrConfidence: Number.isFinite(Number(aiResult?.ocrConfidence)) ? Number(aiResult.ocrConfidence) : null,
        mistakes: Array.isArray(aiResult?.spellingMistakes) ? aiResult.spellingMistakes : []
    };
}

// ==========================================
// 🔗 PAGE PUBLIQUE DE TOUTES LES COPIES (CHATGPT)
// ==========================================

function normalizeCopyRotation(value) {
    const parsed = Number(value);
    if (!Number.isFinite(parsed)) return 0;
    const snapped = (Math.round(parsed / 90) * 90) % 360;
    return snapped < 0 ? snapped + 360 : snapped;
}

function groupCopiesWithScanMap(session, scanByUrl = new Map()) {
    const copyUrls = Array.isArray(session?.copyUrls) ? session.copyUrls : [];
    const manualGroups = Array.isArray(session?.manualCopyGroups) ? session.manualCopyGroups : [];
    const manualGroupByUrl = new Map();
    manualGroups.forEach((manualGroup) => {
        (manualGroup?.urls || []).forEach((url) => manualGroupByUrl.set(String(url), manualGroup));
    });
    const groups = [];
    const groupByKey = new Map();

    copyUrls.forEach((rawUrl, idx) => {
        const url = String(rawUrl || '').trim();
        if (!url) return;
        const linked = scanByUrl.get(url) || null;
        const sid = linked?.studentId ? String(linked.studentId).trim() : '';
        const rawStudentName = String(linked?.studentName || '').trim();
        const normalizedName = norm(rawStudentName);
        const isGenericName = !normalizedName || normalizedName === 'inconnu' || /^eleve\s*\d+$/i.test(normalizedName);
        const scanSessionId = linked?.sessionId ? String(linked.sessionId).trim() : '';
        const manualGroup = manualGroupByUrl.get(url) || null;

        const candidateKeys = [];
        if (manualGroup) candidateKeys.push(`manual:${manualGroup.id}`);
        if (!manualGroup && sid) candidateKeys.push(`sid:${sid}`);
        if (!manualGroup && !isGenericName) candidateKeys.push(`sname:${normalizedName}`);
        if (!manualGroup && scanSessionId) candidateKeys.push(`scanSess:${scanSessionId}`);
        if (candidateKeys.length === 0) candidateKeys.push(`url:${url}`);

        let group = null;
        for (const k of candidateKeys) {
            if (groupByKey.has(k)) {
                group = groupByKey.get(k);
                break;
            }
        }
        if (!group) {
            group = {
                copyIndex: groups.length + 1,
                url,
                pageUrls: [],
                pageCount: 0,
                pages: [],
                studentId: sid || null,
                studentName: rawStudentName || '',
                hasKnownStudent: !isGenericName,
                isClassroomScan: Boolean(linked),
                correctionPrompt: String(linked?.correctionPrompt || '').trim(),
                layout: manualGroup?.layout === 'horizontal' ? 'horizontal' : 'vertical',
                rotation: manualGroup
                    ? (typeof manualGroup.rotation === 'number'
                        ? normalizeCopyRotation(manualGroup.rotation)
                        : (manualGroup.layout === 'horizontal' ? 0 : 270))
                    : 0,
                manualGroupId: manualGroup?.id || ''
            };
            groups.push(group);
        }
        candidateKeys.forEach((k) => groupByKey.set(k, group));
        if (!group.pageUrls.includes(url)) {
            group.pageUrls.push(url);
            group.pages.push({
                pageNumber: group.pageUrls.length,
                urlIndex: idx,
                url,
                scanSessionId,
                scanPageIndex: Number(linked?.pageIndex || 0),
                createdAtMs: linked?.createdAt ? new Date(linked.createdAt).getTime() : 0,
                manualOrder: manualGroup ? manualGroup.urls.map(String).indexOf(url) : -1
            });
            group.pageCount = group.pageUrls.length;
        }
        if (!group.studentName && rawStudentName) {
            group.studentName = rawStudentName;
            group.hasKnownStudent = !isGenericName;
        }
        if (!group.studentId && sid) group.studentId = sid;
        if (!group.correctionPrompt && linked?.correctionPrompt) {
            group.correctionPrompt = String(linked.correctionPrompt).trim();
        }
    });

    return groups.map((g, i) => {
        const sortedPages = [...g.pages].sort((a, b) => {
            if (g.manualGroupId && a.manualOrder !== b.manualOrder) return a.manualOrder - b.manualOrder;
            if (a.scanSessionId && a.scanSessionId === b.scanSessionId && a.scanPageIndex !== b.scanPageIndex) {
                return a.scanPageIndex - b.scanPageIndex;
            }
            if (a.createdAtMs && b.createdAtMs && a.createdAtMs !== b.createdAtMs) {
                return a.createdAtMs - b.createdAtMs;
            }
            return a.urlIndex - b.urlIndex;
        }).map((p, pIdx) => ({
            pageNumber: pIdx + 1,
            urlIndex: p.urlIndex,
            url: p.url
        }));
        const pageUrls = sortedPages.map((p) => p.url);
        return {
            ...g,
            copyIndex: i + 1,
            url: pageUrls[0] || g.url,
            pageUrls,
            pages: sortedPages,
            pageCount: Math.max(1, pageUrls.length),
            studentName: g.studentName || `Copie ${i + 1}`
        };
    });
}

async function loadCopyMetaForSession(session) {
    const copyUrls = Array.isArray(session?.copyUrls) ? session.copyUrls : [];
    const scanByUrl = new Map();
    if (copyUrls.length > 0) {
        const scans = await ClassroomScan.find({ imageUrl: { $in: copyUrls } }).lean();
        scans.forEach((scan) => {
            const url = String(scan.imageUrl || '').trim();
            if (url && !scanByUrl.has(url)) scanByUrl.set(url, scan);
        });
    }
    return groupCopiesWithScanMap(session, scanByUrl);
}

router.put('/sessions/:id/copy-group', async (req, res) => {
    try {
        const session = await ScanSession.findById(req.params.id);
        if (!session) return res.status(404).json({ error: 'Devoir introuvable.' });
        const urls = [...new Set((Array.isArray(req.body?.urls) ? req.body.urls : []).map((url) => String(url || '').trim()).filter(Boolean))];
        const allowed = new Set((session.copyUrls || []).map(String));
        const validUrls = urls.filter((url) => allowed.has(url));
        if (validUrls.length < 1) return res.status(400).json({ error: 'Sélectionne au moins une image de copie.' });
        const layout = req.body?.layout === 'horizontal' ? 'horizontal' : 'vertical';
        const hasExplicitRotation = req.body?.rotation !== undefined && req.body?.rotation !== null && req.body?.rotation !== '';
        const rotation = hasExplicitRotation
            ? normalizeCopyRotation(req.body.rotation)
            : (validUrls.length >= 2 && layout === 'vertical' ? 270 : 0);
        const selected = new Set(validUrls);
        session.manualCopyGroups = (session.manualCopyGroups || [])
            .map((group) => ({ ...group, urls: (group.urls || []).filter((url) => !selected.has(String(url))) }))
            .filter((group) => group.urls.length >= 2 || (group.urls.length === 1 && normalizeCopyRotation(group.rotation) !== 0));
        if (validUrls.length >= 2 || rotation !== 0) {
            session.manualCopyGroups.push({
                id: crypto.randomBytes(8).toString('hex'),
                urls: validUrls,
                layout,
                rotation,
                createdAt: new Date()
            });
        }
        session.markModified('manualCopyGroups');
        await session.save();
        const groupedCopies = await loadCopyMetaForSession(session);
        res.json({ ok: true, session: { ...session.toObject(), groupedCopies } });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

router.delete('/sessions/:id/copy-group/:groupId', async (req, res) => {
    try {
        const session = await ScanSession.findById(req.params.id);
        if (!session) return res.status(404).json({ error: 'Devoir introuvable.' });
        const groupId = String(req.params.groupId || '').trim();
        session.manualCopyGroups = (session.manualCopyGroups || []).filter((group) => String(group?.id || '') !== groupId);
        session.markModified('manualCopyGroups');
        await session.save();
        const groupedCopies = await loadCopyMetaForSession(session);
        res.json({ ok: true, session: { ...session.toObject(), groupedCopies } });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

router.post('/answer-key/:sessionId', async (req, res) => {
    try {
        const session = await ScanSession.findById(req.params.sessionId).lean();
        if (!session) return res.status(404).json({ error: 'Session introuvable' });
        if (!hasSessionSubject(session)) {
            return res.status(400).json({ error: MISSING_SUBJECT_ERROR });
        }
        const force = req.body?.force !== false;
        const level = String(req.body?.level || '').trim();
        const result = await ensureSessionAnswerKey(session, { force, level });
        return res.json({
            ok: true,
            answerKey: result.answerKey,
            answerKeyLevel: result.answerKeyLevel,
            generated: result.generated,
            session: result.session
        });
    } catch (e) {
        return res.status(e?.status || 500).json({ error: e.message });
    }
});

router.put('/sessions/:sessionId/answer-key', async (req, res) => {
    try {
        const answerKey = String(req.body?.answerKey || '').trim();
        const answerKeyLevel = String(req.body?.answerKeyLevel || '').trim();
        const updated = await ScanSession.findByIdAndUpdate(
            req.params.sessionId,
            {
                $set: {
                    answerKey,
                    ...(answerKeyLevel ? { answerKeyLevel } : {}),
                    answerKeyUpdatedAt: new Date()
                }
            },
            { new: true }
        ).lean();
        if (!updated) return res.status(404).json({ error: 'Session introuvable' });
        return res.json({ ok: true, session: updated });
    } catch (e) {
        return res.status(500).json({ error: e.message });
    }
});

router.post('/session-share/:sessionId', async (req, res) => {
    try {
        const rawSession = await ScanSession.findById(req.params.sessionId).lean();
        if (!rawSession) return res.status(404).json({ error: 'Session introuvable' });
        if (!hasSessionSubject(rawSession)) {
            return res.status(400).json({ error: MISSING_SUBJECT_ERROR });
        }
        const ensured = await ensureSessionAnswerKey(rawSession, {
            force: false,
            level: String(req.body?.level || '').trim()
        });
        const session = ensured.session || rawSession;
        const copyCount = Array.isArray(session.copyUrls) ? session.copyUrls.length : 0;
        const subjectCount = Array.isArray(session.subjectUrls) ? session.subjectUrls.length : 0;
        const expiresAt = new Date(Date.now() + 14 * 24 * 60 * 60 * 1000);
        const copiesMeta = await loadCopyMetaForSession(session);
        const anonymousMap = buildAnonymousMapFromCopies(copiesMeta);
        const hasExplicitMask = req.body?.maskTopPct !== undefined && req.body?.maskTopPct !== null && req.body?.maskTopPct !== '';
        let share = await ScanSessionShare.findOne({ sessionId: session._id, expiresAt: { $gt: new Date() } });
        const resolvedMaskTopPct = hasExplicitMask
            ? sanitizeMaskTopPct(req.body.maskTopPct)
            : sanitizeMaskTopPct(share?.maskTopPct ?? DEFAULT_ANONYMIZE_MASK_TOP_PCT);
        if (share) {
            const ensuredCodes = ensureShareImageCodes(share.imageCodes, copyCount);
            const maskChanged = Number(share.maskTopPct ?? DEFAULT_ANONYMIZE_MASK_TOP_PCT) !== resolvedMaskTopPct;
            const hadAnonMap = share.anonymousMap && typeof share.anonymousMap === 'object' && Object.keys(share.anonymousMap).length > 0;
            share.expiresAt = expiresAt;
            share.maskTopPct = resolvedMaskTopPct;
            share.anonymousMap = anonymousMap;
            share.markModified('anonymousMap');
            if (ensuredCodes.changed || maskChanged || !hadAnonMap) {
                // Rotate token whenever verification codes or redaction height change
                // so ChatGPT CDN/proxy never serves stale unredacted/pre-banner images.
                share.token = crypto.randomBytes(24).toString('hex');
                share.imageCodes = ensuredCodes.codes;
                share.markModified('imageCodes');
            }
            await share.save();
        } else {
            const token = crypto.randomBytes(24).toString('hex');
            const ensuredCodes = ensureShareImageCodes({}, copyCount);
            share = await ScanSessionShare.create({
                token,
                sessionId: session._id,
                imageCodes: ensuredCodes.codes,
                maskTopPct: resolvedMaskTopPct,
                anonymousMap,
                expiresAt
            });
        }
        const slice = resolveBatchSlice(copiesMeta, req.body?.batchFrom, req.body?.batchTo);
        const prewarm = await prewarmShareSessionImages({
            token: share.token,
            session,
            imageCodes: share.imageCodes || {},
            maskTopPct: resolvedMaskTopPct,
            copiesMeta,
            onlyCopyUrlIndexes: slice.urlIndexSet
        });
        const origin = resolvePublicOrigin(req);
        const baseUrl = `${origin}/api/scans/session-share/${share.token}`;
        const batchQuery = slice.isSliced ? `?from=${slice.from}&to=${slice.to}` : '';
        return res.json({
            ok: true,
            token: share.token,
            baseUrl,
            url: `${baseUrl}${batchQuery}`,
            manifestUrl: `${baseUrl}/manifest.json${batchQuery}`,
            batchSize: CHATGPT_BATCH_SIZE,
            batchFrom: slice.from,
            batchTo: slice.to,
            isBatchSliced: slice.isSliced,
            batchCopyCount: slice.copies.length,
            anonymizedTitle: anonymizeShareTitle(session.title || 'Devoir', copiesMeta),
            anonymized: true,
            maskTopPct: resolvedMaskTopPct,
            anonymousMap,
            copyCount: copiesMeta.length,
            totalPageCount: copyCount,
            subjectCount,
            copiesMeta,
            totalImages: prewarm.totalImages,
            readyCount: prewarm.readyCount,
            failedImages: prewarm.failedImages,
            hasVerificationCodes: true,
            answerKey: ensured.answerKey,
            answerKeyLevel: ensured.answerKeyLevel,
            answerKeyGenerated: ensured.generated,
            session: { ...session, groupedCopies: copiesMeta },
            expiresAt: share.expiresAt
        });
    } catch (e) {
        return res.status(e?.status || 500).json({ error: e.message });
    }
});

router.get('/session-share/:token/manifest.json', async (req, res) => {
    try {
        const share = await ScanSessionShare.findOne({ token: String(req.params.token || ''), expiresAt: { $gt: new Date() } }).lean();
        if (!share) return res.status(404).json({ error: 'Lien expiré ou introuvable.' });
        const session = await ScanSession.findById(share.sessionId).lean();
        if (!session) return res.status(404).json({ error: 'Session introuvable.' });
        const origin = resolvePublicOrigin(req);
        const safeToken = encodeURIComponent(share.token);
        const subjects = Array.isArray(session.subjectUrls) ? session.subjectUrls : [];
        const copiesMeta = await loadCopyMetaForSession(session);
        const slice = resolveBatchSlice(copiesMeta, req.query?.from, req.query?.to);
        const maskTopPct = sanitizeMaskTopPct(share.maskTopPct ?? DEFAULT_ANONYMIZE_MASK_TOP_PCT);
        const safeTitle = anonymizeShareTitle(session.title || 'Devoir', copiesMeta);
        const imgVersionTag = (kind, idx) => {
            const secret = kind === 'copy' ? String(share?.imageCodes?.[`copy:${idx}`] || '') : 'sub';
            return crypto.createHash('sha1').update(`${share.token}:${kind}:${idx}:${secret}:m${maskTopPct}:v3`).digest('hex').slice(0, 8);
        };
        res.setHeader('Access-Control-Allow-Origin', '*');
        res.setHeader('Cache-Control', 'public, max-age=300');
        return res.json({
            ok: true,
            anonymized: true,
            title: safeTitle,
            className: session.className || '',
            batch: slice.isSliced ? { from: slice.from, to: slice.to, totalCopies: copiesMeta.length } : null,
            answerKeyLevel: inferLevelLabel(session.className || '', session.answerKeyLevel || ''),
            answerKey: String(session.answerKey || '').trim(),
            instructions: String(session.aiInstructions || '').trim(),
            subjects: subjects.map((_u, i) => ({
                index: i + 1,
                url: `${origin}/api/scans/session-share/${safeToken}/image/subject/${i}?v=${imgVersionTag('subject', i)}`
            })),
            copies: slice.copies.map((c) => ({
                copyIndex: c.copyIndex,
                studentName: `Élève #${c.copyIndex}`,
                pageCount: c.pageCount,
                url: `${origin}/api/scans/session-share/${safeToken}/image/copy/${c.pages?.[0]?.urlIndex ?? (c.copyIndex - 1)}?v=${imgVersionTag('copy', c.pages?.[0]?.urlIndex ?? (c.copyIndex - 1))}`,
                pages: (c.pages || []).map((p) => ({
                    pageNumber: p.pageNumber,
                    url: `${origin}/api/scans/session-share/${safeToken}/image/copy/${p.urlIndex}?v=${imgVersionTag('copy', p.urlIndex)}`
                }))
            }))
        });
    } catch (e) {
        return res.status(500).json({ error: e.message });
    }
});

const handleServeShareImage = async (req, res) => {
    try {
        const token = String(req.params.token || '').trim();
        const kind = String(req.params.kind || '').toLowerCase() === 'subject' ? 'subject' : 'copy';
        const idx = Number.parseInt(String(req.params.index || '-1'), 10);
        if (!token || !Number.isInteger(idx) || idx < 0) return res.status(404).end();

        const sendJpeg = (buf) => {
            res.setHeader('Content-Type', 'image/jpeg');
            res.setHeader('Content-Length', String(buf.length));
            res.setHeader('Cache-Control', 'public, max-age=86400, immutable');
            res.setHeader('Access-Control-Allow-Origin', '*');
            res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
            if (req.method === 'HEAD') return res.status(200).end();
            return res.status(200).send(buf);
        };

        // Fast-path for subjects (no verification code in key)
        if (kind === 'subject') {
            const fastHit = readShareCacheBuffer(shareCacheKey(token, 'subject', idx, ''));
            if (fastHit) return sendJpeg(fastHit);
        }

        const share = await ScanSessionShare.findOne({ token, expiresAt: { $gt: new Date() } }).lean();
        if (!share) return res.status(404).end();
        const verifCode = kind === 'copy' ? String(share?.imageCodes?.[`copy:${idx}`] || '') : '';
        const maskTopPct = kind === 'copy' ? sanitizeMaskTopPct(share.maskTopPct ?? DEFAULT_ANONYMIZE_MASK_TOP_PCT) : 0;

        const session = await ScanSession.findById(share.sessionId).lean();
        if (!session) return res.status(404).end();
        let anonNumber = idx + 1;
        let pageTag = '';
        if (kind === 'copy') {
            const copiesMeta = await loadCopyMetaForSession(session);
            const info = buildCopyMetaByUrlIndex(copiesMeta).get(idx);
            if (info) {
                anonNumber = info.anonNumber;
                pageTag = info.pageTag;
            }
        }
        const leftBannerLabel = pageTag ? `ELEVE #${anonNumber} ${pageTag}` : `ELEVE #${anonNumber}`;
        const cacheHit = readShareCacheBuffer(shareCacheKey(token, kind, idx, verifCode, maskTopPct, leftBannerLabel));
        if (cacheHit) return sendJpeg(cacheHit);

        const outBuf = await getOrBuildShareImageBuffer({
            token,
            session,
            kind,
            idx,
            code: verifCode,
            maskTopPct,
            anonNumber,
            pageTag
        });
        return sendJpeg(outBuf);
    } catch (e) {
        if (!res.headersSent) res.status(e?.status || 500);
        return res.end();
    }
};

router.head('/session-share/:token/image/:kind/:index', handleServeShareImage);
router.get('/session-share/:token/image/:kind/:index', handleServeShareImage);

router.get('/session-share/:token', async (req, res) => {
    try {
        const share = await ScanSessionShare.findOne({ token: String(req.params.token || ''), expiresAt: { $gt: new Date() } }).lean();
        if (!share) return res.status(404).send('Lien expiré ou introuvable.');
        const session = await ScanSession.findById(share.sessionId).lean();
        if (!session) return res.status(404).send('Session de copies introuvable.');

        const origin = resolvePublicOrigin(req);
        const safeToken = encodeURIComponent(share.token);
        const subjects = Array.isArray(session.subjectUrls) ? session.subjectUrls : [];
        const copiesMeta = await loadCopyMetaForSession(session);
        const slice = resolveBatchSlice(copiesMeta, req.query?.from, req.query?.to);
        const maskTopPct = sanitizeMaskTopPct(share.maskTopPct ?? DEFAULT_ANONYMIZE_MASK_TOP_PCT);
        const safeTitle = anonymizeShareTitle(session.title || 'Devoir', copiesMeta);
        const instructions = String(session.aiInstructions || '').trim();
        const answerKey = String(session.answerKey || '').trim();
        const answerKeyLevel = inferLevelLabel(session.className || '', session.answerKeyLevel || '');

        // Warm only this batch's images (or all if small session) in background in case the server restarted.
        void prewarmShareSessionImages({
            token: share.token,
            session,
            imageCodes: share.imageCodes || {},
            maskTopPct,
            copiesMeta,
            onlyCopyUrlIndexes: slice.urlIndexSet
        }).catch(() => {});

        const imgVersionTag = (kind, idx) => {
            const secret = kind === 'copy' ? String(share?.imageCodes?.[`copy:${idx}`] || '') : 'sub';
            return crypto.createHash('sha1').update(`${share.token}:${kind}:${idx}:${secret}:m${maskTopPct}:v3`).digest('hex').slice(0, 8);
        };
        const subjectsHtml = subjects.length > 0
            ? `<section class="block subjects"><h2>📄 Sujet(s) / Barème (${subjects.length})</h2>${subjects.map((_u, i) => {
                const imgUrl = `${origin}/api/scans/session-share/${safeToken}/image/subject/${i}?v=${imgVersionTag('subject', i)}`;
                return `
                <figure>
                    <figcaption>Sujet ${i + 1} / ${subjects.length} · <a href="${imgUrl}" style="color:#7dd3fc">Lien direct image</a></figcaption>
                    <img src="${imgUrl}" alt="Sujet ${i + 1}" loading="eager" />
                </figure>`;
            }).join('')}</section>`
            : '';

        const copiesHtml = slice.copies.map((copy) => {
            const pages = Array.isArray(copy.pages) && copy.pages.length > 0
                ? copy.pages
                : [{ pageNumber: 1, urlIndex: copy.copyIndex - 1, url: copy.url }];
            const anonName = `Élève #${copy.copyIndex}`;
            const multiSuffix = pages.length > 1 ? ` (${pages.length} pages — UN SEUL DEVOIR)` : '';
            const label = `Copie n°${copy.copyIndex} — ${anonName}${multiSuffix}`;
            const figuresHtml = pages.map((page) => {
                const imgUrl = `${origin}/api/scans/session-share/${safeToken}/image/copy/${page.urlIndex}?v=${imgVersionTag('copy', page.urlIndex)}`;
                const figLabel = pages.length > 1
                    ? `${anonName} — Page ${page.pageNumber} / ${pages.length}`
                    : label;
                return `<figure>
                    <figcaption>${figLabel} · <a href="${imgUrl}" style="color:#7dd3fc">Lien direct image (anonyme + code de vérification)</a></figcaption>
                    <img src="${imgUrl}" alt="${figLabel}" loading="eager" />
                </figure>`;
            }).join('');
            return `<section class="block copy" id="copie-${copy.copyIndex}">
                <h2>✍️ ${label} <span class="idx">copyIndex: ${copy.copyIndex}${pages.length > 1 ? ` · ${pages.length} pages` : ''}</span></h2>
                ${figuresHtml}
            </section>`;
        }).join('');

        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        res.setHeader('Cache-Control', 'private, max-age=300');
        return res.send(`<!doctype html>
<html lang="fr">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>Copies anonymisées — ${escapeShareHtml(safeTitle)}</title>
<style>
  *{box-sizing:border-box}
  body{margin:0;background:#eef2f7;color:#0f172a;font-family:system-ui,-apple-system,sans-serif}
  header{position:sticky;top:0;z-index:2;padding:20px 24px;background:#0f172a;color:#fff;border-bottom:4px solid #38bdf8}
  header h1{margin:0;font-size:24px}
  header p{margin:6px 0 0;color:#bae6fd;font-weight:700;font-size:14px}
  main{width:min(1280px,100%);margin:0 auto;padding:24px}
  .instructions{margin:0 0 24px;padding:18px 20px;background:#fffbeb;border:2px solid #f59e0b;border-radius:16px}
  .instructions h2{margin:0 0 8px;font-size:16px;color:#92400e}
  .instructions pre{margin:0;white-space:pre-wrap;font-family:inherit;line-height:1.5;color:#1e293b}
  .answer-key{margin:0 0 24px;padding:18px 20px;background:#eef2ff;border:2px solid #4f46e5;border-radius:16px}
  .answer-key h2{margin:0 0 8px;font-size:17px;color:#312e81}
  .answer-key pre{margin:0;white-space:pre-wrap;font-family:inherit;line-height:1.55;color:#0f172a}
  .block{margin:0 0 36px;padding:20px;background:#fff;border-radius:20px;box-shadow:0 10px 28px rgba(15,23,42,.08);break-after:page}
  .block h2{margin:0 0 16px;padding:12px 16px;border-radius:12px;background:#1e3a8a;color:#fff;font-size:18px;display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap}
  .block.subjects h2{background:#0f766e}
  .idx{font-size:12px;font-weight:800;background:rgba(255,255,255,.18);padding:4px 10px;border-radius:999px}
  figure{margin:0 0 16px}
  figcaption{padding:8px 12px;background:#1e293b;color:#fff;font-weight:800;font-size:13px;border-radius:10px 10px 0 0}
  img{display:block;width:100%;height:auto;background:#fff;border:1px solid #cbd5e1;border-top:none;border-radius:0 0 10px 10px}
</style>
</head>
<body>
<header>
  <h1>🛡️ Copies anonymisées — ${escapeShareHtml(safeTitle)}${slice.isSliced ? ` (Lot ${slice.from}–${slice.to} / ${copiesMeta.length})` : ''}</h1>
  <p>${escapeShareHtml(session.className || 'Classe')} · ${slice.isSliced ? `Lot de ${slice.copies.length} copie(s) (n°${slice.from} à n°${slice.to} sur ${copiesMeta.length})` : `${copiesMeta.length} copie(s) anonymisée(s)`} · ${subjects.length} sujet(s) · noms masqués (${maskTopPct}%) · lien valable 14 jours</p>
</header>
<main>
  ${answerKey ? `<section class="answer-key"><h2>📘 Corrigé de référence obligatoire (adapté au niveau ${escapeShareHtml(answerKeyLevel)})</h2><pre>${escapeShareHtml(answerKey)}</pre></section>` : ''}
  ${instructions ? `<section class="instructions"><h2>📌 Consignes de correction du professeur</h2><pre>${escapeShareHtml(instructions)}</pre></section>` : ''}
  ${subjectsHtml}
  ${copiesHtml}
</main>
</body>
</html>`);
    } catch (e) {
        return res.status(500).send('Impossible de charger la page des copies.');
    }
});

async function persistSessionCorrections(sessionId, buildNextCorrections) {
    for (let attempt = 0; attempt < 5; attempt += 1) {
        const fresh = await ScanSession.findById(sessionId).lean();
        if (!fresh) return null;
        const nextCorrections = buildNextCorrections(fresh);
        const query = Number.isInteger(fresh.__v)
            ? { _id: sessionId, __v: fresh.__v }
            : { _id: sessionId };
        const updated = await ScanSession.findOneAndUpdate(
            query,
            { $set: { corrections: nextCorrections }, $inc: { __v: 1 } },
            { new: true }
        );
        if (updated) return updated;
    }
    const fresh = await ScanSession.findById(sessionId).lean();
    if (!fresh) return null;
    const nextCorrections = buildNextCorrections(fresh);
    return ScanSession.findByIdAndUpdate(
        sessionId,
        { $set: { corrections: nextCorrections }, $inc: { __v: 1 } },
        { new: true }
    );
}

router.post('/correct/:sessionId', async (req, res) => {
    try {
        const rawSession = await ScanSession.findById(req.params.sessionId).lean();
        if (!rawSession) return res.status(404).json({ error: "Session introuvable" });
        if (!hasSessionSubject(rawSession)) {
            return res.status(400).json({ error: MISSING_SUBJECT_ERROR });
        }
        const ensured = await ensureSessionAnswerKey(rawSession, {
            force: false,
            level: String(req.body?.level || '').trim()
        });
        const session = ensured.session || rawSession;
        const provider = String(req.body?.provider || 'albert').toLowerCase().trim();
        const students = await Student.find({}, 'firstName lastName currentClass').lean();
        const roster = students.map(s => ({
            id: s._id,
            fullName: `${s.firstName || ''} ${s.lastName || ''}`.trim(),
            fullNameNorm: norm(`${s.firstName || ''} ${s.lastName || ''}`),
            className: s.currentClass || ''
        }));

        const groupedCopies = await loadCopyMetaForSession(session);
        const computedByUrl = new Map();
        const secondaryUrlsToDrop = new Set();

        for (const group of groupedCopies) {
            try {
                const one = await buildCorrectionForCopy(session, group.url, roster, students, {
                    provider,
                    answerKey: ensured.answerKey,
                    levelLabel: ensured.answerKeyLevel,
                    pageUrls: group.pageUrls,
                    studentNameHint: group.hasKnownStudent ? group.studentName : ''
                });
                if (one) {
                    computedByUrl.set(String(group.url), one);
                    group.pageUrls.slice(1).forEach((secUrl) => secondaryUrlsToDrop.add(String(secUrl)));
                    if (one.studentId) {
                        await MistakeService.recordForStudent({
                            studentId: one.studentId,
                            mistakes: one.spellingMistakes || [],
                            sourceType: 'scan',
                            sourceRef: `${session._id}:${group.url}:${provider}`,
                            context: one.studentName || ''
                        });
                    }
                }
            } catch (e) {
                console.error("❌ [SCANS] Corr Error:", e.message);
            }
        }
        const savedSession = await persistSessionCorrections(req.params.sessionId, (fresh) => {
            const existingMap = new Map(
                (Array.isArray(fresh.corrections) ? fresh.corrections : [])
                    .filter((c) => !secondaryUrlsToDrop.has(String(c.originalUrl || '')))
                    .map((c) => [String(c.originalUrl || ''), c])
            );
            for (const [copyUrl, one] of computedByUrl.entries()) {
                const merged = mergeCorrectionBySource(existingMap.get(copyUrl), one, provider);
                existingMap.set(copyUrl, merged);
            }
            const primaryUrls = groupedCopies.map((g) => String(g.url));
            return primaryUrls
                .map((url) => existingMap.get(url))
                .filter(Boolean);
        });
        const out = savedSession ? savedSession.toObject?.() || savedSession : session;
        res.json({ ...out, groupedCopies });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

router.post('/correct-one/:sessionId', async (req, res) => {
    const startedAt = Date.now();
    try {
        const rawSession = await ScanSession.findById(req.params.sessionId).lean();
        if (!rawSession) return res.status(404).json({ error: "Session introuvable" });
        if (!hasSessionSubject(rawSession)) {
            return res.status(400).json({ error: MISSING_SUBJECT_ERROR });
        }
        const copyUrl = String(req.body?.copyUrl || '');
        const provider = String(req.body?.provider || 'albert').toLowerCase().trim();
        if (!copyUrl) return res.status(400).json({ error: "copyUrl manquant" });
        if (!(rawSession.copyUrls || []).includes(copyUrl)) {
            return res.status(404).json({ error: "Copie introuvable dans la session" });
        }
        const ensured = await ensureSessionAnswerKey(rawSession, {
            force: false,
            level: String(req.body?.level || '').trim()
        });
        const session = ensured.session || rawSession;

        const students = await Student.find({}, 'firstName lastName currentClass').lean();
        const roster = students.map(s => ({
            id: s._id,
            fullName: `${s.firstName || ''} ${s.lastName || ''}`.trim(),
            fullNameNorm: norm(`${s.firstName || ''} ${s.lastName || ''}`),
            className: s.currentClass || ''
        }));
        const groupedCopies = await loadCopyMetaForSession(session);
        const matchedGroup = groupedCopies.find((g) => g.url === copyUrl || (g.pageUrls || []).includes(copyUrl))
            || { url: copyUrl, pageUrls: [copyUrl], pageCount: 1, studentName: '', hasKnownStudent: false };
        const canonicalUrl = String(matchedGroup.url);
        const secondaryUrls = new Set((matchedGroup.pageUrls || []).slice(1).map((u) => String(u)));

        const one = await buildCorrectionForCopy(session, canonicalUrl, roster, students, {
            provider,
            answerKey: ensured.answerKey,
            levelLabel: ensured.answerKeyLevel,
            pageUrls: matchedGroup.pageUrls,
            studentNameHint: matchedGroup.hasKnownStudent ? matchedGroup.studentName : ''
        });
        if (!one) return res.status(400).json({ error: "URL copie invalide" });

        let finalMerged = one;
        const savedSession = await persistSessionCorrections(req.params.sessionId, (fresh) => {
            const existing = (Array.isArray(fresh.corrections) ? [...fresh.corrections] : [])
                .filter((c) => !secondaryUrls.has(String(c.originalUrl || '')));
            const idx = existing.findIndex(c => String(c.originalUrl) === canonicalUrl);
            const merged = mergeCorrectionBySource(idx >= 0 ? existing[idx] : null, one, provider);
            finalMerged = merged;
            if (idx >= 0) existing[idx] = merged;
            else existing.push(merged);
            return existing;
        });
        if (!savedSession) return res.status(404).json({ error: "Session introuvable" });

        if (finalMerged.studentId) {
            await MistakeService.recordForStudent({
                studentId: finalMerged.studentId,
                mistakes: finalMerged.spellingMistakes || [],
                sourceType: 'scan',
                sourceRef: `${session._id}:${canonicalUrl}:${provider}`,
                context: finalMerged.studentName || ''
            });
        }

        const flags = Array.isArray(one.qualityFlags) ? one.qualityFlags : [];
        const hadError = flags.includes('ALBERT_ERROR') || String(one.grade || '').trim() === '?';
        const outSession = savedSession.toObject?.() || savedSession;
        res.json({
            ok: true,
            hadError,
            errorMessage: hadError ? String(one.appreciation || 'Échec correction IA') : '',
            durationMs: Date.now() - startedAt,
            pageCount: matchedGroup.pageUrls.length,
            correction: finalMerged,
            providerCorrection: one,
            session: { ...outSession, groupedCopies }
        });
    } catch (e) {
        res.status(500).json({ error: e.message, durationMs: Date.now() - startedAt });
    }
});

router.post('/correct-one-compare/:sessionId', async (req, res) => {
    try {
        const session = await ScanSession.findById(req.params.sessionId).lean();
        if (!session) return res.status(404).json({ error: "Session introuvable" });
        if (!hasSessionSubject(session)) {
            return res.status(400).json({ error: MISSING_SUBJECT_ERROR });
        }
        const copyUrl = String(req.body?.copyUrl || '');
        if (!copyUrl) return res.status(400).json({ error: "copyUrl manquant" });
        if (!(session.copyUrls || []).includes(copyUrl)) {
            return res.status(404).json({ error: "Copie introuvable dans la session" });
        }

        const students = await Student.find({}, 'firstName lastName currentClass').lean();
        const roster = students.map(s => ({
            id: s._id,
            fullName: `${s.firstName || ''} ${s.lastName || ''}`.trim(),
            fullNameNorm: norm(`${s.firstName || ''} ${s.lastName || ''}`),
            className: s.currentClass || ''
        }));

        const variants = await ScanAI.correctCopyVariants(
            copyUrl,
            session.subjectUrls || [],
            session.aiInstructions || '',
            students,
            { teacherId: String(session.teacherId || '').trim() }
        );
        const response = {
            imageOnly: buildCorrectionFromAiResult(variants.imageOnly, copyUrl, roster),
            hybrid: buildCorrectionFromAiResult(variants.hybrid, copyUrl, roster),
            ocrRefine: buildCorrectionFromAiResult(variants.ocrRefine, copyUrl, roster)
        };

        const mergeTranscriptionVariants = {
            literal_final: response.hybrid?.transcriptionVariants?.literal_final || { label: 'Transcription fidèle', text: response.hybrid?.literalTranscription || response.hybrid?.transcription || '' },
            orthography_corrected: response.hybrid?.transcriptionVariants?.orthography_corrected || { label: 'Orthographe corrigée', text: response.hybrid?.transcription || '' },
            content_feedback: response.hybrid?.transcriptionVariants?.content_feedback || {
                label: 'Feedback fond',
                text: Array.isArray(response.hybrid?.questionFeedback) && response.hybrid.questionFeedback.length
                    ? response.hybrid.questionFeedback.join('\n')
                    : (response.hybrid?.appreciation || '')
            }
        };
        const mergedCorrection = {
            ...response.hybrid,
            transcriptionVariants: mergeTranscriptionVariants,
            appreciation: 'Comparatif A/B/C généré (hybride utilisé comme base).'
        };
        if (mergedCorrection.studentId) {
            await MistakeService.recordForStudent({
                studentId: mergedCorrection.studentId,
                mistakes: mergedCorrection.spellingMistakes || [],
                sourceType: 'scan',
                sourceRef: `${session._id}:${copyUrl}`,
                context: mergedCorrection.studentName || ''
            });
        }
        const savedSession = await persistSessionCorrections(req.params.sessionId, (fresh) => {
            const existing = Array.isArray(fresh.corrections) ? [...fresh.corrections] : [];
            const idx = existing.findIndex(c => String(c.originalUrl) === copyUrl);
            if (idx >= 0) existing[idx] = mergedCorrection;
            else existing.push(mergedCorrection);
            return existing;
        });

        res.json({ ok: true, variants: response, mergedCorrection, session: savedSession || session });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

router.post('/manual-import/:sessionId', async (req, res) => {
    try {
        const session = await ScanSession.findById(req.params.sessionId).lean();
        if (!session) return res.status(404).json({ error: "Session introuvable" });
        if (!hasSessionSubject(session)) {
            return res.status(400).json({ error: MISSING_SUBJECT_ERROR });
        }

        const students = await Student.find({}, 'firstName lastName currentClass').lean();
        const roster = students.map(s => ({
            id: s._id,
            fullName: `${s.firstName || ''} ${s.lastName || ''}`.trim(),
            fullNameNorm: norm(`${s.firstName || ''} ${s.lastName || ''}`),
            className: s.currentClass || ''
        }));

        const groupedCopies = await loadCopyMetaForSession(session);
        const share = await ScanSessionShare.findOne({ sessionId: session._id, expiresAt: { $gt: new Date() } }).lean();
        const shareCodes = (share && share.imageCodes && typeof share.imageCodes === 'object') ? share.imageCodes : {};
        const shareAnonMap = (share && share.anonymousMap && typeof share.anonymousMap === 'object') ? share.anonymousMap : {};
        const imported = buildManualImportPayload(req.body?.rawText || '', session, groupedCopies);
        console.log('[manual-import] Corrections reçues:', imported.map((r) => ({
            copyIndex: r.copyIndex,
            imageCode: r.imageCode,
            studentName: r.aiResult?.studentName
        })));
        const importedByUrl = new Map();
        const secondaryUrlsToDrop = new Set();
        let verifiedCount = 0;
        let unverifiedCount = 0;
        let deanonymizedCount = 0;
        const unverifiedDetails = [];
        const skippedInaccessible = [];

        for (const row of imported) {
            if (row.isDeclaredInaccessible) {
                skippedInaccessible.push(`Copie ${row.copyIndex}`);
                continue;
            }
            const expectedCodesForCopy = (row.pages || [])
                .map((p) => normalizeVerificationCode(shareCodes[`copy:${p.urlIndex}`] || ''))
                .filter(Boolean);
            const providedRaw = String(row.imageCode || '');
            const providedTokens = providedRaw.split(/[^A-Z0-9]+/i).map((t) => normalizeVerificationCode(t)).filter(Boolean);
            const providedWhole = normalizeVerificationCode(providedRaw);
            const hasExpected = expectedCodesForCopy.length > 0;
            const codeVerified = hasExpected
                ? expectedCodesForCopy.some((exp) => providedTokens.includes(exp) || providedWhole.includes(exp))
                : false;
            if (hasExpected) {
                if (codeVerified) verifiedCount += 1;
                else {
                    unverifiedCount += 1;
                    unverifiedDetails.push(`Copie ${row.copyIndex} (code reçu : ${providedWhole || 'absent'})`);
                }
            }

            const one = buildCorrectionFromAiResult({ ...row.aiResult, source: 'chatgpt' }, row.copyUrl, roster);
            // Automatic de-anonymization: map anonymous copyIndex / "Élève #N" back to the real student!
            const anonEntry = shareAnonMap[String(row.copyIndex)] || null;
            const groupEntry = groupedCopies.find((g) => Number(g.copyIndex) === Number(row.copyIndex))
                || groupedCopies.find((g) => g.url === row.copyUrl)
                || null;
            const shouldRestoreRealName = !one.studentId || isAnonymousPlaceholderName(one.studentName);
            if (shouldRestoreRealName) {
                const candidateSid = anonEntry?.studentId || groupEntry?.studentId || null;
                const candidateName = String(
                    (anonEntry?.hasKnownStudent ? anonEntry?.studentName : '')
                    || (groupEntry?.hasKnownStudent ? groupEntry?.studentName : '')
                    || ''
                ).trim();
                let matchedStudent = candidateSid
                    ? roster.find((s) => String(s.id) === String(candidateSid))
                    : null;
                if (!matchedStudent && candidateName) {
                    const cn = norm(candidateName);
                    matchedStudent = roster.find((s) => s.fullNameNorm === cn)
                        || roster.find((s) => s.fullNameNorm.includes(cn) || cn.includes(s.fullNameNorm))
                        || null;
                }
                if (matchedStudent) {
                    one.studentId = matchedStudent.id;
                    one.studentName = matchedStudent.fullName;
                    one.studentClass = matchedStudent.className;
                    one.isLycee = isLyceeClass(matchedStudent.className);
                    deanonymizedCount += 1;
                } else if (candidateName) {
                    one.studentName = candidateName;
                    deanonymizedCount += 1;
                }
            }
            if (!one.studentId || isAnonymousPlaceholderName(one.studentName)) {
                try {
                    const linkedScan = await ClassroomScan.findOne({ imageUrl: { $in: row.pageUrls || [row.copyUrl] } }).lean();
                    if (linkedScan) {
                        const matchedById = linkedScan.studentId
                            ? roster.find((s) => String(s.id) === String(linkedScan.studentId))
                            : null;
                        if (matchedById) {
                            one.studentId = matchedById.id;
                            one.studentName = matchedById.fullName;
                            one.studentClass = matchedById.className;
                            one.isLycee = isLyceeClass(matchedById.className);
                            deanonymizedCount += 1;
                        } else if (linkedScan.studentName && isAnonymousPlaceholderName(one.studentName)) {
                            one.studentName = String(linkedScan.studentName).trim();
                            deanonymizedCount += 1;
                        }
                    }
                } catch (_) {}
            }
            // Also restore real student name if ChatGPT wrote "Élève #N" inside appreciation text
            if (one.studentName && !isAnonymousPlaceholderName(one.studentName)) {
                const anonPattern = new RegExp(`(?:[ÉE]l[èe]ve|Anonyme)\\s*(?:n[°o]?\\s*)?#?\\s*${row.copyIndex}\\b`, 'gi');
                one.appreciation = String(one.appreciation || '').replace(anonPattern, one.studentName);
            }
            const verificationFlag = hasExpected
                ? (codeVerified ? 'IMAGE_VERIFIED' : 'IMAGE_UNVERIFIED')
                : null;
            const rawMerged = {
                ...one,
                originalUrl: row.copyUrl,
                pageUrls: row.pageUrls || [row.copyUrl],
                pageCount: row.pageCount || 1,
                source: 'chatgpt',
                appreciation: (hasExpected && !codeVerified)
                    ? `⚠️ IMAGE NON VÉRIFIÉE (ChatGPT n'a pas confirmé le code visuel de cette copie) — ${one.appreciation}`
                    : one.appreciation,
                qualityFlags: [
                    'MANUAL_IMPORT',
                    'CHATGPT',
                    'ANONYMIZED_SHARE',
                    ...(verificationFlag ? [verificationFlag] : []),
                    ...(Array.isArray(one.qualityFlags) ? one.qualityFlags.filter((f) => f !== 'MANUAL_IMPORT') : [])
                ]
            };
            importedByUrl.set(String(row.copyUrl), rawMerged);
            (row.pageUrls || []).slice(1).forEach((secUrl) => secondaryUrlsToDrop.add(String(secUrl)));
            if (rawMerged.studentId) {
                await MistakeService.recordForStudent({
                    studentId: rawMerged.studentId,
                    mistakes: rawMerged.spellingMistakes || [],
                    sourceType: 'scan',
                    sourceRef: `${session._id}:${row.copyUrl}:manual`,
                    context: rawMerged.studentName || ''
                });
            }
        }

        const savedSession = await persistSessionCorrections(req.params.sessionId, (fresh) => {
            const existingMap = new Map(
                (Array.isArray(fresh.corrections) ? fresh.corrections : [])
                    .filter((c) => !secondaryUrlsToDrop.has(String(c.originalUrl || '')))
                    .map(c => [String(c.originalUrl || ''), c])
            );
            for (const [copyUrl, rawMerged] of importedByUrl.entries()) {
                const merged = mergeCorrectionBySource(existingMap.get(copyUrl), rawMerged, 'chatgpt');
                existingMap.set(copyUrl, merged);
            }
            const orderedUrls = groupedCopies.map((g) => String(g.url));
            const ordered = orderedUrls.map((url) => existingMap.get(url)).filter(Boolean);
            for (const [url, val] of existingMap.entries()) {
                if (!orderedUrls.includes(url)) ordered.push(val);
            }
            return ordered;
        });
        const outSession = savedSession ? (savedSession.toObject?.() || savedSession) : session;
        res.json({
            ok: true,
            importedCount: importedByUrl.size,
            verifiedCount,
            unverifiedCount,
            deanonymizedCount,
            unverifiedDetails,
            skippedInaccessible,
            session: { ...outSession, groupedCopies }
        });
    } catch (e) {
        res.status(400).json({ error: e.message });
    }
});

module.exports = router;
