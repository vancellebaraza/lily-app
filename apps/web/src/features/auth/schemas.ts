import { z } from "zod";
import { normalisePhone } from "@/lib/format";

export const MIN_PASSWORD_LENGTH = 10;

const email = z
  .string()
  .trim()
  .min(1, "Enter your email.")
  .regex(/^[^\s@]+@[^\s@]+\.[^\s@]+$/, "Enter a valid email address.");

export const loginSchema = z.object({
  email,
  password: z.string().min(1, "Enter your password."),
});

export const signupSchema = z.object({
  role: z.enum(["seeker", "employer"], { error: "Choose how you will use Apptitude." }),
  full_name: z.string().trim().min(1, "Enter your full name."),
  email,
  phone: z
    .string()
    .trim()
    .min(1, "Enter your phone number.")
    .refine((value) => normalisePhone(value) !== null, "Enter a valid Kenyan phone number."),
  password: z
    .string()
    .min(MIN_PASSWORD_LENGTH, `Use at least ${MIN_PASSWORD_LENGTH} characters.`),
});

export type LoginValues = z.infer<typeof loginSchema>;
export type SignupValues = z.infer<typeof signupSchema>;
