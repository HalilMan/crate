import { useEffect, useRef, type CSSProperties, type InputHTMLAttributes } from 'react';

export interface SliderProps
  extends Omit<InputHTMLAttributes<HTMLInputElement>, 'type' | 'onChange' | 'value' | 'min' | 'max'> {
  value: number;
  min?: number;
  max?: number;
  step?: number;
  onChange: (value: number) => void;
  /** Optional mouse-wheel step (e.g. 5 for 0..100 or 0.05 for 0..1). Enables non-passive wheel adjustment. */
  wheelStep?: number;
}

/**
 * PD1 Slider:
 * - Sleek 5px rounded continuous fill track + 4x14px vertical rounded bar handle (`.pd-range`)
 * - Optional wheel-scroll support
 */
export function Slider({
  value,
  min = 0,
  max = 100,
  step = 1,
  onChange,
  wheelStep,
  disabled = false,
  className = '',
  style,
  ...rest
}: SliderProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const valueRef = useRef(value);
  valueRef.current = value;
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  useEffect(() => {
    const el = inputRef.current;
    if (!el || !wheelStep || disabled) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const dir = e.deltaY < 0 ? 1 : -1;
      const next = Math.min(max, Math.max(min, valueRef.current + dir * wheelStep));
      const rounded = Number(next.toFixed(4));
      onChangeRef.current(rounded);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [wheelStep, min, max, disabled]);

  const span = max - min;
  const pct = span > 0 ? Math.min(100, Math.max(0, ((value - min) / span) * 100)) : 0;

  return (
    <input
      ref={inputRef}
      type="range"
      min={min}
      max={max}
      step={step}
      value={value}
      disabled={disabled}
      onChange={(e) => onChange(Number(e.target.value))}
      style={
        {
          ['--pd-range-pct' as string]: `${pct.toFixed(2)}%`,
          ...style,
        } as CSSProperties
      }
      className={`pd-range ${disabled ? 'cursor-not-allowed opacity-45' : ''} ${className}`}
      {...rest}
    />
  );
}
