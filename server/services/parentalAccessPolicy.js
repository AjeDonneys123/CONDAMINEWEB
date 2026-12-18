// L'établissement utilise l'heure de Quito (UTC−05:00, sans heure d'été).
const QUITO_OFFSET_MS = 5 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const LEASE_MS = 8000;
const MAX_MINUTES_PER_DAY = 1440;

function localDay(now) {
    const start = Math.floor((now - QUITO_OFFSET_MS) / DAY_MS) * DAY_MS + QUITO_OFFSET_MS;
    return { dayKey: new Date(start - QUITO_OFFSET_MS).toISOString().slice(0, 10), dayEnd: start + DAY_MS };
}

function parsePolicy(input) {
    const mode = input?.mode;
    if (mode === 'unlimited' || mode === 'blocked') return { mode, minutesPerDay: null };
    if (mode !== 'limited' || !Number.isInteger(input.minutesPerDay)
        || input.minutesPerDay < 1 || input.minutesPerDay > MAX_MINUTES_PER_DAY) return null;
    return { mode, minutesPerDay: input.minutesPerDay };
}

function publicPolicy(record) {
    return { ...(parsePolicy(record) || { mode: 'unlimited', minutesPerDay: null }), configured: Boolean(record) };
}

function usage(record, now) {
    const day = localDay(now);
    const sameDay = record?.dayKey === day.dayKey;
    const chargedMs = sameDay ? Math.max(0, record.chargedMs || 0) : 0;
    const leaseEnd = sameDay ? Math.min(day.dayEnd, record.leaseEnd || 0) : 0;
    return { ...day, chargedMs, leaseEnd };
}

function accessState(record, now) {
    const policy = publicPolicy(record);
    const consumed = usage(record, now);
    const limited = policy.mode === 'limited';
    const budget = (policy.minutesPerDay || 0) * 60 * 1000;
    // If a teacher reduced the budget, expire any excess reservation immediately.
    const validUntil = limited ? Math.max(0, consumed.leaseEnd - Math.max(0, consumed.chargedMs - budget)) : 0;
    const prepaidLeft = Math.max(0, validUntil - now);
    const remaining = Math.max(0, budget - consumed.chargedMs) + prepaidLeft;
    return {
        ...policy,
        remainingSeconds: limited ? Math.ceil(remaining / 1000) : null,
        blocked: policy.mode === 'blocked' || (limited && remaining <= 0),
        resetAt: limited ? new Date(consumed.dayEnd).toISOString() : null,
        authorizedUntil: validUntil > now ? new Date(validUntil).toISOString() : null,
        serverNow: now,
        sessionVerified: true
    };
}

function reserve(record, now) {
    const policy = publicPolicy(record);
    if (policy.mode !== 'limited') return null;
    const { dayKey, dayEnd, chargedMs, leaseEnd } = usage(record, now);
    const budget = policy.minutesPerDay * 60 * 1000;
    const remaining = Math.max(0, budget - chargedMs);
    const start = Math.max(now, leaseEnd);
    const extend = Math.min(remaining, Math.max(0, Math.min(dayEnd, now + LEASE_MS) - start));
    if (!extend) return null;
    // The database CAS serializes all devices. Intervals that overlap an
    // existing lease cost only the uncovered tail, not another full interval.
    return { dayKey, chargedMs: chargedMs + extend, leaseEnd: start + extend };
}

module.exports = { LEASE_MS, localDay, parsePolicy, publicPolicy, accessState, reserve };
