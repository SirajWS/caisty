import {
    createContext,
    useContext,
    useState,
  } from "react";
import type { ReactNode } from "react";
import { readStoredAuth, TOKEN_KEY, USER_KEY } from "./storedAuth";
  
  export type AuthUser = {
    id: string;
    email: string;
    name: string;
    role: "superadmin" | "admin" | "support";
  };
  
  type AuthContextValue = {
    user: AuthUser | null;
    token: string | null;
    setAuth: (token: string, user: AuthUser) => void;
    clearAuth: () => void;
  };
  
  const AuthContext = createContext<AuthContextValue | undefined>(undefined);
  
  export function AuthProvider({ children }: { children: ReactNode }) {
    // BUG-06 — restored before the first render (no redirect to /login on F5).
    const [initial] = useState(() => readStoredAuth());
    const [user, setUser] = useState<AuthUser | null>(initial.user);
    const [token, setToken] = useState<string | null>(initial.token);
  
    const setAuth = (newToken: string, newUser: AuthUser) => {
      setToken(newToken);
      setUser(newUser);
      if (typeof window !== "undefined") {
        window.localStorage.setItem(TOKEN_KEY, newToken);
        window.localStorage.setItem(USER_KEY, JSON.stringify(newUser));
      }
    };
  
    const clearAuth = () => {
      setToken(null);
      setUser(null);
      if (typeof window !== "undefined") {
        window.localStorage.removeItem(TOKEN_KEY);
        window.localStorage.removeItem(USER_KEY);
      }
    };
  
    return (
      <AuthContext.Provider value={{ user, token, setAuth, clearAuth }}>
        {children}
      </AuthContext.Provider>
    );
  }
  
  export function useAuth(): AuthContextValue {
    const ctx = useContext(AuthContext);
    if (!ctx) {
      throw new Error("useAuth must be used within an AuthProvider");
    }
    return ctx;
  }
  