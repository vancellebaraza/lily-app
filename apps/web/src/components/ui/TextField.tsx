import type { InputHTMLAttributes, Ref } from "react";
import { useId } from "react";

type TextFieldProps = Omit<InputHTMLAttributes<HTMLInputElement>, "id"> & {
  label: string;
  /** Message shown under the field. Setting it marks the field as invalid. */
  error?: string;
  /** Short help shown under the label when there is no error. */
  hint?: string;
  ref?: Ref<HTMLInputElement>;
};

export function TextField({ label, error, hint, className = "", ref, ...rest }: TextFieldProps) {
  const id = useId();
  const hintId = `${id}-hint`;
  const errorId = `${id}-error`;
  const describedBy = error ? errorId : hint ? hintId : undefined;

  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-small font-medium text-ink">
        {label}
      </label>
      <input
        id={id}
        ref={ref}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy}
        className={
          "min-h-control w-full rounded-control border bg-surface px-4 text-body text-ink " +
          "transition-colors duration-(--motion-duration) ease-calm " +
          (error ? "border-danger " : "border-line ") +
          className
        }
        {...rest}
      />
      {error ? (
        <p id={errorId} className="text-small text-danger">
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
