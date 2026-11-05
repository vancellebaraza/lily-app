import { SignedInShell } from "@/features/auth/guards";
import { editorial } from "@/lib/editorialFont";

/** The serif is loaded for the signed-in routes too; it is used only for the welcome heading on the seeker home. */
export default function SignedInLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className={editorial.variable}>
      <SignedInShell>{children}</SignedInShell>
    </div>
  );
}
