import Link from "next/link";
import type { Role } from "@/lib/api/types";
import { MessagesIcon, NotificationsIcon } from "./HeaderIcons";
import { MessagesArt, NotificationsArt } from "./PanelArt";

/** One row in a panel. The backend slice that adds notifications and chat fills these in. */
export type PanelItem = { id: string; title: string; text?: string; href?: string };

function PanelBody({
  title,
  icon,
  tint,
  art,
  line,
  text,
  items,
}: {
  title: string;
  icon: React.ReactNode;
  tint: string;
  art: React.ReactNode;
  line: string;
  text: string;
  items: readonly PanelItem[];
}) {
  return (
    <div className="flex flex-col gap-4 p-5">
      <div className="flex items-center justify-between gap-3">
        <h2 className="min-w-0 text-body font-bold">{title}</h2>
        <span aria-hidden="true" className={`inline-flex size-9 shrink-0 items-center justify-center rounded-full ${tint}`}>
          {icon}
        </span>
      </div>
      {items.length === 0 ? (
        <div className="flex flex-col items-center gap-3 px-2 py-2 text-center">
          <span aria-hidden="true">{art}</span>
          <p className="font-bold">{line}</p>
          <p className="text-small text-ink-soft">{text}</p>
        </div>
      ) : (
        <ul className="flex flex-col gap-1">
          {items.map((item) => {
            const inner = (
              <>
                <span className="block font-medium [overflow-wrap:anywhere]">{item.title}</span>
                {item.text ? <span className="block text-small text-ink-soft [overflow-wrap:anywhere]">{item.text}</span> : null}
              </>
            );
            return (
              <li key={item.id}>
                {item.href ? (
                  <Link href={item.href} className="block min-h-touch rounded-control px-2 py-2 hover:bg-accent-tint">
                    {inner}
                  </Link>
                ) : (
                  <div className="min-h-touch px-2 py-2">{inner}</div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

/** What the bell opens. `items` is empty until notifications exist. */
export function NotificationsPanel({ items = [] }: { items?: readonly PanelItem[] }) {
  return (
    <PanelBody
      title="Notifications"
      icon={<NotificationsIcon size={22} />}
      tint="bg-[#fff1d9]"
      art={<NotificationsArt />}
      line="No notifications yet."
      text="New updates will show here."
      items={items}
    />
  );
}

const messagesText: Record<Exclude<Role, "admin" | "superadmin">, string> = {
  seeker: "When an employer starts a conversation, it will show here.",
  employer: "Conversations with candidates you unlock will show here.",
};

/** What the chat button opens. `items` is empty until chat exists. Admins and superadmins have no messages. */
export function MessagesPanel({ role, items = [] }: { role: Exclude<Role, "admin" | "superadmin">; items?: readonly PanelItem[] }) {
  return (
    <PanelBody
      title="Messages"
      icon={<MessagesIcon size={22} />}
      tint="bg-accent-tint"
      art={<MessagesArt />}
      line="No messages yet."
      text={messagesText[role]}
      items={items}
    />
  );
}
