"use client";

import { cardFlat, PageHeader } from "@/features/superadmin/ui";
import type { Role } from "@/lib/api";
import { ChatView } from "./ChatView";

/** /admin/messages and /superadmin/messages: the same chat as the header window, on a page of its own. */
export function MessagesPage({ role }: { role: Extract<Role, "admin" | "superadmin"> }) {
  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="Messages"
        lead={role === "superadmin" ? "Write to one admin, or to every admin at once." : "Messages between you and the superadmin."}
      />
      <div className={`${cardFlat} h-[calc(100dvh-15rem)] min-h-[28rem] overflow-hidden lg:h-[calc(100dvh-13rem)]`}>
        <ChatView role={role} />
      </div>
    </div>
  );
}
