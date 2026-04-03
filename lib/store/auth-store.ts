import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { createClient } from '@/lib/supabase/client';
import type { User, Session } from '@supabase/supabase-js';

interface AuthState {
  user: User | null;
  session: Session | null;
  isLoading: boolean;
  error: string | null;
  
  // Actions
  setUser: (user: User | null) => void;
  setSession: (session: Session | null) => void;
  setLoading: (isLoading: boolean) => void;
  setError: (error: string | null) => void;
  
  // Auth operations
  signInWithEmail: (email: string) => Promise<void>;
  verifyOtp: (email: string, token: string) => Promise<void>;
  signOut: () => Promise<void>;
  checkAuth: () => Promise<void>;
  updateProfile: (updates: { username?: string; avatar_url?: string }) => Promise<void>;
}

export const useAuthStore = create<AuthState>()(
  persist(
    (set, get) => ({
      user: null,
      session: null,
      isLoading: false,
      error: null,

      setUser: (user) => set({ user }),
      setSession: (session) => set({ session }),
      setLoading: (isLoading) => set({ isLoading }),
      setError: (error) => set({ error }),

      signInWithEmail: async (email: string) => {
        const supabase = createClient();
        set({ isLoading: true, error: null });

        try {
          const { error } = await supabase.auth.signInWithOtp({
            email,
            options: {
              emailRedirectTo: `${window.location.origin}/auth/callback`,
            },
          });

          if (error) throw error;

          // Success - email sent
          set({ isLoading: false });
        } catch (error: any) {
          set({ 
            isLoading: false, 
            error: error.message || 'Failed to send login email' 
          });
          throw error;
        }
      },

      verifyOtp: async (email: string, token: string) => {
        const supabase = createClient();
        set({ isLoading: true, error: null });

        try {
          const { data, error } = await supabase.auth.verifyOtp({
            email,
            token,
            type: 'email',
          });

          if (error) throw error;

          set({ 
            session: data.session,
            user: data.user,
            isLoading: false 
          });
        } catch (error: any) {
          set({ 
            isLoading: false, 
            error: error.message || 'Invalid verification code' 
          });
          throw error;
        }
      },

      signOut: async () => {
        const supabase = createClient();
        set({ isLoading: true, error: null });

        try {
          const { error } = await supabase.auth.signOut();
          if (error) throw error;

          set({ 
            user: null, 
            session: null, 
            isLoading: false 
          });
        } catch (error: any) {
          set({ 
            isLoading: false, 
            error: error.message || 'Failed to sign out' 
          });
          throw error;
        }
      },

      checkAuth: async () => {
        const supabase = createClient();
        set({ isLoading: true });

        try {
          const { data: { session }, error } = await supabase.auth.getSession();
          
          if (error) throw error;

          if (session) {
            const { data: { user } } = await supabase.auth.getUser();
            set({ 
              session, 
              user, 
              isLoading: false 
            });
          } else {
            set({ 
              session: null, 
              user: null, 
              isLoading: false 
            });
          }
        } catch (error: any) {
          set({ 
            isLoading: false, 
            error: error.message || 'Failed to check authentication' 
          });
        }
      },

      updateProfile: async (updates: { username?: string; avatar_url?: string }) => {
        const supabase = createClient();
        const { user } = get();
        
        if (!user) {
          throw new Error('No user logged in');
        }

        set({ isLoading: true, error: null });

        try {
          const { error } = await supabase
            .from('profiles')
            .update(updates)
            .eq('id', user.id);

          if (error) throw error;

          // Update local user state
          set({ 
            user: { ...user, user_metadata: { ...user.user_metadata, ...updates } },
            isLoading: false 
          });
        } catch (error: any) {
          set({ 
            isLoading: false, 
            error: error.message || 'Failed to update profile' 
          });
          throw error;
        }
      },
    }),
    {
      name: 'auth-storage',
      partialize: (state) => ({ 
        user: state.user,
        session: state.session 
      }),
    }
  )
);

// Helper hook for auth status
export const useAuth = () => {
  const { user, session, isLoading, error } = useAuthStore();
  
  return {
    user,
    session,
    isLoading,
    error,
    isAuthenticated: !!user && !!session,
  };
};