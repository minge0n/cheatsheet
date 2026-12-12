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
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-5 px-4 py-5 sm:gap-6 sm:px-6 sm:py-8">
        <div className="flex flex-wrap items-end justify-between gap-3 sm:gap-4">
          <div className="flex min-w-0 flex-col gap-1">
            <h1 className="text-xl sm:text-2xl font-semibold tracking-tight text-balance">
              {title}
            </h1>
            {description !== undefined ? (
              <p className="max-w-2xl text-sm text-pretty text-muted-foreground">{description}</p>
            ) : null}
          </div>
          {actions}
        </div>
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
    <Alert variant="destructive">
      <CircleAlert aria-hidden="true" />
      <AlertDescription>{message}</AlertDescription>
    </Alert>
  );
}
