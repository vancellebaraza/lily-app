import { z } from "zod";
import { MIN_PASSWORD_LENGTH } from "@/features/auth/schemas";

export const forgotSchema = z.object({
  email: z
    .string()
    .trim()
    .min(1, "Enter your email.")
    .regex(/^[^\s@]+@[^\s@]+\.[^\s@]+$/, "Enter a valid email address."),
});

export const resetSchema = z.object({
  new_password: z
    .string()
    .min(MIN_PASSWORD_LENGTH, `Use at least ${MIN_PASSWORD_LENGTH} characters.`),
});

export type ForgotValues = z.infer<typeof forgotSchema>;
export type ResetValues = z.infer<typeof resetSchema>;
