require('dotenv').config();
const mongoose = require('mongoose');
const Student = require('../server/models/Student');
const { sendMail } = require('../server/services/punishmentMailer');

const TARGET_CLASSES = new Set(['5A', '5D', '3ABDNL', '2A', '2B']);
const SUBJECT = 'CondaWeb : le travail sur l’application est optionnel';
const MESSAGE = `Bonjour,

Nous vous informons que l’utilisation de l’application CondaWeb n’est pas obligatoire pour obtenir les points liés au travail de révision.

Les élèves peuvent choisir une méthode sans application :
- créer une fiche de révision à partir des traces écrites du cours ;
- inventer un questionnaire à partir de cette fiche ;
- répondre ensuite aux questions sans regarder la fiche.

Ce travail personnel permet d’obtenir les mêmes points que le travail réalisé dans l’application.

Bien cordialement,
Jean Vuillet`;

function normalizeClassName(value = '') {
  return String(value).toUpperCase().replace(/[^A-Z0-9]/g, '');
}

async function main() {
  if (!process.env.MONGODB_URI) throw new Error('MONGODB_URI est absent.');
  const shouldSend = process.env.SEND_OPTIONAL_WORK_PARENT_MAIL === 'YES';
  await mongoose.connect(process.env.MONGODB_URI);

  const students = await Student.find({ parentEmail: { $exists: true, $ne: '' } })
    .select('currentClass parentEmail isTestAccount')
    .lean();
  const recipients = [...new Set(students
    .filter((student) => student.isTestAccount !== true)
    .filter((student) => TARGET_CLASSES.has(normalizeClassName(student.currentClass)))
    .map((student) => String(student.parentEmail || '').trim().toLowerCase())
    .filter(Boolean))];

  console.log(`[optional-work-mail] ${recipients.length} adresse(s) parentale(s) unique(s) trouvée(s).`);
  if (!shouldSend) {
    console.log('[optional-work-mail] Aperçu uniquement. Définir SEND_OPTIONAL_WORK_PARENT_MAIL=YES pour envoyer.');
    return;
  }

  let sent = 0;
  const failures = [];
  for (const to of recipients) {
    const result = await sendMail({ to, subject: SUBJECT, text: MESSAGE });
    if (result.sent) sent += 1;
    else failures.push({ to, reason: result.reason || result.error || 'unknown' });
  }
  console.log(`[optional-work-mail] ${sent}/${recipients.length} message(s) envoyé(s).`);
  if (failures.length) {
    console.error('[optional-work-mail] Échecs:', failures);
    process.exitCode = 1;
  }
}

main()
  .catch((error) => {
    console.error(`[optional-work-mail] ${error.message}`);
    process.exitCode = 1;
  })
  .finally(() => mongoose.disconnect());
