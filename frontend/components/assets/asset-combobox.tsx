"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import { MAX_PAGE_SIZE } from "@/lib/api/paginated";
import { useAssets } from "@/lib/query/hooks/useAssets";

export interface AssetComboboxProps {
  value: string;
  onChange: (assetId: string) => void;
  id?: string;
  placeholder?: string;
  disabled?: boolean;
  "aria-label"?: string;
}

const SEARCH_DELAY_MS = 200;

/**
 * Asset picker backed by server-side search. It asks GET /assets for one
 * capped page (`limit: MAX_PAGE_SIZE`) instead of loading every asset at once.
 */
export function AssetCombobox({
  value,
  onChange,
  id,
  placeholder = "Search assets...",
  disabled = false,
  "aria-label": ariaLabel = "Asset",
}: AssetComboboxProps) {
  const listboxId = useId();
  const containerRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [search, setSearch] = useState("");
  const [selectedName, setSelectedName] = useState("");

  // Debounce typing so the server is not queried on every keystroke.
  useEffect(() => {
    const timer = setTimeout(() => setSearch(query.trim()), SEARCH_DELAY_MS);
    return () => clearTimeout(timer);
  }, [query]);

  const { data: page, isFetching } = useAssets(
    search
      ? { search, page: 1, limit: MAX_PAGE_SIZE }
      : { page: 1, limit: MAX_PAGE_SIZE },
  );
  const options = useMemo(() => page?.data ?? [], [page]);

  // Close the list when the user clicks outside the combobox.
  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false);
        setQuery("");
      }
    };
    document.addEventListener("mousedown", onPointerDown);
    return () => document.removeEventListener("mousedown", onPointerDown);
  }, [open]);

  // Keep the label in sync when the selected id comes from outside the list.
  useEffect(() => {
    if (!value) {
      setSelectedName("");
      return;
    }
    const match = options.find((asset) => asset.id === value);
    if (match) setSelectedName(match.name);
  }, [value, options]);

  const handleSelect = (assetId: string, name: string) => {
    onChange(assetId);
    setSelectedName(name);
    setQuery("");
    setOpen(false);
  };

  return (
    <div ref={containerRef} className="relative">
      <input
        id={id}
        type="text"
        role="combobox"
        aria-label={ariaLabel}
        aria-expanded={open}
        aria-controls={listboxId}
        aria-autocomplete="list"
        autoComplete="off"
        value={open ? query : selectedName}
        placeholder={placeholder}
        disabled={disabled}
        onFocus={() => setOpen(true)}
        onChange={(event) => {
          setQuery(event.target.value);
          setOpen(true);
        }}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            setOpen(false);
            setQuery("");
          }
        }}
        className="w-full rounded-lg border border-gray-300 px-3 py-2.5 text-sm text-gray-900 placeholder:text-gray-400 focus:outline-none focus:ring-2 focus:ring-gray-900"
      />
      {open && (
        <div
          id={listboxId}
          role="listbox"
          aria-label={`${ariaLabel} options`}
          className="absolute z-10 mt-1 max-h-60 w-full overflow-y-auto rounded-lg border border-gray-200 bg-white py-1 shadow-lg"
        >
          {isFetching && options.length === 0 && (
            <div className="px-3 py-2 text-sm text-gray-400">Searching...</div>
          )}
          {!isFetching && options.length === 0 && (
            <div className="px-3 py-2 text-sm text-gray-400">No assets found</div>
          )}
          {options.map((asset) => (
            <button
              key={asset.id}
              type="button"
              role="option"
              aria-selected={asset.id === value}
              onClick={() => handleSelect(asset.id, asset.name)}
              className={`block w-full px-3 py-2 text-left text-sm hover:bg-gray-100 ${
                asset.id === value ? "bg-gray-50 font-medium text-gray-900" : "text-gray-700"
              }`}
            >
              {asset.name}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
