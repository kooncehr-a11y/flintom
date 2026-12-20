"use client";

import { useId, useMemo, useRef, useState } from "react";
import { SearchIcon } from "../icons";

export type CatalogItem = { id: string; name: string; unit: string; last_price: number | null };

/** Type-to-search over the catalog. Enter with no match keeps the typed text as a new item. */
export function ItemPicker({
  items,
  label,
  placeholder = "Search the catalog…",
  onPick,
  onFreeText,
  autoFocus,
}: {
  items: CatalogItem[];
  label: string;
  placeholder?: string;
  onPick: (item: CatalogItem) => void;
  onFreeText?: (text: string) => void;
  autoFocus?: boolean;
}) {
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const listId = useId();
  const inputRef = useRef<HTMLInputElement>(null);

  const matches = useMemo(() => {
    const terms = q.toLowerCase().split(/\s+/).filter(Boolean);
    if (!terms.length) return items.slice(0, 8);
    return items.filter((i) => terms.every((t) => i.name.toLowerCase().includes(t))).slice(0, 8);
  }, [q, items]);

  function pick(item: CatalogItem) {
    onPick(item);
    setQ("");
    setOpen(false);
  }

  return (
    <div className="combo">
      <label className="field">
        <span>{label}</span>
        <div style={{ position: "relative" }}>
          <span style={{ position: "absolute", left: 12, top: 12, color: "var(--muted)" }}><SearchIcon size={18} /></span>
          <input
            ref={inputRef}
            role="combobox"
            aria-expanded={open}
            aria-controls={listId}
            aria-autocomplete="list"
            value={q}
            placeholder={placeholder}
            autoFocus={autoFocus}
            style={{ paddingLeft: 38 }}
            onFocus={() => setOpen(true)}
            onBlur={() => setTimeout(() => setOpen(false), 150)}
            onChange={(e) => {
              setQ(e.target.value);
              setOpen(true);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                if (matches[0] && q) pick(matches[0]);
                else if (q.trim() && onFreeText) {
                  onFreeText(q.trim());
                  setQ("");
                  setOpen(false);
                }
              }
              if (e.key === "Escape") setOpen(false);
            }}
          />
        </div>
      </label>
      {open && (matches.length > 0 || (q.trim() && onFreeText)) && (
        <ul className="combo-list" id={listId} role="listbox">
          {matches.map((m) => (
            <li key={m.id} role="option" aria-selected="false">
              <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => pick(m)}>
                <span>{m.name}</span>
                <span className="muted small">{m.unit}</span>
              </button>
            </li>
          ))}
          {q.trim() && onFreeText && !matches.some((m) => m.name.toLowerCase() === q.trim().toLowerCase()) && (
            <li role="option" aria-selected="false">
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  onFreeText(q.trim());
                  setQ("");
                  setOpen(false);
                }}
              >
                <span>Add “{q.trim()}” as a new item</span>
                <span className="muted small">no vendor yet</span>
              </button>
            </li>
          )}
        </ul>
      )}
    </div>
  );
}
