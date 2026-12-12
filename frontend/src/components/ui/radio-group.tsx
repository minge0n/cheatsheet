import { Indicator, Item, Root } from "@radix-ui/react-radio-group";
import type { ComponentProps, ReactElement } from "react";
import { cn } from "../../lib/utils";

export function RadioGroup({ className, ...props }: ComponentProps<typeof Root>): ReactElement {
  return <Root className={cn("grid gap-2", className)} {...props} />;
}

export function RadioGroupItem({
  className,
  ...props
}: ComponentProps<typeof Item>): ReactElement {
  return (
    <Item
      className={cn(
        "inline-flex aspect-square size-4 shrink-0 cursor-pointer items-center justify-center rounded-full border border-input bg-background shadow-xs outline-none transition-[border-color,box-shadow] focus-visible:ring-2 focus-visible:ring-ring/40 disabled:cursor-not-allowed disabled:opacity-50 data-[state=checked]:border-[var(--ring)]",
        className
      )}
      {...props}
    >
      <Indicator className="flex items-center justify-center">
        <span className="size-2 rounded-full bg-[var(--ring)]" />
      </Indicator>
    </Item>
  );
}
