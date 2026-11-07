import type { ButtonHTMLAttributes, Ref } from "react";

type Variant = "primary" | "secondary" | "quiet";
/** `lg` is for the one main action on a screen: taller, bolder, with the press squeeze. */
type Size = "md" | "lg";

const base =
  "inline-flex min-w-touch items-center justify-center gap-2 rounded-pill px-6 " +
  "transition-colors duration-(--motion-duration) ease-calm " +
  "disabled:cursor-not-allowed disabled:opacity-60";

const sizes: Record<Size, string> = {
  md: "min-h-control text-body font-medium",
  lg: "press min-h-14 text-lead font-semibold",
};

const variants: Record<Variant, string> = {
  primary: "bg-accent text-on-accent hover:bg-accent-strong active:bg-accent-strong",
  secondary: "bg-accent-tint text-accent-strong hover:bg-hairline active:bg-hairline",
  quiet: "text-accent hover:bg-accent-tint active:bg-accent-tint",
};

/** Class names for anything that should look like a button, such as a link. */
export function buttonClass(variant: Variant = "primary", extra = "", size: Size = "md"): string {
  return `${base} ${sizes[size]} ${variants[variant]} ${extra}`.trim();
}

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: Variant;
  size?: Size;
  /** Shows a short wait message and blocks a second press. */
  loading?: boolean;
  ref?: Ref<HTMLButtonElement>;
};

export function Button({
  variant = "primary",
  size = "md",
  loading = false,
  className = "",
  children,
  disabled,
  type = "button",
  ...rest
}: ButtonProps) {
  return (
    <button
      type={type}
      className={buttonClass(variant, className, size)}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      {...rest}
    >
      {loading ? "Please wait…" : children}
    </button>
  );
}
