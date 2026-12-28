"use client";

import { useSyncExternalStore } from "react";

const subscribe = () => () => {};

function readToken() {
  const match = window.location.pathname.match(/^\/share\/(?:folder|item)\/([^/]+)/);
  return match ? decodeURIComponent(match[1]) : "";
}

/** Share pages are statically exported, so the token comes from the browser URL. */
export function useShareToken() {
  return useSyncExternalStore(subscribe, readToken, () => null);
}
