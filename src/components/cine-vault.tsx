"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import Image from "next/image";
import type { CatalogMovie, MovieMatch } from "@/lib/types";
import { api } from "@/lib/client-api";
import FilmDetails from "./film-details";
import ChatPanel from "./chat-panel";
import CatalogFilterForm from "./catalog-filters";
import { filterCatalog, incompleteSearchWarning, needsSearchMetadata, type CatalogFilters } from "@/lib/catalog-filters";
import { DVD_SCREEN_FORMAT_LABELS, FORMAT_LABELS, type DvdScreenFormat, type Format } from "@/lib/formats";
import FormatSelector from "./format-selector";
import DvdScreenFormatSelector from "./dvd-screen-format-selector";

function movieLabel(movie: MovieMatch) {
  return `${movie.title} (${movie.year ?? "year unknown"})`;
}

function FormatEditor({ entry, busy, onUpdate }: {
  entry: CatalogMovie;
  busy: boolean;
  onUpdate: (entry: CatalogMovie, formats: Format[], dvdScreenFormat: DvdScreenFormat | null) => Promise<void>;
}) {
  const [formats, setFormats] = useState<Format[]>(entry.formats ?? []);
  const [dvdScreenFormat, setDvdScreenFormat] = useState<DvdScreenFormat | null>(entry.dvdScreenFormat ?? null);
  const selectedScreenFormat = formats.includes("dvd") ? dvdScreenFormat : null;
  const unchanged = formats.length === (entry.formats?.length ?? 0) && formats.every((format) => entry.formats?.includes(format)) &&
    selectedScreenFormat === (entry.dvdScreenFormat ?? null);
  return (
    <div className="catalog-formats">
      <p className="small muted">Saved formats: {entry.formats?.length ? entry.formats.map((format) => FORMAT_LABELS[format]).join(", ") : "Not recorded"}</p>
      <FormatSelector value={formats} onChange={setFormats} disabled={busy} />
      {formats.includes("dvd") && <DvdScreenFormatSelector value={dvdScreenFormat} onChange={setDvdScreenFormat} disabled={busy} />}
      <button className="secondary" disabled={busy || !formats.length || unchanged} onClick={() => void onUpdate(entry, formats, selectedScreenFormat)}>Update formats</button>
    </div>
  );
}

export default function CineVault() {
  const [catalog, setCatalog] = useState<CatalogMovie[]>([]);
  const [busy, setBusy] = useState(false);
  const [catalogLoading, setCatalogLoading] = useState(true);
  const [catalogError, setCatalogError] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [view, setView] = useState<"chat" | "catalog">("chat");
  const [catalogFilters, setCatalogFilters] = useState<CatalogFilters>({});
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [exporting, setExporting] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    api<{ movies: CatalogMovie[] }>("/api/catalog", { signal: controller.signal })
      .then((data) => setCatalog(data.movies))
      .catch((error: unknown) => {
        if (!controller.signal.aborted) {
          setCatalogError(error instanceof Error ? error.message : "Could not load your catalog.");
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setCatalogLoading(false);
      });
    return () => controller.abort();
  }, []);

  async function refreshCatalog() {
    setCatalogLoading(true);
    setCatalogError("");
    try {
      const data = await api<{ movies: CatalogMovie[] }>("/api/catalog");
      setCatalog(data.movies);
    } catch (error) {
      setCatalogError(error instanceof Error ? error.message : "Could not load your catalog.");
    } finally {
      setCatalogLoading(false);
    }
  }

  async function exportCatalog() {
    if (exporting) return;
    setExporting(true);
    setError("");
    try {
      const response = await fetch("/api/catalog/export", { cache: "no-store" });
      if (!response.ok) {
        const body = await response.json().catch(() => null);
        throw new Error(body?.error || "Could not export your catalog. Please try again.");
      }
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement("a");
      link.href = url;
      link.download = "cinevault-catalog.csv";
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (error) {
      setError(error instanceof Error ? error.message : "Could not export your catalog. Please try again.");
    } finally {
      setExporting(false);
    }
  }

  async function removeMovie(entry: CatalogMovie) {
    if (busy || !window.confirm(`Remove ${movieLabel(entry)} from your catalog?`)) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await api(`/api/catalog/${entry.tmdbId}`, { method: "DELETE" });
      setCatalog((current) => current.filter((film) => film.tmdbId !== entry.tmdbId));
      setNotice(`${entry.title} was removed from your catalog.`);
    } catch (error) {
      setError(error instanceof Error ? error.message : "Could not remove this film.");
    } finally {
      setBusy(false);
    }
  }

  async function updateMetadata(entry: CatalogMovie) {
    if (busy || !window.confirm(`Load missing genres and full credited cast for ${movieLabel(entry)} from TMDB? Other saved details will not change.`)) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const { movie } = await api<{ movie: CatalogMovie }>("/api/catalog/search-metadata", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tmdbId: entry.tmdbId }),
      });
      setCatalog((current) => current.map((film) => film.tmdbId === movie.tmdbId ? movie : film));
      setNotice(`Searchable metadata updated for ${movie.title}. Other saved details were preserved.`);
    } catch (error) {
      setError(error instanceof Error ? error.message : "Could not update searchable metadata.");
    } finally {
      setBusy(false);
    }
  }

  async function updateFormats(entry: CatalogMovie, formats: Format[], dvdScreenFormat: DvdScreenFormat | null) {
    if (busy) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const { movie } = await api<{ movie: CatalogMovie }>("/api/catalog/formats", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          tmdbId: entry.tmdbId, formats, expectedFormats: entry.formats ?? null,
          dvdScreenFormat, expectedDvdScreenFormat: entry.dvdScreenFormat ?? null,
        }),
      });
      setCatalog((current) => current.map((film) => film.tmdbId === movie.tmdbId ? movie : film));
      setNotice(`Formats updated for ${movie.title}.`);
    } catch (error) {
      setError(error instanceof Error ? error.message : "Could not update formats.");
    } finally {
      setBusy(false);
    }
  }

  const filteredCatalog = filterCatalog(catalog, catalogFilters);
  const missingMetadataCount = catalog.filter(needsSearchMetadata).length;

  return (
    <div className="app-shell">
      <header className="site-header">
        <Link className="brand" href="/" aria-label="CineVault home">
          <span className="brand-mark" aria-hidden="true">CV</span>
          CineVault<span className="brand-dot">.</span>
        </Link>
        <span className="local-tag">Your personal film archive</span>
      </header>
      <main>
        <h1 className="sr-only">CineVault</h1>
        <nav className="tabs" aria-label="Library views">
          <button className={view === "chat" ? "active" : ""} onClick={() => setView("chat")}>Chat</button>
          <button className={view === "catalog" ? "active" : ""} onClick={() => { setView("catalog"); void refreshCatalog(); }}>
            My catalog <span className="count">{catalogLoading ? "..." : catalogError ? "!" : catalog.length}</span>
          </button>
        </nav>
        <div hidden={view !== "chat"}>
          <ChatPanel onSaved={refreshCatalog} />
        </div>
        <div aria-live="polite" aria-atomic="true">
          {error && <p className="notice error" role="alert">{error}</p>}
          {notice && <p className="notice success">{notice}</p>}
          {busy && <p className="working" role="status">Updating your catalog...</p>}
        </div>
        {view === "catalog" ? (
          <section className="panel catalog-panel" aria-label="Saved DVD catalog">
            <div className="section-heading">
              <div><p className="eyebrow">The collection</p></div>
              <div className="catalog-actions">
                <button className="secondary" type="button" aria-label="Refresh catalog" title="Refresh catalog" onClick={refreshCatalog} disabled={catalogLoading || busy}>
                  <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M20 11a8 8 0 0 0-14-5L3 9" />
                    <path d="M3 4v5h5" />
                    <path d="M4 13a8 8 0 0 0 14 5l3-3" />
                    <path d="M21 20v-5h-5" />
                  </svg>
                </button>
                <button className="secondary" type="button" aria-label={exporting ? "Exporting..." : "Export CSV"} title={exporting ? "Exporting..." : "Export CSV"} onClick={() => void exportCatalog()} disabled={catalogLoading || busy || exporting}>
                  <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M12 3v12" />
                    <path d="m7 10 5 5 5-5" />
                    <path d="M5 17v3h14v-3" />
                  </svg>
                </button>
              </div>
            </div>
            {catalogError ? (
              <p className="notice error" role="alert">{catalogError}</p>
            ) : catalogLoading ? (
              <p className="muted">Loading your catalog...</p>
            ) : catalog.length === 0 ? (
              <div className="empty-state"><span className="disc" aria-hidden="true" /><p>No DVDs saved yet. Find a film to add your first one.</p></div>
            ) : (
              <>
              <button className="filter-toggle" type="button" aria-expanded={filtersOpen} aria-controls="catalog-filter-content" onClick={() => setFiltersOpen((open) => !open)}>
                <span aria-hidden="true">{filtersOpen ? "\u2212" : "+"}</span> Filter your saved films
              </button>
              <div id="catalog-filter-content" hidden={!filtersOpen}>
                <CatalogFilterForm key={JSON.stringify(catalogFilters)} filters={catalogFilters} disabled={busy} onApply={setCatalogFilters} />
              </div>
              <p className="catalog-count">
                <span className="count" aria-hidden="true">{filteredCatalog.total} / {catalog.length}</span>
                <span className="sr-only">{filteredCatalog.total} of {catalog.length} saved films match.</span>
              </p>
              {missingMetadataCount > 0 && (
                <p className="notice warning">
                  {missingMetadataCount} saved film{missingMetadataCount === 1 ? " has" : "s have"} missing searchable metadata.
                  Clear filters and expand an entry to select Update searchable metadata. Nothing is updated automatically.
                </p>
              )}
              {filteredCatalog.unknownCount > 0 && (
                <p className="notice warning" role="status">{incompleteSearchWarning(filteredCatalog.unknownCount)}</p>
              )}
              {!filteredCatalog.movies.length && <p className="notice">No saved films could be confirmed as matching these filters.</p>}
              <div className="catalog-list">
                {filteredCatalog.movies.map((entry) => (
                  <article className="catalog-entry" key={entry.id}>
                    <details>
                      <summary>
                        <span className="catalog-title">{entry.title}</span>
                        <span className="muted">{entry.year ?? "Year unknown"}</span>
                        <span className="small muted">{entry.directors.join(", ") || "Director unknown"}</span>
                        <span className="small muted">
                          {entry.formats?.length ? entry.formats.map((format) =>
                            format === "dvd" && entry.dvdScreenFormat
                              ? `DVD \u00b7 ${DVD_SCREEN_FORMAT_LABELS[entry.dvdScreenFormat]}`
                              : FORMAT_LABELS[format],
                          ).join(", ") : "Format not recorded"}
                        </span>
                      </summary>
                      <div className="catalog-details">
                        <FilmDetails movie={entry} />
                        <p className="small muted">Saved {new Date(entry.savedAt).toLocaleDateString()}</p>
                        <FormatEditor key={JSON.stringify([entry.formats ?? null, entry.dvdScreenFormat ?? null])} entry={entry} busy={busy} onUpdate={updateFormats} />
                        {needsSearchMetadata(entry) && (
                          <button className="secondary" disabled={busy} onClick={() => updateMetadata(entry)}>Update searchable metadata</button>
                        )}
                        {" "}
                        <button className="secondary danger" disabled={busy} onClick={() => removeMovie(entry)}>Remove from catalog</button>
                      </div>
                    </details>
                  </article>
                ))}
              </div>
              </>
            )}
          </section>
        ) : null}
        {catalogError && view !== "catalog" && (
          <p className="notice warning" role="alert">Catalog unavailable: {catalogError}</p>
        )}
      </main>
      <footer>
        <div>
          <p className="eyebrow">Credits</p>
          <a href="https://www.themoviedb.org" target="_blank" rel="noreferrer">
            <Image src="/tmdb.svg" alt="TMDB" width={100} height={13} unoptimized />
          </a>
          <p>Film data: <a href="https://www.themoviedb.org" target="_blank" rel="noreferrer">TMDB</a>. Award records: <a href="https://www.wikidata.org" target="_blank" rel="noreferrer">Wikidata</a> (CC0) and <a href="https://en.wikipedia.org" target="_blank" rel="noreferrer">Wikipedia</a> (<a href="https://creativecommons.org/licenses/by-sa/4.0/" target="_blank" rel="noreferrer">CC BY-SA 4.0</a>).</p>
          <p className="small muted">This product uses the TMDB API but is not endorsed or certified by TMDB.</p>
        </div>
      </footer>
    </div>
  );
}
