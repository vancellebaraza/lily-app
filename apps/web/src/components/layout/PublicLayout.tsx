import { Wordmark } from "./Wordmark";

/** Frame for pages anyone can open: a wordmark on top and one centred column. */
export function PublicLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-dvh flex-col">
      <header className="mx-auto flex h-header w-full max-w-page items-center px-4">
        <Wordmark />
      </header>
      <main id="main" className="mx-auto flex w-full max-w-narrow flex-1 flex-col px-4 pt-6 pb-12">
        {children}
      </main>
    </div>
  );
}
