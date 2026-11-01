import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { Button } from "./Button";
import { ToastProvider, useToast } from "./Toast";
import { TextField } from "./TextField";

describe("TextField", () => {
  it("links the label and the error message to the input", () => {
    render(<TextField label="Email" error="Enter a valid email." />);
    const input = screen.getByLabelText("Email");
    expect(input).toHaveAttribute("aria-invalid", "true");
    expect(input).toHaveAccessibleDescription("Enter a valid email.");
  });

  it("shows the hint when there is no error", () => {
    render(<TextField label="Phone" hint="Like 0712 345 678" />);
    expect(screen.getByLabelText("Phone")).toHaveAccessibleDescription("Like 0712 345 678");
    expect(screen.getByLabelText("Phone")).not.toHaveAttribute("aria-invalid");
  });
});

describe("Button", () => {
  it("blocks presses while loading", async () => {
    const onClick = vi.fn();
    render(
      <Button loading onClick={onClick}>
        Save
      </Button>,
    );
    const button = screen.getByRole("button");
    expect(button).toBeDisabled();
    await userEvent.click(button);
    expect(onClick).not.toHaveBeenCalled();
  });
});

describe("Toast", () => {
  function Trigger() {
    const toast = useToast();
    return <button onClick={() => toast.show("Saved.", "success")}>go</button>;
  }

  it("shows a message and lets the person dismiss it", async () => {
    render(
      <ToastProvider>
        <Trigger />
      </ToastProvider>,
    );
    await act(async () => {
      await userEvent.click(screen.getByText("go"));
    });
    expect(screen.getByText("Saved.")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Dismiss message" }));
    expect(screen.queryByText("Saved.")).not.toBeInTheDocument();
  });
});
