const channelName = "ourspace:desktop";
const localEvent = "ourspace:desktop-invalidate";

export function publishDesktopChange(message: "data" | "signout") {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(localEvent, { detail: message }));
  if (typeof BroadcastChannel === "undefined") return;
  const channel = new BroadcastChannel(channelName);
  channel.postMessage(message);
  channel.close();
}

export function listenForDesktopChanges(receive: (message: "data" | "signout") => void, includeLocal = true) {
  const handle = (message: unknown) => {
    if (message === "data" || message === "signout") receive(message);
  };
  const local = (event: Event) => handle((event as CustomEvent).detail);
  const channel = typeof BroadcastChannel === "undefined" ? null : new BroadcastChannel(channelName);
  if (includeLocal) window.addEventListener(localEvent, local);
  if (channel) channel.onmessage = (event) => handle(event.data);
  return () => {
    window.removeEventListener(localEvent, local);
    channel?.close();
  };
}
