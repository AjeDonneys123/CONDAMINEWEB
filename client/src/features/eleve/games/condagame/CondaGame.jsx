import React, { useEffect, useMemo, useRef, useState } from 'react';
import './CondaGame.css';
import ProtectedGameSurface from '../ProtectedGameSurface';
import useCoordinateTouchControls from '../useCoordinateTouchControls';
import { protectNativeTouchZone } from '../protectedGameTouch';

const PIPE_COLORS = ['#00e5ff', '#ffea00', '#39ff14', '#ff2bd6'];
const MARIO_CONTROL_KEYS = { up: 38, left: 37, down: 40, right: 39, object: 65, jump: 83 };
const MARIO_DIRECTIONAL_CODES = ['up', 'left', 'down', 'right'];

export default function CondaGame({ onExit, learningContext = {} }) {
  const iframeRef = useRef(null);
  const chooseRef = useRef(null);
  const quizIndexRef = useRef(0);
  const heldMarioKeysRef = useRef(new Set());
  const keyPressedAtRef = useRef(new Map());
  const keyReleaseTimersRef = useRef(new Map());
  const mobileControlsRef = useRef(null);
  const dpadRef = useRef(null);
  const actionsRef = useRef(null);
  const screenShieldRef = useRef(null);
  const quizRef = useRef(null);
  const [activeControlCodes, setActiveControlCodes] = useState({});
  const lessons = useMemo(() => (learningContext.lessons || []).map((lesson) => ({
    id: lesson.id || lesson._id || lesson.title,
    title: lesson.title || lesson.name || 'Leçon',
    questions: (lesson.quiz || []).filter((q) => Array.isArray(q.choices) && q.choices.length >= 2).map((q) => {
      const originalIndex = Math.min(q.choices.length - 1, Math.max(0, Number(q.correctIndex) || 0));
      const choices = q.choices.slice(0, 4);
      let correctIndex = Math.min(originalIndex, choices.length - 1);
      if (originalIndex >= 4) { choices[3] = q.choices[originalIndex]; correctIndex = 3; }
      while (choices.length < 4) choices.push(`Autre réponse ${choices.length + 1}`);
      return { question: q.question, choices, correctIndex };
    }),
  })).filter((lesson) => lesson.questions.length), [learningContext]);
  const progressKey = `condagame:lesson-progress:${lessons.map((lesson) => lesson.id).join('|') || 'empty'}`;
  const [lessonIndex, setLessonIndex] = useState(0);
  const [progressReady, setProgressReady] = useState(false);
  const runIdRef = useRef(0);
  const completedRunRef = useRef(-1);
  const lesson = lessons[lessonIndex] || null;
  const questions = lesson?.questions || [];
  const [quiz, setQuiz] = useState(null);
  const [feedback, setFeedback] = useState('');

  useEffect(() => {
    const savedIndex = Number(window.localStorage.getItem(progressKey));
    const nextIndex = lessons.length ? (Number.isFinite(savedIndex) && savedIndex >= 0 ? savedIndex : 0) % lessons.length : 0;
    setLessonIndex(nextIndex);
    quizIndexRef.current = 0;
    setProgressReady(true);
  }, [progressKey, lessons.length]);

  const sendLessonConfig = (index = lessonIndex) => {
    const selectedLesson = lessons[index];
    iframeRef.current?.contentWindow?.postMessage({
      type: 'condagame:configure-lesson',
      goal: selectedLesson?.questions.length || 0,
      lessonTitle: selectedLesson?.title || '',
    }, '*');
  };

  useEffect(() => {
    if (progressReady) sendLessonConfig();
  }, [lessonIndex, progressReady, progressKey]);

  useEffect(() => {
    const handleMessage = (event) => {
      if (event.source !== iframeRef.current?.contentWindow) return;
      if (event.data?.type === 'condagame:level-start') {
        runIdRef.current += 1;
        quizIndexRef.current = 0;
        return;
      }
      if (event.data?.type === 'condagame:keyboard-answer') chooseRef.current?.(event.data.index);
      if (event.data?.type === 'condagame:question-box') {
        if (!questions.length) {
          setFeedback('Ajoute des QCM à cette leçon pour jouer aux tableaux question.');
          iframeRef.current?.contentWindow?.postMessage({ type: 'condagame:question-answer', correct: false, noQuestion: true }, '*');
          window.setTimeout(() => setFeedback(''), 2600);
          return;
        }
        const index = quizIndexRef.current;
        if (index >= questions.length) {
          iframeRef.current?.contentWindow?.postMessage({ type: 'condagame:question-answer', correct: false, noQuestion: true }, '*');
          return;
        }
        setQuiz(questions[index]);
      }
      if (event.data?.type === 'condagame:wrong-answer') setFeedback(`Raté : −1 gemme. Mario recule de deux tableaux (${event.data.gems}/${event.data.goal}).`);
      if (event.data?.type === 'condagame:need-gems') setFeedback(`Il te faut ${event.data.goal} gemmes pour finir ce niveau (${event.data.gems}/${event.data.goal}).`);
      if (event.data?.type === 'condagame:level-won') {
        setFeedback(`Niveau réussi avec la leçon « ${lesson?.title || 'terminée'} » ! 💎`);
        window.setTimeout(() => setFeedback(''), 2200);
        if (completedRunRef.current === runIdRef.current) return;
        completedRunRef.current = runIdRef.current;
        if (lessons.length) {
          const nextIndex = (lessonIndex + 1) % lessons.length;
          window.localStorage.setItem(progressKey, String(nextIndex));
          setLessonIndex(nextIndex);
          quizIndexRef.current = 0;
          sendLessonConfig(nextIndex);
        }
      }
    };
    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
  }, [questions, lesson, lessons, lessonIndex, progressKey]);

  const choose = (index) => {
    if (!quiz) return;
    const correct = index === quiz.correctIndex;
    if (correct) quizIndexRef.current += 1;
    setFeedback(correct ? 'Bonne réponse ! +1 gemme' : 'Raté : Mario recule de deux tableaux.');
    iframeRef.current?.contentWindow?.postMessage({ type: 'condagame:question-answer', correct, optionIndex: index }, '*');
    setQuiz((value) => ({ ...value, selectedIndex: index }));
    window.setTimeout(() => { setQuiz(null); setFeedback(''); }, 750);
    window.setTimeout(() => {
      const frame = iframeRef.current;
      frame?.focus();
      frame?.contentWindow?.focus();
      frame?.contentDocument?.getElementById('canvas')?.focus();
    }, 850);
  };
  chooseRef.current = choose;

  const writeMarioKeyNow = (keyCode, pressed) => {
    const win = iframeRef.current?.contentWindow;
    try {
      if (win?.Enjine?.KeyboardInput?.Pressed) {
        win.Enjine.KeyboardInput.Pressed[Number(keyCode)] = Boolean(pressed);
      }
    } catch (_) {}
    win?.postMessage({ type: 'condagame:key-state', keyCode: Number(keyCode), pressed: Boolean(pressed) }, '*');
    if (pressed) heldMarioKeysRef.current.add(Number(keyCode));
    else heldMarioKeysRef.current.delete(Number(keyCode));
  };

  const setMarioKey = (keyCode, pressed, code = '') => {
    const numCode = Number(keyCode);
    if (!numCode) return;
    if (code) {
      setActiveControlCodes((prev) => {
        if (Boolean(prev[code]) === Boolean(pressed)) return prev;
        return { ...prev, [code]: Boolean(pressed) };
      });
    }
    const existingTimer = keyReleaseTimersRef.current.get(numCode);
    if (existingTimer) {
      window.clearTimeout(existingTimer);
      keyReleaseTimersRef.current.delete(numCode);
    }
    if (pressed) {
      keyPressedAtRef.current.set(numCode, performance.now());
      writeMarioKeyNow(numCode, true);
      return;
    }
    // Garantit au moins 75 ms d'appui sur A/S pour qu'un tap rapide ne soit jamais manqué entre 2 frames du jeu.
    const isActionKey = numCode === 65 || numCode === 83;
    const elapsed = performance.now() - (keyPressedAtRef.current.get(numCode) || 0);
    if (isActionKey && elapsed < 75) {
      const timer = window.setTimeout(() => {
        keyReleaseTimersRef.current.delete(numCode);
        writeMarioKeyNow(numCode, false);
      }, Math.ceil(75 - elapsed));
      keyReleaseTimersRef.current.set(numCode, timer);
      return;
    }
    writeMarioKeyNow(numCode, false);
  };

  const releaseAllMarioKeys = () => {
    keyReleaseTimersRef.current.forEach((timer) => window.clearTimeout(timer));
    keyReleaseTimersRef.current.clear();
    const win = iframeRef.current?.contentWindow;
    heldMarioKeysRef.current.forEach((keyCode) => {
      try {
        if (win?.Enjine?.KeyboardInput?.Pressed) {
          win.Enjine.KeyboardInput.Pressed[Number(keyCode)] = false;
        }
      } catch (_) {}
      win?.postMessage({ type: 'condagame:key-state', keyCode, pressed: false }, '*');
    });
    heldMarioKeysRef.current.clear();
    setActiveControlCodes({});
    win?.postMessage({ type: 'condagame:release-all-keys' }, '*');
  };
  const blockGameGesture = (event) => {
    event?.preventDefault?.();
    event?.stopPropagation?.();
  };
  const pressMarioKey = (event, keyCode, code = '') => {
    blockGameGesture(event);
    if (event.pointerType === 'touch') return;
    event.currentTarget.setPointerCapture?.(event.pointerId);
    iframeRef.current?.contentWindow?.postMessage({ type: 'condagame:start-game' }, '*');
    setMarioKey(keyCode, true, code);
    iframeRef.current?.focus();
  };
  const releaseMarioKey = (event, keyCode, code = '') => {
    blockGameGesture(event);
    if (event?.pointerType === 'touch') return;
    setMarioKey(keyCode, false, code);
    if (event?.currentTarget?.hasPointerCapture?.(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  };

  useEffect(() => {
    if (quiz) releaseAllMarioKeys();
  }, [quiz]);

  useEffect(() => {
    const handleVisibility = () => {
      if (document.hidden) releaseAllMarioKeys();
    };
    window.addEventListener('blur', releaseAllMarioKeys);
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      window.removeEventListener('blur', releaseAllMarioKeys);
      document.removeEventListener('visibilitychange', handleVisibility);
      releaseAllMarioKeys();
    };
  }, []);

  // Bouclier tactile sur la scène/canvas (comme dans La forêt des savoirs) :
  // bloque toute sélection, pression longue et glissement natif, tout en permettant un tap pour démarrer sur l'écran titre.
  useEffect(() => {
    const shield = screenShieldRef.current;
    if (!shield) return undefined;
    const clearSelection = () => {
      try { document.getSelection()?.removeAllRanges(); } catch (_) {}
    };
    const block = (event) => {
      event.preventDefault();
      clearSelection();
    };
    const triggerStartFromShield = (event) => {
      event.preventDefault();
      clearSelection();
      iframeRef.current?.contentWindow?.postMessage({ type: 'condagame:start-game' }, '*');
    };
    const captureOptions = { capture: true };
    const touchOptions = { capture: true, passive: false };
    ['contextmenu', 'selectstart', 'dragstart', 'copy', 'cut', 'dblclick'].forEach((type) =>
      shield.addEventListener(type, block, captureOptions)
    );
    ['touchstart', 'touchmove', 'touchcancel'].forEach((type) =>
      shield.addEventListener(type, block, touchOptions)
    );
    shield.addEventListener('touchend', triggerStartFromShield, touchOptions);
    shield.addEventListener('click', triggerStartFromShield, captureOptions);
    return () => {
      ['contextmenu', 'selectstart', 'dragstart', 'copy', 'cut', 'dblclick'].forEach((type) =>
        shield.removeEventListener(type, block, captureOptions)
      );
      ['touchstart', 'touchmove', 'touchcancel'].forEach((type) =>
        shield.removeEventListener(type, block, touchOptions)
      );
      shield.removeEventListener('touchend', triggerStartFromShield, touchOptions);
      shield.removeEventListener('click', triggerStartFromShield, captureOptions);
    };
  }, []);

  // Protection tactile native sur les zones de commandes et du quiz.
  useEffect(() => {
    const cleanDpad = protectNativeTouchZone(dpadRef.current);
    const cleanActions = protectNativeTouchZone(actionsRef.current);
    const cleanQuiz = protectNativeTouchZone(quizRef.current);
    return () => {
      cleanDpad();
      cleanActions();
      cleanQuiz();
    };
  }, [quiz]);

  // Routeur tactile dédié au D-pad (glissement continu entre Haut/Gauche/Bas/Droite).
  useCoordinateTouchControls(dpadRef, {
    directionalCodes: MARIO_DIRECTIONAL_CODES,
    onPress: (code) => {
      iframeRef.current?.contentWindow?.postMessage({ type: 'condagame:start-game' }, '*');
      setMarioKey(MARIO_CONTROL_KEYS[code], true, code);
    },
    onRelease: (code) => setMarioKey(MARIO_CONTROL_KEYS[code], false, code),
  });

  // Routeur tactile indépendant pour les boutons d'action A et S (multi-touch sans conflit avec le D-pad).
  useCoordinateTouchControls(actionsRef, {
    directionalCodes: [],
    onPress: (code) => {
      iframeRef.current?.contentWindow?.postMessage({ type: 'condagame:start-game' }, '*');
      setMarioKey(MARIO_CONTROL_KEYS[code], true, code);
    },
    onRelease: (code) => setMarioKey(MARIO_CONTROL_KEYS[code], false, code),
  });

  return <ProtectedGameSurface><main className="conda-game"><style>{`.conda-game-jump{position:absolute;z-index:5;left:var(--jump-x);bottom:10%;font-size:clamp(2rem,5vw,4rem);filter:drop-shadow(0 5px 3px #0007);animation:conda-auto-jump .68s cubic-bezier(.2,.75,.3,1) both}.conda-game-pipes{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));align-items:end}.conda-game-pipes button{width:100%}.conda-game-pipes button.selected i{transform:translateY(-9px);filter:brightness(1.25)}.conda-game-pipes button:disabled{cursor:default}@keyframes conda-auto-jump{0%{transform:translate(-50%,0) scale(.8)}45%{transform:translate(-50%,-105px) scale(1.08)}100%{transform:translate(-50%,-35px) scale(.72);opacity:.2}}`}</style>
    <header className="conda-game-header"><div><small>CONDAGAME · BLOCS BONUS À GEMMES</small><h1>Le saut des savoirs</h1></div><button type="button" onClick={onExit}>Quitter</button></header>
    <section className="conda-game-stage">
      <iframe ref={iframeRef} title="Jeu de plateforme CondaGame" src="/condagame/infinite-mario/main.html?v=quiz-contact-3" draggable="false" onLoad={() => { if (progressReady) sendLessonConfig(); }} />
      <div ref={screenShieldRef} className="conda-game-screen-shield" aria-hidden="true" />
      {quiz && <div ref={quizRef} className="conda-game-quiz"><div className="conda-game-question"><small>BLOC BONUS · CHOISIS LA BONNE RÉPONSE (1–4)</small><strong>{quiz.question}</strong></div><div className="conda-game-pipes">{[0, 1, 2, 3].map((index) => <button type="button" key={index} disabled={quiz.selectedIndex !== undefined} className={quiz.selectedIndex === index ? 'selected' : ''} style={{ '--pipe-color': PIPE_COLORS[index] }} onClick={() => choose(index)}><i /><span>{quiz.choices[index] || '—'}</span></button>)}</div>{quiz.selectedIndex !== undefined && <div className="conda-game-jump" style={{ '--jump-x': `${10 + quiz.selectedIndex * 27}%` }}>👨🏻‍🔧</div>}</div>}
      {!questions.length && <div className="conda-game-hint">Sélectionne une leçon avec des QCM pour pouvoir gagner des gemmes.</div>}
      {feedback && !quiz && <div className="conda-game-feedback">{feedback}</div>}
    </section>
    <div ref={mobileControlsRef} className={`conda-game-mobile-controls${quiz ? ' is-hidden' : ''}`} aria-label="Contrôles tactiles de Mario" onContextMenu={(event) => event.preventDefault()}>
      <div ref={dpadRef} className="conda-game-dpad">
        <button type="button" data-game-code="up" aria-label="Haut" className={`up${activeControlCodes.up ? ' is-pressed' : ''}`} onPointerDown={(event) => pressMarioKey(event, 38, 'up')} onPointerUp={(event) => releaseMarioKey(event, 38, 'up')} onPointerCancel={(event) => releaseMarioKey(event, 38, 'up')}>▲</button>
        <button type="button" data-game-code="left" aria-label="Gauche" className={`left${activeControlCodes.left ? ' is-pressed' : ''}`} onPointerDown={(event) => pressMarioKey(event, 37, 'left')} onPointerUp={(event) => releaseMarioKey(event, 37, 'left')} onPointerCancel={(event) => releaseMarioKey(event, 37, 'left')}>◀</button>
        <button type="button" data-game-code="down" aria-label="Bas" className={`down${activeControlCodes.down ? ' is-pressed' : ''}`} onPointerDown={(event) => pressMarioKey(event, 40, 'down')} onPointerUp={(event) => releaseMarioKey(event, 40, 'down')} onPointerCancel={(event) => releaseMarioKey(event, 40, 'down')}>▼</button>
        <button type="button" data-game-code="right" aria-label="Droite" className={`right${activeControlCodes.right ? ' is-pressed' : ''}`} onPointerDown={(event) => pressMarioKey(event, 39, 'right')} onPointerUp={(event) => releaseMarioKey(event, 39, 'right')} onPointerCancel={(event) => releaseMarioKey(event, 39, 'right')}>▶</button>
      </div>
      <div ref={actionsRef} className="conda-game-actions">
        <button type="button" data-game-code="object" aria-label="Objet" className={`run${activeControlCodes.object ? ' is-pressed' : ''}`} onPointerDown={(event) => pressMarioKey(event, 65, 'object')} onPointerUp={(event) => releaseMarioKey(event, 65, 'object')} onPointerCancel={(event) => releaseMarioKey(event, 65, 'object')}>A<small>OBJET</small></button>
        <button type="button" data-game-code="jump" aria-label="Sauter" className={`jump${activeControlCodes.jump ? ' is-pressed' : ''}`} onPointerDown={(event) => pressMarioKey(event, 83, 'jump')} onPointerUp={(event) => releaseMarioKey(event, 83, 'jump')} onPointerCancel={(event) => releaseMarioKey(event, 83, 'jump')}>S<small>SAUTER</small></button>
      </div>
    </div>
    <footer>Leçon « {lesson?.title || '—'} » · touche les blocs gems pour répondre · une mauvaise réponse permet de réessayer.</footer>
  </main></ProtectedGameSurface>;
}
