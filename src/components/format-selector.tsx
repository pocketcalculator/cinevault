"use client";

import { FORMATS, FORMAT_LABELS, type Format } from "@/lib/formats";

export default function FormatSelector({ value, onChange, disabled }: {
  value: Format[];
  onChange: (formats: Format[]) => void;
  disabled?: boolean;
}) {
  return (
    <fieldset className="format-selector" disabled={disabled}>
      <legend>Format (choose at least one)</legend>
      <div className="format-options">
        {FORMATS.map((format) => (
          <label key={format}>
            <input type="checkbox" checked={value.includes(format)} onChange={(event) =>
              onChange(event.target.checked ? [...value, format] : value.filter((item) => item !== format))
            } />
            {FORMAT_LABELS[format]}
          </label>
        ))}
      </div>
    </fieldset>
  );
}
