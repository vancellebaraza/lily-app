import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

const { path } = vi.hoisted(() => ({ path: { current: "/seeker" } }));
vi.mock("next/navigation", () => ({ usePathname: () => path.current }));

import { PageEnter } from "./PageEnter";

function Page({ title }: { title: string }) {
  return (
    <main>
      <PageEnter>
        <h1>{title}</h1>
      </PageEnter>
    </main>
  );
}

describe("PageEnter", () => {
  it("fades the page in and leaves focus alone on the first load", () => {
    render(<Page title="Home" />);
    expect(screen.getByRole("heading", { name: "Home" }).parentElement).toHaveClass("page-enter");
    expect(document.activeElement).toBe(document.body);
  });

  it("moves focus to the new page's heading after a navigation, without scrolling", () => {
    const { rerender } = render(<Page title="Home" />);
    path.current = "/seeker/profile";
    rerender(<Page title="Your profile" />);
    const h1 = screen.getByRole("heading", { name: "Your profile" });
    expect(document.activeElement).toBe(h1);
    expect(h1).toHaveAttribute("tabindex", "-1");
  });

  it("does not replay or steal focus when only the query changes", () => {
    const { rerender } = render(<Page title="Home" />);
    (document.activeElement as HTMLElement | null)?.blur();
    rerender(<Page title="Home" />);
    expect(document.activeElement).toBe(document.body);
  });
});
