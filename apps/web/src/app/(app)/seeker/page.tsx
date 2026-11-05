import type { Metadata } from "next";
import { SeekerHome } from "@/features/seeker/SeekerHome";

export const metadata: Metadata = { title: "Home · Lily" };

export default function SeekerHomePage() {
  return <SeekerHome />;
}
