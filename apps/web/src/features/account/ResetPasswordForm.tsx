"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { buttonClass, Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { TextField } from "@/components/ui/TextField";
import { useToast } from "@/components/ui/Toast";
import { api, ApiError } from "@/lib/api";
import { showApiError } from "@/features/auth/apiErrors";
import { MIN_PASSWORD_LENGTH } from "@/features/auth/schemas";
import { useSession } from "@/features/auth/session";
import { resetSchema, type ResetValues } from "./schemas";
import { useUrlToken } from "./useUrlToken";

export function ResetPasswordForm() {
  const router = useRouter();
  const toast = useToast();
  const { clearUser } = useSession();
  const { ready, token } = useUrlToken();
  const [formError, setFormError] = useState<string | null>(null);
  const [badLink, setBadLink] = useState(false);

  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<ResetValues>({ resolver: zodResolver(resetSchema) });

  if (!ready) return null;

  if (!token || badLink) {
    return (
      <Card className="rise-in flex flex-col gap-4">
        <h1 className="text-headline font-semibold">This link doesn’t work</h1>
        <p className="text-ink-soft">It may have expired or already been used. Ask for a new one.</p>
        <Link href="/forgot-password" className={buttonClass("primary")}>
          Get a new link
        </Link>
      </Card>
    );
  }

  async function onSubmit(values: ResetValues) {
    setFormError(null);
    try {
      await api.resetPassword(token as string, values.new_password);
      clearUser();
      toast.show("Password changed. Log in with your new password.", "success");
      router.replace("/login");
    } catch (error) {
      if (error instanceof ApiError && error.fields.token) {
        setBadLink(true);
        return;
      }
      setFormError(showApiError(error, setError, ["new_password"]));
    }
  }

  return (
    <Card className="rise-in flex flex-col gap-6">
      <div className="flex flex-col gap-1">
        <h1 className="text-display font-semibold">Choose a new password</h1>
        <p className="text-ink-soft">You’ll be logged out on all your devices.</p>
      </div>
      <form onSubmit={handleSubmit(onSubmit)} noValidate className="flex flex-col gap-5">
        {formError ? (
          <p role="alert" className="rounded-control bg-danger-tint p-4 text-small text-danger">
            {formError}
          </p>
        ) : null}
        <TextField
          label="New password"
          type="password"
          autoComplete="new-password"
          hint={`At least ${MIN_PASSWORD_LENGTH} characters`}
          error={errors.new_password?.message}
          {...register("new_password")}
        />
        <Button type="submit" loading={isSubmitting}>
          Change password
        </Button>
      </form>
    </Card>
  );
}
