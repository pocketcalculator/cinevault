"use client";

import { useId } from "react";
import { DVD_SCREEN_FORMATS, DVD_SCREEN_FORMAT_LABELS, type DvdScreenFormat } from "@/lib/formats";

export default function DvdScreenFormatSelector({ value, onChange, disabled }: {
  value: DvdScreenFormat | null;
  onChange: (value: DvdScreenFormat | null) => void;
  disabled?: boolean;
}) {
  const id = useId();
  return (
    <div className="dvd-screen-selector">
      <label htmlFor={id}>Presentation</label>
      <select id={id} value={value ?? ""} disabled={disabled} onChange={(event) => onChange(event.target.value ? event.target.value as DvdScreenFormat : null)}>
        <option value="">Not recorded</option>
        {DVD_SCREEN_FORMATS.map((format) => (
          <option value={format} key={format}>{DVD_SCREEN_FORMAT_LABELS[format]}</option>
        ))}
      </select>
    </div>
  );
}
