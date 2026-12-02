"use client";

import { useState, type FormEvent } from "react";
import { catalogFiltersSchema, type CatalogFilters } from "@/lib/catalog-filters";
import { AWARDS, AWARD_BODIES } from "@/lib/types";

export default function CatalogFilterForm({ filters, disabled, onApply }: {
  filters: CatalogFilters;
  disabled: boolean;
  onApply: (filters: CatalogFilters) => void;
}) {
  const [error, setError] = useState("");

  function apply(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const values = Object.fromEntries([...data].map(([key, value]) => [
      key, value === "" ? null : ["yearFrom", "yearTo"].includes(key) ? Number(value) : value,
    ]));
    const parsed = catalogFiltersSchema.safeParse(values);
    if (!parsed.success) {
      setError(parsed.error.issues[0].message);
      return;
    }
    setError("");
    onApply(parsed.data);
  }

  return (
    <form className="catalog-filters" aria-label="Catalog filters" onSubmit={apply} onReset={() => { setError(""); onApply({}); }}>
      <fieldset disabled={disabled}>
        <legend>Filter your saved films</legend>
        <div className="filter-fields">
          <label>Title contains<input name="title" defaultValue={filters.title ?? ""} maxLength={200} /></label>
          <label>Genre<input name="genre" defaultValue={filters.genre ?? ""} maxLength={200} placeholder="e.g. Science Fiction" /></label>
          <label>Actor<input name="actor" defaultValue={filters.actor ?? ""} maxLength={200} /></label>
          <label>Director<input name="director" defaultValue={filters.director ?? ""} maxLength={200} /></label>
          <label>From year<input name="yearFrom" type="number" min={1800} max={2200} defaultValue={filters.yearFrom ?? ""} /></label>
          <label>Through year<input name="yearTo" type="number" min={1800} max={2200} defaultValue={filters.yearTo ?? ""} /></label>
          <label>Award organization / festival
            <select name="awardBody" defaultValue={filters.awardBody ?? ""}>
              <option value="">Any tracked organization / festival</option>
              {AWARD_BODIES.map((body) => <option key={body.id} value={body.id}>{body.name}</option>)}
            </select>
          </label>
          <label>Specific top prize
            <select name="awardId" defaultValue={filters.awardId ?? ""}>
              <option value="">Any tracked award</option>
              {AWARDS.map((award) => <option key={award.id} value={award.id}>{award.name}</option>)}
            </select>
          </label>
          <label>Award status
            <select name="awardStatus" defaultValue={filters.awardStatus ?? ""}>
              <option value="">No restriction (selected award defaults to won)</option>
              <option value="won">Winner</option>
              <option value="nominated">Nominated</option>
              <option value="recognized">Winner or nominee</option>
              <option value="not-recorded">No win recorded</option>
              <option value="unavailable">Unverified</option>
            </select>
          </label>
        </div>
        <div className="filter-actions">
          <button type="submit">Apply filters</button>
          <button type="reset" className="secondary">Clear filters</button>
        </div>
      </fieldset>
      <p className="small muted">Filters are combined. Years are inclusive; names and titles match text regardless of case or accents. Unverified data is not treated as a negative.</p>
      {error && <p className="notice error" role="alert">{error}</p>}
    </form>
  );
}
