import { useEffect, useRef } from 'preact/hooks';

/** Six boxes backed by a single input (works with paste and one-time-code autofill). */
export function CodeBoxes({ value, onChange, secure, disabled }: { value: string; onChange: (v: string) => void; secure?: boolean; disabled?: boolean }) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!disabled) ref.current?.focus();
  }, [disabled]);
  return (
    <label class={`code${disabled ? ' disabled' : ''}`}>
      {Array.from({ length: 6 }, (_, i) => (
        <span key={i} class={`box${i === Math.min(value.length, 5) && !disabled ? ' active' : ''}`}>
          {value[i] ? (secure ? '●' : value[i]) : ''}
        </span>
      ))}
      <input
        ref={ref}
        value={value}
        disabled={disabled}
        inputMode="numeric"
        autoComplete={secure ? 'off' : 'one-time-code'}
        maxLength={6}
        onInput={(e) => onChange((e.target as HTMLInputElement).value.replace(/\D/g, '').slice(0, 6))}
      />
    </label>
  );
}
