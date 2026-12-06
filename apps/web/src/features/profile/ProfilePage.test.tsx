import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, renderHook, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SeekerProfile } from "@/lib/api/types";

const { getSeekerProfile } = vi.hoisted(() => ({ getSeekerProfile: vi.fn() }));
vi.mock("@/lib/api", async () => {
  const client = await import("@/lib/api/client");
  return { ApiError: client.ApiError, api: { getSeekerProfile } };
});
vi.mock("@/components/ui/Toast", () => ({ useToast: () => ({ show: vi.fn() }) }));
vi.mock("@/features/auth/session", () => ({ useSession: () => ({ user: { full_name: "Wanjiru Kamau" } }) }));

import { ProfilePage } from "./ProfilePage";
import { PROFILE_QUERY_KEY, useAccountPhoto } from "./useProfile";

const profile: SeekerProfile = {
  headline: "Electrician",
  summary: "",
  location: "",
  expected_salary: null,
  availability: "now",
  skills: [],
  experience: [],
  education: [],
  completeness: 10,
  cv: null,
  photo: { url: "data:image/jpeg;base64,CCCC", uploaded_at: "2026-12-02T09:00:00Z" },
};

const wrapper = (client: QueryClient) =>
  function Wrap({ children }: { children: React.ReactNode }) {
    return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  };

beforeEach(() => vi.clearAllMocks());

describe("ProfilePage", () => {
  it("shows a skeleton of the page while loading, then the profile with the person's name", async () => {
    let answer: (value: SeekerProfile) => void = () => {};
    getSeekerProfile.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    const client = new QueryClient();
    render(<ProfilePage />, { wrapper: wrapper(client) });
    expect(screen.getByRole("status", { name: "Loading your profile" })).toBeInTheDocument();
    answer(profile);
    expect(await screen.findByRole("heading", { level: 1, name: "Your profile" })).toBeInTheDocument();
    expect(screen.queryByRole("status", { name: "Loading your profile" })).toBeNull();
    expect(screen.getByRole("region", { name: "Your profile card" })).toHaveTextContent("Wanjiru Kamau");
  });
});

describe("useAccountPhoto (the shell's avatar)", () => {
  it("reads a job seeker's photo from the profile", async () => {
    getSeekerProfile.mockResolvedValue(profile);
    const { result } = renderHook(() => useAccountPhoto("seeker"), { wrapper: wrapper(new QueryClient()) });
    await waitFor(() => expect(result.current).toBe("data:image/jpeg;base64,CCCC"));
  });

  it("follows the cache, so a new photo shows at once", async () => {
    const client = new QueryClient();
    client.setQueryData(PROFILE_QUERY_KEY, { ...profile, photo: null });
    const { result } = renderHook(() => useAccountPhoto("seeker"), { wrapper: wrapper(client) });
    expect(result.current).toBeNull();
    client.setQueryData(PROFILE_QUERY_KEY, profile);
    await waitFor(() => expect(result.current).toBe("data:image/jpeg;base64,CCCC"));
  });

  it("asks for nothing for other roles, when signed out, or with no query client", () => {
    renderHook(() => useAccountPhoto("employer"), { wrapper: wrapper(new QueryClient()) });
    renderHook(() => useAccountPhoto(null), { wrapper: wrapper(new QueryClient()) });
    const { result } = renderHook(() => useAccountPhoto("seeker"));
    expect(result.current).toBeNull();
    expect(getSeekerProfile).not.toHaveBeenCalled();
  });
});
