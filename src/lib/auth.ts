import { apiUrl } from './api';
import { storage } from './storage';

export const APP_URL = (
    (import.meta.env.VITE_APP_URL as string | undefined) || 'https://laterleaf.com'
).replace(/\/+$/, '');

export const AUTH_STORAGE_KEY = 'laterleaf_auth';

export interface StoredExtensionAuth {
    token: string;
    userId: string;
    authId: string;
    connectedAt: string;
}

export async function getStoredAuth(): Promise<StoredExtensionAuth | null> {
    const data = await storage.get(AUTH_STORAGE_KEY);
    const value = data?.[AUTH_STORAGE_KEY] as StoredExtensionAuth | undefined;
    if (!value?.token) return null;
    return value;
}

export async function saveStoredAuth(auth: StoredExtensionAuth): Promise<void> {
    await storage.set({ [AUTH_STORAGE_KEY]: auth });
}

export async function clearStoredAuth(): Promise<void> {
    await storage.remove(AUTH_STORAGE_KEY);
}

export function startExtensionSignIn(): void {
    chrome.tabs.create({ url: `${APP_URL}/extension-auth` });
}

export async function exchangeExtensionCode(code: string): Promise<StoredExtensionAuth> {
    const response = await fetch(apiUrl('/auth/extension/exchange'), {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
        },
        body: JSON.stringify({ code }),
    });

    if (!response.ok) {
        const errorText = await response.text().catch(() => '');
        throw new Error(errorText || `Extension code exchange failed (${response.status})`);
    }

    const payload = (await response.json()) as {
        token: string;
        user: {
            id: string;
            authId: string;
        };
    };

    const auth: StoredExtensionAuth = {
        token: payload.token,
        userId: payload.user.id,
        authId: payload.user.authId,
        connectedAt: new Date().toISOString(),
    };

    await saveStoredAuth(auth);
    return auth;
}

export async function signOutExtension(): Promise<void> {
    const current = await getStoredAuth();
    await clearStoredAuth();

    if (current?.token) {
        await fetch(apiUrl('/auth/extension/revoke'), {
            method: 'POST',
            headers: {
                Authorization: `Bearer ${current.token}`,
                'Content-Type': 'application/json',
            },
            body: JSON.stringify({}),
        }).catch(() => undefined);
    }
}
