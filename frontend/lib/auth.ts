import { NextAuthOptions } from 'next-auth';
import CredentialsProvider from 'next-auth/providers/credentials';

// Self-hosted auth: NextAuth's Credentials provider delegates to our backend
// (POST /api/v1/public/auth/login), which validates the bcrypt password and returns a signed
// session JWT. That JWT is carried as session.accessToken and verified by the backend on every
// request. (Replaces the previous Supabase signInWithPassword + fake base64 token.)
const backendUrl = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:3000';

export const authOptions: NextAuthOptions = {
  providers: [
    CredentialsProvider({
      name: 'Credentials',
      credentials: {
        email: { label: 'Email', type: 'email' },
        password: { label: 'Password', type: 'password' },
      },
      async authorize(credentials) {
        if (!credentials?.email || !credentials?.password) {
          throw new Error('Email and password are required');
        }

        try {
          const res = await fetch(`${backendUrl}/api/v1/public/auth/login`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              email: credentials.email,
              password: credentials.password,
            }),
          });

          const json = await res.json().catch(() => null);
          if (!res.ok || !json?.success || !json?.data?.user || !json?.data?.token) {
            return null;
          }

          const { user, token } = json.data;
          return {
            id: user.id,
            email: user.email,
            name: user.name,
            accessToken: token,
          };
        } catch (error) {
          console.error('Authentication error:', error);
          return null;
        }
      },
    }),
  ],
  session: {
    strategy: 'jwt',
  },
  secret: process.env.NEXTAUTH_SECRET || 'fallback-secret-change-in-production',
  callbacks: {
    async jwt({ token, user }) {
      if (user) {
        token.id = user.id;
        token.email = user.email || undefined;
        token.accessToken = user.accessToken;
      }
      return token;
    },
    async session({ session, token }) {
      if (session.user && token.id) {
        session.user.id = token.id as string;
        // The backend-signed JWT; attached as Bearer on API requests (see lib/api-client.ts).
        session.accessToken = token.accessToken;
      }
      return session;
    },
  },
  pages: {
    signIn: '/login',
    signOut: '/login',
  },
  debug: process.env.NODE_ENV === 'development',
};
