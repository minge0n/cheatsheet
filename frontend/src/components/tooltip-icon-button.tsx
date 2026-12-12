import type { ReactElement } from "react";
import { Button, type ButtonProps } from "./ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "./ui/tooltip";

export type TooltipIconButtonProps = Omit<ButtonProps, "aria-label" | "asChild"> & {
  label: string;
};

export function TooltipIconButton({
  label,
  variant = "ghost",
  size = "icon-sm",
  ...props
}: TooltipIconButtonProps): ReactElement {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button variant={variant} size={size} aria-label={label} {...props} />
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}
