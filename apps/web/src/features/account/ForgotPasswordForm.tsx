"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import Link from "next/link";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { buttonClass, Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { TextField } from "@/components/ui/TextField";
import { api, ApiError } from "@/lib/api";
import { showApiError } from "@/features/auth/apiErrors";
import { forgotSchema, type ForgotValues } from "./schemas";

export function ForgotPasswordForm() {
  const [sent, setSent] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<ForgotValues>({ resolver: zodResolver(forgotSchema) });

  async function onSubmit(values: ForgotValues) {
    setFormError(null);
    try {
      await api.resetRequest(values.email);
      setSent(true);
    } catch (error) {
      if (error instanceof ApiError && error.status === 429) {
        setFormError("You’ve asked too many times. Please wait an hour and try again.");
        return;
      }
      setFormError(showApiError(error, setError, ["email"]));
    }
  }

  if (sent) {
    return (
      <Card className="rise-in flex flex-col gap-4" role="status">
        <h1 className="text-headline font-semibold">Check your email</h1>
        <p className="text-ink-soft">
          If that account exists, we sent a link to reset the password.
        </p>
        <Link href="/login" className={buttonClass("secondary")}>
          Back to log in
        </Link>
      </Card>
    );
  }

  return (
    <Card className="rise-in flex flex-col gap-6">
      <div className="flex flex-col gap-1">
        <h1 className="text-display font-semibold">Forgot your password?</h1>
        <p className="text-ink-soft">Enter your email and we’ll send you a link.</p>
      </div>
      <form onSubmit={handleSubmit(onSubmit)} noValidate className="flex flex-col gap-5">
        {formError ? (
          <p role="alert" className="rounded-control bg-danger-tint p-4 text-small text-danger">
            {formError}
          </p>
        ) : null}
        <TextField
          label="Email"
          type="email"
          autoComplete="email"
          inputMode="email"
          error={errors.email?.message}
          {...register("email")}
        />
        <Button type="submit" loading={isSubmitting}>
          Send link
        </Button>
      </form>
      <p className="text-center text-small">
        <Link href="/login" className="inline-flex min-h-touch items-center font-medium text-accent underline">
          Back to log in
        </Link>
      </p>
    </Card>
  );
}
