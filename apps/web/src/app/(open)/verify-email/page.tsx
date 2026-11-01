import type { Metadata } from "next";
import { VerifyEmail } from "@/features/account/VerifyEmail";

export const metadata: Metadata = { title: "Verify email · Lily" };

export default function Page() {
  return <VerifyEmail />;
}
