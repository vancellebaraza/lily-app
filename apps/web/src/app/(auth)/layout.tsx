import { Suspense } from "react";
import { AuthShell } from "@/components/layout/AuthShell";
import { Card } from "@/components/ui/Card";
import { AuthCard } from "@/features/auth/AuthCard";
import { GuestOnly } from "@/features/auth/guards";

/**
 * Login and signup share one shell and one card, so switching tabs keeps the photo, the pitch
 * and the card in place. The pages only set the title and the address. Their own output is not
 * shown: the card picks the form from the address and keeps it in step as the person switches.
 */
export default function AuthGroupLayout({ children }: { children: React.ReactNode }) {
  void children;
  return (
    <AuthShell>
      <GuestOnly embedded>
        {/* useSearchParams (for ?role=) needs a Suspense boundary in a static page. */}
        <Suspense
          fallback={
            <Card role="status" className="mx-auto w-full max-w-auth text-center text-ink-soft shadow-lift">
              Loading…
            </Card>
          }
        >
          <AuthCard />
        </Suspense>
      </GuestOnly>
    </AuthShell>
  );
}
