"use client";

import { useEffect, useState } from "react";
import { listenForDesktopChanges } from "@/lib/desktop-sync";

export function usePanelRefresh(blocked: boolean) {
  const [pending, setPending] = useState(false);
  const [version, setVersion] = useState(0);
  useEffect(() => {
    if (pending && !blocked) {
      setPending(false);
      setVersion((value) => value + 1);
    }
  }, [blocked, pending]);

  useEffect(() => {
    const reload = () => setPending(true);
    const unlisten = listenForDesktopChanges((message) => {
      if (message === "data") reload();
    }, false);
    window.addEventListener("focus", reload);
    window.addEventListener("online", reload);
    const onVisibility = () => { if (document.visibilityState === "visible") reload(); };
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      unlisten();
      window.removeEventListener("focus", reload);
      window.removeEventListener("online", reload);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, []);

  return { version, reload: () => setPending(true) };
}
