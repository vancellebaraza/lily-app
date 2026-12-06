import type { InputHTMLAttributes, ReactNode, Ref } from "react";
import { useId } from "react";

type TextFieldProps = Omit<InputHTMLAttributes<HTMLInputElement>, "id"> & {
  label: string;
  /** Message shown under the field. Setting it marks the field as invalid. */
  error?: string;
  /** Short help shown under the label when there is no error. */
  hint?: string;
  /** A decorative icon at the start of the field. Pass an icon, not text. */
  icon?: ReactNode;
  /** Something pressable at the end of the field, such as a show-password button. */
  trailing?: ReactNode;
  ref?: Ref<HTMLInputElement>;
};

export function TextField({
  label,
  error,
  hint,
  icon,
  trailing,
  className = "",
  ref,
  ...rest
}: TextFieldProps) {
  const id = useId();
  const hintId = `${id}-hint`;
  const errorId = `${id}-error`;
  const describedBy = error ? errorId : hint ? hintId : undefined;

  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <label htmlFor={id} className="text-small font-medium text-ink">
        {label}
      </label>
      <div className="relative">
        {icon ? (
          <span className="pointer-events-none absolute inset-y-0 left-4 flex items-center text-ink-soft">
            {icon}
          </span>
        ) : null}
        <input
          id={id}
          ref={ref}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy}
          className={
            "min-h-control w-full rounded-control border bg-surface px-4 text-body text-ink " +
            "transition-colors duration-(--motion-duration) ease-calm " +
            (icon ? "pl-12 " : "") +
            (trailing ? "pr-14 " : "") +
            (error ? "border-danger " : "border-line ") +
            className
          }
          {...rest}
        />
        {trailing ? <span className="absolute inset-y-0 right-0 flex items-center">{trailing}</span> : null}
      </div>
      {error ? (
        <p id={errorId} className="text-small [overflow-wrap:anywhere] text-danger">
          {error}
        </p>
      ) : hint ? (
        <p id={hintId} className="text-small text-ink-soft">
          {hint}
        </p>
      ) : null}
    </div>
  );
}
