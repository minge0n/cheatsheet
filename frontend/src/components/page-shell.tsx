import { CircleAlert } from "lucide-react";
import type { ReactElement, ReactNode, Ref } from "react";
import { Alert, AlertDescription } from "./ui/alert";

export type PageShellProps = {
  title: string;
  description?: string;
  actions?: ReactNode;
  children: ReactNode;
  scrollRef?: Ref<HTMLDivElement>;
};

export function PageShell({
  title,
  description,
  actions,
  children,
  scrollRef,
}: PageShellProps): ReactElement {
  return (
    <div ref={scrollRef} className="h-full overflow-y-auto">
      <div className="mx-auto flex w-full max-w-5xl flex-col gap-6 px-5 pt-7 pb-16 sm:gap-8 sm:px-8 lg:pt-10">
        <header className="flex flex-wrap items-center justify-between gap-3 sm:gap-4">
          <div className="flex min-w-0 flex-col gap-1">
            <h1 className="text-xl font-semibold tracking-[-0.02em] text-balance sm:text-2xl">
              {title}
            </h1>
            {description !== undefined ? (
              <p className="max-w-[60ch] text-sm text-pretty text-muted-foreground">
                {description}
              </p>
            ) : null}
          </div>
          {actions}
        </header>
        {children}
      </div>
    </div>
  );
}

export function ErrorNotice({ message }: { message: string | null }): ReactElement | null {
  if (message === null) {
    return null;
  }

  return (
    <Alert variant="destructive" className="border-destructive/30 bg-destructive/5">
      <CircleAlert aria-hidden="true" />
      <AlertDescription>{message}</AlertDescription>
    </Alert>
  );
}
