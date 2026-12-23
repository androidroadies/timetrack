import { Search } from 'lucide-react';

interface SearchInputProps {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  ariaLabel?: string;
  className?: string;
  iconSize?: number;
}

/**
 * Consistent search input with leading search icon.
 */
export function SearchInput({
  value,
  onChange,
  placeholder = 'Search…',
  ariaLabel,
  className = '',
  iconSize = 15,
}: SearchInputProps) {
  return (
    <div className={`input-with-icon ${className}`.trim()}>
      <Search size={iconSize} />
      <input
        type="search"
        className="input"
        placeholder={placeholder}
        aria-label={ariaLabel ?? placeholder}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
    </div>
  );
}
