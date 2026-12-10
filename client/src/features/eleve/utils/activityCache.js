const CACHE_PREFIX = 'condaweb_activity_cache_v1:';
const DEFAULT_TTL = 10 * 60 * 1000;

const keyFor = (url) => `${CACHE_PREFIX}${url}`;

export const readActivityCache = (url, ttl = DEFAULT_TTL) => {
  if (typeof window === 'undefined') return null;
  try {
    const parsed = JSON.parse(window.sessionStorage.getItem(keyFor(url)) || 'null');
    if (!parsed || Date.now() - Number(parsed.savedAt || 0) > ttl) return null;
    return parsed.data;
  } catch (_) {
    return null;
  }
};

export const invalidateActivityCache = (urlOrPrefix = '') => {
  if (typeof window === 'undefined') return;
  try {
    const needle = String(urlOrPrefix || '');
    if (!needle) return;
    const keysToDelete = [];
    for (let i = 0; i < window.sessionStorage.length; i += 1) {
      const k = window.sessionStorage.key(i);
      if (k && k.startsWith(CACHE_PREFIX) && k.includes(needle)) {
        keysToDelete.push(k);
      }
    }
    keysToDelete.forEach((k) => window.sessionStorage.removeItem(k));
  } catch (_) {}
};

export const fetchActivityJson = async (url, { ttl = DEFAULT_TTL, force = false } = {}) => {
  const cached = !force ? readActivityCache(url, ttl) : null;
  if (cached !== null) return cached;
  if (typeof window === 'undefined') {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`Chargement impossible (${response.status})`);
    return response.json();
  }
  window.__condaActivityRequests ||= new Map();
  if (window.__condaActivityRequests.has(url)) return window.__condaActivityRequests.get(url);
  const request = fetch(url)
    .then((response) => {
      if (!response.ok) throw new Error(`Chargement impossible (${response.status})`);
      return response.json();
    })
    .then((data) => {
      try { window.sessionStorage.setItem(keyFor(url), JSON.stringify({ savedAt: Date.now(), data })); } catch (_) { /* cache facultatif */ }
      return data;
    })
    .finally(() => window.__condaActivityRequests.delete(url));
  window.__condaActivityRequests.set(url, request);
  return request;
};

export const prefetchStudentActivities = (user = {}) => {
  const id = String(user?._id || user?.id || '').trim();
  if (!id) return;
  const className = String(user?.currentClass || '').trim();
  const visitor = user?.isVisitorPreview === true;
  const learningSuffix = visitor ? `?forGames=1&level=${encodeURIComponent(className)}` : '';
  const homeworkParams = new URLSearchParams();
  if (visitor) homeworkParams.set('visitor', '1');
  if (user?.isStudentPreview) homeworkParams.set('preview', '1');
  if (className) homeworkParams.set('level', className);
  if (user?.classId) homeworkParams.set('classId', user.classId);
  const homeworkSuffix = homeworkParams.toString() ? `?${homeworkParams.toString()}` : '';
  const statusParams = new URLSearchParams();
  if (visitor) {
    statusParams.set('visitor', '1');
    statusParams.set('level', className);
  }
  const statusSuffix = statusParams.toString() ? `?${statusParams.toString()}` : '';
  void Promise.allSettled([
    fetchActivityJson(`/api/eleve/learning/list/${id}${learningSuffix}`),
    fetchActivityJson(`/api/eleve/homework/list/${id}${homeworkSuffix}`),
    visitor ? Promise.resolve([]) : fetchActivityJson(`/api/eleve/homework/submissions/${id}`),
    fetchActivityJson(`/api/eleve/classroom/status-summary/${id}${statusSuffix}`)
  ]);
};
