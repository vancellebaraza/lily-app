import { PublicLayout } from "@/components/layout/PublicLayout";
import { GuestOnly } from "@/features/auth/guards";

export default function PublicGroupLayout({ children }: { children: React.ReactNode }) {
  return (
    <PublicLayout>
      <GuestOnly>{children}</GuestOnly>
    </PublicLayout>
  );
}
