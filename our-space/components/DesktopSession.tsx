"use client";

import { useEffect, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { listenForDesktopChanges, publishDesktopChange } from "@/lib/desktop-sync";
import { isTauriDesktop } from "@/lib/tauri";

export function DesktopSignoutSignal() {
  useEffect(() => {
    function onSubmit(event: Event) {
      if (event.target instanceof HTMLFormElement &&
          new URL(event.target.action, location.href).origin === location.origin &&
          new URL(event.target.action, location.href).pathname === "/auth/signout") {
        publishDesktopChange("signout");
      }
    }
    document.addEventListener("submit", onSubmit);
    return () => document.removeEventListener("submit", onSubmit);
  }, []);
  return null;
}

export default function DesktopSession({ userId, children }: { userId: string; children: ReactNode }) {
  const router = useRouter();
  const [locked, setLocked] = useState(false);

  useEffect(() => {
    if (!isTauriDesktop()) return;
    const db = createClient();
    let active = true;
    let invalid = false;
    let checkPending = false;
    let refresh: ReturnType<typeof setTimeout> | undefined;
    let redirect: ReturnType<typeof setTimeout> | undefined;

    function lock() {
      if (!active || invalid) return;
      invalid = true;
      setLocked(true);
      // Give the originating sign-out form time to write its cookie response.
      redirect = setTimeout(() => location.replace("/"), 500);
    }

    function scheduleRefresh() {
      clearTimeout(refresh);
      refresh = setTimeout(() => { if (active && !invalid) router.refresh(); }, 100);
    }

    async function verify() {
      if (checkPending || invalid || document.visibilityState !== "visible") return;
      checkPending = true;
      try {
        const { data, error } = await db.auth.getUser();
        if (!active) return;
        if ((!error && data.user?.id !== userId) || error?.status === 401 || error?.status === 403 ||
            error?.name === "AuthSessionMissingError") lock();
        else if (!error) scheduleRefresh();
      } catch {
        // Keep the last validated snapshot during transient connectivity failures.
      } finally {
        checkPending = false;
      }
    }

    const unlisten = listenForDesktopChanges((message) => {
      if (message === "signout") lock();
      else scheduleRefresh();
    });
    const { data: { subscription } } = db.auth.onAuthStateChange((event, session) => {
      if (event === "SIGNED_OUT" || (session && session.user.id !== userId)) lock();
    });
    window.addEventListener("focus", verify);
    window.addEventListener("online", verify);
    document.addEventListener("visibilitychange", verify);
    const poll = setInterval(verify, 45_000);

    return () => {
      active = false;
      unlisten();
      subscription.unsubscribe();
      window.removeEventListener("focus", verify);
      window.removeEventListener("online", verify);
      document.removeEventListener("visibilitychange", verify);
      clearInterval(poll);
      clearTimeout(refresh);
      clearTimeout(redirect);
    };
  }, [router, userId]);

  if (locked) return <p role="status" className="p-4">正在重新登录… / Returning to sign-in…</p>;
  return children;
}
