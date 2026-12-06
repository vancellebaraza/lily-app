import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/client";

const {
  replace,
  verifyEmail,
  resetRequest,
  resetPassword,
  resendVerification,
  clearUser,
  refresh,
  show,
} = vi.hoisted(
  () => ({
    replace: vi.fn(),
    verifyEmail: vi.fn(),
    resetRequest: vi.fn(),
    resetPassword: vi.fn(),
    resendVerification: vi.fn(),
    clearUser: vi.fn(),
    refresh: vi.fn(),
    show: vi.fn(),
  }),
);

vi.mock("next/navigation", () => ({ useRouter: () => ({ replace }) }));
vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));
vi.mock("@/lib/api", async () => {
  const client = await import("@/lib/api/client");
  return { ApiError: client.ApiError, api: { verifyEmail, resetRequest, resetPassword, resendVerification } };
});
vi.mock("@/features/auth/session", () => ({ useSession: () => ({ clearUser, refresh }) }));
vi.mock("@/components/ui/Toast", () => ({ useToast: () => ({ show }) }));

import { ForgotPasswordForm } from "./ForgotPasswordForm";
import { ResetPasswordForm } from "./ResetPasswordForm";
import { VerifyEmail } from "./VerifyEmail";
import { VerifyNotice } from "./VerifyNotice";

function openAt(url: string) {
  window.history.replaceState(null, "", url);
}

beforeEach(() => {
  vi.clearAllMocks();
  openAt("/");
});

describe("VerifyEmail", () => {
  it("calls the API once with the token and removes it from the address", async () => {
    verifyEmail.mockResolvedValue({ status: "verified" });
    openAt("/verify-email?token=secret-123");
    render(<VerifyEmail />);

    expect(await screen.findByRole("heading", { name: "Email verified" })).toBeInTheDocument();
    expect(verifyEmail).toHaveBeenCalledTimes(1);
    expect(verifyEmail).toHaveBeenCalledWith("secret-123");
    expect(window.location.search).toBe("");
    expect(window.location.href).not.toContain("secret-123");
    expect(refresh).toHaveBeenCalled();
  });

  it("explains a bad link without calling the API when there is no token", async () => {
    render(<VerifyEmail />);
    expect(await screen.findByRole("heading", { name: "This link doesn’t work" })).toBeInTheDocument();
    expect(verifyEmail).not.toHaveBeenCalled();
  });

  it("shows a 422 as a bad link", async () => {
    verifyEmail.mockRejectedValue(new ApiError(422, "validation_error", "Bad.", { token: "Bad." }));
    openAt("/verify-email?token=old");
    render(<VerifyEmail />);
    expect(await screen.findByRole("heading", { name: "This link doesn’t work" })).toBeInTheDocument();
  });

  it("lets the person try again after a server problem, using the same token", async () => {
    verifyEmail
      .mockRejectedValueOnce(new ApiError(0, "network_error", "Down."))
      .mockResolvedValueOnce({ status: "verified" });
    openAt("/verify-email?token=keep-me");
    render(<VerifyEmail />);

    await userEvent.click(await screen.findByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("heading", { name: "Email verified" })).toBeInTheDocument();
    expect(verifyEmail).toHaveBeenNthCalledWith(2, "keep-me");
  });
});

describe("ForgotPasswordForm", () => {
  it("checks the email before sending", async () => {
    render(<ForgotPasswordForm />);
    await userEvent.type(screen.getByLabelText("Email"), "nope");
    await userEvent.click(screen.getByRole("button", { name: "Send link" }));
    expect(await screen.findByText("Enter a valid email address.")).toBeInTheDocument();
    expect(resetRequest).not.toHaveBeenCalled();
  });

  it("shows the same message after sending", async () => {
    resetRequest.mockResolvedValue({ status: "accepted" });
    render(<ForgotPasswordForm />);
    await userEvent.type(screen.getByLabelText("Email"), "anyone@example.com");
    await userEvent.click(screen.getByRole("button", { name: "Send link" }));
    expect(
      await screen.findByText("If that account exists, we sent a link to reset the password."),
    ).toBeInTheDocument();
  });

  it("shows a friendly message on 429", async () => {
    resetRequest.mockRejectedValue(new ApiError(429, "rate_limited", "Too many."));
    render(<ForgotPasswordForm />);
    await userEvent.type(screen.getByLabelText("Email"), "anyone@example.com");
    await userEvent.click(screen.getByRole("button", { name: "Send link" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("You’ve asked too many times. Please try again later.");
  });
});

describe("ResetPasswordForm", () => {
  it("enforces the 10-character rule", async () => {
    openAt("/reset-password?token=t1");
    render(<ResetPasswordForm />);
    await userEvent.type(await screen.findByLabelText("New password"), "123456789");
    await userEvent.click(screen.getByRole("button", { name: "Change password" }));
    expect(await screen.findByText("Use at least 10 characters.")).toBeInTheDocument();
    expect(resetPassword).not.toHaveBeenCalled();
  });

  it("sends the token and password, clears the session and goes to login with a message", async () => {
    resetPassword.mockResolvedValue({ status: "password_changed" });
    openAt("/reset-password?token=t1");
    render(<ResetPasswordForm />);
    await userEvent.type(await screen.findByLabelText("New password"), "a-brand-new-one");
    await userEvent.click(screen.getByRole("button", { name: "Change password" }));

    await waitFor(() => expect(replace).toHaveBeenCalledWith("/login"));
    expect(resetPassword).toHaveBeenCalledWith("t1", "a-brand-new-one");
    expect(clearUser).toHaveBeenCalled();
    expect(show).toHaveBeenCalledWith("Password changed. Log in with your new password.", "success");
    expect(window.location.search).toBe("");
  });

  it("shows a bad-link screen when the API rejects the token", async () => {
    resetPassword.mockRejectedValue(new ApiError(422, "validation_error", "Bad.", { token: "Bad." }));
    openAt("/reset-password?token=old");
    render(<ResetPasswordForm />);
    await userEvent.type(await screen.findByLabelText("New password"), "a-brand-new-one");
    await userEvent.click(screen.getByRole("button", { name: "Change password" }));
    expect(await screen.findByRole("link", { name: "Get a new link" })).toBeInTheDocument();
  });

  it("shows a bad-link screen when there is no token", async () => {
    render(<ResetPasswordForm />);
    expect(await screen.findByRole("link", { name: "Get a new link" })).toBeInTheDocument();
  });
});

describe("VerifyNotice", () => {
  it("is an amber card with a title and the new wording", () => {
    render(<VerifyNotice email="a@b.co" />);
    const status = screen.getByRole("status");
    expect(status).toHaveTextContent("Verify your email");
    expect(status).toHaveTextContent("We sent a link to a@b.co. Open it to confirm your address.");
    expect(screen.getByRole("button", { name: "Resend link" })).toBeInTheDocument();
  });

  it("can be dismissed", async () => {
    render(<VerifyNotice email="a@b.co" />);
    expect(screen.getByRole("status")).toHaveTextContent("a@b.co");
    await userEvent.click(screen.getByRole("button", { name: "Dismiss email reminder" }));
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });
});

describe("VerifyNotice resend", () => {
  beforeEach(() => vi.useFakeTimers({ shouldAdvanceTime: true }));
  afterEach(() => vi.useRealTimers());

  const setup = () => userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
  const resendButton = () => screen.getByRole("button", { name: /^Resend/ });

  it("sends once, thanks the person, and counts down 60 seconds before it can be used again", async () => {
    resendVerification.mockResolvedValue({ status: "accepted" });
    render(<VerifyNotice email="a@b.co" />);
    await setup().click(resendButton());
    await act(async () => {}); // let React run the effect that starts the clock

    expect(resendVerification).toHaveBeenCalledTimes(1);
    expect(show).toHaveBeenCalledWith("We sent a new link.", "success");
    expect(resendButton()).toBeDisabled();
    expect(resendButton()).toHaveTextContent("Resend in 60s");

    await act(async () => {
      await vi.advanceTimersByTimeAsync(15_000);
    });
    expect(resendButton()).toHaveTextContent("Resend in 45s");

    await act(async () => {
      await vi.advanceTimersByTimeAsync(45_000);
    });
    expect(resendButton()).toBeEnabled();
    expect(resendButton()).toHaveTextContent("Resend link");
  });

  it("does not send again while the button is waiting", async () => {
    resendVerification.mockResolvedValue({ status: "accepted" });
    render(<VerifyNotice email="a@b.co" />);
    const user = setup();
    const button = resendButton();
    await user.click(button);
    await act(async () => {});
    await user.click(button); // it is disabled now, so nothing happens
    expect(resendVerification).toHaveBeenCalledTimes(1);
  });

  it("keeps the countdown out of the live region", async () => {
    resendVerification.mockResolvedValue({ status: "accepted" });
    render(<VerifyNotice email="a@b.co" />);
    await setup().click(resendButton());
    expect(screen.getByRole("status")).not.toHaveTextContent("Resend in");
  });

  it("shows the too-many-times message on a 429 and also waits", async () => {
    resendVerification.mockRejectedValue(new ApiError(429, "rate_limited", "Slow down."));
    render(<VerifyNotice email="a@b.co" />);
    await setup().click(resendButton());
    expect(show).toHaveBeenCalledWith(
      "You asked too many times. Please wait and try again.",
      "error",
    );
    expect(resendButton()).toBeDisabled();
  });

  it("shows other errors and lets the person try again straight away", async () => {
    resendVerification.mockRejectedValue(new ApiError(0, "network_error", "No connection."));
    render(<VerifyNotice email="a@b.co" />);
    await setup().click(resendButton());
    expect(show).toHaveBeenCalledWith("No connection.", "error");
    expect(resendButton()).toBeEnabled();
  });

  it("never mentions whether the email was already verified", async () => {
    resendVerification.mockResolvedValue({ status: "accepted" });
    const { container } = render(<VerifyNotice email="a@b.co" />);
    await setup().click(resendButton());
    expect(container.textContent?.toLowerCase()).not.toContain("already");
    expect(JSON.stringify(show.mock.calls).toLowerCase()).not.toContain("already");
  });
});
