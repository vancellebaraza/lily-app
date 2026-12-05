import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));
vi.mock("next/image", () => ({
  default: ({ src, alt, sizes, fetchPriority }: { src: string; alt: string; sizes: string; fetchPriority?: string }) => (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={src} alt={alt} data-sizes={sizes} data-fetch-priority={fetchPriority} />
  ),
}));

import { AuthShell } from "./AuthShell";

describe("AuthShell", () => {
  it("shows the full-screen photo with alt text and no text over it", () => {
    const { container } = render(
      <AuthShell>
        <p>form here</p>
      </AuthShell>,
    );
    const photo = container.querySelector("img")!;
    expect(photo).toHaveAttribute("src", "/images/auth-side.jpg");
    expect(photo).toHaveAttribute("alt", "Two young professionals smiling outside an office");
    expect(photo.parentElement).toHaveTextContent("");
    // Full bleed at every width, and fetched first because it is the largest thing on screen.
    expect(photo).toHaveAttribute("data-sizes", "100vw");
    expect(photo).toHaveAttribute("data-fetch-priority", "high");
  });

  it("puts the wordmark and the form in the main landmark", () => {
    render(
      <AuthShell>
        <p>form here</p>
      </AuthShell>,
    );
    const main = screen.getByRole("main");
    expect(main).toContainElement(screen.getByRole("link", { name: "Apptitude home" }));
    expect(main).toContainElement(screen.getByText("form here"));
  });

  it("puts the wordmark and the form together on the glass card, in front of the photo", () => {
    const { container } = render(
      <AuthShell>
        <p>form here</p>
      </AuthShell>,
    );
    const card = screen.getByTestId("auth-glass");
    expect(card).toHaveClass("auth-glass");
    expect(card).toContainElement(screen.getByRole("link", { name: "Apptitude home" }));
    expect(card).toContainElement(screen.getByText("form here"));
    // The photo is behind the card, not inside it or inside the main landmark.
    const photo = container.querySelector("img")!;
    expect(card).not.toContainElement(photo);
    expect(screen.getByRole("main")).not.toContainElement(photo);
  });
});
