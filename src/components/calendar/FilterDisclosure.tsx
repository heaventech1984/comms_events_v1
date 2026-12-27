import React from "react";

export function FilterDisclosure({
  label,
  summary,
  children
}: {
  label: string;
  summary: string;
  children: React.ReactNode;
}) {
  return (
    <details className="filter-disclosure">
      <summary className="filter-disclosure-summary">
        <span>{label}</span>
        <span className="filter-disclosure-state">{summary}</span>
        <span className="filter-disclosure-toggle" aria-hidden="true" />
      </summary>
      <div className="filters" role="group" aria-label={`${label} filters`}>
        {children}
      </div>
    </details>
  );
}
