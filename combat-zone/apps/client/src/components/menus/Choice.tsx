import type { ReactNode } from "react";

/** A label with a row of buttons to pick from. */
export function Choice({
  label,
  children,
}: {
  readonly label: string;
  readonly children: ReactNode;
}) {
  return (
    <div className="setting" role="group" aria-label={label}>
      <span>{label}</span>
      <div className="setting-choice">{children}</div>
    </div>
  );
}
