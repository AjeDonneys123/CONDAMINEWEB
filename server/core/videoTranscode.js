const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const VIDEO_EXTENSIONS = new Set([
    '.mp4', '.mov', '.m4v', '.avi', '.mkv', '.webm', '.wmv', '.mpg', '.mpeg'
]);

// Les fichiers déjà en MP4 ou WebM sont nativement lisibles par les navigateurs :
// les ré-encoder via FFmpeg sur un petit serveur bloque l'upload (timeout 504/524 ou OOM).
const ALREADY_WEBSAFE_VIDEO_EXTENSIONS = new Set(['.mp4', '.webm']);
const TRANSCODE_TIMEOUT_MS = 45000;

function isVideoFilename(name = '') {
    const ext = path.extname(String(name || '').toLowerCase());
    return VIDEO_EXTENSIONS.has(ext);
}

function runFfmpeg(args = [], timeoutMs = TRANSCODE_TIMEOUT_MS) {
    return new Promise((resolve, reject) => {
        const proc = spawn('ffmpeg', args, { stdio: ['ignore', 'ignore', 'pipe'] });
        let err = '';
        let settled = false;
        const timer = setTimeout(() => {
            if (settled) return;
            settled = true;
            try { proc.kill('SIGKILL'); } catch (_) {}
            reject(new Error(`ffmpeg timeout after ${timeoutMs}ms`));
        }, timeoutMs);

        proc.stderr.on('data', (chunk) => {
            if (err.length < 4000) err += String(chunk || '');
        });
        proc.on('error', (e) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            reject(e);
        });
        proc.on('close', (code) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            if (code === 0) return resolve(true);
            return reject(new Error(`ffmpeg exit ${code}: ${err.slice(-500)}`));
        });
    });
}

async function transcodeVideoToMp4(inputPath = '') {
    const safeInput = String(inputPath || '').trim();
    if (!safeInput || !fs.existsSync(safeInput)) {
        throw new Error('Input video file not found');
    }
    const dir = path.dirname(safeInput);
    const base = path.basename(safeInput, path.extname(safeInput));
    const outputPath = path.join(dir, `${base}.websafe.mp4`);
    const args = [
        '-y',
        '-i', safeInput,
        '-c:v', 'libx264',
        '-preset', 'veryfast',
        '-crf', '23',
        '-pix_fmt', 'yuv420p',
        '-c:a', 'aac',
        '-b:a', '128k',
        '-movflags', '+faststart',
        outputPath
    ];
    await runFfmpeg(args);
    if (!fs.existsSync(outputPath)) {
        throw new Error('Transcoded file missing');
    }
    return outputPath;
}

async function maybeTranscodeUpload({ localPath = '', originalName = '' }) {
    const srcPath = String(localPath || '').trim();
    const srcName = String(originalName || '').trim();
    const ext = path.extname(srcName.toLowerCase());
    if (!srcPath || !srcName || !isVideoFilename(srcName) || ALREADY_WEBSAFE_VIDEO_EXTENSIONS.has(ext)) {
        return { uploadPath: srcPath, uploadName: srcName, transcoded: false, cleanup: [] };
    }
    try {
        const outputPath = await transcodeVideoToMp4(srcPath);
        const base = path.basename(srcName, path.extname(srcName));
        return {
            uploadPath: outputPath,
            uploadName: `${base}.mp4`,
            transcoded: true,
            cleanup: [outputPath]
        };
    } catch (e) {
        // Fallback original file if ffmpeg is unavailable, times out, or conversion fails.
        return { uploadPath: srcPath, uploadName: srcName, transcoded: false, cleanup: [] };
    }
}

module.exports = {
    isVideoFilename,
    maybeTranscodeUpload
};
