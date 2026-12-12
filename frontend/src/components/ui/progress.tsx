import { Indicator, Root } from "@radix-ui/react-progress";
import type { ComponentProps, ReactElement } from "react";
import { cn } from "../../lib/utils";

export function Progress({
  className,
  value,
  ...props
}: ComponentProps<typeof Root>): ReactElement {
  const percent = typeof value === "number" ? Math.min(Math.max(value, 0), 100) : 0;

  return (
    <Root
      value={value}
      className={cn("relative h-1.5 w-full overflow-hidden rounded-full bg-muted", className)}
      {...props}
    >
      <Indicator
        className="h-full w-full flex-1 rounded-full bg-[var(--ring)] transition-transform duration-500 ease-out"
        style={{ transform: `translateX(-${100 - percent}%)` }}
      />
    </Root>
  );
}
