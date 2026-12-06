import { RoleGate } from "@/features/auth/guards";

/** Superadmins only. Anyone else is sent to their own home. */
export default function SuperadminLayout({ children }: { children: React.ReactNode }) {
  return <RoleGate role="superadmin">{children}</RoleGate>;
}
