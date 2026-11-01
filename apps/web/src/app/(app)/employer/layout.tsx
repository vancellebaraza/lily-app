import { RoleGate } from "@/features/auth/guards";

export default function EmployerLayout({ children }: { children: React.ReactNode }) {
  return <RoleGate role="employer">{children}</RoleGate>;
}
