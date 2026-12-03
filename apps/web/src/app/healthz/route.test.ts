import { describe, expect, it } from "vitest";
import { GET } from "./route";

describe("/healthz", () => {
  it("answers 200 with a tiny JSON body and is never cached", async () => {
    const res = GET();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: "ok" });
    expect(res.headers.get("Cache-Control")).toBe("no-store");
  });
});
