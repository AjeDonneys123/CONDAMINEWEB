// Traducteur FR -> ES temps réel compatible React :
// ne modifie jamais la structure DOM (uniquement textNode.nodeValue et placeholders)
// afin d'éviter tout crash de réconciliation React.

const CACHE_STORAGE_KEY = 'conda_fr_es_cache_v1';

const STATIC_FR_ES = {
  'Professeur visiteur': 'Profesor visitante',
  'PROF VISITEUR': 'PROF VISITANTE',
  'Choisissez le niveau à prévisualiser': 'Elige el nivel para previsualizar',
  'Vous verrez exactement l’interface élève de ce niveau, en lecture et sans compte élève réel.': 'Verás exactamente la interfaz del alumno de este nivel, en modo lectura y sin cuenta real de alumno.',
  'Quitter': 'Salir',
  '✕ Quitter': '✕ Salir',
  '✕ QUITTER': '✕ SALIR',
  'CHANGER DE NIVEAU': 'CAMBIAR DE NIVEL',
  'Changer de niveau': 'Cambiar de nivel',
  'CHARGEMENT…': 'CARGANDO…',
  'Chargement…': 'Cargando…',
  'STATUS': 'ESTADO',
  'Status': 'Estado',
  'status': 'Estado',
  'COURS': 'CURSOS',
  'Cours': 'Cursos',
  'cours': 'Cursos',
  'Cours de classe': 'Cursos de clase',
  'Slides du cours': 'Diapositivas del curso',
  'Présentation disponible en lecture': 'Presentación disponible para lectura',
  'J\'AI APPRIS...': 'HE APRENDIDO...',
  'J’AI APPRIS...': 'HE APRENDIDO...',
  'j\'ai appris...': 'He aprendido...',
  'j’ai appris...': 'He aprendido...',
  'FRANÇAIS': 'FRANCÉS',
  'Français': 'Francés',
  'ENTRAÎNEMENT': 'ENTRENAMIENTO',
  'Entraînement': 'Entrenamiento',
  'JEUX': 'JUEGOS',
  'Jeux': 'Juegos',
  'RECHERCHE': 'BÚSQUEDA',
  'Recherche': 'Búsqueda',
  'LEÇONS': 'LECCIONES',
  'Leçons': 'Lecciones',
  'NOTES :': 'NOTAS :',
  'NOTES': 'NOTAS',
  'Note du chapitre': 'Nota del capítulo',
  'Points obtenus': 'Puntos logrados',
  'Choisis une leçon': 'Elige una lección',
  'Complète les trois niveaux pour obtenir 3/3.': 'Completa los tres niveles para conseguir 3/3.',
  '🔄 Actualiser': '🔄 Actualizar',
  'Actualiser': 'Actualizar',
  'Victoire !': '¡Victoria!',
  'Perdu': 'Perdido',
  'Recommencer': 'Reintentar',
  'Étape suivante': 'Siguiente etapa',
  'Quitter l’activité ?': '¿Salir de la actividad?',
  'Revenir à la fiche ?': '¿Volver a la ficha?',
  'La sauvegarde ne se fait qu’à la fin d’un bloc. Si tu quittes maintenant, ta progression en cours sera perdue.': 'El progreso solo se guarda al terminar un bloque. Si sales ahora, perderás tu avance actual.',
  'Continuer l’exercice': 'Seguir con el ejercicio',
  'Oui, quitter': 'Sí, salir',
  'Oui, revenir à la fiche': 'Sí, volver a la ficha',
  '← Revenir à la fiche': '← Volver a la ficha',
  'Jouer': 'Jugar',
  'JOUER': 'JUGAR',
  'Termine Facile pour débloquer': 'Completa Fácil para desbloquear',
  'Termine Difficile pour débloquer': 'Completa Difícil para desbloquear',
  '← Retour aux leçons': '← Volver a las lecciones',
  '🎮 Niveau Jeux débloqué': '🎮 Nivel Juegos desbloqueado',
  'Réviser tout le chapitre': 'Repasar todo el capítulo',
  '⏳ 1 niveau validé aujourd’hui · Reviens demain pour le suivant !': '⏳ 1 nivel completado hoy · ¡Vuelve mañana para el siguiente!',
  'Correction': 'Corrección',
  'Lire': 'Leer',
  'Stop': 'Parar',
  'Chanson': 'Canción',
  'Vidéo': 'Vídeo',
  'Facile': 'Fácil',
  'Moyen': 'Medio',
  'Difficile': 'Difícil',
  '🟢 Facile': '🟢 Fácil',
  '🔵 Moyen': '🔵 Medio',
  '🟣 Difficile': '🟣 Difícil',
  '✓ Validé': '✓ Validado',
  '← Revenir à la fiche': '← Volver a la ficha',
  'Revenir à la fiche': 'Volver a la ficha',
  '← Précédente': '← Anterior',
  'Suivante →': 'Siguiente →',
  'Question suivante →': 'Siguiente pregunta →',
  'Valider ma réponse': 'Validar mi respuesta',
  'Valider ce tiers ✓': 'Validar este bloque ✓',
  'Valider cette étape ✓': 'Validar esta etapa ✓',
  '✓ Bien joué !': '✓ ¡Bien hecho!',
  '✓ Bonne réponse !': '✓ ¡Buena respuesta!',
  '✓ Niveau facile réussi !': '✓ ¡Nivel fácil superado!',
  'Pas tout à fait — choisis une autre réponse.': 'Casi — elige otra respuesta.',
  '🎯 Choisis ton niveau avant de commencer': '🎯 Elige tu nivel antes de empezar',
  '(tu pourras baisser en cours d’exo, pas monter)': '(puedes bajar de nivel durante el ejercicio, no subir)',
  '⭐ Ajouter ma chanson Suno': '⭐ Añadir mi canción Suno',
  'Colle ton lien Suno…': 'Pega tu enlace de Suno…',
  'Ouvrir Suno ↗': 'Abrir Suno ↗',
  'Retirer': 'Quitar',
  'Lecteur Suno': 'Reproductor Suno',
  '🎵 Chanson du prof': '🎵 Canción del profesor',
  '⭐ Ma chanson Suno': '⭐ Mi canción Suno',
  'Aucune chanson du prof pour cette fiche — crée la tienne sur Suno et colle le lien ci-dessous !': 'No hay canción del profesor para esta ficha — ¡crea la tuya en Suno y pega el enlace abajo!',
  'Écris ta réponse…': 'Escribe tu respuesta…',
  'Étape précédente': 'Etapa anterior',
  'Suivant sans valider': 'Siguiente sin validar',
  'Voir les étapes manquantes': 'Ver las etapas pendientes',
  'Aucun cours disponible pour l\'instant.': 'Ningún curso disponible por el momento.',
  'Le professeur publiera les slides au fur et à mesure.': 'El profesor publicará las diapositivas poco a poco.',
  'Présentation directe': 'Presentación directa',
  '🖼️ Mode image': '🖼️ Modo imagen',
  '🎞️ Mode interactif': '🎞️ Modo interactivo',
  'Ouvrir la présentation en plein écran ↗': 'Abrir la presentación en pantalla completa ↗',
  'Ouvrir cette slide en plein écran ↗': 'Abrir esta diapositiva en pantalla completa ↗',
  'Masquer le lecteur': 'Ocultar el reproductor',
  '▶ Écouter la chanson': '▶ Escuchar la canción',
  '↗ Ouvrir sur Suno': '↗ Abrir en Suno',
  'Espagnol': 'Español'
};

const translationCache = new Map(Object.entries(STATIC_FR_ES));
const loadPersistedCache = () => {
  try {
    const raw = sessionStorage.getItem(CACHE_STORAGE_KEY);
    if (!raw) return;
    const obj = JSON.parse(raw);
    if (obj && typeof obj === 'object') {
      Object.entries(obj).forEach(([k, v]) => {
        if (k && typeof v === 'string' && v) translationCache.set(k, v);
      });
    }
  } catch (_) {}
};
const savePersistedCache = () => {
  try {
    const entries = [...translationCache.entries()].slice(-1500);
    sessionStorage.setItem(CACHE_STORAGE_KEY, JSON.stringify(Object.fromEntries(entries)));
  } catch (_) {}
};
if (typeof window !== 'undefined') loadPersistedCache();

let enabled = false;
let observer = null;
let flushTimer = null;
let inFlightBatch = false;

const trackedTextNodes = new Set();
const textNodeMeta = new WeakMap(); // Text -> { original: string, applied: string }
const trackedInputs = new Set();
const inputPlaceholderMeta = new WeakMap(); // Element -> { original: string, applied: string }
const pendingStrings = new Set();

const SKIP_TAGS = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'SVG', 'PATH', 'CODE', 'PRE', 'TEXTAREA', 'INPUT']);

const shouldSkipText = (raw = '') => {
  const trimmed = String(raw || '').trim();
  if (!trimmed || trimmed.length < 2) return true;
  if (!/[a-zA-ZÀ-ÿ]/.test(trimmed)) return true;
  if (/^(?:https?:\/\/|\/api\/|data:)/i.test(trimmed)) return true;
  if (/^(?:CODE\s*\d+|[1-6](?:E|DE|NDE|ERE|ÈME|A|B|C|D|E)|[A-Z0-9_.-]{1,4})$/i.test(trimmed)) return true;
  if (/^(?:CONDAMINE|CondaApp|CondaWeb|DIL|QCM|DNB|Suno|OK|✕|×)$/i.test(trimmed)) return true;
  return false;
};

const isInsideSkippedElement = (node) => {
  let el = node?.nodeType === 3 ? node.parentElement : node;
  while (el && el.nodeType === 1) {
    if (SKIP_TAGS.has(el.tagName)) return true;
    if (el.getAttribute('translate') === 'no' || el.getAttribute('data-no-translate') === 'true') return true;
    if (el.isContentEditable) return true;
    el = el.parentElement;
  }
  return false;
};

const lookupCached = (trimmed) => {
  if (translationCache.has(trimmed)) return translationCache.get(trimmed);
  const lower = trimmed.toLowerCase();
  if (translationCache.has(lower)) return translationCache.get(lower);
  // Modèles dynamiques fréquents
  const launchMatch = trimmed.match(/^✅\s*Leçon apprise\s*·\s*Lancer les exercices\s*\(([^)]+)\)\s*→$/i);
  if (launchMatch) {
    const lvl = launchMatch[1]
      .replace(/Facile/i, 'Fácil')
      .replace(/Moyen/i, 'Medio')
      .replace(/Difficile/i, 'Difícil');
    return `✅ Lección aprendida · Empezar los ejercicios (${lvl}) →`;
  }
  const tierQMatch = trimmed.match(/^Tiers\s+(\d+\/\d+)\s*·\s*Question\s+(\d+\s*\/\s*\d+)$/i);
  if (tierQMatch) {
    return `Bloque ${tierQMatch[1]} · Pregunta ${tierQMatch[2]}`;
  }
  const qOnlyMatch = trimmed.match(/^Question\s+(\d+\s*\/\s*\d+)$/i);
  if (qOnlyMatch) {
    return `Pregunta ${qOnlyMatch[1]}`;
  }
  const validatedMatch = trimmed.match(/^(\d+\s*\/\s*\d+)\s+valid[ée]e?s?$/i);
  if (validatedMatch) {
    return `${validatedMatch[1]} validadas`;
  }
  return '';
};

const applyTranslationToTextNode = (node) => {
  if (!enabled || !node || node.nodeType !== 3 || !node.isConnected) return;
  if (isInsideSkippedElement(node)) return;
  const current = String(node.nodeValue || '');
  const meta = textNodeMeta.get(node);

  // Si React a mis à jour le nœud avec un nouveau texte français, on ré-enregistre l'original
  let original = current;
  if (meta) {
    if (current === meta.applied) {
      original = meta.original;
    } else {
      original = current;
      textNodeMeta.set(node, { original, applied: current });
    }
  }

  const trimmed = original.trim();
  if (shouldSkipText(trimmed)) return;

  const translated = lookupCached(trimmed);
  if (translated) {
    const leading = original.match(/^\s*/)?.[0] || '';
    const trailing = original.match(/\s*$/)?.[0] || '';
    const nextValue = `${leading}${translated}${trailing}`;
    textNodeMeta.set(node, { original, applied: nextValue });
    trackedTextNodes.add(node);
    if (node.nodeValue !== nextValue) {
      node.nodeValue = nextValue;
    }
  } else {
    textNodeMeta.set(node, { original, applied: original });
    trackedTextNodes.add(node);
    pendingStrings.add(trimmed);
  }
};

const applyTranslationToInput = (el) => {
  if (!enabled || !el || el.nodeType !== 1 || !el.isConnected) return;
  if (el.getAttribute('translate') === 'no' || el.getAttribute('data-no-translate') === 'true') return;
  const ph = String(el.getAttribute('placeholder') || '');
  if (!ph) return;
  const meta = inputPlaceholderMeta.get(el);
  let original = ph;
  if (meta) {
    if (ph === meta.applied) original = meta.original;
    else {
      original = ph;
      inputPlaceholderMeta.set(el, { original, applied: ph });
    }
  }
  const trimmed = original.trim();
  if (shouldSkipText(trimmed)) return;
  const translated = lookupCached(trimmed);
  if (translated) {
    inputPlaceholderMeta.set(el, { original, applied: translated });
    trackedInputs.add(el);
    if (el.getAttribute('placeholder') !== translated) {
      el.setAttribute('placeholder', translated);
    }
  } else {
    inputPlaceholderMeta.set(el, { original, applied: original });
    trackedInputs.add(el);
    pendingStrings.add(trimmed);
  }
};

const scanSubtree = (root) => {
  if (!enabled || !root) return;
  if (root.nodeType === 3) {
    applyTranslationToTextNode(root);
    return;
  }
  if (root.nodeType !== 1) return;
  if (root.tagName === 'INPUT' || root.tagName === 'TEXTAREA') {
    applyTranslationToInput(root);
    return;
  }
  if (isInsideSkippedElement(root)) return;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let current = walker.nextNode();
  while (current) {
    applyTranslationToTextNode(current);
    current = walker.nextNode();
  }
  root.querySelectorAll?.('input[placeholder], textarea[placeholder]').forEach((input) => {
    applyTranslationToInput(input);
  });
};

const reapplyTrackedNodes = () => {
  if (!enabled) return;
  trackedTextNodes.forEach((node) => {
    if (!node.isConnected) {
      trackedTextNodes.delete(node);
      return;
    }
    applyTranslationToTextNode(node);
  });
  trackedInputs.forEach((el) => {
    if (!el.isConnected) {
      trackedInputs.delete(el);
      return;
    }
    applyTranslationToInput(el);
  });
};

const flushPendingTranslations = async () => {
  if (!enabled || inFlightBatch || pendingStrings.size === 0) return;
  const batch = [...pendingStrings].slice(0, 45);
  batch.forEach((s) => pendingStrings.delete(s));
  inFlightBatch = true;
  try {
    const response = await fetch('/api/eleve/dil/translate/batch-fr-es', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ texts: batch })
    });
    const data = await response.json().catch(() => ({}));
    if (response.ok && data?.translations && typeof data.translations === 'object') {
      Object.entries(data.translations).forEach(([src, dst]) => {
        if (src && typeof dst === 'string' && dst.trim()) {
          translationCache.set(src, dst.trim());
        }
      });
      savePersistedCache();
      reapplyTrackedNodes();
    }
  } catch (_) {
    // En cas d'erreur réseau, on conserve simplement le texte français sans bloquer l'UI.
  } finally {
    inFlightBatch = false;
    if (enabled && pendingStrings.size > 0) {
      scheduleFlush(120);
    }
  }
};

const scheduleFlush = (delayMs = 70) => {
  if (!enabled) return;
  if (flushTimer) window.clearTimeout(flushTimer);
  flushTimer = window.setTimeout(() => {
    flushTimer = null;
    void flushPendingTranslations();
  }, delayMs);
};

const restoreAllNodesToFrench = () => {
  trackedTextNodes.forEach((node) => {
    const meta = textNodeMeta.get(node);
    if (node.isConnected && meta && node.nodeValue === meta.applied) {
      node.nodeValue = meta.original;
    }
  });
  trackedTextNodes.clear();
  trackedInputs.forEach((el) => {
    const meta = inputPlaceholderMeta.get(el);
    if (el.isConnected && meta && el.getAttribute('placeholder') === meta.applied) {
      el.setAttribute('placeholder', meta.original);
    }
  });
  trackedInputs.clear();
  pendingStrings.clear();
};

export function setPageSpanishMode(nextEnabled = false) {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  const want = Boolean(nextEnabled);
  if (want === enabled) {
    if (want) {
      scanSubtree(document.body);
      scheduleFlush(50);
    }
    return;
  }
  enabled = want;
  document.documentElement.lang = want ? 'es' : 'fr';

  if (!want) {
    if (observer) {
      observer.disconnect();
      observer = null;
    }
    if (flushTimer) {
      window.clearTimeout(flushTimer);
      flushTimer = null;
    }
    restoreAllNodesToFrench();
    return;
  }

  scanSubtree(document.body);
  scheduleFlush(40);

  observer = new MutationObserver((mutations) => {
    if (!enabled) return;
    let sawNew = false;
    mutations.forEach((mutation) => {
      if (mutation.type === 'characterData' && mutation.target) {
        const meta = textNodeMeta.get(mutation.target);
        if (!meta || mutation.target.nodeValue !== meta.applied) {
          applyTranslationToTextNode(mutation.target);
          sawNew = true;
        }
      } else if (mutation.type === 'childList') {
        mutation.addedNodes.forEach((added) => {
          scanSubtree(added);
          sawNew = true;
        });
      }
    });
    if (sawNew && pendingStrings.size > 0) {
      scheduleFlush(70);
    }
  });

  observer.observe(document.body, {
    childList: true,
    subtree: true,
    characterData: true
  });
}

export function getCachedFrenchToSpanish(text = '') {
  const trimmed = String(text || '').trim();
  if (!trimmed) return '';
  return lookupCached(trimmed) || '';
}

export async function translateFrenchToSpanishText(text = '') {
  const trimmed = String(text || '').trim();
  if (!trimmed) return '';
  const cached = lookupCached(trimmed);
  if (cached) return cached;
  try {
    const response = await fetch('/api/eleve/dil/translate/batch-fr-es', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ texts: [trimmed] })
    });
    const data = await response.json().catch(() => ({}));
    const translated = String(data?.translations?.[trimmed] || '').trim();
    if (translated) {
      translationCache.set(trimmed, translated);
      savePersistedCache();
      return translated;
    }
  } catch (_) {}
  return trimmed;
}

