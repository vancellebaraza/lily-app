import { PageEnter } from "@/components/layout/PageEnter";

/** Fades each signed-in page in. The header lives in the layout above, so it does not move. */
export default function AppTemplate({ children }: { children: React.ReactNode }) {
  return <PageEnter>{children}</PageEnter>;
}
