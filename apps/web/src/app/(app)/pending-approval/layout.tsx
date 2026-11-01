import { PendingGate } from "@/features/auth/guards";

export default function PendingLayout({ children }: { children: React.ReactNode }) {
  return <PendingGate>{children}</PendingGate>;
}
