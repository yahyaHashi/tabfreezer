import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
} from 'react';

const RADIUS = 72;
const CIRCUMFERENCE = 2 * Math.PI * RADIUS;

interface HoldButtonProps {
  holdMs: number;
  disabled?: boolean;
  label: string;
  holdingLabel: string;
  subLabel: string;
  onComplete: () => void;
}

/**
 * A press-and-hold control that only completes after the pointer (or Space /
 * Enter) has been held continuously for `holdMs`. Releasing early resets it.
 */
export function HoldButton({
  holdMs,
  disabled = false,
  label,
  holdingLabel,
  subLabel,
  onComplete,
}: HoldButtonProps) {
  const [progress, setProgress] = useState(0);
  const [holding, setHolding] = useState(false);
  const rafRef = useRef<number | null>(null);
  const startRef = useRef(0);
  const doneRef = useRef(false);
  const onCompleteRef = useRef(onComplete);
  onCompleteRef.current = onComplete;

  const stopRaf = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
  }, []);

  const cancel = useCallback(() => {
    stopRaf();
    setHolding(false);
    if (!doneRef.current) setProgress(0);
  }, [stopRaf]);

  const begin = useCallback(() => {
    if (disabled || doneRef.current || rafRef.current !== null) return;
    setHolding(true);
    startRef.current = performance.now();
    const step = (time: number) => {
      const value = Math.min(1, Math.max(0, (time - startRef.current) / holdMs));
      setProgress(value);
      if (value >= 1) {
        doneRef.current = true;
        rafRef.current = null;
        setHolding(false);
        onCompleteRef.current();
        return;
      }
      rafRef.current = requestAnimationFrame(step);
    };
    rafRef.current = requestAnimationFrame(step);
  }, [disabled, holdMs]);

  useEffect(() => stopRaf, [stopRaf]);
  useEffect(() => {
    if (disabled) cancel();
  }, [disabled, cancel]);

  const handlePointerDown = (event: PointerEvent<HTMLButtonElement>) => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    event.preventDefault();
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // Pointer capture is a nice-to-have; holding still works without it.
    }
    begin();
  };

  const handlePointerEnd = (event: PointerEvent<HTMLButtonElement>) => {
    try {
      if (event.currentTarget.hasPointerCapture(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId);
      }
    } catch {
      // ignore
    }
    cancel();
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (event.key !== ' ' && event.key !== 'Enter') return;
    event.preventDefault();
    if (event.repeat) return;
    begin();
  };

  const handleKeyUp = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (event.key !== ' ' && event.key !== 'Enter') return;
    event.preventDefault();
    cancel();
  };

  return (
    <button
      type="button"
      className={`hold-btn ${holding ? 'is-holding' : ''}`}
      disabled={disabled}
      aria-label={`${label}. Press and hold for ${Math.round(holdMs / 1000)} seconds to borrow this tab for ${subLabel}.`}
      aria-describedby="hold-instructions"
      onPointerDown={handlePointerDown}
      onPointerUp={handlePointerEnd}
      onPointerCancel={handlePointerEnd}
      onLostPointerCapture={cancel}
      onKeyDown={handleKeyDown}
      onKeyUp={handleKeyUp}
      onBlur={cancel}
      onContextMenu={(event) => event.preventDefault()}
    >
      <svg className="hold-ring" viewBox="0 0 160 160" aria-hidden="true">
        <circle className="hold-track" cx="80" cy="80" r={RADIUS} />
        <circle
          className="hold-progress"
          cx="80"
          cy="80"
          r={RADIUS}
          strokeDasharray={CIRCUMFERENCE}
          strokeDashoffset={CIRCUMFERENCE * (1 - progress)}
        />
      </svg>
      <span className="hold-label" aria-hidden="true">
        <span className="hold-label-main">{holding ? holdingLabel : label}</span>
        <span className="hold-label-sub">{subLabel}</span>
      </span>
    </button>
  );
}
