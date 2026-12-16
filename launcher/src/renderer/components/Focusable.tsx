import { useEffect, useRef, type ReactNode } from "react";

interface Props {
  focused: boolean;
  onAccept?: () => void;
  className?: string;
  children: ReactNode;
  label?: string;
  testId?: string;
  extra?: Record<string, string>;
  pressed?: boolean;
}

/**
 * A controller-focusable element. It never takes DOM focus (so Enter cannot fire twice);
 * the spatial focus model decides what is focused, and mouse clicks still work.
 */
export function Focusable({ focused, onAccept, className = "", children, label, testId, extra, pressed }: Props) {
  const ref = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (focused) ref.current?.scrollIntoView?.({ block: "nearest", inline: "nearest", behavior: "smooth" });
  }, [focused]);
  return (
    <button
      ref={ref}
      type="button"
      tabIndex={-1}
      className={`focusable ${className}`}
      data-focused={focused ? "true" : "false"}
      data-testid={testId}
      aria-label={label}
      aria-pressed={pressed}
      onMouseDown={(e) => e.preventDefault()}
      onClick={onAccept}
      {...extra}
    >
      {children}
    </button>
  );
}
