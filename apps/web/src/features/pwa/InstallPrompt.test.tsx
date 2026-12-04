import { act, cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { InstallPrompt, resetInstallPromptForTests } from "./InstallPrompt";
import { clearInstallOffer, DISMISS_FOR_MS, isIosSafari, listenForInstall } from "./installStore";

const IPHONE =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1";
const IPHONE_CHROME = IPHONE.replace("Version/18.0", "CriOS/130.0");

function offerInstall(outcome: "accepted" | "dismissed" = "accepted") {
  const event = Object.assign(new Event("beforeinstallprompt", { cancelable: true }), {
    prompt: vi.fn(async () => undefined),
    userChoice: Promise.resolve({ outcome }),
  });
  act(() => {
    window.dispatchEvent(event);
  });
  return event;
}

function standalone(on: boolean) {
  window.matchMedia = ((query: string) => ({ matches: on && query.includes("standalone"), media: query })) as typeof window.matchMedia;
}

beforeEach(() => {
  listenForInstall();
  standalone(false);
  localStorage.clear();
  resetInstallPromptForTests();
  vi.spyOn(navigator, "userAgent", "get").mockReturnValue("Mozilla/5.0 (Linux; Android 14) Chrome/130.0 Mobile Safari/537.36");
});

afterEach(() => {
  cleanup();
  clearInstallOffer();
  vi.restoreAllMocks();
});

describe("install prompt", () => {
  it("shows nothing until the browser offers an install", () => {
    render(<InstallPrompt />);
    expect(screen.queryByRole("heading", { name: "Install Apptitude" })).toBeNull();
    const event = offerInstall();
    expect(event.defaultPrevented).toBe(true);
    expect(screen.getByRole("heading", { name: "Install Apptitude" })).toBeInTheDocument();
  });

  it("opens the browser's install dialog", async () => {
    const user = userEvent.setup();
    render(<InstallPrompt />);
    const event = offerInstall("accepted");
    await user.click(screen.getByRole("button", { name: "Install" }));
    expect(event.prompt).toHaveBeenCalled();
    expect(screen.queryByRole("heading", { name: "Install Apptitude" })).toBeNull();
  });

  it("Not now hides it for 30 days", async () => {
    const user = userEvent.setup();
    const view = render(<InstallPrompt />);
    offerInstall();
    await user.click(screen.getByRole("button", { name: "Not now" }));
    expect(screen.queryByRole("heading", { name: "Install Apptitude" })).toBeNull();

    view.unmount();
    render(<InstallPrompt />);
    offerInstall();
    expect(screen.queryByRole("heading", { name: "Install Apptitude" })).toBeNull();

    // A month later it may ask again.
    localStorage.setItem("apptitude_install_dismissed_at", String(Date.now() - DISMISS_FOR_MS - 1000));
    cleanup();
    render(<InstallPrompt />);
    offerInstall();
    expect(screen.getByRole("heading", { name: "Install Apptitude" })).toBeInTheDocument();
  });

  it("stays hidden when the app already runs installed", () => {
    standalone(true);
    render(<InstallPrompt />);
    offerInstall();
    expect(screen.queryByRole("heading", { name: "Install Apptitude" })).toBeNull();
  });

  it("iPhone Safari gets the how-to once", async () => {
    const user = userEvent.setup();
    vi.spyOn(navigator, "userAgent", "get").mockReturnValue(IPHONE);
    const view = render(<InstallPrompt />);
    expect(screen.getByRole("heading", { name: "Add Apptitude to your home screen" })).toBeInTheDocument();
    expect(screen.getByText(/Tap Share/)).toHaveTextContent("Tap Share , then Add to Home Screen.");
    await user.click(screen.getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("heading", { name: "Add Apptitude to your home screen" })).toBeNull();

    view.unmount();
    resetInstallPromptForTests();
    render(<InstallPrompt />);
    expect(screen.queryByRole("heading", { name: "Add Apptitude to your home screen" })).toBeNull();
  });

  it("knows Safari on iPhone and iPad from other iOS browsers", () => {
    expect(isIosSafari(IPHONE)).toBe(true);
    expect(isIosSafari(IPHONE_CHROME)).toBe(false);
    expect(isIosSafari("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Version/18.0 Safari/605.1.15", "MacIntel", 5)).toBe(true);
    expect(isIosSafari("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Version/18.0 Safari/605.1.15", "MacIntel", 0)).toBe(false);
  });
});
