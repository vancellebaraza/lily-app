import { RoleGate } from "@/features/auth/guards";

export default function AdminLayout({ children }: { children: React.ReactNode }) {
  return <RoleGate role="admin">{children}</RoleGate>;
}
