import { SignedInShell } from "@/features/auth/guards";

export default function SignedInLayout({ children }: { children: React.ReactNode }) {
  return <SignedInShell>{children}</SignedInShell>;
}
