import { Button } from "@/components/ui/Button";
import { Wordmark } from "./Wordmark";

type AppLayoutProps = {
  /** Name shown in the header. */
  userName: string;
  /** Plain-words role, such as "Job seeker". */
  roleLabel: string;
  onLogout: () => void;
  loggingOut?: boolean;
  /** Optional strip shown under the header, such as a reminder. */
  notice?: React.ReactNode;
  children: React.ReactNode;
};

/** Frame for signed-in pages: header with who you are and a log out button. */
export function AppLayout({
  userName,
  roleLabel,
  onLogout,
  loggingOut = false,
  notice,
  children,
}: AppLayoutProps) {
  return (
    <div className="flex min-h-dvh flex-col">
      <header className="border-b border-hairline bg-surface">
        <div className="mx-auto flex min-h-header w-full max-w-page items-center justify-between gap-3 px-4">
          <Wordmark href="/" />
          <div className="flex items-center gap-2">
            <p className="hidden text-right text-small leading-tight sm:block">
              <span className="block font-medium">{userName}</span>
              <span className="block text-ink-soft">{roleLabel}</span>
            </p>
            <Button variant="quiet" onClick={onLogout} loading={loggingOut}>
              Log out
            </Button>
          </div>
        </div>
      </header>
      {notice}
      <main id="main" className="mx-auto w-full max-w-page flex-1 px-4 py-8">
        {children}
      </main>
    </div>
  );
}
