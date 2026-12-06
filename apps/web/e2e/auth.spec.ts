import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

const SIZES = [
  { name: "phone", width: 360, height: 740 },
  { name: "desktop", width: 1440, height: 900 },
] as const;

async function expectNoAxeViolations(page: Page) {
  // A scan while something is mid-fade reads half-transparent text as low contrast, so let every animation finish first.
  // The slow glow on the card's edge loops for ever and holds no text, so only animations that end are waited for.
  await page.waitForFunction(() =>
    document
      .getAnimations()
      .filter((a) => a.effect?.getComputedTiming().iterations !== Infinity)
      .every((a) => a.playState !== "running"),
  );
  const result = await new AxeBuilder({ page }).analyze();
  expect(result.violations).toEqual([]);
}

test("a job seeker signs up, lands on their home page and logs out", async ({ page }) => {
  await page.goto("/login");
  await page.getByRole("tab", { name: "Sign Up" }).click();
  await expect(page).toHaveURL(/\/signup$/);
  await expect(page.getByRole("heading", { name: "Create your account" })).toBeVisible();

  await page.getByRole("radio", { name: "Job seeker" }).check({ force: true });
  await page.getByLabel("Full name").fill("Wanjiru Kamau");
  await page.getByLabel("Email").fill(`wanjiru-${Date.now()}@example.com`);
  await page.getByLabel("Phone number").fill("0712 345 678");
  await page.getByLabel("Password", { exact: true }).fill("a-long-password");
  await page.getByRole("button", { name: "Create account" }).click();

  await expect(page).toHaveURL(/\/seeker$/);
  await expect(page.getByRole("heading", { name: "Welcome, Wanjiru" })).toBeVisible();

  // The session survives a reload because it is read back through /me.
  await page.reload();
  await expect(page.getByRole("heading", { name: "Welcome, Wanjiru" })).toBeVisible();

  await page.getByRole("button", { name: "Account menu" }).click();
  await page.getByRole("button", { name: "Log out" }).click();
  await expect(page).toHaveURL(/\/login$/);

  // Signed out, a protected page sends you back to log in.
  await page.goto("/seeker");
  await expect(page).toHaveURL(/\/login$/);
});

test("login works with the show-password button and the Sign In button", async ({ page }) => {
  await page.goto("/login");
  const password = page.getByLabel("Password", { exact: true });
  await password.fill("lily-demo-1234");
  const toggle = page.getByRole("button", { name: "Show password" });
  await expect(password).toHaveAttribute("type", "password");
  await toggle.click();
  await expect(password).toHaveAttribute("type", "text");
  await expect(toggle).toHaveAttribute("aria-pressed", "true");
  await toggle.click();
  await expect(password).toHaveAttribute("type", "password");

  await page.getByLabel("Email").fill("seeker@lily.test");
  await page.getByRole("button", { name: "Sign In" }).click();
  await expect(page).toHaveURL(/\/seeker$/);
});

for (const [who, email, home] of [
  ["employer", "employer@lily.test", /\/employer$/],
  ["admin", "admin@lily.test", /\/admin$/],
] as const) {
  test(`the demo ${who} logs in and lands on their own home`, async ({ page }) => {
    await page.goto("/login");
    await page.getByLabel("Email").fill(email);
    await page.getByLabel("Password", { exact: true }).fill("lily-demo-1234");
    await page.getByRole("button", { name: "Sign In" }).click();
    await expect(page).toHaveURL(home);
  });
}

test("the forgot-password link opens the reset request page", async ({ page }) => {
  await page.goto("/login");
  await page.getByRole("link", { name: "Forgot your password?" }).click();
  await expect(page).toHaveURL(/\/forgot-password$/);
});

test("the photo panel stays the same element when switching between login and signup", async ({ page }) => {
  await page.goto("/login");
  const photo = page.locator("img[src*='auth-side']").first();
  await expect(photo).toBeVisible();
  await photo.evaluate((img) => ((img as HTMLElement).dataset.kept = "yes"));
  await page.getByRole("link", { name: "Sign up" }).click();
  await expect(page.getByRole("heading", { name: "Create your account" })).toBeVisible();
  await page.getByRole("link", { name: "Log in" }).click();
  await expect(page.getByRole("heading", { name: "Welcome back" })).toBeVisible();
  await expect(photo).toHaveAttribute("data-kept", "yes");
  // The photo sits behind the glass card and carries no text.
  expect(await photo.evaluate((img) => img.parentElement?.textContent?.trim())).toBe("");
});

test("a wrong password shows the message at the top of the card", async ({ page }) => {
  await page.goto("/login");
  await page.getByLabel("Email").fill("seeker@lily.test");
  await page.getByLabel("Password", { exact: true }).fill("not-the-password");
  await page.getByRole("button", { name: "Sign In" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "Invalid email or password." })).toBeVisible();
  await expect(page).toHaveURL(/\/login$/);
});

test("the tabs switch without a reload, change the address, and work with the keyboard", async ({ page }) => {
  await page.goto("/login");
  // A marker on window disappears if the page reloads.
  await page.evaluate(() => ((window as unknown as { __kept: boolean }).__kept = true));

  await page.getByRole("tab", { name: "Sign Up" }).click();
  await expect(page).toHaveURL(/\/signup$/);
  await expect(page.getByRole("heading", { name: "Create your account" })).toBeVisible();
  await expect(page).toHaveTitle(/Create account/);

  await page.getByRole("tab", { name: "Sign Up" }).focus();
  await page.keyboard.press("ArrowLeft");
  await expect(page).toHaveURL(/\/login$/);
  await expect(page.getByRole("heading", { name: "Welcome back" })).toBeVisible();
  await expect(page.getByRole("tab", { name: "Login" })).toBeFocused();

  // The footer line switches too and moves the cursor to the first field.
  await page.getByRole("link", { name: "Sign up" }).click();
  await expect(page.getByLabel("Full name")).toBeFocused();

  // Back goes to the previous tab, still without a reload.
  await page.goBack();
  await expect(page.getByRole("heading", { name: "Welcome back" })).toBeVisible();

  expect(await page.evaluate(() => (window as unknown as { __kept?: boolean }).__kept)).toBe(true);
});

test("clicking the tabs quickly settles on the last one without glitching", async ({ page }) => {
  await page.goto("/login");
  const login = page.getByRole("tab", { name: "Login" });
  const signup = page.getByRole("tab", { name: "Sign Up" });
  for (let i = 0; i < 3; i += 1) {
    await signup.click();
    await login.click();
  }
  await signup.click();
  await expect(page.getByRole("heading", { name: "Create your account" })).toBeVisible();
  await expect(page.getByRole("tabpanel")).toHaveAttribute("data-phase", "in");
  await expect(page.getByRole("heading", { name: "Welcome back" })).toHaveCount(0);
});

test("with reduced motion the form swaps at once", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/login");
  await page.getByRole("tab", { name: "Sign Up" }).click();
  await expect(page.getByRole("heading", { name: "Create your account" })).toBeVisible();
  await expect(page.getByRole("tabpanel")).toHaveAttribute("data-phase", "in");
  // The tab indicator has no transition time left.
  const duration = await page.locator("[role=tablist] > div").last().evaluate((node) => getComputedStyle(node).transitionDuration);
  expect(parseFloat(duration)).toBeLessThan(0.001);
});

test("a link from the landing page pre-selects the role", async ({ page }) => {
  await page.goto("/signup?role=employer");
  await expect(page.getByRole("radio", { name: "Employer" })).toBeChecked();
  await expect(page.getByRole("tab", { name: "Sign Up" })).toHaveAttribute("aria-selected", "true");
});

test("there is no Google button and no Remember me", async ({ page }) => {
  await page.goto("/login");
  await expect(page.getByText(/google|remember me/i)).toHaveCount(0);
  await page.getByRole("tab", { name: "Sign Up" }).click();
  await expect(page.getByText(/google|remember me/i)).toHaveCount(0);
});

for (const size of SIZES) {
  test(`both tabs pass an accessibility scan on a ${size.name} (${size.width}px)`, async ({ page }) => {
    await page.setViewportSize({ width: size.width, height: size.height });
    await page.goto("/login");
    await expect(page.getByRole("heading", { name: "Welcome back" })).toBeVisible();
    await expectNoAxeViolations(page);

    await page.getByRole("tab", { name: "Sign Up" }).click();
    await expect(page.getByRole("heading", { name: "Create your account" })).toBeVisible();
    await expect(page.getByRole("tabpanel")).toHaveAttribute("data-phase", "in");
    await expectNoAxeViolations(page);

    // No sideways scroll at this width.
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow).toBeLessThanOrEqual(0);
  });
}

test("a long email and a very long error message stay inside the card on a narrow phone", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto("/signup");
  await page.getByLabel("Full name").fill("A".repeat(120));
  await page.getByLabel("Email").fill(`${"very.long.address".repeat(10)}@example.com`);
  await page.getByLabel("Phone number").fill("12");
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByText("Enter a valid Kenyan phone number.")).toBeVisible();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});
