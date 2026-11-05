import { editorial } from "@/lib/editorialFont";

/**
 * The landing page is open to everyone, signed in or not, and draws its own top bar and footer.
 * (Login and signup have their own group, `(auth)`, with the guest-only guard.)
 */
export default function PublicGroupLayout({ children }: { children: React.ReactNode }) {
  return <div className={editorial.variable}>{children}</div>;
}
