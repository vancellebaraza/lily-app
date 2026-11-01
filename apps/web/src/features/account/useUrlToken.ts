"use client";

import { useEffect, useRef, useState } from "react";

type UrlToken = { ready: boolean; token: string | null };

/**
 * Reads ?token=... once, then removes it from the address bar so it does not stay in the
 * browser history or get copied by accident. The token is only kept in memory.
 * It is never logged.
 */
export function useUrlToken(): UrlToken {
  const [state, setState] = useState<UrlToken>({ ready: false, token: null });
  const read = useRef(false);

  useEffect(() => {
    if (read.current) return;
    read.current = true;
    const token = new URLSearchParams(window.location.search).get("token");
    window.history.replaceState(null, "", window.location.pathname);
    setState({ ready: true, token: token && token.length > 0 ? token : null });
  }, []);

  return state;
}
