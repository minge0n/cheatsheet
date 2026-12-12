import { Content, Portal, Provider, Root, Trigger } from "@radix-ui/react-tooltip";
import type { ComponentProps, ReactElement } from "react";
import { cn } from "../../lib/utils";

export function TooltipProvider({
  delayDuration = 300,
  ...props
}: ComponentProps<typeof Provider>): ReactElement {
  return <Provider delayDuration={delayDuration} {...props} />;
}

export function Tooltip(props: ComponentProps<typeof Root>): ReactElement {
  return (
    <TooltipProvider>
      <Root {...props} />
    </TooltipProvider>
  );
}

export const TooltipTrigger = Trigger;

export function TooltipContent({
  className,
  sideOffset = 6,
  children,
  ...props
}: ComponentProps<typeof Content>): ReactElement {
  return (
    <Portal>
      <Content
        sideOffset={sideOffset}
        className={cn(
          "z-50 max-w-xs rounded-md bg-primary px-2.5 py-1.5 text-xs text-balance text-primary-foreground shadow-md data-[state=delayed-open]:animate-[fade-in_120ms_ease-out]",
          className
        )}
        {...props}
      >
        {children}
      </Content>
    </Portal>
  );
}
