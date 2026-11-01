import type { Metadata } from "next";
import { ProfilePage } from "@/features/profile/ProfilePage";

export const metadata: Metadata = { title: "Your profile · Lily" };

export default function SeekerProfilePage() {
  return <ProfilePage />;
}
