import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

const PDF = "application/pdf";

test("a seeker uploads a CV, sees it after a reload, replaces it, and removes it", async ({ page }) => {
  await page.goto("/login");
  await page.getByLabel("Email").fill("seeker@lily.test");
  await page.getByLabel("Password", { exact: true }).fill("lily-demo-1234");
  await page.getByRole("button", { name: "Sign In" }).click();
  await page.getByRole("link", { name: "My profile" }).click();
  // Wait for the page itself, not a timeout: the first load of the profile can be slow.
  await expect(page.getByRole("heading", { name: "Your profile" })).toBeVisible({ timeout: 15_000 });

  const card = page.getByRole("group", { name: "Your CV" });
  await expect(card.getByRole("button", { name: "Choose a file" })).toBeVisible();
  await expect(page.getByRole("meter")).toHaveAttribute("aria-valuenow", "0");

  // A wrong file type is turned away before anything is sent.
  await page.locator("input[type=file]").setInputFiles({ name: "photo.png", mimeType: "image/png", buffer: Buffer.from("x") });
  await expect(card.getByRole("alert")).toHaveText("Only PDF and Word (.docx) files are allowed.");

  // A real PDF goes through: progress, then the file card, then 10 points on the meter.
  await page.locator("input[type=file]").setInputFiles({ name: "Wanjiru Kamau CV.pdf", mimeType: PDF, buffer: Buffer.alloc(3000, 1) });
  await expect(card.getByRole("progressbar", { name: "CV upload" })).toBeVisible();
  await expect(card.getByText("Wanjiru Kamau CV.pdf")).toBeVisible();
  await expect(card.getByText(/^PDF · 3 KB · Added /)).toBeVisible();
  await expect(card.getByRole("progressbar")).toHaveCount(0);
  await expect(page.getByRole("meter")).toHaveAttribute("aria-valuenow", "10");
  await expect(card.getByRole("alert")).toHaveCount(0);

  const scan = await new AxeBuilder({ page }).analyze();
  expect(scan.violations).toEqual([]);

  await page.reload();
  await expect(card.getByText("Wanjiru Kamau CV.pdf")).toBeVisible();
  await expect(page.getByRole("meter")).toHaveAttribute("aria-valuenow", "10");

  // Replacing keeps one CV, with the new name.
  await page.locator("input[type=file]").setInputFiles({ name: "Newer CV.pdf", mimeType: PDF, buffer: Buffer.alloc(2000, 2) });
  await expect(card.getByText("Newer CV.pdf")).toBeVisible();
  await expect(card.getByText("Wanjiru Kamau CV.pdf")).toHaveCount(0);

  // Removing asks first, then takes the 10 points back.
  await card.getByRole("button", { name: "Remove" }).click();
  await card.getByRole("button", { name: "Yes, remove it" }).click();
  await expect(card.getByRole("button", { name: "Choose a file" })).toBeVisible();
  await expect(page.getByRole("meter")).toHaveAttribute("aria-valuenow", "0");
});
