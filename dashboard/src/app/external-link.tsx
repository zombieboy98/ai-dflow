import type { ReactNode } from "react";

export function ExternalLink({
  children,
  className,
  href,
}: Readonly<{ children: ReactNode; className?: string; href: string }>) {
  return (
    <a
      className={className}
      href={href}
      target="_blank"
      rel="noopener noreferrer"
    >
      {children}
    </a>
  );
}
