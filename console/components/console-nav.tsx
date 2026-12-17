import Link from "next/link";

import { SignOutButton } from "@/app/cabinets/sign-out-button";
import { cn } from "@/lib/utils";

const LINKS = [
  { key: "cabinets", href: "/cabinets", label: "Cabinets" },
  { key: "utilisation", href: "/utilisation", label: "Utilisation" },
  { key: "journal", href: "/journal", label: "Journal des accès" },
  { key: "retours", href: "/retours", label: "Retours" },
  { key: "nouveautes", href: "/nouveautes", label: "Nouveautés" },
] as const;

export const consoleLinkClass =
  "inline-flex min-h-11 items-center rounded-md border border-border px-3 py-2 text-sm hover:bg-muted/50";

/** The console's whole navigation: a few links that wrap at 320 px rather than hide behind a menu (FR-7: no clinic chrome). */
export function ConsoleNav({ current }: { current: (typeof LINKS)[number]["key"] }) {
  return (
    <nav aria-label="Console" className="flex flex-wrap items-center gap-2">
      {LINKS.map((link) => (
        <Link
          key={link.key}
          href={link.href}
          aria-current={link.key === current ? "page" : undefined}
          className={cn(consoleLinkClass, link.key === current && "bg-primary text-primary-foreground hover:bg-primary/90")}
        >
          {link.label}
        </Link>
      ))}
      <SignOutButton />
    </nav>
  );
}
