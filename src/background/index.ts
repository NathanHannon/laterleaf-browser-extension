import { APP_URL, exchangeExtensionCode } from '../lib/auth';

console.log('Background service worker started');

const RESTRICTED_PREFIXES = [
    'chrome://',
    'edge://',
    'about:',
    'chrome-extension://',
    'moz-extension://',
    'safari-web-extension://',
    'view-source:',
    'file://',
];

const RESTRICTED_DOMAINS = [
    'chrome.google.com/webstore',
    'chromewebstore.google.com',
];

const processedAuthCodes = new Set<string>();

function isRestrictedUrl(url: string | undefined): boolean {
    if (!url) return true;

    if (RESTRICTED_PREFIXES.some((prefix) => url.startsWith(prefix))) {
        return true;
    }

    if (RESTRICTED_DOMAINS.some((domain) => url.includes(domain))) {
        return true;
    }

    return false;
}

function updateIconState(tabId: number, url: string | undefined) {
    if (isRestrictedUrl(url)) {
        chrome.action.disable(tabId);
    } else {
        chrome.action.enable(tabId);
    }
}

function extractExtensionAuthCode(tabUrl: string | undefined): string | null {
    if (!tabUrl) return null;
    try {
        const parsed = new URL(tabUrl);
        const expected = new URL(APP_URL);
        const sameHost =
            parsed.origin === expected.origin ||
            parsed.hostname === expected.hostname ||
            parsed.hostname === `www.${expected.hostname}` ||
            `www.${parsed.hostname}` === expected.hostname;

        if (!sameHost || !parsed.pathname.replace(/\/+$/, '').endsWith('/extension-auth/complete')) {
            return null;
        }

        const hash = parsed.hash.startsWith('#') ? parsed.hash.slice(1) : parsed.hash;
        const hashParams = new URLSearchParams(hash);
        const code = hashParams.get('code')?.trim();
        return code || null;
    } catch {
        return null;
    }
}

async function handleExtensionAuthCallback(tabId: number, url: string | undefined): Promise<void> {
    const code = extractExtensionAuthCode(url);
    if (!code || processedAuthCodes.has(code)) return;

    processedAuthCodes.add(code);
    try {
        await exchangeExtensionCode(code);
        console.log('✅ Extension authentication completed via web handoff.');
        // Close the temporary auth tab after brief delay so user sees confirmation
        setTimeout(() => {
            chrome.tabs.remove(tabId).catch(() => undefined);
        }, 600);
    } catch (err) {
        processedAuthCodes.delete(code);
        console.error('❌ Failed to complete extension auth handoff:', err);
    }
}

// Listen for tab updates (URL changes & extension auth callback)
chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
    const url = changeInfo.url ?? tab.url;
    if (changeInfo.status === 'complete' || changeInfo.url) {
        updateIconState(tabId, url);
        void handleExtensionAuthCallback(tabId, url);
    }
});

// Listen for tab activation (switching tabs)
chrome.tabs.onActivated.addListener(async (activeInfo) => {
    const tab = await chrome.tabs.get(activeInfo.tabId);
    updateIconState(activeInfo.tabId, tab.url);
});
