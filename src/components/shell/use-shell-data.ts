"use client";

/**
 * For pages other than "/" (Documents, Approvals): the signed-in user and the sidebar counts.
 * "/" loads the same data itself (it already polls stats for its desks).
 */
import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import type { DashboardStats, SessionUser } from "@/lib/types";
import type { ShellCounts } from "./nav-config";

export function useShellData() {
  const router = useRouter();
  const [user, setUser] = useState<SessionUser | null>(null);
  const [counts, setCounts] = useState<ShellCounts>({});

  useEffect(() => {
    fetch("/api/auth/me")
      .then(async (res) => {
        if (!res.ok) {
          router.push("/login");
          return;
        }
        const data = await res.json();
        if (data?.user) setUser(data.user);
        else router.push("/login");
      })
      .catch(() => router.push("/login"));
  }, [router]);

  const refreshCounts = useCallback(() => {
    fetch("/api/dashboard/stats")
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        const s = data?.stats as DashboardStats | undefined;
        if (s) setCounts((c) => ({ ...c, ...s }));
      })
      .catch(() => {});
    fetch("/api/approvals/summary")
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (data && typeof data.pending === "number") setCounts((c) => ({ ...c, approvals: data.pending }));
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (user) refreshCounts();
  }, [user, refreshCounts]);

  return { user, counts, refreshCounts };
}
