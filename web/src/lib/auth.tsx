"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";
import { api } from "./api";
import type { User } from "./types";

type AuthState = {
  user: User | null;
  loading: boolean;
  registrationOpen: boolean;
  login: (email: string, password: string) => Promise<void>;
  register: (name: string, email: string, password: string) => Promise<void>;
  logout: () => void;
};

const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const [registrationOpen, setRegistrationOpen] = useState(false);

  useEffect(() => {
    const t = localStorage.getItem("fs_token");
    const session = t
      ? api
          .me()
          .then(setUser)
          .catch(() => localStorage.removeItem("fs_token"))
      : Promise.resolve();
    const status = api
      .authStatus()
      .then((s) => setRegistrationOpen(s.registrationOpen))
      .catch(() => undefined);
    Promise.all([session, status]).finally(() => setLoading(false));
  }, []);

  const login = useCallback(async (email: string, password: string) => {
    const res = await api.login({ email, password });
    localStorage.setItem("fs_token", res.accessToken);
    setUser(res.user);
  }, []);

  const register = useCallback(
    async (name: string, email: string, password: string) => {
      const res = await api.register({ name, email, password });
      localStorage.setItem("fs_token", res.accessToken);
      setRegistrationOpen(false);
      setUser(res.user);
    },
    [],
  );

  const logout = useCallback(() => {
    localStorage.removeItem("fs_token");
    setUser(null);
  }, []);

  const value = useMemo(
    () => ({ user, loading, registrationOpen, login, register, logout }),
    [user, loading, registrationOpen, login, register, logout],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used within AuthProvider");
  return ctx;
}
