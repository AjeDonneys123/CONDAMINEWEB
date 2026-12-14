// @signatures: SafetyNet
import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App.jsx';
import './index.css';
import { installDevCompletionHorn } from './devCompletionHorn';

installDevCompletionHorn();

if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch(() => {}));
}

// A page left open across a Vercel deployment can reference an old hashed
// lazy-loaded chunk. Retry once with the new index before showing the crash UI.
const chunkReloadKey = 'condaweb:chunk-reload-at';
window.addEventListener('vite:preloadError', (event) => {
  try {
    const previousReloadAt = Number(window.sessionStorage.getItem(chunkReloadKey) || 0);
    if (Date.now() - previousReloadAt > 15000) {
      window.sessionStorage.setItem(chunkReloadKey, String(Date.now()));
      event.preventDefault();
      window.location.reload();
    }
  } catch (_) {}
});

const topBadges = document.createElement('div');
Object.assign(topBadges.style, {
  position: 'fixed',
  top: '0',
  left: '50%',
  transform: 'translateX(-50%)',
  zIndex: '2147483647',
  display: 'flex',
  alignItems: 'flex-start',
  gap: '4px',
  maxWidth: '80vw',
  pointerEvents: 'none'
});

const dotBanner = document.createElement('div');
dotBanner.textContent = 'Dot is here';
dotBanner.lang = 'en';
Object.assign(dotBanner.style, {
  flexShrink: '0',
  padding: '3px 8px',
  borderRadius: '0 0 8px 8px',
  background: '#6d28d9',
  color: '#ffffff',
  font: '700 10px/1.2 system-ui, sans-serif',
  whiteSpace: 'nowrap'
});

const versionBadge = document.createElement('div');
const initialCommitName = import.meta.env.VITE_APP_COMMIT_NAME || import.meta.env.VITE_APP_COMMIT || 'local';
versionBadge.textContent = initialCommitName;
versionBadge.setAttribute('aria-label', `Dernier commit : ${initialCommitName}`);
versionBadge.setAttribute('title', `Dernier commit : ${initialCommitName}`);
Object.assign(versionBadge.style, {
  minWidth: '0',
  padding: '3px 10px',
  borderRadius: '0 0 8px 8px',
  background: '#020617',
  color: '#facc15',
  font: '800 10px/1.2 monospace',
  letterSpacing: '.06em',
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  whiteSpace: 'nowrap',
  boxShadow: '0 2px 8px rgba(0, 0, 0, 0.4)'
});
topBadges.append(dotBanner, versionBadge);
document.body.appendChild(topBadges);

// Récupération dynamique du nom du dernier commit
fetch('/api/system/latest-commit')
  .then((res) => (res.ok ? res.json() : null))
  .then((data) => {
    if (data?.commitName) {
      versionBadge.textContent = data.commitName;
      versionBadge.setAttribute('aria-label', `Dernier commit : ${data.commitName}`);
      versionBadge.setAttribute('title', `Dernier commit : ${data.commitName}${data.commitSha ? ` (${data.commitSha})` : ''}`);
    }
  })
  .catch(() => {});

// 🛡️ AIRBAG DE SÉCURITÉ (Error Boundary)
class SafetyNet extends React.Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error) {
    return { hasError: true, error };
  }

  handleEmergencyRevert = async () => {
    try {
        await fetch('/api/system/revert', { method: 'POST' });
        setTimeout(() => window.location.reload(), 1000);
    } catch(e) { alert("Serveur injoignable. Vérifiez le terminal."); }
  }

  render() {
    if (this.state.hasError) {
      return (
        <div style={{
            position: 'fixed', inset: 0, background: '#450a0a', color: 'white', 
            display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', 
            fontFamily: 'monospace', padding: '20px', textAlign: 'center', zIndex: 999999
        }}>
            <h1 style={{fontSize: '3rem', margin: 0}}>💥 CRASH CRITIQUE</h1>
            <p style={{color: '#fca5a5', margin: '20px 0'}}>L'application a planté au démarrage.</p>
            <pre style={{background: 'rgba(0,0,0,0.5)', padding: '20px', borderRadius: '10px', maxWidth: '800px', overflow: 'auto'}}>
                {this.state.error?.toString()}
            </pre>
            <button 
                onClick={this.handleEmergencyRevert}
                style={{
                    marginTop: '40px', padding: '20px 40px', fontSize: '1.5rem', fontWeight: '900',
                    background: '#ef4444', color: 'white', border: '4px solid white', borderRadius: '20px',
                    cursor: 'pointer', textTransform: 'uppercase'
                }}
            >
                🚑 REVERT D'URGENCE (SAUVER LE PROJET)
            </button>
        </div>
      );
    }
    return this.props.children;
  }
}

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <SafetyNet>
      <App />
    </SafetyNet>
  </React.StrictMode>
);
