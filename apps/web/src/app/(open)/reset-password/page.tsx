import type { Metadata } from "next";
import { ResetPasswordForm } from "@/features/account/ResetPasswordForm";

export const metadata: Metadata = { title: "Reset password · Lily" };

export default function Page() {
  return <ResetPasswordForm />;
}
