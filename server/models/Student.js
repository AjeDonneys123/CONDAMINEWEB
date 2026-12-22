const mongoose = require('mongoose');
const TEST_ACCOUNT_EMAIL = 'vuillet433@gmail.com';

// Ancien historique comportemental conservé uniquement pour compatibilité des données.
const BehaviorRecordSchema = new mongoose.Schema({
    teacherId: { type: String, required: true },
    term: { type: Number, enum: [1, 2, 3], default: 1 },
    baseScore: { type: Number, default: 15 },
    crosses: { type: Number, default: 0 },
    bonuses: { type: Number, default: 0 },
    lastCrossDate: { type: Date, default: null },
    weeksToRedemption: { type: Number, default: 3 },
    nextCrossRemovalAt: { type: Date, default: null },
    scores: { type: [{
        id: String,
        value: { type: Number, default: 15 },
        createdAt: { type: Date, default: Date.now },
        workIncomplete: { type: Boolean, default: false },
        punishment: { type: Boolean, default: false },
        boardWarning: { type: Boolean, default: false },
        penaltyAmount: { type: Number, default: 0 },
        workIncompleteText: { type: String, default: '' },
        punishmentText: { type: String, default: '' }
    }], default: [] },
    selectedScoreId: { type: String, default: '' },
    forcedSix: { type: Boolean, default: false },
    forcedSixCount: { type: Number, default: 0, min: 0 },
    forcedSixScoreId: { type: String, default: '' },
    forcedSixDebtAmount: { type: Number, default: 0, min: 0 },
    workIncomplete: { type: Boolean, default: false },
    workIncompleteText: { type: String, default: '' },
    punishmentText: { type: String, default: '' }
}, { _id: false });

// Schéma pour les notes prof
const NoteSchema = new mongoose.Schema({
    teacherId: { type: String, required: true },
    text: { type: String, default: "" }
}, { _id: false });

const StudentSchema = new mongoose.Schema({
    // Identité
    firstName: { type: String, required: true },
    lastName: { type: String, required: true },
    fullName: { type: String }, 
    
    // Contacts
    email: { type: String, lowercase: true, trim: true },
    parentEmail: { type: String, lowercase: true, trim: true },
    birthDate: { type: String, default: '' },
    dateOfBirth: { type: String, default: '' },
    dob: { type: String, default: '' },
    studentPassword: { type: String, default: '' },
    hasStudentPassword: { type: Boolean, default: false },

    // Scolarité
    classId: { type: mongoose.Schema.Types.ObjectId, ref: 'Classroom' },
    currentClass: { type: String }, 
    currentLevel: { type: String }, 
    assignedGroups: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Classroom' }],

    // Plan de classe (Coordonnées)
    seatX: { type: Number, default: 0 }, 
    seatY: { type: Number, default: 0 }, 
    
    // Vie scolaire
    behaviorRecords: { type: [BehaviorRecordSchema], default: [] },
    teacherNotes: { type: [NoteSchema], default: [] },
    manualScanGrades: {
        type: [{
            sessionId: { type: mongoose.Schema.Types.ObjectId, ref: 'ScanSession' },
            title: { type: String, default: '' },
            value: { type: Number, min: 1, max: 5 },
            assignmentDate: { type: Date, default: Date.now },
            gradedAt: { type: Date, default: Date.now },
            teacherId: { type: String, default: '' },
            copyUrls: { type: [String], default: [] },
            copyLayout: { type: String, default: 'vertical' },
            copyRotation: { type: Number, default: 0 },
            copyIndex: { type: Number, default: null }
        }],
        default: []
    },

    // --- SYSTÈME PUNITIONS V3 ---
    punishmentStatus: { type: String, enum: ['NONE', 'PENDING', 'LATE'], default: 'NONE' },
    punishmentDueDate: { type: Date }, // Date limite pour rendre la punition
    totalPunishments: { type: Number, default: 0 }, // Historique compteur

    // Système
    activeTutorSession: {
        moduleId: { type: String, default: '' },
        stepId: { type: String, default: '' },
        stepIndex: { type: Number, default: 0 },
        token: { type: String, default: '' },
        sourceUrl: { type: String, default: '' },
        validationUrl: { type: String, default: '' },
        instructionDocId: { type: String, default: '' },
        instructionDocUrl: { type: String, default: '' },
        expiresAt: { type: Date, default: null },
        updatedAt: { type: Date, default: null }
    },
    isTestAccount: { type: Boolean, default: false },
    isDil: { type: Boolean, default: false },
    lastLogin: { type: Date, default: Date.now },
    connectionDaysCount: { type: Number, default: 0 },
    lastConnectionDay: { type: String, default: '' },
    achievementFlamesCount: { type: Number, default: 0, min: 0 },
    achievementSessionId: { type: String, default: '' },
    lastAchievementSessionId: { type: String, default: '' },
    trainingStars: { type: Number, default: 0, min: 0 },
    rqpTrainingPoints: { type: Number, default: 0, min: 0, max: 3 },
    pendingCorrectionBonus: { type: mongoose.Schema.Types.Mixed, default: null }
}, { collection: 'students', versionKey: false, optimisticConcurrency: false });

function normalizeStudentUpdate(update) {
    if (!update || typeof update !== 'object') return update;
    const directFlag = update.isTestAccount;
    const setFlag = update.$set?.isTestAccount;
    const isTestAccount = setFlag !== undefined ? setFlag : directFlag;
    if (isTestAccount !== true) return update;
    const currentClass = update.currentClass || update.$set?.currentClass || '';
    const clsClean = String(currentClass).toLowerCase().replace(/[^a-z0-9]/g, '');
    const defaultEmail = clsClean ? `test.${clsClean}@condamine.edu.ec` : TEST_ACCOUNT_EMAIL;
    if (update.$set && typeof update.$set === 'object') {
        if (!update.$set.email) update.$set.email = defaultEmail;
    } else {
        if (!update.email) update.email = defaultEmail;
    }
    return update;
}

StudentSchema.pre('save', function forceSharedEmailForTestAccount(next) {
    if (this.isTestAccount === true && !this.email) {
        const clsClean = String(this.currentClass || '').toLowerCase().replace(/[^a-z0-9]/g, '');
        this.email = clsClean ? `test.${clsClean}@condamine.edu.ec` : TEST_ACCOUNT_EMAIL;
    }
    next();
});

StudentSchema.pre('findOneAndUpdate', function forceSharedEmailBeforeFindOneAndUpdate(next) {
    normalizeStudentUpdate(this.getUpdate());
    next();
});

StudentSchema.pre('updateOne', function forceSharedEmailBeforeUpdateOne(next) {
    normalizeStudentUpdate(this.getUpdate());
    next();
});

StudentSchema.pre('updateMany', function forceSharedEmailBeforeUpdateMany(next) {
    normalizeStudentUpdate(this.getUpdate());
    next();
});

module.exports = mongoose.models.Student || mongoose.model('Student', StudentSchema);
