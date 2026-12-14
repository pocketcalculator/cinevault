import { expect, test } from "@playwright/test";
import { catalogCsv } from "../src/lib/catalog-csv";
import { parseCatalogCsv } from "../src/lib/catalog-import";
import type { CatalogMovie } from "../src/lib/types";

const film: CatalogMovie = {
  id: "tmdb-7", libraryId: "default", tmdbId: 7, title: "The Archive", originalTitle: "The Archive",
  year: 1999, runtimeMinutes: 90, countries: ["France"], directors: ["A Director"], actors: [],
  plot: "A film archive.", plotShortened: false, awards: [], awardWarning: null, wikidataId: null,
  sourceUrl: "https://www.themoviedb.org/movie/7", fetchedAt: "2026-01-01", savedAt: "2026-01-02",
  formats: ["dvd"], dvdScreenFormat: "widescreen", notes: "First pressing",
};

test("validates and previews an import, supports cancellation, skips duplicates, and refreshes the catalog", async ({ page }) => {
  let catalog: CatalogMovie[] = [{ ...film, title: "Existing title", notes: "Existing notes" }];
  const second = { ...film, id: "tmdb-8", tmdbId: 8, title: "Another film", notes: "Imported notes" };
  let confirmations = 0;
  await page.route("**/api/catalog", (route) => route.fulfill({ json: { movies: catalog } }));
  await page.route("**/api/catalog/import*", (route) => {
    const result = parseCatalogCsv(route.request().postData()!);
    if (result.errors.length) return route.fulfill({ json: { valid: false, errors: result.errors } });
    const existing = new Set(catalog.map((movie) => movie.tmdbId));
    const newMovies = result.movies.filter((movie) => !existing.has(movie.tmdbId));
    const skipped = result.movies.length - newMovies.length;
    if (new URL(route.request().url()).searchParams.get("confirm") === "1") {
      confirmations++;
      catalog = [...catalog, ...newMovies];
      return route.fulfill({ json: { valid: true, imported: newMovies.length, skipped } });
    }
    return route.fulfill({ json: { valid: true, total: result.movies.length, toImport: newMovies.length, skipped } });
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await page.getByRole("button", { name: /My catalog/ }).click();
  const input = page.locator('input[type="file"][accept=".csv,text/csv"]');
  await expect(page.getByRole("button", { name: "Import CSV" })).toBeVisible();
  await input.setInputFiles({ name: "bad.csv", mimeType: "text/csv", buffer: Buffer.from("title,year\nBroken,1999") });
  await expect(page.getByRole("alert").filter({ hasText: "CineVault export columns" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Confirm import" })).toHaveCount(0);

  const file = { name: "catalog.csv", mimeType: "text/csv", buffer: Buffer.from(catalogCsv([film, second])) };
  await input.setInputFiles(file);
  const preview = page.getByRole("region", { name: "Import preview" });
  await expect(preview).toContainText("2 films in catalog.csv: 1 to import, 1 already in your catalog");
  expect(confirmations).toBe(0);
  await preview.getByRole("button", { name: "Cancel" }).click();
  await expect(preview).toHaveCount(0);
  expect(confirmations).toBe(0);
  await input.setInputFiles(file);
  await preview.getByRole("button", { name: "Confirm import" }).click();
  await expect(page.getByText("Imported 1 film; skipped 1 already in your catalog.")).toBeVisible();
  await expect(page.locator("summary")).toHaveCount(2);
  expect(confirmations).toBe(1);
  expect(catalog[0].notes).toBe("Existing notes");
  await page.locator("summary").filter({ hasText: "Another film" }).click();
  await expect(page.getByRole("textbox", { name: "Notes" })).toHaveValue("Imported notes");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

  await input.setInputFiles(file);
  await expect(preview).toContainText("0 to import, 2 already in your catalog");
  await expect(preview.getByRole("button", { name: "Confirm import" })).toBeDisabled();
});
