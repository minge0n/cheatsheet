import type { ComponentProps, ReactElement } from "react";
import { cn } from "../../lib/utils";

export function Label({
  className,
  htmlFor,
  children,
  ...props
}: ComponentProps<"label">): ReactElement {
  return (
    <label
      htmlFor={htmlFor}
      className={cn("text-sm font-medium leading-none text-foreground select-none", className)}
      {...props}
    >
      {children}
    </label>
  );
}
