import type { CSSProperties, KeyboardEvent } from 'react';

interface Props<K extends string> {
  /** Prefix for the tab and panel ids. */
  id: string;
  label: string;
  items: readonly { key: K; label: string }[];
  value: K;
  onChange: (key: K) => void;
}

export function Tabs<K extends string>({ id, label, items, value, onChange }: Props<K>) {
  const index = items.findIndex((item) => item.key === value);

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const last = items.length - 1;
    const targets: Partial<Record<string, number>> = {
      ArrowLeft: index === 0 ? last : index - 1,
      ArrowRight: index === last ? 0 : index + 1,
      Home: 0,
      End: last,
    };
    const next = targets[event.key];
    const item = next === undefined ? undefined : items[next];
    if (!item) return;
    event.preventDefault();
    onChange(item.key);
    document.getElementById(`${id}-tab-${item.key}`)?.focus();
  };

  return (
    <div
      className="tabs"
      role="tablist"
      aria-label={label}
      style={{ '--tab-count': items.length, '--tab-index': index } as CSSProperties}
      onKeyDown={onKeyDown}
    >
      <span className="tab-indicator" aria-hidden="true" />
      {items.map((item) => (
        <button
          key={item.key}
          id={`${id}-tab-${item.key}`}
          type="button"
          role="tab"
          className="tab"
          aria-selected={item.key === value}
          aria-controls={`${id}-panel`}
          tabIndex={item.key === value ? 0 : -1}
          onClick={() => onChange(item.key)}
        >
          {item.label}
        </button>
      ))}
    </div>
  );
}
