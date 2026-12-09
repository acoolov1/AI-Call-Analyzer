import axios, { AxiosError } from 'axios';
import { getSession, signOut } from 'next-auth/react';
import { getActiveAccountId, setActiveAccountId } from './active-account';
import { hardNavigate } from './navigation';

// In the browser, use same-origin so requests go to this app and get proxied to the backend via next.config rewrites.
// This ensures PATCH/GET etc. hit the backend even when the app is accessed from another machine.
const apiClient = axios.create({
  baseURL: typeof window !== 'undefined' ? '' : process.env.NEXT_PUBLIC_API_URL || 'http://localhost:3000',
  headers: {
    'Content-Type': 'application/json',
  },
});

/** Error codes the backend uses when a session or account access has been revoked. */
const SESSION_INVALID = 'SESSION_INVALID';
const ACCOUNT_ACCESS_DENIED = 'ACCOUNT_ACCESS_DENIED';

function hasAccountParam(url: string | undefined, params: unknown): boolean {
  if (params && typeof params === 'object' && 'accountId' in params) return true;
  return /[?&]accountId=/.test(url || '');
}

apiClient.interceptors.request.use(
  async (config) => {
    const session = await getSession();
    if (session?.accessToken) {
      config.headers.Authorization = `Bearer ${session.accessToken}`;
    }
    const activeAccountId = getActiveAccountId();
    if (activeAccountId && !hasAccountParam(config.url, config.params)) {
      config.params = { ...(config.params || {}), accountId: activeAccountId };
    }
    if (typeof FormData !== 'undefined' && config.data instanceof FormData) {
      delete config.headers['Content-Type'];
    }
    return config;
  },
  (error) => {
    return Promise.reject(error);
  }
);

apiClient.interceptors.response.use(
  (response) => response,
  async (error: AxiosError<{ error?: string; code?: string }>) => {
    if (typeof window !== 'undefined') {
      const code = error.response?.data?.code;
      if (error.response?.status === 401 && code === SESSION_INVALID) {
        setActiveAccountId(null);
        await signOut({ callbackUrl: '/login' });
      } else if (error.response?.status === 403 && code === ACCOUNT_ACCESS_DENIED) {
        // Lost access to this tab's account: fall back to the default account once, and sign
        // out if there's nowhere left to work.
        if (getActiveAccountId()) {
          setActiveAccountId(null);
          hardNavigate('/home');
        } else {
          await signOut({ callbackUrl: '/login' });
        }
      }
    }
    return Promise.reject(error);
  }
);

export default apiClient;
