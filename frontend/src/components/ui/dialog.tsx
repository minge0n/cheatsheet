import { Close, Content, Description, Overlay, Portal, Root, Title } from "@radix-ui/react-dialog";
import { X } from "lucide-react";
import type { ComponentProps, ReactElement, ReactNode } from "react";
import { cn } from "../../lib/utils";

export type DialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: ReactNode;
  description?: ReactNode;
  closeLabel: string;
  side?: "center" | "right";
  className?: string;
  children: ReactNode;
};

export function Dialog({
  open,
  onOpenChange,
  title,
  description,
  closeLabel,
  side = "center",
  className,
  children,
}: DialogProps): ReactElement {
  const placement =
    side === "right"
      ? "inset-y-0 right-0 h-dvh w-full max-w-3xl border-l data-[state=open]:animate-[sheet-in_220ms_cubic-bezier(0.32,0.72,0,1)]"
      : "top-1/2 left-1/2 max-h-[min(90dvh,52rem)] w-[calc(100%-1.25rem)] max-w-2xl -translate-x-1/2 -translate-y-1/2 rounded-xl border sm:w-[calc(100%-2rem)] data-[state=open]:animate-[dialog-in_180ms_cubic-bezier(0.16,1,0.3,1)]";

  return (
    <Root open={open} onOpenChange={onOpenChange}>
      <Portal>
        <Overlay className="fixed inset-0 z-50 bg-black/40 backdrop-blur-[2px] data-[state=open]:animate-[fade-in_150ms_ease-out]" />
        <Content
          className={cn(
            "fixed z-50 flex flex-col border-border bg-popover text-popover-foreground shadow-2xl outline-none",
            placement,
            className
          )}
        >
          <div className="flex items-start justify-between gap-4 border-b border-border px-4 py-3.5 sm:px-5 sm:py-4">
            <div className="flex min-w-0 flex-col gap-1">
              <Title className="text-base font-semibold tracking-tight">{title}</Title>
              {description === undefined ? (
                <Description className="sr-only">{title}</Description>
              ) : (
                <Description className="text-sm text-muted-foreground">{description}</Description>
              )}
            </div>
            <Close
              aria-label={closeLabel}
              className="-mt-1 -mr-2 inline-flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
            >
              <X className="size-4" aria-hidden="true" />
            </Close>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto px-4 pt-4 pb-[max(1rem,env(safe-area-inset-bottom))] sm:px-5">
            {children}
          </div>
        </Content>
      </Portal>
    </Root>
  );
}

export function DialogFooter({ className, ...props }: ComponentProps<"div">): ReactElement {
  return (
    <div
      className={cn(
        "mt-4 flex flex-wrap items-center justify-end gap-2 max-sm:[&>button]:min-w-0 max-sm:[&>button]:flex-1",
        className
      )}
      {...props}
    />
  );
}
