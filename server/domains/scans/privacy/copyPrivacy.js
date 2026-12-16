const sharp = require('sharp');

const MIN_HEADER_PERCENT = 12;
const PRIVACY_VERSION = 4;

function maskPercent(value) {
    const n = Number(value);
    return Number.isFinite(n) ? Math.max(MIN_HEADER_PERCENT, Math.min(35, Math.round(n))) : MIN_HEADER_PERCENT;
}

// Rasterize, orient and irreversibly remove the whole header, rather than
// leaving source pixels underneath an overlay. Sharp omits EXIF/XMP by default.
async function makePrivateCopyPage(buffer, { copyNumber, pageNumber = 1, pageCount = 1, code = '', maskTopPct, classroom = false } = {}) {
    if (!Number.isSafeInteger(copyNumber) || copyNumber < 1) throw new Error('Numéro de copie manquant.');
    const input = { failOn: 'error', limitInputPixels: 45_000_000 };
    const meta = await sharp(buffer, input).metadata();
    if (meta.pages > 1) throw new Error('Importe une image par page pour la correction protégée.');
    let source = sharp(buffer, input);
    source = classroom && (meta.orientation || 1) === 1 && meta.width > meta.height
        ? source.rotate(-90)
        : source.autoOrient();
    const upright = await source.resize({ width: 1600, height: 1600, fit: 'inside', withoutEnlargement: true })
        .flatten({ background: '#fff' }).png().toBuffer({ resolveWithObject: true });
    const { width, height } = upright.info;
    const cut = Math.max(36, Math.ceil(height * maskPercent(maskTopPct) / 100));
    if (height - cut < 24 || width < 100) throw new Error('Image trop petite pour masquer le haut de la copie.');
    const clean = await sharp(upright.data).extract({ left: 0, top: cut, width, height: height - cut }).png().toBuffer();
    const page = Number.isSafeInteger(pageNumber) && pageNumber > 0 ? pageNumber : 1;
    const total = Number.isSafeInteger(pageCount) && pageCount >= page ? pageCount : page;
    const verify = String(code).toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12);
    const label = `COPIE #${copyNumber}${total > 1 ? `  P${page}/${total}` : ''}${verify ? `  CODE ${verify}` : ''}`;
    // Use a small embedded pixel font (SVG text depends on installed fonts).
    const glyphs = {
        '0':['111','101','101','101','111'],'1':['010','110','010','010','111'],'2':['111','001','111','100','111'],
        '3':['111','001','111','001','111'],'4':['101','101','111','001','001'],'5':['111','100','111','001','111'],
        '6':['111','100','111','101','111'],'7':['111','001','010','010','010'],'8':['111','101','111','101','111'],
        '9':['111','101','111','001','111'],'#':['101','111','101','111','101'],'/':['001','001','010','100','100']
    };
    // Verification codes may use any Latin letter.
    const letters = [
        '010101111101101','110101110101110','111100100100111','110101101101110','111100111100111','111100110100100',
        '111100101101111','101101111101101','111010010010111','001001001101111','101101110101101','100100100100111',
        '101111111101101','101111111111101','111101101101111','110101110100100','111101101111001','110101110101101',
        '111100111001111','111010010010010','101101101101111','101101101101010','101101111111101','101101010101101',
        '101101010010010','111001010100111'
    ];
    for (let i = 0; i < letters.length; i++) glyphs[String.fromCharCode(65 + i)] = letters[i].match(/.{3}/g);
    const scale = Math.min(5, Math.floor((width - 12) / (label.length * 4)));
    if (scale < 1) throw new Error('Image trop étroite pour afficher le numéro.');
    const bannerHeight = 5 * scale + 12;
    const rects = Array.from(label, (c, i) => (glyphs[c] || []).flatMap((line, y) =>
        Array.from(line, (pixel, x) => pixel === '1'
            ? `<rect x="${6 + (i * 4 + x) * scale}" y="${6 + y * scale}" width="${scale}" height="${scale}"/>`
            : '')).join('')).join('');
    const banner = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${bannerHeight}"><rect width="${width}" height="${bannerHeight}" fill="#0f172a"/><g fill="white">${rects}</g></svg>`);
    const extended = await sharp(clean).extend({ top: bannerHeight, bottom: 0, left: 0, right: 0, background: '#0f172a' }).png().toBuffer();
    return sharp(extended).composite([{ input: banner, top: 0, left: 0 }]).jpeg({ quality: 87 }).toBuffer();
}

function scrubKnownNames(value, students = []) {
    let output = String(value || '');
    for (const student of students) {
        const first = String(student?.firstName || '').trim();
        const last = String(student?.lastName || '').trim();
        if (!first || !last) continue;
        const esc = (v) => v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        for (const [a, b] of [[first, last], [last, first]]) {
            output = output.replace(new RegExp(`${esc(a)}\\s+${esc(b)}`, 'giu'), '[nom masqué]');
        }
    }
    return output;
}

function validGrade(value, score) {
    const score20 = score == null || String(score).trim() === '' ? NaN : Number(score);
    return ['A+', 'A', 'B', 'C'].includes(String(value || '').trim().toUpperCase()) ||
        (Number.isFinite(score20) && score20 >= 0 && score20 <= 20);
}

function trustedStudentId(linkedPages, pageUrls) {
    if (!Array.isArray(pageUrls) || !pageUrls.length || !Array.isArray(linkedPages)) return null;
    const matches = pageUrls.map(url => linkedPages.filter(page => String(page.imageUrl) === String(url)));
    const ids = matches.map(rows => rows.length === 1 ? String(rows[0].studentId || '') : '');
    return ids[0] && ids.every(id => id === ids[0]) ? ids[0] : null;
}

module.exports = { makePrivateCopyPage, maskPercent, scrubKnownNames, validGrade, trustedStudentId, PRIVACY_VERSION, MIN_HEADER_PERCENT };
