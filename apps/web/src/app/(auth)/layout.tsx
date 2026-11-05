import { Suspense } from "react";
import { AuthShell } from "@/components/layout/AuthShell";
import { AuthCard } from "@/features/auth/AuthCard";
import { GuestOnly } from "@/features/auth/guards";
import { editorial } from "@/lib/editorialFont";

/**
 * Login and signup share one shell and one card, so switching tabs keeps the photo and the frame
 * in place. The pages only set the title and the address. Their own output is not shown: the card
 * picks the form from the address and keeps it in step as the person switches.
 */
export default function AuthGroupLayout({ children }: { children: React.ReactNode }) {
  void children;
  return (
    <div className={editorial.variable}>
      <AuthShell>
        <GuestOnly embedded>
          {/* useSearchParams (for ?role=) needs a Suspense boundary in a static page. */}
          <Suspense
            fallback={
              <p role="status" className="sr-only">
                Loading…
              </p>
            }
          >
            <AuthCard />
          </Suspense>
        </GuestOnly>
      </AuthShell>
    </div>
  );
}
