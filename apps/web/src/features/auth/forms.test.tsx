import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/client";

const { replace, login, signup, setUser } = vi.hoisted(() => ({
  replace: vi.fn(),
  login: vi.fn(),
  signup: vi.fn(),
  setUser: vi.fn(),
}));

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
  return { ApiError: client.ApiError, api: { login, signup } };
});
vi.mock("./session", () => ({ useSession: () => ({ setUser }) }));

import { LoginForm } from "./LoginForm";
import { roleFromParam, SignupForm } from "./SignupForm";

const seeker = {
  id: "1",
  email: "a@b.co",
  full_name: "Wanjiru",
  phone: "254712345678",
  role: "seeker",
  email_verified: false,
  approval_status: null,
};

beforeEach(() => {
  vi.clearAllMocks();
});

async function fillSignup(overrides: { phone?: string; password?: string } = {}) {
    await userEvent.type(screen.getByLabelText("Full name"), "Wanjiru Kamau");
  await userEvent.type(screen.getByLabelText("Email"), "wanjiru@example.com");
  await userEvent.type(screen.getByLabelText("Phone number"), overrides.phone ?? "0712 345 678");
  await userEvent.type(screen.getByLabelText("Password"), overrides.password ?? "ten-chars-ok");
}

describe("SignupForm", () => {
  it("shows a message under each empty field and sends nothing", async () => {
    render(<SignupForm />);
    await userEvent.click(screen.getByRole("button", { name: "Create account" }));

    expect(await screen.findByText("Enter your full name.")).toBeInTheDocument();
    expect(screen.getByLabelText("Full name")).toHaveAccessibleDescription("Enter your full name.");
    expect(screen.getByLabelText("Email")).toHaveAccessibleDescription("Enter your email.");
    expect(screen.getByLabelText("Phone number")).toHaveAccessibleDescription("Enter your phone number.");
    expect(screen.getByLabelText("Password")).toHaveAccessibleDescription("Use at least 10 characters.");
    expect(signup).not.toHaveBeenCalled();
  });

  it("sends the phone as 254 plus 9 digits and goes to the right home", async () => {
    signup.mockResolvedValue({ user: seeker, csrf_token: "t" });
    render(<SignupForm />);
    await fillSignup();
    await userEvent.click(screen.getByRole("button", { name: "Create account" }));

    await waitFor(() => expect(signup).toHaveBeenCalled());
    expect(signup).toHaveBeenCalledWith({
      role: "seeker",
      full_name: "Wanjiru Kamau",
      email: "wanjiru@example.com",
      phone: "254712345678",
      password: "ten-chars-ok",
    });
    await waitFor(() => expect(replace).toHaveBeenCalledWith("/seeker"));
    expect(setUser).toHaveBeenCalledWith(seeker);
  });

  it("puts the API's field errors under the right fields", async () => {
    signup.mockRejectedValue(
      new ApiError(409, "conflict", "An account with this email already exists.", {
        email: "An account with this email already exists.",
      }),
    );
    render(<SignupForm />);
    await fillSignup();
    await userEvent.click(screen.getByRole("button", { name: "Create account" }));

    await waitFor(() =>
      expect(screen.getByLabelText("Email")).toHaveAccessibleDescription(
        "An account with this email already exists.",
      ),
    );
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(replace).not.toHaveBeenCalled();
  });

  it("shows a message at the top when the error has no field", async () => {
    signup.mockRejectedValue(new ApiError(429, "rate_limited", "Too many tries. Wait a minute."));
    render(<SignupForm />);
    await fillSignup();
    await userEvent.click(screen.getByRole("button", { name: "Create account" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Too many tries. Wait a minute.");
  });
});

describe("Role choice", () => {
  it("starts on Job seeker and can be switched to Employer", async () => {
    render(<SignupForm />);
    expect(screen.getByRole("radio", { name: "Job seeker" })).toBeChecked();
    await userEvent.click(screen.getByRole("radio", { name: "Employer" }));
    expect(screen.getByRole("radio", { name: "Employer" })).toBeChecked();
  });

  it("is pre-selected from a link such as /signup?role=employer", () => {
    render(<SignupForm defaultRole="employer" />);
    expect(screen.getByRole("radio", { name: "Employer" })).toBeChecked();
  });

  it("reads only the two known roles from the address", () => {
    expect(roleFromParam("employer")).toBe("employer");
    expect(roleFromParam("seeker")).toBe("seeker");
    expect(roleFromParam("admin")).toBeUndefined();
    expect(roleFromParam(null)).toBeUndefined();
  });

  it("sends an employer role when Employer is chosen", async () => {
    signup.mockResolvedValue({ user: { ...seeker, role: "employer", approval_status: "pending" }, csrf_token: "t" });
    render(<SignupForm defaultRole="employer" />);
    await fillSignup();
    await userEvent.click(screen.getByRole("button", { name: "Create account" }));
    await waitFor(() => expect(signup).toHaveBeenCalledWith(expect.objectContaining({ role: "employer" })));
    await waitFor(() => expect(replace).toHaveBeenCalledWith("/pending-approval"));
  });
});

describe("LoginForm", () => {
  it("has no Google button, no Remember me and no or-divider", () => {
    render(<LoginForm />);
    expect(screen.queryByText(/google/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/remember me/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/^or$/i)).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Forgot your password?" })).toHaveAttribute("href", "/forgot-password");
  });

  it("shows and hides the password with a button that says whether it is on", async () => {
    render(<LoginForm />);
    const password = screen.getByLabelText("Password");
    const toggle = screen.getByRole("button", { name: "Show password" });
    expect(password).toHaveAttribute("type", "password");
    expect(toggle).toHaveAttribute("aria-pressed", "false");

    await userEvent.type(password, "secret-value");
    await userEvent.click(toggle);
    expect(password).toHaveAttribute("type", "text");
    expect(password).toHaveValue("secret-value");
    expect(toggle).toHaveAttribute("aria-pressed", "true");

    await userEvent.click(toggle);
    expect(password).toHaveAttribute("type", "password");
    expect(toggle).toHaveAttribute("aria-pressed", "false");
  });

  it("lets a very long error message wrap instead of stretching the card", async () => {
    const long = "x".repeat(400);
    login.mockRejectedValue(new ApiError(401, "unauthenticated", long));
    render(<LoginForm />);
    await userEvent.type(screen.getByLabelText("Email"), "a@b.co");
    await userEvent.type(screen.getByLabelText("Password"), "wrong-password");
    await userEvent.click(screen.getByRole("button", { name: "Sign In" }));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(long);
    expect(alert.className).toContain("overflow-wrap:anywhere");
  });

  it("asks for both fields", async () => {
    render(<LoginForm />);
    await userEvent.click(screen.getByRole("button", { name: "Sign In" }));
    expect(await screen.findByText("Enter your email.")).toBeInTheDocument();
    expect(screen.getByText("Enter your password.")).toBeInTheDocument();
    expect(login).not.toHaveBeenCalled();
  });

  it("shows the API message when the password is wrong", async () => {
    login.mockRejectedValue(new ApiError(401, "unauthenticated", "That email or password is not right."));
    render(<LoginForm />);
    await userEvent.type(screen.getByLabelText("Email"), "a@b.co");
    await userEvent.type(screen.getByLabelText("Password"), "wrong-password");
    await userEvent.click(screen.getByRole("button", { name: "Sign In" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("That email or password is not right.");
  });

  it("sends an employer who is not approved to the pending screen", async () => {
    login.mockResolvedValue({
      user: { ...seeker, role: "employer", approval_status: "pending" },
      csrf_token: "t",
    });
    render(<LoginForm />);
    await userEvent.type(screen.getByLabelText("Email"), "a@b.co");
    await userEvent.type(screen.getByLabelText("Password"), "ten-chars-ok");
    await userEvent.click(screen.getByRole("button", { name: "Sign In" }));
    await waitFor(() => expect(replace).toHaveBeenCalledWith("/pending-approval"));
  });
});
