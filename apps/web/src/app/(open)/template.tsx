import { PageEnter } from "@/components/layout/PageEnter";

/** Fades each email-link page in. The wordmark header lives in the layout above. */
export default function OpenTemplate({ children }: { children: React.ReactNode }) {
  return <PageEnter>{children}</PageEnter>;
}
