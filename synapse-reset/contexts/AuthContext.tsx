import React, { createContext, useContext, useEffect, useState, useCallback } from "react";
import { Session, User } from "@supabase/supabase-js";
import { initSupabaseFromStorage, getSupabase, getSupabaseUrl } from "@/lib/supabase";
import { isAmplifyBackend } from "@/lib/cloud-backend";
import { loadAmplifyCloud } from "@/lib/amplify-cloud-loader";
import type { CloudSession, CloudUser } from "@/lib/cloud-session";
import { mapAuthNetworkError } from "@/lib/auth-network-error";
import { auditLogger } from "@/lib/audit-logger";
import { validateInput, AuthRequestSchema } from "@/lib/validation";
import { installAssistantCloudSync } from "@/lib/assistant-cloud-sync";
import { signInWithAppleNative } from "@/lib/apple-auth";

function hostForAuthError(): string {
  try {
    const url = getSupabaseUrl();
    return url ? new URL(url).host : "";
  } catch {
    return "";
  }
}

type AuthContextValue = {
  session: Session | CloudSession | null;
  user: User | CloudUser | null;
  loading: boolean;
  refreshSession: () => Promise<void>;
  signIn: (email: string, password: string) => Promise<{ error: Error | null }>;
  signUp: (email: string, password: string, metadata?: { first_name?: string; last_name?: string }) => Promise<{ error: Error | null }>;
  /** Native Sign in with Apple (iOS) → Supabase session for optional cloud backup. */
  signInWithApple: () => Promise<{ error: Error | null; canceled?: boolean }>;
  /** Permanently remove the signed-in account and its optional cloud data. */
  deleteAccount: () => Promise<{ error: Error | null }>;
  signOut: () => Promise<void>;
  resetPassword: (email: string) => Promise<{ error: Error | null }>;
};

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [session, setSession] = useState<Session | CloudSession | null>(null);
  const [user, setUser] = useState<User | CloudUser | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!user?.id) return;
    return installAssistantCloudSync(user.id);
  }, [user?.id]);

  useEffect(() => {
    let isMounted = true;

    const initAuth = async () => {
      try {
        if (isAmplifyBackend()) {
          const cloud = await loadAmplifyCloud();
          cloud?.configureAmplifyCloud();
          const current = cloud ? await cloud.amplifyGetSession() : null;
          if (isMounted) {
            setSession(current);
            setUser(current?.user ?? null);
          }
          return;
        }

        await initSupabaseFromStorage();
        const supabase = getSupabase();

        if (supabase) {
          const { data, error } = await supabase.auth.getSession();
          if (error) throw error;

          if (isMounted) {
            setSession(data.session);
            setUser(data.session?.user ?? null);
            if (data.session) {
              await auditLogger.log("AUTH", "user", "success", {
                userId: data.session.user.id,
                details: "Session restored",
              });
            }
          }

          const {
            data: { subscription },
          } = supabase.auth.onAuthStateChange(async (event, newSession) => {
            if (isMounted) {
              setSession(newSession);
              setUser(newSession?.user ?? null);

              if (event === "SIGNED_IN") {
                await auditLogger.log("AUTH", "user", "success", {
                  userId: newSession?.user.id,
                  details: "User signed in",
                });
              } else if (event === "SIGNED_OUT") {
                await auditLogger.log("AUTH", "user", "success", {
                  details: "User signed out",
                });
              }
            }
          });

          return () => {
            subscription?.unsubscribe();
          };
        }
      } catch (error) {
        console.error("Auth initialization failed");
        await auditLogger.log("AUTH", "user", "failure", {
          errorMessage: "Auth init failed",
        });
      } finally {
        if (isMounted) {
          setLoading(false);
        }
      }
    };

    const cleanup = initAuth();

    return () => {
      isMounted = false;
      cleanup?.then((unsub) => unsub?.());
    };
  }, []);

  const signIn = useCallback(
    async (email: string, password: string): Promise<{ error: Error | null }> => {
      try {
        const validated = validateInput(AuthRequestSchema, { email, password });
        if (isAmplifyBackend()) {
          const cloud = await loadAmplifyCloud();
          const result = cloud
            ? await cloud.amplifySignIn(validated.email, validated.password)
            : { error: new Error("Amplify is not configured in this build.") };
          if (result.error) {
            await auditLogger.log("AUTH", "user", "failure", { errorMessage: "Sign in failed" });
            return result;
          }
          const current = cloud ? await cloud.amplifyGetSession() : null;
          setSession(current);
          setUser(current?.user ?? null);
          await auditLogger.log("AUTH", "user", "success", {
            userId: current?.user.id,
            details: "Sign in successful",
          });
          return { error: null };
        }

        const supabase = getSupabase();

        if (!supabase) {
          throw new Error("Supabase not initialized");
        }

        const { error } = await supabase.auth.signInWithPassword({
          email: validated.email,
          password: validated.password,
        });

        if (error) {
          await auditLogger.log("AUTH", "user", "failure", {
            errorMessage: "Sign in failed",
          });
          return { error };
        }

        await auditLogger.log("AUTH", "user", "success", {
          userId: user?.id,
          details: "Sign in successful",
        });

        return { error: null };
      } catch (error) {
        const err = mapAuthNetworkError(error, hostForAuthError());
        await auditLogger.log("AUTH", "user", "failure", {
          errorMessage: err.message.substring(0, 100),
        });
        return { error: err };
      }
    },
    [user?.id]
  );

  const signUp = useCallback(
    async (
      email: string,
      password: string,
      metadata?: { first_name?: string; last_name?: string }
    ): Promise<{ error: Error | null }> => {
      try {
        const validated = validateInput(AuthRequestSchema, { email, password });
        if (isAmplifyBackend()) {
          const cloud = await loadAmplifyCloud();
          const result = cloud
            ? await cloud.amplifySignUp(validated.email, validated.password, metadata)
            : { error: new Error("Amplify is not configured in this build.") };
          if (result.error) {
            await auditLogger.log("AUTH", "user", "failure", { errorMessage: "Sign up failed" });
            return result;
          }
          await auditLogger.log("AUTH", "user", "success", { details: "User signed up" });
          return { error: null };
        }

        const supabase = getSupabase();

        if (!supabase) {
          throw new Error("Supabase not initialized");
        }

        const { error } = await supabase.auth.signUp({
          email: validated.email,
          password: validated.password,
          options: {
            data: metadata,
            emailRedirectTo: `${process.env.EXPO_PUBLIC_APP_URL || "https://synapse-health.vercel.app"}/`,
          },
        });

        if (error) {
          await auditLogger.log("AUTH", "user", "failure", {
            errorMessage: "Sign up failed",
          });
          return { error };
        }

        await auditLogger.log("AUTH", "user", "success", {
          details: "User signed up",
        });

        return { error: null };
      } catch (error) {
        const err = mapAuthNetworkError(error, hostForAuthError());
        await auditLogger.log("AUTH", "user", "failure", {
          errorMessage: err.message.substring(0, 100),
        });
        return { error: err };
      }
    },
    []
  );

  const signInWithApple = useCallback(async (): Promise<{ error: Error | null; canceled?: boolean }> => {
    try {
      const result = await signInWithAppleNative();
      if (result.canceled) return { error: null, canceled: true };
      if (result.error) {
        const err = mapAuthNetworkError(result.error, hostForAuthError());
        await auditLogger.log("AUTH", "user", "failure", {
          errorMessage: err.message.substring(0, 100),
        });
        return { error: err };
      }
      await auditLogger.log("AUTH", "user", "success", {
        details: "Apple sign-in successful",
      });
      return { error: null };
    } catch (error) {
      const err = mapAuthNetworkError(error, hostForAuthError());
      await auditLogger.log("AUTH", "user", "failure", {
        errorMessage: err.message.substring(0, 100),
      });
      return { error: err };
    }
  }, []);

  const signOut = useCallback(async (): Promise<void> => {
    try {
      if (isAmplifyBackend()) {
        const cloud = await loadAmplifyCloud();
        await cloud?.amplifySignOut();
        setSession(null);
        setUser(null);
        await auditLogger.log("AUTH", "user", "success", { details: "User signed out" });
        return;
      }
      const supabase = getSupabase();
      if (supabase) {
        const { error } = await supabase.auth.signOut();
        if (error) throw error;
        await auditLogger.log("AUTH", "user", "success", {
          details: "User signed out",
        });
      }
    } catch (error) {
      console.error("Sign out failed");
      await auditLogger.log("AUTH", "user", "failure", {
        errorMessage: "Sign out failed",
      });
    }
  }, []);

  const deleteAccount = useCallback(async (): Promise<{ error: Error | null }> => {
    try {
      if (!user) return { error: new Error("No account is signed in.") };
      if (isAmplifyBackend()) {
        const cloud = await loadAmplifyCloud();
        const result = cloud
          ? await cloud.amplifyDeleteAccount()
          : { error: new Error("Amplify is not configured in this build.") };
        if (result.error) return result;
        setSession(null);
        setUser(null);
        return { error: null };
      }
      const supabase = getSupabase();
      if (!supabase) return { error: new Error("No account is signed in.") };

      const { error } = await supabase.functions.invoke("delete-account");
      if (error) {
        await auditLogger.log("AUTH", "user", "failure", {
          errorMessage: "Account deletion failed",
        });
        return { error: new Error(error.message || "Account deletion failed") };
      }

      await auditLogger.log("AUTH", "user", "success", {
        details: "Account deleted",
      });
      return { error: null };
    } catch (error) {
      const err = error instanceof Error ? error : new Error(String(error));
      await auditLogger.log("AUTH", "user", "failure", {
        errorMessage: "Account deletion failed",
      });
      return { error: err };
    }
  }, [user]);

  const resetPassword = useCallback(
    async (email: string): Promise<{ error: Error | null }> => {
      try {
        if (isAmplifyBackend()) {
          const cloud = await loadAmplifyCloud();
          return cloud
            ? cloud.amplifyResetPassword(email)
            : { error: new Error("Amplify is not configured in this build.") };
        }

        const supabase = getSupabase();
        if (!supabase) {
          throw new Error("Supabase not initialized");
        }

        const { error } = await supabase.auth.resetPasswordForEmail(email, {
          redirectTo: `${process.env.EXPO_PUBLIC_APP_URL || "https://synapse-health.app"}/reset-password`,
        });

        if (error) {
          await auditLogger.log("AUTH", "user", "failure", {
            errorMessage: "Password reset failed",
          });
          return { error };
        }

        await auditLogger.log("AUTH", "user", "success", {
          details: "Password reset email sent",
        });

        return { error: null };
      } catch (error) {
        const err = mapAuthNetworkError(error, hostForAuthError());
        await auditLogger.log("AUTH", "user", "failure", {
          errorMessage: err.message.substring(0, 100),
        });
        return { error: err };
      }
    },
    []
  );

  const refreshSession = useCallback(async (): Promise<void> => {
    try {
      if (isAmplifyBackend()) {
        const cloud = await loadAmplifyCloud();
        const current = cloud ? await cloud.amplifyGetSession() : null;
        setSession(current);
        setUser(current?.user ?? null);
        return;
      }
      const supabase = getSupabase();
      if (supabase && session) {
        const { data, error } = await supabase.auth.refreshSession();
        if (error) throw error;
        setSession(data.session);
        setUser(data.session?.user ?? null);
      }
    } catch (error) {
      console.error("Session refresh failed");
      await auditLogger.log("AUTH", "user", "failure", {
        errorMessage: "Session refresh failed",
      });
    }
  }, [session]);

  const value: AuthContextValue = {
    session,
    user,
    loading,
    refreshSession,
    signIn,
    signUp,
    signInWithApple,
    deleteAccount,
    signOut,
    resetPassword,
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);

  if (!ctx) {
    throw new Error("useAuth must be used within AuthProvider");
  }

  return ctx;
}
