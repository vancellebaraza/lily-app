"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useForm, useWatch } from "react-hook-form";
import { Button } from "@/components/ui/Button";
import { MailIcon, PhoneIcon, UserIcon } from "@/components/ui/icons";
import { PasswordField } from "@/components/ui/PasswordField";
import { TextField } from "@/components/ui/TextField";
import { api } from "@/lib/api";
import { normalisePhone } from "@/lib/format";
import { showApiError } from "./apiErrors";
import { homeFor } from "./routes";
import { MIN_PASSWORD_LENGTH, signupSchema, type SignupValues } from "./schemas";
import { useSession } from "./session";

const FIELDS = ["role", "full_name", "email", "phone", "password"] as const;

const roleOptions = [
  { value: "seeker", title: "Job seeker" },
  { value: "employer", title: "Employer" },
] as const;

type Role = (typeof roleOptions)[number]["value"];

/** Reads ?role=seeker or ?role=employer from a link. Anything else is ignored. */
export function roleFromParam(value: string | null | undefined): Role | undefined {
  return value === "seeker" || value === "employer" ? value : undefined;
}

/** The signup form. The card, tabs and footer line around it live in AuthCard. */
export function SignupForm({ defaultRole }: { defaultRole?: Role }) {
  const router = useRouter();
  const { setUser } = useSession();
  const [formError, setFormError] = useState<string | null>(null);

  const {
    register,
    handleSubmit,
    setError,
    control,
    formState: { errors, isSubmitting },
  } = useForm<SignupValues>({
    resolver: zodResolver(signupSchema),
    defaultValues: { role: defaultRole ?? "seeker" },
  });
  const role = useWatch({ control, name: "role" });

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
    <div className="flex min-w-0 flex-col gap-6">
      <div className="auth-head flex flex-col gap-2">
        <h1 className="font-editorial text-auth-heading font-normal text-ink lg:text-auth-heading-lg">Create your account</h1>
        <p className="text-ink-soft">It takes a minute.</p>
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

        <fieldset
          className="flex min-w-0 flex-col gap-1.5"
          aria-describedby={errors.role ? "role-error" : undefined}
        >
          <legend className="mb-1.5 text-small font-medium">I am a</legend>
          <div className="relative grid grid-cols-2 rounded-control border border-line bg-canvas p-1">
            {/* The thumb slides under the chosen option. It only moves with transform. */}
            <span
              aria-hidden="true"
              className="absolute inset-y-1 left-1 w-[calc(50%-0.25rem)] rounded-[0.625rem] bg-surface shadow-card transition-transform duration-(--motion-duration) ease-calm"
              style={{ transform: role === "employer" ? "translateX(100%)" : "translateX(0)" }}
            />
            {roleOptions.map((option) => (
              <label
                key={option.value}
                className="press relative flex min-h-touch cursor-pointer items-center justify-center rounded-[0.625rem] px-2 text-center whitespace-nowrap font-medium text-ink-soft outline-offset-2 has-checked:text-ink has-focus-visible:[outline:var(--focus-ring)]"
              >
                <input type="radio" value={option.value} className="sr-only" {...register("role")} />
                {option.title}
              </label>
            ))}
          </div>
          {errors.role ? (
            <p id="role-error" className="text-small text-danger">
              {errors.role.message}
            </p>
          ) : null}
        </fieldset>

        <TextField
          label="Full name"
          autoComplete="name"
          icon={<UserIcon />}
          error={errors.full_name?.message}
          {...register("full_name")}
        />
        <TextField
          label="Email"
          type="email"
          autoComplete="email"
          inputMode="email"
          icon={<MailIcon />}
          error={errors.email?.message}
          {...register("email")}
        />
        <TextField
          label="Phone number"
          type="tel"
          autoComplete="tel"
          inputMode="tel"
          icon={<PhoneIcon />}
          hint="For example 0712 345 678"
          error={errors.phone?.message}
          {...register("phone")}
        />
        <PasswordField
          label="Password"
          autoComplete="new-password"
          hint={`At least ${MIN_PASSWORD_LENGTH} characters`}
          error={errors.password?.message}
          {...register("password")}
        />

        <Button type="submit" loading={isSubmitting} size="lg" className="w-full">
          Create account
        </Button>
      </form>
    </div>
  );
}
