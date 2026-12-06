"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { Plus, Search, SearchX, Trash2, UserCheck, UserPlus, UserX, X } from "lucide-react";
import { useRef, useState } from "react";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { Icon3D } from "@/components/admin-shell/Icon3D";
import { PasswordField } from "@/components/ui/PasswordField";
import { TextField } from "@/components/ui/TextField";
import { useToast } from "@/components/ui/Toast";
import { showApiError } from "@/features/auth/apiErrors";
import { ApiError } from "@/lib/api";
import type { AdminAccount } from "@/lib/api";
import { formatDate, normalisePhone } from "@/lib/format";
import type { AdminAction } from "./useAdmins";
import { useAdminActions, useAdmins } from "./useAdmins";
import { ActionMenu, button, cardFlat, Empty, field, Initials, Modal, PageHeader, Segmented, Skeleton, Tiles, TonePill, useWide, type Tile } from "./ui";

export const ADMIN_PASSWORD_MIN = 12;

const schema = z.object({
  full_name: z.string().trim().min(1, "Enter the admin's full name."),
  email: z.string().trim().min(1, "Enter their email.").regex(/^[^\s@]+@[^\s@]+\.[^\s@]+$/, "Enter a valid email address."),
  phone: z
    .string()
    .trim()
    .min(1, "Enter their phone number.")
    .refine((value) => normalisePhone(value) !== null, "Enter a valid Kenyan phone number."),
  password: z.string().min(ADMIN_PASSWORD_MIN, `Use at least ${ADMIN_PASSWORD_MIN} characters.`),
});
type Values = z.infer<typeof schema>;
const FIELDS = ["full_name", "email", "phone", "password"] as const;

/** What each action asks before it runs. Remove says plainly that it is final. */
const ASK: Record<AdminAction, { question: (name: string) => string; yes: string; done: string }> = {
  disable: {
    question: (name) => `Disable ${name}? They are signed out at once and can’t log in until you enable them again.`,
    yes: "Yes, disable",
    done: "Admin disabled.",
  },
  enable: { question: (name) => `Enable ${name}? They will be able to log in again.`, yes: "Yes, enable", done: "Admin enabled." },
  remove: {
    question: (name) => `Remove ${name}? This cannot be undone. They lose access for good, and their email can’t be used for a new account.`,
    yes: "Yes, remove",
    done: "Admin removed.",
  },
};

function AddAdminForm({ onDone }: { onDone: () => void }) {
  const { create } = useAdminActions();
  const toast = useToast();
  const [formError, setFormError] = useState<string | null>(null);
  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<Values>({ resolver: zodResolver(schema) });

  async function onSubmit(values: Values) {
    setFormError(null);
    const phone = normalisePhone(values.phone);
    if (!phone) return; // The schema already blocks this.
    try {
      // No role is sent: the server always makes an admin.
      await create.mutateAsync({ full_name: values.full_name.trim(), email: values.email.trim(), phone, password: values.password });
      toast.show("Admin added. They can log in now.", "success");
      onDone();
    } catch (error) {
      setFormError(showApiError(error, setError, FIELDS));
    }
  }

  return (
    <section aria-labelledby="add-admin-title" className="flex flex-col gap-5">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 id="add-admin-title" className="ac-serif text-ac-heading">
            Add admin
          </h2>
          <p className="mt-1 text-ac-small text-ac-muted">They can approve employers and check payments. They log in with this email and password.</p>
        </div>
        <button type="button" aria-label="Close" onClick={onDone} className="grid size-11 shrink-0 place-items-center rounded-full text-ac-muted hover:bg-ac-sunken hover:text-ac-ink">
          <X className="size-5" aria-hidden="true" />
        </button>
      </div>
      <form onSubmit={handleSubmit(onSubmit)} noValidate className="flex flex-col gap-5">
        {formError ? (
          <p role="alert" className="rounded-ac-row bg-ac-danger-soft p-4 text-ac-small [overflow-wrap:anywhere] text-ac-danger">
            {formError}
          </p>
        ) : null}
        <div className="flex flex-col gap-4">
          <TextField label="Full name" autoComplete="off" error={errors.full_name?.message} {...register("full_name")} />
          <TextField label="Email" type="email" autoComplete="off" inputMode="email" error={errors.email?.message} {...register("email")} />
          <TextField label="Phone" type="tel" autoComplete="off" inputMode="tel" hint="For example 0712 345 678" error={errors.phone?.message} {...register("phone")} />
          <PasswordField label="Password" autoComplete="new-password" hint={`At least ${ADMIN_PASSWORD_MIN} characters`} error={errors.password?.message} {...register("password")} />
        </div>
        <div className="flex flex-wrap gap-3 border-t border-ac-line pt-5">
          <button type="submit" className={button.brand} disabled={isSubmitting} aria-busy={isSubmitting}>
            {isSubmitting ? "Adding…" : "Add admin"}
          </button>
          <button type="button" className={button.quiet} onClick={onDone}>
            Cancel
          </button>
        </div>
      </form>
    </section>
  );
}

type Asking = { admin: AdminAccount; action: AdminAction } | null;
type Show = "all" | "active" | "disabled";

/** Asks before disable, enable or remove, in a small dialog. Remove says plainly that it is final. */
function ConfirmDialog({ asking, onClose }: { asking: NonNullable<Asking>; onClose: () => void }) {
  const { act } = useAdminActions();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const yes = useRef<HTMLButtonElement>(null);
  const { admin, action } = asking;
  const verb = `${action[0].toUpperCase()}${action.slice(1)}`;

  async function run() {
    setBusy(true);
    setNote(null);
    try {
      await act.mutateAsync({ id: admin.id, action });
      toast.show(ASK[action].done, "success");
      onClose();
    } catch (error) {
      setNote(error instanceof ApiError && error.status !== 0 ? error.message : "Check your connection, then try again.");
      setBusy(false);
    }
  }

  return (
    <Modal labelledBy="confirm-title" role="alertdialog" onClose={onClose} initialFocus={yes}>
      <div className="flex flex-col gap-4" role="group" aria-label={`${verb} ${admin.full_name}?`}>
        <div className="flex items-center gap-3">
          <Icon3D icon={action === "enable" ? UserCheck : action === "remove" ? Trash2 : UserX} tone={action === "enable" ? "ember" : "gold"} />
          <h2 id="confirm-title" className="text-ac-lead font-semibold">
            {verb} {admin.full_name}?
          </h2>
        </div>
        <p className="text-ac-small text-ac-muted">{ASK[action].question(admin.full_name).split("? ").slice(1).join("? ")}</p>
        {note ? (
          <p role="alert" className="rounded-ac-row bg-ac-danger-soft p-3 text-ac-small [overflow-wrap:anywhere] text-ac-danger">
            {note}
          </p>
        ) : null}
        <div className="flex flex-wrap justify-end gap-2 pt-1">
          <button type="button" className={button.quiet} onClick={onClose}>
            Cancel
          </button>
          <button ref={yes} type="button" className={action === "enable" ? button.brand : button.danger} disabled={busy} aria-busy={busy} onClick={() => void run()}>
            {busy ? "Working…" : ASK[action].yes}
          </button>
        </div>
      </div>
    </Modal>
  );
}

function StatusPill({ active }: { active: boolean }) {
  return <TonePill tone={active ? "ok" : "neutral"}>{active ? "Active" : "Disabled"}</TonePill>;
}

function AdminRow({ admin, wide, onAsk }: { admin: AdminAccount; wide: boolean; onAsk: (next: Asking) => void }) {
  const toggle: AdminAction = admin.is_active ? "disable" : "enable";
  const cell = "px-4 py-3 align-middle md:px-5";
  return (
    <tr className="border-t border-ac-line transition-colors first:border-t-0 hover:bg-ac-canvas">
      <td className={cell}>
        <div className="flex min-w-0 items-center gap-3">
          <Initials name={admin.full_name} />
          <div className="min-w-0">
            <p className="truncate text-ac-small font-semibold">{admin.full_name}</p>
            <p className="text-ac-caption text-ac-muted">Added {formatDate(admin.created_at)}</p>
            {wide ? null : <p className="truncate text-ac-caption text-ac-muted">{admin.email}</p>}
          </div>
        </div>
      </td>
      {wide ? <td className={`${cell} text-ac-small text-ac-muted [overflow-wrap:anywhere]`}>{admin.email}</td> : null}
      <td className={cell}>
        <StatusPill active={admin.is_active} />
      </td>
      <td className={`${cell} text-right`}>
        {wide ? (
          <div className="flex justify-end gap-2">
            <button type="button" className={`${button.light} h-9 px-4`} aria-label={`${admin.is_active ? "Disable" : "Enable"} ${admin.full_name}`} onClick={() => onAsk({ admin, action: toggle })}>
              {admin.is_active ? "Disable" : "Enable"}
            </button>
            <button type="button" className={`${button.dangerQuiet} h-9 px-4`} aria-label={`Remove ${admin.full_name}`} onClick={() => onAsk({ admin, action: "remove" })}>
              Remove
            </button>
          </div>
        ) : (
          <div className="flex justify-end">
            <ActionMenu
              label={`Actions for ${admin.full_name}`}
              items={[
                { label: admin.is_active ? "Disable" : "Enable", onSelect: () => onAsk({ admin, action: toggle }) },
                { label: "Remove", danger: true, onSelect: () => onAsk({ admin, action: "remove" }) },
              ]}
            />
          </div>
        )}
      </td>
    </tr>
  );
}

/** The superadmin's list of admins: numbers on top, search and a status switch, the table, and dialogs to add, disable, enable or remove. */
export function AdminsPage() {
  const admins = useAdmins();
  const wide = useWide();
  const [adding, setAdding] = useState(false);
  const [asking, setAsking] = useState<Asking>(null);
  const [show, setShow] = useState<Show>("all");
  // The dashboard search opens this page with ?q=. Read once, in the browser (the page only renders there).
  const [query, setQuery] = useState(() => (typeof window === "undefined" ? "" : (new URLSearchParams(window.location.search).get("q") ?? "").trim()));
  const all = admins.data ?? [];
  const active = all.filter((a) => a.is_active).length;
  const q = query.trim().toLowerCase();
  const list = all
    .filter((a) => show === "all" || (show === "active") === a.is_active)
    .filter((a) => !q || a.full_name.toLowerCase().includes(q) || a.email.toLowerCase().includes(q));
  const filtered = q !== "" || show !== "all";

  const tiles: Tile[] = [
    { key: "total", label: "Total admins", value: admins.data ? all.length : undefined },
    { key: "active", label: "Active", value: admins.data ? active : undefined, note: "Can log in" },
    { key: "disabled", label: "Disabled", value: admins.data ? all.length - active : undefined, note: "Can’t log in until enabled", gold: admins.data ? all.length - active > 0 : false },
  ];

  return (
    <div className="ac-page-enter mx-auto flex max-w-[1280px] flex-col gap-4">
      <PageHeader
        title="Admins"
        lead="People who can approve employers and check payments."
        actions={
          <button type="button" className={button.dark} onClick={() => setAdding(true)}>
            <Plus className="size-4" aria-hidden="true" /> Add admin
          </button>
        }
      />

      {admins.isPending ? (
        <ul aria-label="Loading the numbers" className="grid grid-cols-3 gap-3">
          {tiles.map((t) => (
            <li key={t.key}>
              <Skeleton className="h-[7.25rem] rounded-ac-tile" />
            </li>
          ))}
        </ul>
      ) : (
        <Tiles tiles={tiles} columns="grid-cols-3" label="Admin numbers" />
      )}

      <section aria-label="Admin list" className={cardFlat}>
        <div className="flex flex-wrap items-center gap-3 p-4 sm:p-5">
          <div role="search" className="relative min-w-[12rem] flex-1">
            <Search className="pointer-events-none absolute top-1/2 left-4 size-4 -translate-y-1/2 text-ac-muted" aria-hidden="true" />
            <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search admins by name or email" placeholder="Search by name or email" className={`${field} pl-11`} />
          </div>
          <Segmented<Show>
            label="Show"
            value={show}
            onChange={setShow}
            options={[
              { value: "all", label: "All" },
              { value: "active", label: "Active" },
              { value: "disabled", label: "Disabled" },
            ]}
          />
        </div>

        {admins.isPending ? (
          <div role="status" aria-label="Loading admins" className="flex flex-col gap-2 px-4 pb-4 sm:px-5 sm:pb-5">
            <span className="sr-only">Loading admins…</span>
            {[0, 1, 2].map((n) => (
              <Skeleton key={n} className="h-14" />
            ))}
          </div>
        ) : admins.isError ? (
          <div role="alert" className="flex flex-col items-center gap-3 px-4 pb-6 text-center">
            <p className="text-ac-small font-semibold">We couldn’t load the admins</p>
            <p className="text-ac-small text-ac-muted">Check your connection, then try again.</p>
            <button type="button" className={button.dark} onClick={() => void admins.refetch()}>
              Try again
            </button>
          </div>
        ) : list.length === 0 ? (
          <div className="px-4 pb-4 sm:px-5 sm:pb-5">
            {filtered ? (
              <Empty icon={SearchX} title={q ? `No admin matches “${query.trim()}”` : `No ${show} admins`} body="Check the spelling, or switch to All to see everyone." />
            ) : (
              <Empty icon={UserPlus} title="No admins yet" body="Add one to let them approve employers and check payments." />
            )}
          </div>
        ) : (
          <div className="pb-2">
            <table className="w-full table-fixed text-left">
              <caption className="sr-only">Admins, oldest first</caption>
              <colgroup>
                <col />
                {wide ? <col className="w-[30%]" /> : null}
                <col className={wide ? "w-28" : "w-[5.5rem]"} />
                <col className={wide ? "w-56" : "w-16"} />
              </colgroup>
              <thead className="sticky top-0 z-10 lg:top-ac-topbar">
                <tr className="border-y border-ac-line bg-ac-sunken text-ac-caption tracking-wide text-ac-muted uppercase">
                  <th scope="col" className="px-4 py-2.5 font-semibold md:px-5">Name</th>
                  {wide ? <th scope="col" className="px-4 py-2.5 font-semibold md:px-5">Email</th> : null}
                  <th scope="col" className="px-4 py-2.5 font-semibold md:px-5">Status</th>
                  <th scope="col" className="px-4 py-2.5 text-right font-semibold md:px-5">
                    <span className={wide ? "" : "sr-only"}>Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {list.map((admin) => (
                  <AdminRow key={admin.id} admin={admin} wide={wide} onAsk={setAsking} />
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {adding ? (
        <Modal labelledBy="add-admin-title" side onClose={() => setAdding(false)}>
          <AddAdminForm onDone={() => setAdding(false)} />
        </Modal>
      ) : null}
      {asking ? <ConfirmDialog asking={asking} onClose={() => setAsking(null)} /> : null}
    </div>
  );
}
