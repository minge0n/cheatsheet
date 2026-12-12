import {
  Corner,
  Root,
  ScrollAreaScrollbar,
  ScrollAreaThumb,
  Viewport,
} from "@radix-ui/react-scroll-area";
import type { ComponentProps, ReactElement, Ref, UIEventHandler } from "react";
import { cn } from "../../lib/utils";

export type ScrollAreaProps = ComponentProps<typeof Root> & {
  viewportRef?: Ref<HTMLDivElement>;
  viewportClassName?: string;
  onViewportScroll?: UIEventHandler<HTMLDivElement>;
};

export function ScrollArea({
  className,
  children,
  viewportRef,
  viewportClassName,
  onViewportScroll,
  ...props
}: ScrollAreaProps): ReactElement {
  return (
    <Root className={cn("relative overflow-hidden", className)} {...props}>
      <Viewport
        ref={viewportRef}
        onScroll={onViewportScroll}
        className={cn(
          "size-full rounded-[inherit] outline-none focus-visible:ring-2 focus-visible:ring-ring/40 [&>div]:block!",
          viewportClassName
        )}
      >
        {children}
      </Viewport>
      <ScrollBar />
      <Corner />
    </Root>
  );
}

export function ScrollBar({
  className,
  orientation = "vertical",
  ...props
}: ComponentProps<typeof ScrollAreaScrollbar>): ReactElement {
  return (
    <ScrollAreaScrollbar
      orientation={orientation}
      className={cn(
        "flex touch-none p-px transition-colors select-none",
        orientation === "vertical"
          ? "h-full w-2.5 border-l border-l-transparent"
          : "h-2.5 flex-col border-t border-t-transparent",
        className
      )}
      {...props}
    >
      <ScrollAreaThumb className="relative flex-1 rounded-full bg-border hover:bg-muted-foreground/40" />
    </ScrollAreaScrollbar>
  );
}
