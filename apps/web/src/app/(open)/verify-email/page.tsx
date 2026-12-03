import type { Metadata } from "next";
import { VerifyEmail } from "@/features/account/VerifyEmail";

export const metadata: Metadata = { title: "Verify email · Apptitude" };

export default function Page() {
  return <VerifyEmail />;
}
