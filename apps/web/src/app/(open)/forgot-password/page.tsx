import type { Metadata } from "next";
import { ForgotPasswordForm } from "@/features/account/ForgotPasswordForm";

export const metadata: Metadata = { title: "Forgot password · Apptitude" };

export default function Page() {
  return <ForgotPasswordForm />;
}
