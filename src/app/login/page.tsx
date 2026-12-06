"use client";

import React, { useState } from "react";
import { useRouter } from "next/navigation";
import { Boxes, Lock, User, Shield, AlertCircle } from "lucide-react";

export default function LoginPage() {
  const router = useRouter();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setIsLoading(true);

    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username, password }),
      });

      const data = await res.json();

      if (!res.ok) {
        throw new Error(data.error || "Authentication failed");
      }

      router.push("/");
      router.refresh();
    } catch (err: any) {
      setError(err.message || "An error occurred during login");
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="flex min-h-screen flex-col bg-white">
      {/* Top bar */}
      <header className="flex h-12 items-center gap-2.5 bg-[#1f222e] px-4 text-white">
        <span className="flex h-7 w-7 items-center justify-center rounded-md bg-brand-500">
          <Boxes className="h-4 w-4" />
        </span>
        <span className="text-[14px] font-black tracking-tight">Logistics WorkHub</span>
      </header>

      <main className="flex flex-1 items-start justify-center px-4 pt-12 sm:pt-16">
        <div className="w-full max-w-[384px]">
          <h1 className="text-[24px] font-semibold text-[#3d3d4a]">Log in to your account</h1>
          <p className="mt-1 text-[13px] text-[#737373]">Appointment &amp; dispatch desk for the logistics team.</p>

          {error && (
            <div className="mt-5 flex items-start gap-2.5 rounded-md border border-brand-200 bg-brand-50 p-3 text-xs text-brand-800 animate-shake">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-brand-500" />
              <span>{error}</span>
            </div>
          )}

          <form onSubmit={handleSubmit} className="mt-6 space-y-4">
            <div>
              <label className="mb-1.5 block text-[14px] font-medium text-[#2b2b2b]">Username</label>
              <div className="relative">
                <User className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#a3a3a3]" />
                <input
                  type="text"
                  required
                  autoComplete="username"
                  placeholder="Enter your username"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  className="ui-input h-11 rounded-lg pl-9 text-[15px]"
                />
              </div>
            </div>

            <div>
              <label className="mb-1.5 block text-[14px] font-medium text-[#2b2b2b]">Password</label>
              <div className="relative">
                <Lock className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#a3a3a3]" />
                <input
                  type="password"
                  required
                  autoComplete="current-password"
                  placeholder="••••••••"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="ui-input h-11 rounded-lg pl-9 text-[15px]"
                />
              </div>
            </div>

            <button type="submit" disabled={isLoading} className="ui-btn-primary h-11 w-full rounded-lg text-[15px] font-medium">
              {isLoading ? (
                <>
                  <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-white/30 border-t-white" />
                  <span>Signing in…</span>
                </>
              ) : (
                <span>Continue</span>
              )}
            </button>
          </form>

          <div className="mt-6 flex items-start gap-2.5 rounded-lg border border-surface-line bg-[#fafafa] p-3">
            <Shield className="mt-0.5 h-4 w-4 shrink-0 text-ink-500" />
            <p className="text-[12px] leading-relaxed text-[#545454]">
              Access needs the <span className="font-semibold text-[#2b2b2b]">Logistics app desks</span> permission on at least one platform. It is
              granted in the consignment app (Admin → Users).
            </p>
          </div>
        </div>
      </main>

      <footer className="border-t border-surface-line py-4 text-center text-[13px] text-[#545454]">
        Need access? Ask your administrator in the consignment app.
      </footer>
    </div>
  );
}
