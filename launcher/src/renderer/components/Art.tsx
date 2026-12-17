import { useState } from "react";
import { initials } from "../format";

interface Props { src?: string; title: string; kind: "portrait" | "hero"; className?: string }

/** Game artwork; a missing or broken image becomes an initials tile, never a broken-image icon. */
export function Art({ src, title, kind, className = "" }: Props) {
  const [failed, setFailed] = useState<string | null>(null);
  if (!src || failed === src) {
    return (
      <div className={`art art-fallback art-${kind} ${className}`} aria-hidden="true">
        <span className="art-initials">{initials(title)}</span>
      </div>
    );
  }
  return (
    <img
      className={`art art-${kind} ${className}`}
      src={src}
      alt=""
      draggable={false}
      decoding="async"
      loading="lazy"
      onError={() => setFailed(src)}
    />
  );
}
