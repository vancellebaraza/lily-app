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
  // eslint-disable-next-line @next/next/no-img-element
  default: ({ src, alt, sizes }: { src: string; alt: string; sizes: string }) => <img src={src} alt={alt} data-sizes={sizes} />,
}));

import { AuthShell } from "./AuthShell";

describe("AuthShell", () => {
  it("shows the graduates photo as decoration, with no text over it", () => {
    const { container } = render(
      <AuthShell>
        <p>form here</p>
      </AuthShell>,
    );
    const photo = container.querySelector("img")!;
    expect(photo).toHaveAttribute("src", "/images/auth-graduates.png");
    expect(photo).toHaveAttribute("alt", "");
    expect(photo.parentElement).toHaveAttribute("aria-hidden", "true");
    expect(photo.parentElement).toHaveTextContent("");
    expect(photo).toHaveAttribute("data-sizes", "(min-width: 1024px) 55vw, 100vw");
  });

  it("puts the wordmark and the form in the main landmark", () => {
    render(
      <AuthShell>
        <p>form here</p>
      </AuthShell>,
    );
    const main = screen.getByRole("main");
    expect(main).toContainElement(screen.getByRole("link", { name: "Lily home" }));
    expect(main).toContainElement(screen.getByText("form here"));
  });
});
