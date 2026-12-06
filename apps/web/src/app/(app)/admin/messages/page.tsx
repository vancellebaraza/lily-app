import type { Metadata } from "next";
import { MessagesPage } from "@/features/staffchat/MessagesPage";

export const metadata: Metadata = { title: "Messages · Apptitude" };

export default function AdminMessagesPage() {
  return <MessagesPage role="admin" />;
}
