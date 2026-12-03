import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { Avatar } from "./Avatar";

describe("Avatar", () => {
  it("shows initials without a photo", () => {
    render(<Avatar name="Wanjiru Kamau" />);
    expect(screen.getByText("WK")).toBeInTheDocument();
    expect(screen.queryByTestId("avatar-photo")).toBeNull();
  });

  it("shows the photo, and goes back to initials if the link stops working", () => {
    const { rerender } = render(<Avatar name="Wanjiru Kamau" src="https://storage.example/a.jpg" />);
    const img = screen.getByTestId("avatar-photo");
    expect(img).toHaveAttribute("src", "https://storage.example/a.jpg");
    expect(img).toHaveAttribute("alt", "");
    fireEvent.error(img);
    expect(screen.queryByTestId("avatar-photo")).toBeNull();
    expect(screen.getByText("WK")).toBeInTheDocument();
    // A fresh link (a new photo or a renewed URL) is tried again.
    rerender(<Avatar name="Wanjiru Kamau" src="https://storage.example/b.jpg" />);
    expect(screen.getByTestId("avatar-photo")).toHaveAttribute("src", "https://storage.example/b.jpg");
  });
});
