import type { Session } from '@supabase/supabase-js';
import { useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';

export function useReviewSession() {
  const [session, setSession] = useState<Session | null | undefined>(undefined);
  useEffect(() => {
    if (!supabase) {
      setSession(null);
      return;
    }
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, current) => {
      setSession(current?.user.is_anonymous ? null : current);
    });
    return () => subscription.unsubscribe();
  }, []);
  return session;
}

type Permission = 'allowed' | 'purchase-required' | 'login-required' | 'error';

export function useReviewPermission(session?: Session) {
  const accessToken = session?.access_token;
  const userId = session?.user.id;
  const [result, setResult] = useState<{ userId: string; permission: Permission }>();
  useEffect(() => {
    if (!accessToken || !userId) {
      setResult(undefined);
      return;
    }
    const controller = new AbortController();
    async function check(token: string, id: string) {
      let permission: Permission = 'error';
      try {
        const response = await fetch('/api/reviews', {
          headers: { Authorization: `Bearer ${token}` },
          cache: 'no-store', signal: controller.signal,
        });
        if (response.ok) permission = 'allowed';
        else if (response.status === 403) permission = 'purchase-required';
        else if (response.status === 401) permission = 'login-required';
      } catch {
        // A failed check leaves posting unavailable.
      }
      if (!controller.signal.aborted) setResult({ userId: id, permission });
    }
    void check(accessToken, userId);
    return () => controller.abort();
  }, [accessToken, userId]);
  return result && result.userId === userId ? result.permission : undefined;
}
