import { Content, List, Root, Trigger } from "@radix-ui/react-tabs";
import type { ComponentProps, ReactElement } from "react";
import { cn } from "../../lib/utils";

export function Tabs({ className, ...props }: ComponentProps<typeof Root>): ReactElement {
  return <Root className={cn("flex flex-col gap-2", className)} {...props} />;
}

export function TabsList({ className, ...props }: ComponentProps<typeof List>): ReactElement {
  return (
    <List
      className={cn(
        "inline-flex w-fit items-center rounded-md border border-border bg-muted p-0.5 text-muted-foreground",
        className
      )}
      {...props}
    />
  );
}

export function TabsTrigger({ className, ...props }: ComponentProps<typeof Trigger>): ReactElement {
  return (
    <Trigger
      className={cn(
        "inline-flex h-7 shrink-0 cursor-pointer items-center justify-center gap-1.5 whitespace-nowrap rounded px-2.5 text-xs font-medium transition-colors outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50 data-[state=active]:bg-background data-[state=active]:text-foreground data-[state=active]:shadow-sm [&_svg]:size-3.5 [&_svg]:shrink-0",
        className
      )}
      {...props}
    />
  );
}

export function TabsContent({ className, ...props }: ComponentProps<typeof Content>): ReactElement {
  return <Content className={cn("outline-none", className)} {...props} />;
}
