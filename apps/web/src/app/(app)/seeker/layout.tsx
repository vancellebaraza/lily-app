import { RoleGate } from "@/features/auth/guards";

export default function SeekerLayout({ children }: { children: React.ReactNode }) {
  return <RoleGate role="seeker">{children}</RoleGate>;
}
