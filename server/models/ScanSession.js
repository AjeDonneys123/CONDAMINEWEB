const mongoose = require('mongoose');

const CorrectionResultSchema = new mongoose.Schema({
    originalUrl: String,
    studentName: String, // Identifié par IA
    transcription: String,
    mistakes: [String],
    appreciation: String, // Ajout Appréciation
    grade: String // A+, A, B, C
}, { _id: false });

const ScanSessionSchema = new mongoose.Schema({
    title: { type: String, required: true },
    date: { type: Date, default: Date.now },
    teacherId: { type: String, required: true },
    chapterId: { type: mongoose.Schema.Types.ObjectId, ref: 'Chapter' },
    classId: { type: mongoose.Schema.Types.ObjectId, ref: 'Classroom', default: null },
    className: { type: String, default: '' },
    isManualOnly: { type: Boolean, default: false },
    subjectUrls: [String],
    copyUrls: [String],
    manualCopyGroups: { type: [mongoose.Schema.Types.Mixed], default: [] },
    aiInstructions: { type: String, default: "Corrige sévèrement la syntaxe." },
    corrections: [CorrectionResultSchema],
    manualGrades: [{
        studentId: { type: mongoose.Schema.Types.ObjectId, ref: 'Student' },
        value: { type: Number, min: 1, max: 5 },
        gradedAt: { type: Date, default: Date.now },
        copyUrls: { type: [String], default: [] },
        copyLayout: { type: String, default: 'vertical' },
        copyRotation: { type: Number, default: 0 },
        copyIndex: { type: Number, default: null }
    }],
    status: { type: String, enum: ['OPEN', 'ARCHIVED'], default: 'OPEN' }
}, { collection: 'scansessions' });

module.exports = mongoose.models.ScanSession || mongoose.model('ScanSession', ScanSessionSchema);
