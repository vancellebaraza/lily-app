"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { Button } from "@/components/ui/Button";
import { ArrowRightIcon, MailIcon } from "@/components/ui/icons";
import { PasswordField } from "@/components/ui/PasswordField";
import { TextField } from "@/components/ui/TextField";
import { api } from "@/lib/api";
import { showApiError } from "./apiErrors";
import { homeFor } from "./routes";
import { loginSchema, type LoginValues } from "./schemas";
import { useSession } from "./session";

/** The login form. The card, tabs and footer line around it live in AuthCard. */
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
    <div className="flex min-w-0 flex-col gap-6">
      <div className="auth-head flex flex-col gap-2">
        <h1 className="font-editorial text-auth-heading font-normal text-ink lg:text-auth-heading-lg">Welcome back</h1>
        <p className="text-ink-soft">Sign in to continue.</p>
      </div>

      <form onSubmit={handleSubmit(onSubmit)} noValidate className="auth-form flex flex-col gap-5">
        {formError ? (
          <p
            role="alert"
            className="rise-in rounded-control bg-danger-tint p-4 text-small [overflow-wrap:anywhere] text-danger"
          >
            {formError}
          </p>
        ) : null}
        <TextField
          label="Email"
          type="email"
          autoComplete="email"
          inputMode="email"
          icon={<MailIcon />}
          error={errors.email?.message}
          {...register("email")}
        />
        <div className="flex flex-col gap-1">
          <PasswordField
            label="Password"
            autoComplete="current-password"
            error={errors.password?.message}
            {...register("password")}
          />
          <Link
            href="/forgot-password"
            className="-mb-2 inline-flex min-h-touch items-center self-end text-small font-medium text-accent underline"
          >
            Forgot your password?
          </Link>
        </div>
        <Button type="submit" loading={isSubmitting} size="lg" className="w-full">
          Sign In
          <ArrowRightIcon />
        </Button>
      </form>
    </div>
  );
}
