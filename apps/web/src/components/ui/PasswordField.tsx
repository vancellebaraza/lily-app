"use client";

import type { InputHTMLAttributes, Ref } from "react";
import { useState } from "react";
import { EyeIcon, EyeOffIcon, LockIcon } from "./icons";
import { TextField } from "./TextField";

type PasswordFieldProps = Omit<InputHTMLAttributes<HTMLInputElement>, "id" | "type"> & {
  label: string;
  error?: string;
  hint?: string;
  ref?: Ref<HTMLInputElement>;
};

/** A password field with a lock icon and a 44px show/hide button. */
export function PasswordField(props: PasswordFieldProps) {
  const [visible, setVisible] = useState(false);

  return (
    <TextField
      {...props}
      type={visible ? "text" : "password"}
      icon={<LockIcon />}
      trailing={
        <button
          type="button"
          // The label stays "Show password"; aria-pressed says whether it is on.
          aria-label="Show password"
          aria-pressed={visible}
          onClick={() => setVisible((value) => !value)}
          className="press inline-flex size-touch items-center justify-center rounded-control text-ink-soft hover:text-ink"
        >
          {visible ? <EyeOffIcon /> : <EyeIcon />}
        </button>
      }
    />
  );
}
