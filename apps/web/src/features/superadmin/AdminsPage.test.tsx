import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ToastProvider } from "@/components/ui/Toast";
import { createApi } from "@/lib/api/client";
import type { Api } from "@/lib/api/client";
import { createMemoryStore, createMockFetch, DEMO_PASSWORD } from "@/lib/api/mock";

// The page calls the real `api` object; here it is one built on the fake server.
const { holder } = vi.hoisted(() => ({ holder: { api: null as unknown as Api } }));
vi.mock("@/lib/api", async (original) => {
  const actual = await original<typeof import("@/lib/api")>();
  return { ...actual, api: new Proxy({}, { get: (_target, key) => Reflect.get(holder.api, key) }) as Api };
});

import { AdminsPage } from "./AdminsPage";

afterEach(cleanup);

async function signedInAs(email: string) {
  const store = createMemoryStore();
  const fetcher = createMockFetch(store);
  const api = createApi(fetcher);
  await api.login({ email, password: DEMO_PASSWORD });
  return { api, fetcher, store };
}

function show() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <ToastProvider>
        <AdminsPage />
      </ToastProvider>
    </QueryClientProvider>,
  );
}

const rowOf = (name: string) => screen.getByText(name).closest("tr") as HTMLElement;

describe("superadmin: admins page", () => {
  it("lists the admins with name, email and status", async () => {
    holder.api = (await signedInAs("superadmin@lily.test")).api;
    show();
    await screen.findByText("Kevin Ochieng");
    expect(within(rowOf("Apptitude Admin")).getByText("admin@lily.test")).toBeInTheDocument();
    expect(within(rowOf("Apptitude Admin")).getByText("Active")).toBeInTheDocument();
    expect(within(rowOf("Kevin Ochieng")).getByText("Disabled")).toBeInTheDocument();
    expect(screen.queryByText("Apptitude Superadmin")).toBeNull();
  });

  it("adds an admin with no role field, and shows a taken email under the field", { timeout: 20_000 }, async () => {
    const user = userEvent.setup();
    const { api } = await signedInAs("superadmin@lily.test");
    const create = vi.spyOn(api, "createAdmin");
    holder.api = api;
    show();
    await screen.findByText("Kevin Ochieng");
    await user.click(screen.getByRole("button", { name: "Add admin" }));
    const form = screen.getByRole("region", { name: "Add admin" });
    await user.type(within(form).getByLabelText("Full name"), "Mary Atieno");
    await user.type(within(form).getByLabelText("Email"), "admin@lily.test");
    await user.type(within(form).getByLabelText("Phone"), "0712 000 111");
    await user.type(within(form).getByLabelText("Password"), "short");
    await user.click(within(form).getByRole("button", { name: "Add admin" }));
    expect(await within(form).findByText("Use at least 12 characters.")).toBeInTheDocument();
    expect(create).not.toHaveBeenCalled();

    await user.clear(within(form).getByLabelText("Password"));
    await user.type(within(form).getByLabelText("Password"), "a long admin passphrase");
    await user.click(within(form).getByRole("button", { name: "Add admin" }));
    expect(await within(form).findByText("An account with that email already exists.")).toBeInTheDocument();
    expect(Object.keys(create.mock.calls[0][0]).sort()).toEqual(["email", "full_name", "password", "phone"]);

    await user.clear(within(form).getByLabelText("Email"));
    await user.type(within(form).getByLabelText("Email"), "mary.admin@lily.test");
    await user.click(within(form).getByRole("button", { name: "Add admin" }));
    expect(await screen.findByText("Mary Atieno")).toBeInTheDocument();
    expect(create.mock.calls[1][0]).toEqual({ full_name: "Mary Atieno", email: "mary.admin@lily.test", phone: "254712000111", password: "a long admin passphrase" });
  });

  it("disable asks first, can be cancelled, and then locks the admin out", async () => {
    const user = userEvent.setup();
    const { api, fetcher } = await signedInAs("superadmin@lily.test");
    const disable = vi.spyOn(api, "disableAdmin");
    holder.api = api;
    show();
    await screen.findByText("Njeri Wambui");
    await user.click(screen.getByRole("button", { name: "Disable Njeri Wambui" }));
    const ask = screen.getByRole("group", { name: "Disable Njeri Wambui?" });
    expect(ask).toHaveTextContent("signed out at once");
    await user.click(within(ask).getByRole("button", { name: "Cancel" }));
    expect(disable).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Disable Njeri Wambui" }));
    await user.click(screen.getByRole("button", { name: "Yes, disable" }));
    await waitFor(() => expect(within(rowOf("Njeri Wambui")).getByText("Disabled")).toBeInTheDocument());

    const login = await createApi(fetcher)
      .login({ email: "njeri.admin@lily.test", password: DEMO_PASSWORD })
      .catch((error: unknown) => error);
    expect(login).toMatchObject({ status: 401 });
  });

  it("enable asks first and lets the admin back in", async () => {
    const user = userEvent.setup();
    holder.api = (await signedInAs("superadmin@lily.test")).api;
    show();
    await screen.findByText("Kevin Ochieng");
    await user.click(screen.getByRole("button", { name: "Enable Kevin Ochieng" }));
    await user.click(within(screen.getByRole("group", { name: "Enable Kevin Ochieng?" })).getByRole("button", { name: "Yes, enable" }));
    await waitFor(() => expect(within(rowOf("Kevin Ochieng")).getByText("Active")).toBeInTheDocument());
  });

  it("remove says it cannot be undone, and the admin leaves the list", async () => {
    const user = userEvent.setup();
    holder.api = (await signedInAs("superadmin@lily.test")).api;
    show();
    await screen.findByText("Njeri Wambui");
    await user.click(screen.getByRole("button", { name: "Remove Njeri Wambui" }));
    const ask = screen.getByRole("group", { name: "Remove Njeri Wambui?" });
    expect(ask).toHaveTextContent("This cannot be undone.");
    await user.click(within(ask).getByRole("button", { name: "Yes, remove" }));
    await waitFor(() => expect(screen.queryByText("Njeri Wambui")).toBeNull());
  });

  it("shows total, active and disabled admins on top", async () => {
    holder.api = (await signedInAs("superadmin@lily.test")).api;
    show();
    await screen.findByText("Kevin Ochieng");
    const tiles = screen.getByRole("list", { name: "Admin numbers" });
    const [total, active, disabled] = within(tiles).getAllByRole("listitem");
    expect(total).toHaveTextContent(/Total admins\s*3/);
    expect(active).toHaveTextContent(/Active\s*2/);
    expect(disabled).toHaveTextContent(/Disabled\s*1/);
  });

  it("search and the All / Active / Disabled switch narrow the list, with an empty state", async () => {
    const user = userEvent.setup();
    holder.api = (await signedInAs("superadmin@lily.test")).api;
    show();
    await screen.findByText("Kevin Ochieng");
    await user.click(screen.getByRole("button", { name: "Disabled" }));
    expect(screen.getByRole("button", { name: "Disabled" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByText("Kevin Ochieng")).toBeInTheDocument();
    expect(screen.queryByText("Njeri Wambui")).toBeNull();

    await user.click(screen.getByRole("button", { name: "Active" }));
    expect(screen.queryByText("Kevin Ochieng")).toBeNull();
    expect(screen.getByText("Njeri Wambui")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "All" }));
    await user.type(screen.getByRole("searchbox", { name: /search admins/i }), "njeri");
    expect(screen.getByText("Njeri Wambui")).toBeInTheDocument();
    expect(screen.queryByText("Apptitude Admin")).toBeNull();

    await user.clear(screen.getByRole("searchbox", { name: /search admins/i }));
    await user.type(screen.getByRole("searchbox", { name: /search admins/i }), "zzz");
    expect(screen.getByText("No admin matches “zzz”")).toBeInTheDocument();
    expect(screen.queryByRole("table")).toBeNull();
  });

  it("the add form opens in a dialog and closes with Escape", async () => {
    const user = userEvent.setup();
    holder.api = (await signedInAs("superadmin@lily.test")).api;
    show();
    await screen.findByText("Kevin Ochieng");
    await user.click(screen.getByRole("button", { name: "Add admin" }));
    const dialog = screen.getByRole("dialog", { name: "Add admin" });
    expect(dialog).toHaveAttribute("aria-modal", "true");
    expect(within(dialog).getByLabelText("Full name")).toHaveFocus();
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByRole("button", { name: "Add admin" })).toHaveFocus();
  });

  it("on a phone the row actions sit in a menu", async () => {
    const user = userEvent.setup();
    const before = window.matchMedia;
    window.matchMedia = ((query: string) => ({ matches: false, media: query, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia;
    try {
      holder.api = (await signedInAs("superadmin@lily.test")).api;
      show();
      await screen.findByText("Njeri Wambui");
      expect(screen.queryByRole("button", { name: "Disable Njeri Wambui" })).toBeNull();
      await user.click(screen.getByRole("button", { name: "Actions for Njeri Wambui" }));
      const menu = screen.getByRole("menu", { name: "Actions for Njeri Wambui" });
      expect(within(menu).getAllByRole("menuitem").map((m) => m.textContent)).toEqual(["Disable", "Remove"]);
      await user.click(within(menu).getByRole("menuitem", { name: "Remove" }));
      expect(screen.getByRole("alertdialog", { name: "Remove Njeri Wambui?" })).toHaveTextContent("This cannot be undone.");
    } finally {
      window.matchMedia = before;
    }
  });

  it("the mock refuses the admin endpoints to an ordinary admin", async () => {
    const { api } = await signedInAs("admin@lily.test");
    await expect(api.listAdmins()).rejects.toMatchObject({ status: 403 });
  });
});
