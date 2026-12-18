import { createContext, useContext, useEffect, useState, ReactNode } from 'react';
import { auth, Me, RequestFailed, roleLabel } from '../api/client';

interface SessionValue {
  me: Me | null;
  loading: boolean;
  signIn: (username: string, password: string, expectedRole?: Me['user']['role']) => Promise<void>;
  activate: (username: string, password: string, expectedRole?: Me['user']['role']) => Promise<void>;
  signOut: () => Promise<void>;
  refresh: () => Promise<void>;
  can: (permission: string) => boolean;
}

const Ctx = createContext<SessionValue | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  const [me, setMe] = useState<Me | null>(null);
  const [loading, setLoading] = useState(true);

  const refresh = async () => {
    try { setMe(await auth.me()); } catch { setMe(null); } finally { setLoading(false); }
  };
  useEffect(() => { void refresh(); }, []);

  const value: SessionValue = {
    me, loading,
    signIn: async (u, p, expectedRole) => {
      const reply = await auth.login(u, p);
      if (expectedRole && reply.user.role !== expectedRole) {
        await auth.logout();
        throw new RequestFailed(403, 'ROLE_MISMATCH', `This account is not authorized for ${roleLabel(expectedRole).toLowerCase()} sign-in.`);
      }
      await refresh();
    },
    activate: async (u, p, expectedRole) => {
      await auth.activate(u, p);
      const reply = await auth.login(u, p);
      if (expectedRole && reply.user.role !== expectedRole) {
        await auth.logout();
        throw new RequestFailed(403, 'ROLE_MISMATCH', `This account is not authorized for ${roleLabel(expectedRole).toLowerCase()} sign-in.`);
      }
      await refresh();
    },
    signOut: async () => { try { await auth.logout(); } catch { /* already signed out */ } setMe(null); },
    refresh,
    can: (permission) => !!me?.permissions.includes(permission),
  };
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useSession(): SessionValue {
  const v = useContext(Ctx);
  if (!v) throw new Error('useSession must be used inside SessionProvider');
  return v;
}

/** Turns a failure into a message a person can act on. */
export function messageOf(e: unknown): string {
  if (e instanceof RequestFailed) return e.message;
  if (e instanceof Error) return e.message;
  return 'Something went wrong. Please try again.';
}
