"use client";

import { useEffect } from "react";
import { Button } from "@/components/ui/Button";

/** Loads the page again. It also does so by itself as soon as the connection comes back. */
export function TryAgain() {
  useEffect(() => {
    const again = () => window.location.reload();
    window.addEventListener("online", again);
    return () => window.removeEventListener("online", again);
  }, []);
  return (
    <Button size="lg" className="w-full max-w-60" onClick={() => window.location.reload()}>
      Try again
    </Button>
  );
}
