import React, { useEffect, useMemo, useState } from 'react';
import './EleveCoursesList.css';
import { getSunoEmbedUrl, getSunoSongUrl, isSunoEmbedMedia } from '../../../utils/sunoUrl';
import { resolveBackendAssetUrl, resolveDriveAssetUrl } from '../../../utils/driveUrl';

const buildSlidesThumbnailUrl = (presentationId = '', objectId = '', slideNumber = '') => {
  const params = new URLSearchParams();
  params.set('presentationId', String(presentationId || ''));
  if (objectId) params.set('pageObjectId', String(objectId));
  if (slideNumber) params.set('slideNumber', String(slideNumber));
  return `/api/learning/slides/thumbnail?${params.toString()}`;
};

const extractPresentationId = (raw = '') => {
  const value = String(raw || '').trim();
  if (!value) return '';
  const match = value.match(/\/presentation\/d\/([a-zA-Z0-9_-]+)/);
  if (match?.[1] && match[1] !== 'e') return match[1];
  return /^[a-zA-Z0-9_-]{20,}$/.test(value) ? value : '';
};

const buildSlidesReadUrl = (raw = '', objectId = '') => {
  const value = String(raw || '').trim();
  const pubMatch = value.match(/https?:\/\/docs\.google\.com\/presentation\/d\/e\/([a-zA-Z0-9_-]+)/i);
  if (pubMatch?.[1]) {
    return `https://docs.google.com/presentation/d/e/${encodeURIComponent(pubMatch[1])}/pub?start=false&loop=false&delayms=60000`;
  }
  const presentationId = extractPresentationId(value);
  if (!presentationId) return '';
  const slide = objectId ? `#slide=id.${encodeURIComponent(String(objectId))}` : '';
  return `https://docs.google.com/presentation/d/${encodeURIComponent(presentationId)}/present?start=false&loop=false&delayms=60000${slide}`;
};

const buildSlidesEmbedUrl = (raw = '', objectId = '') => {
  const value = String(raw || '').trim();
  const slide = objectId ? `#slide=id.${encodeURIComponent(String(objectId))}` : '';
  const pubMatch = value.match(/https?:\/\/docs\.google\.com\/presentation\/d\/e\/([a-zA-Z0-9_-]+)/i);
  if (pubMatch?.[1]) {
    return `https://docs.google.com/presentation/d/e/${encodeURIComponent(pubMatch[1])}/pubembed?start=false&loop=false&delayms=60000${slide}`;
  }
  const presentationId = extractPresentationId(value);
  if (!presentationId) return '';
  return `https://docs.google.com/presentation/d/${encodeURIComponent(presentationId)}/embed?start=false&loop=false&delayms=60000${slide}`;
};

const normalizeForMatch = (value = '') => String(value || '')
  .normalize('NFD')
  .replace(/[\u0300-\u036f]/g, '')
  .toLowerCase()
  .replace(/[^a-z0-9\s]+/g, ' ')
  .replace(/\s+/g, ' ')
  .trim();

export const detectTraceEcriteSlide = (slide = null, course = null) => {
  if (!slide) return { isTraceEcrite: false, reason: '' };
  const slideNumber = Number(slide?.slideNumber || 0);
  const explicitNumbers = Array.isArray(course?.traceEcriteSlides) ? course.traceEcriteSlides : [];
  if (slideNumber > 0 && explicitNumbers.includes(slideNumber)) {
    return { isTraceEcrite: true, reason: 'Slide TE définie par le professeur' };
  }

  const rawText = String(slide?.text || '').trim();
  const normText = normalizeForMatch(rawText);
  if (!normText) return { isTraceEcrite: false, reason: '' };

  if (/\b(?:trace ecrite|cahier vert|cahier de cours|a recopier|a noter|a retenir|je retiens|bilan de la lecon|synthese|fiche de revision|lecon\s*\d+)\b/.test(normText)) {
    return { isTraceEcrite: true, reason: 'Trace écrite détectée' };
  }

  const snippets = Array.isArray(course?.superficheSnippets) ? course.superficheSnippets : [];
  for (const snippet of snippets) {
    const cleanSnippet = String(snippet || '')
      .replace(/^\s*(?:(?:partie\s+)?(?:VIII|VII|VI|IV|III|II|IX|X|V|I)\s*[.):\-–—]\s*|le[çc]on\s*\d+\s*[.):\-–—]?\s*)/i, '');
    const normSnippet = normalizeForMatch(cleanSnippet || snippet);
    if (normSnippet.length >= 10 && normText.includes(normSnippet)) {
      return { isTraceEcrite: true, reason: 'Correspond à la superfiche' };
    }
    const words = normSnippet.split(' ').filter((w) => w.length >= 4);
    if (words.length >= 3) {
      const hits = words.filter((w) => normText.includes(w)).length;
      if (hits >= Math.min(3, words.length)) {
        return { isTraceEcrite: true, reason: 'Correspond à la superfiche' };
      }
    }
  }

  const hasRomanTitle = /(?:^|\s)(?:viii|vii|vi|iv|iii|ii|i)\s*[.):\-–—]\s+[a-zà-ÿ]{2,}/i.test(rawText);
  const numberedPoints = (rawText.match(/(?:^|\s)[1-6]\s*[-.)]\s+\S/g) || []).length;
  if (hasRomanTitle && numberedPoints >= 2) {
    return { isTraceEcrite: true, reason: 'Structure de leçon détectée' };
  }

  const colors = Array.isArray(slide?.colors) ? slide.colors : [];
  if (colors.includes('green') && (numberedPoints >= 2 || hasRomanTitle || rawText.length >= 90)) {
    return { isTraceEcrite: true, reason: 'Texte vert (cahier de leçon)' };
  }

  return { isTraceEcrite: false, reason: '' };
};

export default function EleveCoursesList({ user }) {
  const [courses, setCourses] = useState([]);
  const [selectedId, setSelectedId] = useState('');
  const [slides, setSlides] = useState([]);
  const [activeSlideIdx, setActiveSlideIdx] = useState(0);
  const [resolvedPresentationId, setResolvedPresentationId] = useState('');
  const [loading, setLoading] = useState(true);
  const [slidesLoading, setSlidesLoading] = useState(false);
  const [error, setError] = useState('');
  const [slidesError, setSlidesError] = useState('');
  const [copyStatus, setCopyStatus] = useState('');
  const [viewerMode, setViewerMode] = useState('embed'); // 'embed' | 'image'
  const [activeSongIdx, setActiveSongIdx] = useState(0);
  const [songDrawerOpen, setSongDrawerOpen] = useState(true);

  const selectedCourse = useMemo(
    () => courses.find((course) => String(course._id) === String(selectedId)) || courses[0] || null,
    [courses, selectedId]
  );

  const courseSongs = useMemo(() => {
    const raw = Array.isArray(selectedCourse?.songs) ? selectedCourse.songs : [];
    return raw
      .filter((song) => String(song?.embedUrl || song?.url || '').trim())
      .map((song, idx) => {
        const sunoEmbed = song.embedUrl || getSunoEmbedUrl(song);
        const sunoSong = song.songUrl || getSunoSongUrl(song);
        const isSuno = Boolean(song.isSuno || isSunoEmbedMedia(song) || sunoEmbed);
        return {
          ...song,
          id: song.id || `course_song_${idx}`,
          name: song.name || (isSuno ? 'Chanson Suno de la leçon' : 'Chanson de la leçon'),
          isSuno,
          embedUrl: sunoEmbed,
          songUrl: sunoSong,
          audioUrl: isSuno ? '' : resolveBackendAssetUrl(resolveDriveAssetUrl(song.url))
        };
      });
  }, [selectedCourse?.songs]);

  const activeSong = courseSongs[activeSongIdx] || courseSongs[0] || null;
  const activeSlide = slides[activeSlideIdx] || null;

  const traceEcriteMetaByIdx = useMemo(
    () => slides.map((slide) => detectTraceEcriteSlide(slide, selectedCourse)),
    [slides, selectedCourse]
  );
  const traceEcriteIndices = useMemo(
    () => traceEcriteMetaByIdx.reduce((acc, meta, idx) => {
      if (meta.isTraceEcrite) acc.push(idx);
      return acc;
    }, []),
    [traceEcriteMetaByIdx]
  );
  const activeSlideTe = traceEcriteMetaByIdx[activeSlideIdx] || { isTraceEcrite: false, reason: '' };

  const presentationRef = resolvedPresentationId || selectedCourse?.presentationId || selectedCourse?.embedUrl || '';
  const directEmbedUrl = buildSlidesEmbedUrl(selectedCourse?.embedUrl || selectedCourse?.presentationId || '', '');
  const activeSlideEmbedUrl = buildSlidesEmbedUrl(presentationRef, activeSlide?.objectId);
  const readUrl = buildSlidesReadUrl(
    selectedCourse?.embedUrl || selectedCourse?.presentationId || '',
    activeSlide?.objectId
  );

  useEffect(() => {
    setActiveSongIdx(0);
    setViewerMode('embed');
  }, [selectedCourse?._id]);

  // Ouvre automatiquement le lecteur Suno quand l'élève arrive sur une slide Trace écrite
  useEffect(() => {
    if (activeSlideTe.isTraceEcrite && courseSongs.length > 0) {
      setSongDrawerOpen(true);
    }
  }, [activeSlideIdx, activeSlideTe.isTraceEcrite, courseSongs.length]);

  const jumpToNextTraceEcrite = () => {
    if (traceEcriteIndices.length === 0) return;
    const nextIdx = traceEcriteIndices.find((idx) => idx > activeSlideIdx);
    setActiveSlideIdx(nextIdx !== undefined ? nextIdx : traceEcriteIndices[0]);
  };

  const copySlideForAi = async () => {
    const presentationId = extractPresentationId(presentationRef);
    if (!presentationId) return;
    const params = new URLSearchParams({
      presentationId,
      title: String(selectedCourse?.title || 'Cours')
    });
    const publicUrl = `${window.location.origin}/api/ia/slide?${params.toString()}`;
    try {
      await navigator.clipboard.writeText(publicUrl);
      setCopyStatus('Lien copié : colle-le dans ChatGPT ou Gemini.');
    } catch (_) {
      window.prompt('Copie ce lien pour l’IA :', publicUrl);
      setCopyStatus('Lien prêt à copier.');
    }
    window.setTimeout(() => setCopyStatus(''), 3500);
  };

  useEffect(() => {
    const studentId = user?._id || user?.id || '';
    if (!studentId) return;
    let cancelled = false;
    const loadCourses = async (showLoader = false) => {
      if (showLoader) setLoading(true);
      setError('');
      try {
        const params = new URLSearchParams();
        if (user?.isVisitorPreview === true) {
          params.set('visitor', '1');
          params.set('level', String(user?.currentClass || ''));
        }
        const suffix = params.toString() ? `?${params.toString()}` : '';
        const res = await fetch(`/api/eleve/courses/list/${encodeURIComponent(studentId)}${suffix}`);
        const data = await res.json();
        if (!res.ok) throw new Error(data?.error || 'Chargement des cours impossible.');
        if (cancelled) return;
        const rows = (Array.isArray(data) ? [...data] : []).sort((a, b) => String(a?.title || '').localeCompare(String(b?.title || ''), 'fr', { numeric: true, sensitivity: 'base' }));
        setCourses(rows);
        setSelectedId((current) => rows.some((row) => String(row?._id) === String(current)) ? current : String(rows[0]?._id || ''));
      } catch (loadError) {
        if (!cancelled) setError(loadError.message || 'Chargement des cours impossible.');
      } finally {
        if (!cancelled && showLoader) setLoading(false);
      }
    };
    loadCourses(true);
    const refresh = () => loadCourses(false);
    const interval = window.setInterval(refresh, 15000);
    window.addEventListener('focus', refresh);
    return () => { cancelled = true; window.clearInterval(interval); window.removeEventListener('focus', refresh); };
  }, [user?._id, user?.id, user?.isVisitorPreview, user?.currentClass]);

  useEffect(() => {
    const presentationSource = selectedCourse?.presentationId || selectedCourse?.embedUrl || '';
    if (!extractPresentationId(presentationSource)) {
      setSlides([]);
      setSlidesError('');
      return;
    }
    let cancelled = false;
    const loadSlides = async () => {
      setSlidesLoading(true);
      setSlidesError('');
      setActiveSlideIdx(0);
      setResolvedPresentationId(String(presentationSource));
      try {
        const res = await fetch('/api/learning/slides/manifest', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            presentationUrl: presentationSource,
            slideSelection: ''
          })
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data?.error || 'Chargement des slides impossible.');
        if (!cancelled) {
          setResolvedPresentationId(String(data?.presentationId || presentationSource));
          setSlides(Array.isArray(data?.slides) ? data.slides : []);
        }
      } catch (loadError) {
        if (!cancelled) {
          setSlides([]);
          setSlidesError(loadError.message || '');
        }
      } finally {
        if (!cancelled) setSlidesLoading(false);
      }
    };
    loadSlides();
    return () => { cancelled = true; };
  }, [selectedCourse?._id, selectedCourse?.presentationId, selectedCourse?.embedUrl, selectedCourse?.publishedUntilSlide]);

  const renderSunoSongPanel = (isTraceEcriteContext = false) => {
    if (!activeSong) return null;
    return (
      <section className={`eleve-course-suno-card ${isTraceEcriteContext ? 'is-trace-ecrite' : ''}`} aria-label="Chanson de la trace écrite">
        <div className="eleve-course-suno-head">
          <div className="eleve-course-suno-title">
            {isTraceEcriteContext && <span className="eleve-course-te-pill">📝 Trace écrite</span>}
            <span>🎵 {activeSong.name}</span>
          </div>
          <div className="eleve-course-suno-actions">
            {activeSong.isSuno && activeSong.songUrl && (
              <a className="eleve-course-suno-ext" href={activeSong.songUrl} target="_blank" rel="noreferrer">
                ↗ Ouvrir sur Suno
              </a>
            )}
            <button
              type="button"
              className="eleve-course-suno-toggle"
              onClick={() => setSongDrawerOpen((open) => !open)}
            >
              {songDrawerOpen ? 'Masquer le lecteur' : '▶ Écouter la chanson'}
            </button>
          </div>
        </div>
        {courseSongs.length > 1 && songDrawerOpen && (
          <div className="eleve-course-suno-tabs">
            {courseSongs.map((song, idx) => (
              <button
                key={song.id}
                type="button"
                className={`eleve-course-suno-tab ${idx === activeSongIdx ? 'active' : ''}`}
                onClick={() => setActiveSongIdx(idx)}
              >
                🎵 {song.name || `Chanson ${idx + 1}`}
              </button>
            ))}
          </div>
        )}
        {songDrawerOpen && (
          <div className="eleve-course-suno-body">
            {activeSong.isSuno && activeSong.embedUrl ? (
              <iframe
                key={activeSong.embedUrl}
                title={activeSong.name || 'Chanson Suno'}
                src={activeSong.embedUrl}
                className="eleve-course-suno-iframe"
                allow="autoplay; encrypted-media; clipboard-write"
              />
            ) : (
              <audio
                key={activeSong.audioUrl}
                src={activeSong.audioUrl}
                controls
                className="eleve-course-suno-audio"
              />
            )}
          </div>
        )}
      </section>
    );
  };

  return (
    <section className="eleve-courses-page">
      <header className="eleve-courses-head">
        <div>
          <div className="eleve-courses-kicker">Cours de classe</div>
          <h2>Slides du cours</h2>
        </div>
        {selectedCourse && (
          <div className="eleve-courses-head-badges">
            {courseSongs.length > 0 && (
              <span className="eleve-courses-song-badge">
                🎵 {courseSongs.length} chanson{courseSongs.length > 1 ? 's' : ''} Suno
              </span>
            )}
            <div className="eleve-courses-limit">
              Présentation disponible en lecture
            </div>
          </div>
        )}
      </header>

      {error && <div className="eleve-courses-error">{error}</div>}

      {loading ? (
        <div className="eleve-courses-empty">Chargement des cours...</div>
      ) : courses.length === 0 ? (
        <div className="eleve-courses-empty">
          <strong>Aucun cours disponible pour l&apos;instant.</strong>
          <span>Le professeur publiera les slides au fur et à mesure.</span>
        </div>
      ) : (
        <div className="eleve-courses-layout">
          <aside className="eleve-courses-list">
            {courses.map((course) => {
              const hasSongs = Array.isArray(course.songs) && course.songs.length > 0;
              return (
                <button
                  key={course._id}
                  type="button"
                  className={`eleve-course-card ${String(course._id) === String(selectedCourse?._id) ? 'active' : ''}`}
                  onClick={() => setSelectedId(String(course._id))}
                >
                  <span>{course.title}</span>
                  <small>{course.description || 'Présentation du cours'}</small>
                  {hasSongs && <em className="eleve-course-card-song">🎵 Chanson disponible</em>}
                </button>
              );
            })}
          </aside>

          <main className="eleve-course-viewer">
            <div className="eleve-course-viewer-title">
              <div>
                <h3>{selectedCourse?.title || 'Cours'}</h3>
                {selectedCourse?.description && <p>{selectedCourse.description}</p>}
              </div>
              <div className="eleve-course-viewer-tools">
                {traceEcriteIndices.length > 0 && (
                  <button
                    type="button"
                    className="eleve-course-te-jump"
                    onClick={jumpToNextTraceEcrite}
                  >
                    📝 Trace écrite ({traceEcriteIndices.length})
                  </button>
                )}
                {slides.length > 0 && (
                  <button
                    type="button"
                    className="eleve-course-mode-btn"
                    onClick={() => setViewerMode((m) => (m === 'embed' ? 'image' : 'embed'))}
                    title="Changer le mode d'affichage de la diapositive"
                  >
                    {viewerMode === 'embed' ? '🖼️ Mode image' : '🎞️ Mode interactif'}
                  </button>
                )}
                <span className="eleve-course-count-pill">
                  {slides.length > 0 ? `${slides.length} slide${slides.length > 1 ? 's' : ''}` : 'Présentation directe'}
                </span>
              </div>
            </div>

            {slidesLoading && <div className="eleve-courses-empty">Chargement des slides...</div>}

            {!slidesLoading && slides.length === 0 && directEmbedUrl && (
              <>
                <div className="eleve-course-slide-frame eleve-course-direct-frame">
                  <iframe
                    key={directEmbedUrl}
                    title={`Cours ${selectedCourse?.title || ''}`}
                    src={directEmbedUrl}
                    allow="autoplay; fullscreen"
                    allowFullScreen
                  />
                </div>
                {Array.isArray(selectedCourse?.traceEcriteSlides) && selectedCourse.traceEcriteSlides.length > 0 && (
                  <div className="eleve-course-te-info">
                    📝 Slides trace écrite : <strong>{selectedCourse.traceEcriteSlides.join(', ')}</strong>
                  </div>
                )}
                {courseSongs.length > 0 && renderSunoSongPanel(true)}
                <div className="eleve-course-actions-row">
                  {readUrl && (
                    <a className="eleve-course-open-link" href={readUrl} target="_blank" rel="noreferrer">
                      Ouvrir la présentation en plein écran ↗
                    </a>
                  )}
                  <button type="button" className="eleve-course-ai-link" onClick={copySlideForAi}>
                    ✨ Copier la présentation pour l’IA fiche
                  </button>
                </div>
                {copyStatus && <div className="eleve-course-copy-status" role="status">{copyStatus}</div>}
              </>
            )}

            {!slidesLoading && slides.length === 0 && !directEmbedUrl && (
              <div className="eleve-courses-error">
                {slidesError || 'Aucune URL de présentation valide trouvée pour ce cours.'}
              </div>
            )}

            {!slidesLoading && activeSlide && (
              <>
                {activeSlideTe.isTraceEcrite && (
                  <div className="eleve-course-te-banner">
                    <span>📝 <strong>Slide Trace écrite</strong> — {activeSlideTe.reason}</span>
                    {courseSongs.length > 0 && !songDrawerOpen && (
                      <button
                        type="button"
                        className="eleve-course-suno-mini"
                        onClick={() => setSongDrawerOpen(true)}
                      >
                        🎵 Ouvrir le lecteur Suno
                      </button>
                    )}
                  </div>
                )}

                <div className="eleve-course-slide-stage">
                  <button
                    type="button"
                    className="eleve-course-arrow"
                    onClick={() => setActiveSlideIdx((idx) => Math.max(0, idx - 1))}
                    disabled={activeSlideIdx === 0}
                    aria-label="Slide précédente"
                  >
                    ‹
                  </button>
                  <div className="eleve-course-slide-frame">
                    {viewerMode === 'image' ? (
                      <img
                        key={`img_${activeSlide.objectId || activeSlideIdx}`}
                        src={activeSlide.thumbnailUrl || buildSlidesThumbnailUrl(resolvedPresentationId || selectedCourse?.presentationId, activeSlide.objectId, activeSlide.slideNumber)}
                        alt={`Slide ${activeSlide.slideNumber || activeSlideIdx + 1}`}
                      />
                    ) : (
                      <iframe
                        key={`iframe_${activeSlide.objectId || activeSlideIdx}`}
                        title={`Slide interactive ${activeSlide.slideNumber || activeSlideIdx + 1}`}
                        src={activeSlideEmbedUrl || directEmbedUrl}
                        allow="autoplay; fullscreen"
                        allowFullScreen
                      />
                    )}
                  </div>
                  <button
                    type="button"
                    className="eleve-course-arrow"
                    onClick={() => setActiveSlideIdx((idx) => Math.min(slides.length - 1, idx + 1))}
                    disabled={activeSlideIdx >= slides.length - 1}
                    aria-label="Slide suivante"
                  >
                    ›
                  </button>
                </div>

                <div className="eleve-course-slide-meta">
                  <span>
                    Slide {activeSlide.slideNumber || activeSlideIdx + 1} · {activeSlideIdx + 1}/{slides.length}
                  </span>
                  {activeSlideTe.isTraceEcrite && (
                    <span className="eleve-course-te-pill">📝 Trace écrite</span>
                  )}
                  {!activeSlideTe.isTraceEcrite && courseSongs.length > 0 && (
                    <button
                      type="button"
                      className="eleve-course-suno-mini"
                      onClick={() => setSongDrawerOpen((open) => !open)}
                    >
                      🎵 {songDrawerOpen ? 'Masquer la chanson' : 'Écouter la chanson Suno'}
                    </button>
                  )}
                </div>

                {courseSongs.length > 0 && (activeSlideTe.isTraceEcrite || songDrawerOpen) && renderSunoSongPanel(activeSlideTe.isTraceEcrite)}

                <div className="eleve-course-actions-row">
                  {readUrl && (
                    <a className="eleve-course-open-link" href={readUrl} target="_blank" rel="noreferrer">
                      Ouvrir cette slide en plein écran ↗
                    </a>
                  )}
                  <button type="button" className="eleve-course-ai-link" onClick={copySlideForAi}>
                    ✨ Copier toute la présentation pour l’IA fiche
                  </button>
                </div>
                {copyStatus && <div className="eleve-course-copy-status" role="status">{copyStatus}</div>}

                <div className="eleve-course-rail">
                  {slides.map((slide, idx) => {
                    const isTe = traceEcriteMetaByIdx[idx]?.isTraceEcrite === true;
                    return (
                      <button
                        key={String(slide.objectId || idx)}
                        type="button"
                        className={`eleve-course-chip ${idx === activeSlideIdx ? 'active' : ''} ${isTe ? 'is-te' : ''}`}
                        onClick={() => setActiveSlideIdx(idx)}
                      >
                        {isTe && <em className="eleve-course-chip-te">📝 TE</em>}
                        <img
                          src={buildSlidesThumbnailUrl(resolvedPresentationId || selectedCourse?.presentationId, slide.objectId, slide.slideNumber)}
                          alt={`Slide ${slide.slideNumber || idx + 1}`}
                        />
                        <span>{slide.slideNumber || idx + 1}</span>
                      </button>
                    );
                  })}
                </div>
              </>
            )}
          </main>
        </div>
      )}
    </section>
  );
}
