import type { Metadata } from "next";
import { StaffAnnouncementsPage } from "@/features/announcements/StaffAnnouncementsPage";

export const metadata: Metadata = { title: "Announcements · Apptitude" };

export default function SuperadminAnnouncementsPage() {
  return <StaffAnnouncementsPage />;
}
