import Link from "next/link";
import { buttonClass } from "@/components/ui/Button";

export default function Welcome() {
  return (
    <div className="rise-in flex flex-1 flex-col justify-center gap-8 py-8">
      <div className="flex flex-col gap-3">
        <h1 className="text-display font-semibold">Find work. Find people to hire.</h1>
        <p className="text-lead text-ink-soft">Lily connects job seekers and employers across Kenya.</p>
      </div>
      <div className="flex flex-col gap-3">
        <Link href="/signup" className={buttonClass("primary")}>
          Create an account
        </Link>
        <Link href="/login" className={buttonClass("secondary")}>
          Log in
        </Link>
      </div>
    </div>
  );
}
