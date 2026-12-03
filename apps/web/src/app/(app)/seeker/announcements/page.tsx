import type { Metadata } from "next";
import { SeekerAnnouncementsPage } from "@/features/announcements/SeekerAnnouncements";

export const metadata: Metadata = { title: "Announcements · Apptitude" };

export default function SeekerAnnouncementsRoute() {
  return <SeekerAnnouncementsPage />;
}
