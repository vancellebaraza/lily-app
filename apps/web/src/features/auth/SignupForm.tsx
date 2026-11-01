"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { TextField } from "@/components/ui/TextField";
import { api } from "@/lib/api";
import { normalisePhone } from "@/lib/format";
import { showApiError } from "./apiErrors";
import { homeFor } from "./routes";
import { MIN_PASSWORD_LENGTH, signupSchema, type SignupValues } from "./schemas";
import { useSession } from "./session";

const FIELDS = ["role", "full_name", "email", "phone", "password"] as const;

const roleOptions = [
  { value: "seeker", title: "I’m looking for work", note: "Find jobs and apply." },
  { value: "employer", title: "I’m hiring", note: "Post jobs and find people." },
] as const;

export function SignupForm() {
  const router = useRouter();
  const { setUser } = useSession();
  const [formError, setFormError] = useState<string | null>(null);

  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<SignupValues>({ resolver: zodResolver(signupSchema) });

  async function onSubmit(values: SignupValues) {
    setFormError(null);
    const phone = normalisePhone(values.phone);
    if (!phone) return; // The schema already blocks this.
    try {
      const { user } = await api.signup({ ...values, phone, email: values.email.trim() });
      setUser(user);
      router.replace(homeFor(user));
    } catch (error) {
      setFormError(showApiError(error, setError, FIELDS));
    }
  }

  return (
    <Card className="rise-in flex flex-col gap-6">
      <div className="flex flex-col gap-1">
        <h1 className="text-display font-semibold">Create your account</h1>
        <p className="text-ink-soft">It takes a minute.</p>
      </div>

      <form onSubmit={handleSubmit(onSubmit)} noValidate className="flex flex-col gap-5">
        {formError ? (
          <p role="alert" className="rounded-control bg-danger-tint p-4 text-small text-danger">
            {formError}
          </p>
        ) : null}

        <fieldset className="flex flex-col gap-2" aria-describedby={errors.role ? "role-error" : undefined}>
          <legend className="mb-1.5 text-small font-medium">How will you use Lily?</legend>
          {roleOptions.map((option) => (
            <label
              key={option.value}
              className="flex min-h-touch cursor-pointer items-start gap-3 rounded-control border border-line bg-surface p-4 has-checked:border-accent has-checked:bg-accent-tint"
            >
              <input
                type="radio"
                value={option.value}
                className="mt-1 size-5 accent-accent"
                {...register("role")}
              />
              <span className="flex flex-col">
                <span className="font-medium">{option.title}</span>
                <span className="text-small text-ink-soft">{option.note}</span>
              </span>
            </label>
          ))}
          {errors.role ? (
            <p id="role-error" className="text-small text-danger">
              {errors.role.message}
            </p>
          ) : null}
        </fieldset>

        <TextField
          label="Full name"
          autoComplete="name"
          error={errors.full_name?.message}
          {...register("full_name")}
        />
        <TextField
          label="Email"
          type="email"
          autoComplete="email"
          inputMode="email"
          error={errors.email?.message}
          {...register("email")}
        />
        <TextField
          label="Phone number"
          type="tel"
          autoComplete="tel"
          inputMode="tel"
          hint="For example 0712 345 678"
          error={errors.phone?.message}
          {...register("phone")}
        />
        <TextField
          label="Password"
          type="password"
          autoComplete="new-password"
          hint={`At least ${MIN_PASSWORD_LENGTH} characters`}
          error={errors.password?.message}
          {...register("password")}
        />

        <Button type="submit" loading={isSubmitting}>
          Create account
        </Button>
      </form>

      <p className="text-center text-small text-ink-soft">
        Already have an account?{" "}
        <Link href="/login" className="inline-flex min-h-touch items-center font-medium text-accent underline">
          Log in
        </Link>
      </p>
    </Card>
  );
}
