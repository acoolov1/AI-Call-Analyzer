import axios, { AxiosError } from 'axios';
import { getSession } from 'next-auth/react';
import { hardNavigate } from './navigation';

// In the browser, use same-origin so requests go to this app and get proxied to the backend via next.config rewrites.
// This ensures PATCH/GET etc. hit the backend even when the app is accessed from another machine.
const apiClient = axios.create({
  baseURL: typeof window !== 'undefined' ? '' : process.env.NEXT_PUBLIC_API_URL || 'http://localhost:3000',
  headers: {
    'Content-Type': 'application/json',
  },
});

// Request interceptor to add auth token and handle FormData content type
apiClient.interceptors.request.use(
  async (config) => {
    const session = await getSession();
    if (session?.accessToken) {
      config.headers.Authorization = `Bearer ${session.accessToken}`;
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

// Response interceptor for error handling
apiClient.interceptors.response.use(
  (response) => response,
  async (error: AxiosError<{ error?: string; message?: string }>) => {
    if (error.response?.status === 401) {
      // Handle unauthorized - redirect to login
      if (typeof window !== 'undefined') {
        hardNavigate('/login');
      }
    }
    if (error.response?.status === 403) {
      const data = error.response?.data;
      const message = data?.error || data?.message || '';
      if (
        typeof window !== 'undefined' &&
        (message === 'App access required' || message === 'Account is inactive')
      ) {
        hardNavigate('/login');
      }
    }
    return Promise.reject(error);
  }
);

export default apiClient;

