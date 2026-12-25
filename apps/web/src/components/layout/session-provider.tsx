"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import {
  canManageForecasts,
  canManageOrders as checkCanManageOrders,
  formatBusinessDate,
} from "@/lib/format";
import type { SessionResponse, SessionUser } from "@/types/api";

interface SessionContextValue {
  user: SessionUser | null;
  businessDate: string | null;
  businessDateMax: string | null;
  businessDateFormatted: string;
  loading: boolean;
  error: string | null;
  canAct: boolean;
  canManageOrders: boolean;
  isAdmin: boolean;
  refreshSession: () => Promise<void>;
  signOut: () => Promise<void>;
}

const SessionContext = React.createContext<SessionContextValue | null>(null);

export function SessionProvider({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const [user, setUser] = React.useState<SessionUser | null>(null);
  const [businessDate, setBusinessDate] = React.useState<string | null>(null);
  const [businessDateMax, setBusinessDateMax] = React.useState<string | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);

  const fetchSessionData = React.useCallback(async (): Promise<{
    expired: boolean;
    data?: SessionResponse;
    errorMessage?: string;
  }> => {
    try {
      const res = await fetch("/api/session", {
        credentials: "same-origin",
        cache: "no-store",
      });

      if (res.status === 401) {
        return { expired: true };
      }

      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as {
          message?: string;
        } | null;
        return {
          expired: false,
          errorMessage:
            body?.message ??
            "Could not load your session. Check that the API server is running.",
        };
      }

      const data = (await res.json()) as SessionResponse;
      return { expired: false, data };
    } catch {
      return {
        expired: false,
        errorMessage:
          "Could not reach the server. Check that the API server is running and refresh.",
      };
    }
  }, []);

  React.useEffect(() => {
    let active = true;
    void fetchSessionData().then((result) => {
      if (!active) return;
      if (result.expired) {
        router.replace("/login?reason=expired");
        return;
      }
      if (result.errorMessage) {
        setError(result.errorMessage);
      } else if (result.data) {
        setError(null);
        setUser(result.data.user);
        setBusinessDate(result.data.businessDate);
        setBusinessDateMax(result.data.businessDateMax ?? null);
      }
      setLoading(false);
    });
    return () => {
      active = false;
    };
  }, [fetchSessionData, router]);

  React.useEffect(() => {
    const onExpired = () => {
      router.replace("/login?reason=expired");
    };
    window.addEventListener("fi:session-expired", onExpired);
    return () => {
      window.removeEventListener("fi:session-expired", onExpired);
    };
  }, [router]);

  const refreshSession = React.useCallback(async () => {
    setLoading(true);
    setError(null);
    const result = await fetchSessionData();
    if (result.expired) {
      router.replace("/login?reason=expired");
      return;
    }
    if (result.errorMessage) {
      setError(result.errorMessage);
    } else if (result.data) {
      setUser(result.data.user);
      setBusinessDate(result.data.businessDate);
      setBusinessDateMax(result.data.businessDateMax ?? null);
    }
    setLoading(false);
  }, [fetchSessionData, router]);

  const signOut = React.useCallback(async () => {
    try {
      await fetch("/api/session", {
        method: "DELETE",
        credentials: "same-origin",
      });
    } finally {
      setUser(null);
      router.replace("/login");
      router.refresh();
    }
  }, [router]);

  const businessDateFormatted = businessDate
    ? formatBusinessDate(businessDate)
    : "Loading...";

  const value: SessionContextValue = {
    user,
    businessDate,
    businessDateMax,
    businessDateFormatted,
    loading,
    error,
    canAct: canManageForecasts(user?.role),
    canManageOrders: checkCanManageOrders(user?.role),
    isAdmin: user?.role === "admin",
    refreshSession,
    signOut,
  };

  return (
    <SessionContext.Provider value={value}>{children}</SessionContext.Provider>
  );
}

export function useSession(): SessionContextValue {
  const ctx = React.useContext(SessionContext);
  if (!ctx) {
    throw new Error("useSession must be used within a SessionProvider");
  }
  return ctx;
}
