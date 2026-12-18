import { useCallback, useEffect, useRef, useState } from 'react';

const endpoint = '/api/eleve/parental-access';
const idleMs = 120000;
const leasePollMs = 5000;
const passivePollMs = 20000;
export const PARENTAL_PAUSE_EVENT = 'conda:parental-pause';

const bypass = user => user?.isVisitorPreview === true || user?.isVisitorTeacher === true;
const initial = user => bypass(user)
  ? { state: 'open' }
  : user?.progressAuthToken || user?.parentalStatusToken
    ? { state: 'checking' }
    : { state: 'login' };
const time = value => typeof value === 'number' ? value : Date.parse(value);
const mono = () => performance.now();

export function getParentalView(sample, now = mono()) {
  if (sample.state !== 'limited') return sample;
  const remainingSeconds = Math.max(0, Math.ceil((sample.remainingMs - (sample.countdown ? now - sample.at : 0)) / 1000));
  if (now >= sample.until) {
    if (sample.countdown && remainingSeconds === 0) return { ...sample, state: 'dailyLimit', remainingSeconds };
    return { ...sample, state: sample.problem ? 'offline' : 'paused', remainingSeconds };
  }
  return { ...sample, remainingSeconds };
}

export default function useParentalAccess(user) {
  const strongToken = user?.progressAuthToken || '';
  const legacyToken = user?.parentalStatusToken || '';
  const exempt = bypass(user);
  const sessionKey = [user?._id || user?.id, strongToken, legacyToken, exempt].join(':');
  const [value, setValue] = useState(() => ({ key: sessionKey, sample: initial(user) }));
  const [clock, setClock] = useState(mono);
  const resumeRef = useRef(null);

  useEffect(() => {
    const first = initial(user);
    setValue({ key: sessionKey, sample: first });
    if (exempt || !(strongToken || legacyToken)) return undefined;
    const token = strongToken || legacyToken;
    let disposed = false;
    let busy = false;
    let syncPending = false;
    let previous = first;
    let lastInput = mono();
    let controller;
    let wake;
    let begin = true;
    let hidden = document.hidden;

    const apply = sample => {
      if (disposed) return;
      previous = sample;
      setValue({ key: sessionKey, sample });
      setClock(mono());
    };
    const hasActivity = () => !document.hidden && (mono() - lastInput <= idleMs
      || document.activeElement?.tagName === 'IFRAME'
      || [...document.querySelectorAll('.eleve-page-wrapper video, .eleve-page-wrapper audio')].some(media => !media.paused));
    const queue = delay => {
      clearTimeout(wake);
      if (!disposed && !document.hidden) wake = setTimeout(sync, delay);
    };
    const sync = async () => {
      if (disposed || document.hidden) return;
      if (busy) { syncPending = true; return; }
      busy = true;
      const now = mono();
      const requestedAt = now;
      const useTime = strongToken && hasActivity() && (begin || previous.state === 'limited' || previous.state === 'paused' || previous.state === 'offline');
      begin = false;
      controller = new AbortController();
      const abortTimeout = setTimeout(() => controller.abort(), 4500);
      try {
        const res = await fetch(useTime ? endpoint + '/tick' : endpoint, {
          method: useTime ? 'POST' : 'GET',
          cache: 'no-store',
          credentials: 'same-origin',
          signal: controller.signal,
          headers: { Authorization: 'Bearer ' + token, ...(useTime ? { 'Content-Type': 'application/json' } : {}) },
          ...(useTime ? { body: JSON.stringify({ active: true }) } : {})
        });
        if (res.status === 401 || res.status === 403) { apply({ state: 'login' }); return; }
        if (!res.ok) throw new Error('Accès momentanément indisponible');
        const data = await res.json();
        if (disposed) return;
        if (data.reconnectRequired || !strongToken && data.blocked) {
          apply({ state: 'login' });
        } else if (data.mode === 'blocked') {
          apply({ state: 'blocked' });
        } else if (data.mode === 'limited') {
          const serverAt = time(data.serverNow);
          const expires = time(data.authorizedUntil);
          const remainingMs = Math.max(0, Number(data.remainingSeconds || 0) * 1000);
          // Use a monotonic local clock, conservatively including the full request time.
          const until = !Number.isFinite(serverAt) || !Number.isFinite(expires)
            ? requestedAt : requestedAt + Math.max(0, expires - serverAt);
          if (data.blocked || remainingMs === 0 && until <= mono()) {
            apply({ state: 'dailyLimit', remainingSeconds: 0 });
          } else {
            apply({ state: 'limited', until, at: requestedAt, remainingMs, countdown: useTime || until > mono(), problem: false });
          }
          // A passive read can discover a policy change or a new day. Lease before showing content.
          if (!useTime && !data.blocked && until <= mono() && hasActivity()) syncPending = true;
        } else if (data.mode === 'unlimited' || !strongToken && data.blocked === false) {
          apply({ state: 'open' });
        } else {
          throw new Error('État d’accès non vérifié');
        }
      } catch (_) {
        if (disposed) return;
        if (previous.state === 'limited') apply({ ...previous, problem: true });
        else if (previous.state !== 'dailyLimit' && previous.state !== 'blocked') apply({ state: 'offline' });
      } finally {
        clearTimeout(abortTimeout);
        busy = false;
        if (disposed) return;
        const again = syncPending;
        syncPending = false;
        if (previous.state !== 'login') {
          queue(again ? 0 : previous.state === 'limited' || previous.state === 'offline' ? leasePollMs : passivePollMs);
        }
      }
    };
    const onActivity = () => {
      const idle = mono() - lastInput > idleMs;
      lastInput = mono();
      if (idle && previous.state === 'limited') {
        begin = true;
        void sync();
      }
    };
    const onVisibility = () => {
      const wasHidden = hidden;
      hidden = document.hidden;
      clearTimeout(wake);
      if (!hidden) {
        if (wasHidden) lastInput = mono();
        begin = true;
        void sync();
      } else if (previous.state === 'limited') {
        apply({ ...previous, until: mono() });
      }
    };
    const resume = () => {
      lastInput = mono();
      begin = true;
      void sync();
    };
    resumeRef.current = resume;
    const activityEvents = ['pointerdown', 'keydown', 'scroll', 'input', 'focusin'];
    for (const name of activityEvents) document.addEventListener(name, onActivity, { capture: true, passive: true });
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('online', resume);
    void sync();
    const clockId = setInterval(() => { if (previous.state === 'limited') setClock(mono()); }, 250);
    return () => {
      disposed = true;
      resumeRef.current = null;
      clearInterval(clockId);
      clearTimeout(wake);
      controller?.abort();
      for (const name of activityEvents) document.removeEventListener(name, onActivity, true);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('online', resume);
    };
  }, [sessionKey, strongToken, legacyToken, exempt]);

  const resume = useCallback(() => resumeRef.current?.(), []);
  const access = value.key === sessionKey ? getParentalView(value.sample, clock) : initial(user);
  return { ...access, resume };
}
