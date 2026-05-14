'use client';

interface ThresholdSliderProps {
  min: number;
  max: number;
  value: number;
  defaultValue: number;
  unit: string;
  onChange?: (value: number) => void;
  disabled?: boolean;
}

export function ThresholdSlider({ min, max, value, defaultValue, unit, onChange, disabled }: ThresholdSliderProps) {
  const defaultPct = ((defaultValue - min) / (max - min)) * 100;

  return (
    <div className={`space-y-2${disabled ? ' opacity-50' : ''}`} aria-disabled={disabled || undefined}>
      <div className="relative">
        <input
          type="range"
          min={min}
          max={max}
          value={value}
          onChange={(e) => onChange?.(Number(e.target.value))}
          disabled={disabled}
          className="w-full h-1.5 rounded-full appearance-none cursor-pointer bg-surface-tertiary
            [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:h-4 [&::-webkit-slider-thumb]:w-4
            [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:bg-accent [&::-webkit-slider-thumb]:border-2
            [&::-webkit-slider-thumb]:border-surface-primary [&::-webkit-slider-thumb]:shadow-md"
        />
        <div
          className="absolute top-1/2 -translate-y-1/2 h-2 w-0.5 bg-content-tertiary/40 rounded-full pointer-events-none"
          style={{ left: `${defaultPct}%` }}
        />
      </div>
      <div className="flex justify-between text-2xs text-content-tertiary">
        <span>{min}{unit}</span>
        <span className="font-medium text-content-primary">{value} {unit}</span>
        <span>{max}{unit}</span>
      </div>
    </div>
  );
}
