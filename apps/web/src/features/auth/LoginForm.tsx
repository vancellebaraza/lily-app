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
import { showApiError } from "./apiErrors";
import { homeFor } from "./routes";
import { loginSchema, type LoginValues } from "./schemas";
import { useSession } from "./session";

export function LoginForm() {
  const router = useRouter();
  const { setUser } = useSession();
  const [formError, setFormError] = useState<string | null>(null);

  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<LoginValues>({ resolver: zodResolver(loginSchema) });

  async function onSubmit(values: LoginValues) {
    setFormError(null);
    try {
      const { user } = await api.login(values);
      setUser(user);
      router.replace(homeFor(user));
    } catch (error) {
      setFormError(showApiError(error, setError, ["email", "password"]));
    }
  }

  return (
    <Card className="rise-in flex flex-col gap-6">
      <div className="flex flex-col gap-1">
        <h1 className="text-display font-semibold">Log in</h1>
        <p className="text-ink-soft">Welcome back.</p>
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
        <TextField
          label="Password"
          type="password"
          autoComplete="current-password"
          error={errors.password?.message}
          {...register("password")}
        />
        <Button type="submit" loading={isSubmitting}>
          Log in
        </Button>
        <Link
          href="/forgot-password"
          className="inline-flex min-h-touch items-center justify-center text-small font-medium text-accent underline"
        >
          Forgot your password?
        </Link>
      </form>

      <p className="text-center text-small text-ink-soft">
        New to Lily?{" "}
        <Link href="/signup" className="inline-flex min-h-touch items-center font-medium text-accent underline">
          Create an account
        </Link>
      </p>
    </Card>
  );
}
