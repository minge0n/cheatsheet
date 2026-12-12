import { Indicator, Root } from "@radix-ui/react-checkbox";
import { Check, Minus } from "lucide-react";
import type { ComponentProps, ReactElement } from "react";
import { cn } from "../../lib/utils";

export function Checkbox({
  className,
  checked,
  ...props
}: ComponentProps<typeof Root>): ReactElement {
  return (
    <Root
      checked={checked}
      className={cn(
        "peer inline-flex size-4 shrink-0 cursor-pointer items-center justify-center rounded-[4px] border border-input bg-background shadow-xs outline-none transition-[background-color,border-color,box-shadow] focus-visible:ring-2 focus-visible:ring-ring/40 disabled:cursor-not-allowed disabled:opacity-50 data-[state=checked]:border-[var(--ring)] data-[state=checked]:bg-[var(--ring)] data-[state=checked]:text-white data-[state=indeterminate]:border-[var(--ring)] data-[state=indeterminate]:bg-[var(--ring)] data-[state=indeterminate]:text-white",
        className
      )}
      {...props}
    >
      <Indicator className="flex items-center justify-center text-current">
        {checked === "indeterminate" ? (
          <Minus className="size-3.5" strokeWidth={3} aria-hidden="true" />
        ) : (
          <Check className="size-3.5" strokeWidth={3} aria-hidden="true" />
        )}
      </Indicator>
    </Root>
  );
}
