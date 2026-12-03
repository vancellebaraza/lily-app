import type { Metadata } from "next";
import { ResetPasswordForm } from "@/features/account/ResetPasswordForm";

export const metadata: Metadata = { title: "Reset password · Apptitude" };

export default function Page() {
  return <ResetPasswordForm />;
}
