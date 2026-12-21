"use client";

import { Pin, PinOff } from "lucide-react";
import { useEffect, useState } from "react";
import { useI18n } from "@/components/I18nProvider";
import { getDesktopWindowState, setDesktopWindowPinned } from "@/lib/tauri";

export default function DesktopPinButton() {
  const { language } = useI18n();
  const zh = language === "zh-CN";
  const [pinned, setPinned] = useState<boolean>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    function read() {
      void getDesktopWindowState()?.then((state) => {
        if (active) setPinned(state.pinned);
      }).catch(() => {
        if (active) setPinned(undefined);
      });
    }
    read();
    window.addEventListener("focus", read);
    return () => { active = false; window.removeEventListener("focus", read); };
  }, []);

  if (pinned === undefined) return null;
  const label = pinned ? (zh ? "取消置顶" : "Unpin") : (zh ? "置顶" : "Pin");
  async function toggle() {
    setBusy(true);
    setError("");
    try {
      const state = await setDesktopWindowPinned(!pinned);
      if (state) setPinned(state.pinned);
    } catch {
      setError(zh ? "置顶操作失败" : "Could not change pin state");
    } finally {
      setBusy(false);
    }
  }

  return <span className="inline-flex items-center gap-2">
    <button type="button" className="btn-ghost p-2" disabled={busy} aria-pressed={pinned}
      title={label} aria-label={label} onClick={() => void toggle()}>
      {pinned ? <Pin className="size-4" /> : <PinOff className="size-4" />}
    </button>
    {error && <span role="alert" className="text-xs text-blush-600">{error}</span>}
  </span>;
}
