import { useId } from 'react';

/** The TabFreezer mark: a six-armed snowflake on a deep-ink tile. */
export function LogoMark({ size = 28 }: { size?: number }) {
  const armId = useId();
  const tile = 'var(--logo-tile, #0f2740)';
  const stroke = 'var(--logo-stroke, #d9ecfb)';
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true" focusable="false">
      <rect width="32" height="32" rx="9" fill={tile} />
      <defs>
        <g id={armId} fill="none" stroke={stroke} strokeWidth="1.8" strokeLinecap="round">
          <path d="M16 16V5.6" />
          <path d="M16 9.4l-3-3M16 9.4l3-3" />
          <path d="M16 12.4l-2.1-2.1M16 12.4l2.1-2.1" />
        </g>
      </defs>
      {[0, 60, 120, 180, 240, 300].map((angle) => (
        <use key={angle} href={`#${armId}`} transform={`rotate(${angle} 16 16)`} />
      ))}
      <circle cx="16" cy="16" r="2" fill={stroke} />
    </svg>
  );
}
