import { useState, useEffect, useId } from 'react';
import { saveArticle, getUserPreferences, UnauthorizedApiError } from '../lib/api';
import {
  APP_URL,
  AUTH_STORAGE_KEY,
  clearStoredAuth,
  getStoredAuth,
  signOutExtension,
  startExtensionSignIn,
  type StoredExtensionAuth,
} from '../lib/auth';
import { extractContent } from '../content/extractor';
import './Popup.scss';

function BrandLogo({ size = 24 }: { size?: number }) {
  const gradientId = useId();
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 64 64"
      width={size}
      height={size}
      fill="none"
      className="brand-logo"
      role="img"
      aria-label="LaterLeaf logo"
    >
      <defs>
        <linearGradient id={gradientId} x1="15" y1="56" x2="50" y2="8" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="var(--primary-hover, #15803d)" />
          <stop offset="55%" stopColor="var(--primary-color, #22c55e)" />
          <stop offset="100%" stopColor="var(--primary-color, #4ade80)" />
        </linearGradient>
      </defs>
      <path
        d="M 15 55 L 15 31 C 15 15, 29 7, 48 7 C 49.5 17, 49 25, 49 33 L 49 55 C 49 56.8, 46.9 57.8, 45.5 56.6 L 32 45.5 L 18.5 56.6 C 17.1 57.8, 15 56.8, 15 55 Z"
        fill={`url(#${gradientId})`}
      />
      <path
        d="M 48 7 C 37 15, 30 26, 28 38 L 32 41 L 49 55 L 49 33 C 49 25, 49.5 17, 48 7 Z"
        fill="#ffffff"
        fillOpacity="0.16"
      />
      <path d="M 24 38 C 27 27, 33 19, 41 14" stroke="#052e16" strokeWidth="3.6" strokeLinecap="round" />
      <path d="M 29 26 L 25.5 20.5" stroke="#052e16" strokeWidth="2.8" strokeLinecap="round" />
    </svg>
  );
}

interface ArticleData {
  title: string;
  excerpt?: string;
  url: string;
  content?: string;
  [key: string]: string | undefined;
}

function Popup() {
  const [authLoaded, setAuthLoaded] = useState(false);
  const [auth, setAuth] = useState<StoredExtensionAuth | null>(null);
  const [status, setStatus] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const [errorMessage, setErrorMessage] = useState('');
  const [articleData, setArticleData] = useState<ArticleData | null>(null);

  useEffect(() => {
    let active = true;

    void getStoredAuth().then((stored) => {
      if (active) {
        setAuth(stored);
        setAuthLoaded(true);
      }
    });

    const handleStorageChange = (
      changes: { [key: string]: chrome.storage.StorageChange },
      areaName: string,
    ) => {
      if (areaName !== 'local' || !(AUTH_STORAGE_KEY in changes)) return;
      const next = (changes[AUTH_STORAGE_KEY].newValue as StoredExtensionAuth | undefined) ?? null;
      setAuth(next?.token ? next : null);
    };

    chrome.storage.onChanged.addListener(handleStorageChange);
    return () => {
      active = false;
      chrome.storage.onChanged.removeListener(handleStorageChange);
    };
  }, []);

  useEffect(() => {
    async function applyPreferences() {
      if (!auth?.token) return;
      try {
        const user = await getUserPreferences(auth.token);
        if (user) {
          const appearance = user.preferredAppearance || 'light';
          const theme = user.preferredTheme || 'default';
          document.documentElement.setAttribute('data-appearance', appearance);
          document.documentElement.setAttribute('data-theme', theme);
        }
      } catch (err) {
        if (err instanceof UnauthorizedApiError) {
          await clearStoredAuth();
          setAuth(null);
          return;
        }
        console.error('Failed to load user preferences', err);
      }
    }
    void applyPreferences();
  }, [auth?.token]);

  useEffect(() => {
    chrome.tabs.query({ active: true, currentWindow: true }, async (tabs) => {
      const activeTab = tabs[0];

      if (!activeTab?.id) return;

      if (
        activeTab.url?.startsWith('chrome://') ||
        activeTab.url?.startsWith('edge://') ||
        activeTab.url?.startsWith('about:') ||
        activeTab.url?.startsWith('chrome-extension://') ||
        activeTab.url?.startsWith('moz-extension://') ||
        activeTab.url?.startsWith('safari-web-extension://') ||
        activeTab.url?.includes('chrome.google.com/webstore') ||
        activeTab.url?.includes('chromewebstore.google.com')
      ) {
        setStatus('error');
        setErrorMessage('Cannot save this type of page.');
        return;
      }

      try {
        const results = await chrome.scripting.executeScript({
          target: { tabId: activeTab.id },
          func: () => ({
            html: document.documentElement.outerHTML,
            url: window.location.href,
          }),
        });

        const captured = results?.[0]?.result;
        if (!captured?.html) {
          throw new Error('Could not read page content.');
        }

        const parsedDoc = new DOMParser().parseFromString(captured.html, 'text/html');
        const base = parsedDoc.createElement('base');
        base.href = captured.url;
        parsedDoc.head?.prepend(base);

        const extracted = extractContent(parsedDoc, captured.url);
        setArticleData(extracted as unknown as ArticleData);
      } catch (err) {
        console.error('[Popup] Extraction failed:', err);
        setStatus('error');
        setErrorMessage((err as Error)?.message || 'Could not extract content from this page.');
      }
    });
  }, []);

  const handleSave = async () => {
    if (!articleData || !auth?.token) {
      return;
    }

    try {
      setStatus('saving');
      await saveArticle(articleData, auth.token);
      setStatus('saved');
    } catch (error) {
      if (error instanceof UnauthorizedApiError) {
        await clearStoredAuth();
        setAuth(null);
        setStatus('idle');
        return;
      }
      console.error('[Popup] Save failed:', error);
      setStatus('error');
      setErrorMessage((error as Error).message);
    }
  };

  const handleSignOut = async () => {
    await signOutExtension();
    setAuth(null);
    setStatus('idle');
  };

  if (!authLoaded) {
    return <div className="popup-container">Loading...</div>;
  }

  if (!auth?.token) {
    return (
      <div className="popup-container">
        <div className="popup-brand">
          <BrandLogo />
          <h2>LaterLeaf</h2>
        </div>
        <div className="auth-prompt">
          <p>Sign in with your LaterLeaf account to save articles to your library.</p>
          <button
            type="button"
            className="save-button"
            onClick={() => startExtensionSignIn()}
          >
            Sign in to LaterLeaf
          </button>
          <span className="auth-hint">Opens LaterLeaf in a new tab to connect securely.</span>
        </div>
      </div>
    );
  }

  return (
    <div className="popup-container">
      <header>
        <div className="popup-brand">
          <BrandLogo />
          <h2>LaterLeaf</h2>
        </div>
        <button
          type="button"
          className="sign-out-button"
          onClick={() => void handleSignOut()}
        >
          Sign out
        </button>
      </header>

      <main>
        {status === 'idle' && (
          <>
            {articleData ? (
              <div className="article-preview">
                <h3>{articleData.title}</h3>
                <p>{articleData.excerpt}</p>
                <button type="button" onClick={() => void handleSave()} className="save-button">
                  Save to LaterLeaf
                </button>
              </div>
            ) : (
              <p>Extracting content...</p>
            )}
          </>
        )}

        {status === 'saving' && <p>Saving...</p>}

        {status === 'saved' && (
          <div className="success-message">
            <div className="success-badge">
              <BrandLogo size={34} />
            </div>
            <h3>Saved to LaterLeaf</h3>
            <p>Article has been added to your library.</p>
            <a
              href={APP_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="open-library-link"
            >
              Open Library →
            </a>
          </div>
        )}

        {status === 'error' && (
          <div className="error-message">
            <h3>Error</h3>
            <p>{errorMessage}</p>
            <button type="button" onClick={() => setStatus('idle')}>Try Again</button>
          </div>
        )}
      </main>
    </div>
  );
}

export default Popup;
