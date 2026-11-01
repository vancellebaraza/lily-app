import { PublicLayout } from "@/components/layout/PublicLayout";

/** Public pages that work whether or not someone is signed in, such as email links. */
export default function OpenLayout({ children }: { children: React.ReactNode }) {
  return <PublicLayout>{children}</PublicLayout>;
}
