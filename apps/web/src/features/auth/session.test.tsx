import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

const { me } = vi.hoisted(() => ({ me: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn() }) }));
vi.mock("@/lib/api", async () => {
  const client = await import("@/lib/api/client");
  return { ApiError: client.ApiError, api: { me, setErrorHandlers: vi.fn(), forgetSession: vi.fn(), logout: vi.fn() } };
});

import { SessionProvider, useSession } from "./session";

const person = (id: string) => ({ id, email: `${id}@x.test`, full_name: id, phone: "", role: "seeker", email_verified: true, approval_status: null }) as never;

function setup() {
  const client = new QueryClient();
  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={client}>
      <SessionProvider>{children}</SessionProvider>
    </QueryClientProvider>
  );
  return { client, ...renderHook(() => useSession(), { wrapper }) };
}

describe("session: someone else signing in", () => {
  it("drops the last person's cached data, such as their profile photo", async () => {
    me.mockResolvedValue({ user: person("a") });
    const { client, result } = setup();
    await waitFor(() => expect(result.current.user).not.toBeNull());
    client.setQueryData(["seeker-profile"], { photo: { url: "a.jpg" } });

    // The session runs out, then a different person signs in on the same tab.
    act(() => result.current.clearUser());
    act(() => result.current.setUser(person("b")));
    expect(client.getQueryData(["seeker-profile"])).toBeUndefined();
    await waitFor(() => expect(result.current.user).toMatchObject({ id: "b" }));
  });

  it("keeps the cache when the same person is updated (for example after verifying their email)", async () => {
    me.mockResolvedValue({ user: person("a") });
    const { client, result } = setup();
    await waitFor(() => expect(result.current.user).not.toBeNull());
    client.setQueryData(["seeker-profile"], { photo: { url: "a.jpg" } });
    act(() => result.current.setUser(person("a")));
    expect(client.getQueryData(["seeker-profile"])).toEqual({ photo: { url: "a.jpg" } });
  });
});
