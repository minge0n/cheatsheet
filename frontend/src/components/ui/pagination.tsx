import { ChevronLeft, ChevronRight, MoreHorizontal } from "lucide-react";
import type { ComponentProps, ReactElement } from "react";
import { t } from "../../lib/i18n";
import type { UiLocale } from "../../lib/types";
import { cn } from "../../lib/utils";
import { type ButtonProps, buttonVariants } from "./button";

export function Pagination({ className, ...props }: ComponentProps<"nav">): ReactElement {
  return (
    <nav
      data-slot="pagination"
      className={cn("mx-auto flex w-full justify-center", className)}
      {...props}
    />
  );
}

export function PaginationContent({ className, ...props }: ComponentProps<"ul">): ReactElement {
  return (
    <ul
      data-slot="pagination-content"
      className={cn("flex flex-row items-center gap-1", className)}
      {...props}
    />
  );
}

export function PaginationItem(props: ComponentProps<"li">): ReactElement {
  return <li data-slot="pagination-item" {...props} />;
}

export type PaginationButtonProps = Omit<ButtonProps, "asChild" | "variant"> & {
  isActive?: boolean;
};

export function PaginationButton({
  className,
  isActive = false,
  size = "icon",
  ...props
}: PaginationButtonProps): ReactElement {
  return (
    <button
      type="button"
      aria-current={isActive ? "page" : undefined}
      data-slot="pagination-link"
      data-active={isActive}
      className={cn(
        buttonVariants({ variant: isActive ? "outline" : "ghost", size }),
        "tabular-nums",
        className
      )}
      {...props}
    />
  );
}

export const PaginationLink = PaginationButton;

export function PaginationPrevious({
  className,
  label,
  ...props
}: Omit<PaginationButtonProps, "children"> & { label: string }): ReactElement {
  return (
    <PaginationButton
      aria-label={label}
      size="default"
      className={cn("gap-1 px-2.5 sm:pl-2", className)}
      {...props}
    >
      <ChevronLeft aria-hidden="true" />
      <span className="hidden sm:block">{label}</span>
    </PaginationButton>
  );
}

export function PaginationNext({
  className,
  label,
  ...props
}: Omit<PaginationButtonProps, "children"> & { label: string }): ReactElement {
  return (
    <PaginationButton
      aria-label={label}
      size="default"
      className={cn("gap-1 px-2.5 sm:pr-2", className)}
      {...props}
    >
      <span className="hidden sm:block">{label}</span>
      <ChevronRight aria-hidden="true" />
    </PaginationButton>
  );
}

export function PaginationEllipsis({ className, ...props }: ComponentProps<"span">): ReactElement {
  return (
    <span
      aria-hidden="true"
      data-slot="pagination-ellipsis"
      className={cn("flex size-9 items-center justify-center text-muted-foreground", className)}
      {...props}
    >
      <MoreHorizontal className="size-4" />
    </span>
  );
}

type PageSlot =
  | { kind: "page"; page: number; compactHidden: boolean }
  | { kind: "ellipsis"; key: string };

function pageSlots(page: number, totalPages: number): Array<PageSlot> {
  const pages = new Set<number>([1, totalPages, page - 1, page, page + 1]);
  if (page <= 3) {
    pages.add(2);
    pages.add(3);
    pages.add(4);
  }
  if (page >= totalPages - 2) {
    pages.add(totalPages - 1);
    pages.add(totalPages - 2);
    pages.add(totalPages - 3);
  }
  const sorted = [...pages]
    .filter((value) => value >= 1 && value <= totalPages)
    .sort((a, b) => a - b);
  const slots: Array<PageSlot> = [];
  let previous = 0;
  for (const value of sorted) {
    if (value - previous > 1) {
      slots.push({ kind: "ellipsis", key: `ellipsis-${previous}` });
    }
    slots.push({
      kind: "page",
      page: value,
      compactHidden: value !== page && value !== 1 && value !== totalPages,
    });
    previous = value;
  }

  return slots;
}

export type PaginationBarProps = {
  locale: UiLocale;
  page: number;
  totalPages: number;
  onPageChange: (page: number) => void;
  className?: string;
};

export function PaginationBar({
  locale,
  page,
  totalPages,
  onPageChange,
  className,
}: PaginationBarProps): ReactElement {
  return (
    <Pagination aria-label={t(locale, "paginationLabel")} className={className}>
      <PaginationContent>
        <PaginationItem>
          <PaginationPrevious
            label={t(locale, "previousPage")}
            disabled={page <= 1}
            onClick={() => onPageChange(page - 1)}
          />
        </PaginationItem>
        {pageSlots(page, totalPages).map((slot) =>
          slot.kind === "ellipsis" ? (
            <PaginationItem key={slot.key}>
              <PaginationEllipsis />
            </PaginationItem>
          ) : (
            <PaginationItem
              key={slot.page}
              className={slot.compactHidden ? "hidden sm:list-item" : undefined}
            >
              <PaginationButton
                isActive={slot.page === page}
                onClick={() => onPageChange(slot.page)}
                className="size-10 sm:size-9"
              >
                {slot.page}
              </PaginationButton>
            </PaginationItem>
          )
        )}
        <PaginationItem>
          <PaginationNext
            label={t(locale, "nextPage")}
            disabled={page >= totalPages}
            onClick={() => onPageChange(page + 1)}
          />
        </PaginationItem>
      </PaginationContent>
    </Pagination>
  );
}
