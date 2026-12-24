import { forwardRef } from 'react';
import { Icon } from './Icon';
import { Input, type InputProps } from './Input';

export interface SearchInputProps extends Omit<InputProps, 'icon' | 'trailing' | 'type'> {
  value: string;
  onValueChange: (value: string) => void;
  shortcutHint?: string;
  onClear?: () => void;
}

export const SearchInput = forwardRef<HTMLInputElement, SearchInputProps>(function SearchInput(
  {
    value,
    onValueChange,
    shortcutHint,
    onClear,
    placeholder = 'Search…',
    onChange,
    ...rest
  },
  ref,
) {
  const handleClear = () => {
    onValueChange('');
    onClear?.();
  };

  return (
    <Input
      ref={ref}
      type="text"
      icon="search"
      value={value}
      placeholder={placeholder}
      onChange={(e) => {
        onValueChange(e.target.value);
        onChange?.(e);
      }}
      trailing={
        value.length > 0 ? (
          <button
            type="button"
            aria-label="Clear search"
            onClick={handleClear}
            className="pd-press inline-flex h-6 w-6 items-center justify-center rounded-full text-[var(--pd-ink-3)] hover:bg-[var(--pd-surface-3)] hover:text-[var(--pd-ink-1)] cursor-pointer"
          >
            <Icon name="close" size={16} />
          </button>
        ) : shortcutHint ? (
          <kbd
            style={{
              borderRadius: '6px',
              backgroundColor: 'var(--pd-surface-3)',
              color: 'var(--pd-ink-3)',
            }}
            className="pd-micro pd-tabular px-1.5 py-0.5 leading-none"
          >
            {shortcutHint}
          </kbd>
        ) : undefined
      }
      {...rest}
    />
  );
});
