import type { Metadata } from "next";
import { RoleHome } from "@/features/auth/RoleHome";

export const metadata: Metadata = { title: "Home · Lily" };

export default function EmployerHome() {
  return <RoleHome />;
}
