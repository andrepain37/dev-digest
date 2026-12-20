import type { CSSProperties } from "react";

/** Co-located styles for RunStatus (extracted from inline styles). */
export const s = {
  row: {
    display: "flex", alignItems: "baseline", flexWrap: "wrap", gap: "4px 12px",
    padding: "10px 0", borderTop: "1px solid var(--border)", fontSize: 13,
  } satisfies CSSProperties,
  stage: { flex: "1 1 220px", overflowWrap: "anywhere", color: "var(--text-secondary)" } satisfies CSSProperties,
  timer: { fontVariantNumeric: "tabular-nums", color: "var(--accent)" } satisfies CSSProperties,
  wrap: { marginBottom: 10 } satisfies CSSProperties,
} as const;
