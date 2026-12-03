import type { Metadata } from "next";
import { StaffAnnouncementsPage } from "@/features/announcements/StaffAnnouncementsPage";

export const metadata: Metadata = { title: "Announcements · Apptitude" };

export default function AdminAnnouncementsPage() {
  return <StaffAnnouncementsPage />;
}
