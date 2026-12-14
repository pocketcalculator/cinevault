import { test, expect } from "@playwright/test";
import { readFile } from "node:fs/promises";
import type { Page } from "@playwright/test";
import { AWARDS, type CatalogMovie, type Movie } from "../src/lib/types";
import type { Format } from "../src/lib/formats";
import { catalogCsv } from "../src/lib/catalog-csv";

const film: Movie = {
  tmdbId: 1, title: "The Archive", originalTitle: "The Archive", year: 1999,
  runtimeMinutes: 120, countries: ["France"], directors: ["A Director"],
  actors: Array.from({ length: 5 }, (_, index) => ({ name: `Actor ${index + 1}`, character: `Character ${index + 1}` })),
  plot: "A librarian uncovers a secret hidden inside a film archive.",
  plotShortened: false,
  awards: AWARDS.map((award, index) => ({ ...award, status: index === 0 ? "won" : index === 1 ? "unavailable" : "not-recorded" })),
  awardWarning: "Award coverage is incomplete.", wikidataId: "Q1",
  sourceUrl: "https://www.themoviedb.org/movie/1", fetchedAt: "2026-01-01T00:00:00.000Z",
};
const candidates = [
  { tmdbId: 1, title: "The Archive", originalTitle: "The Archive", year: 1999 },
  { tmdbId: 2, title: "The Archive", originalTitle: "The Archive", year: 2020 },
];

test("places the brand at the upper right with the tagline underneath", async ({ page }) => {
  await page.route("**/api/catalog", (route) => route.fulfill({ json: { movies: [] } }));

  for (const viewport of [{ width: 1280, height: 800 }, { width: 390, height: 844 }]) {
    await page.setViewportSize(viewport);
    await page.goto("/");

    const header = page.locator(".site-header");
    const brand = page.getByRole("link", { name: "CineVault home" });
    const tagline = page.getByText("Your personal film archive", { exact: true });
    await expect(brand).toBeVisible();
    await expect(tagline).toBeVisible();

    const headerBox = await header.boundingBox();
    const brandBox = await brand.boundingBox();
    const taglineBox = await tagline.boundingBox();
    if (!headerBox || !brandBox || !taglineBox) throw new Error("Header content is not laid out.");
    expect(brandBox.x).toBeGreaterThan(headerBox.x + headerBox.width / 2);
    expect(taglineBox.y).toBeGreaterThanOrEqual(brandBox.y + brandBox.height + 4);
    expect(taglineBox.x + taglineBox.width).toBeCloseTo(brandBox.x + brandBox.width, 0);
  }
});

async function mockFilmChat(page: Page, movie: Movie, onSave: (formats: Format[]) => CatalogMovie, ambiguous = false) {
  let suggestedFormat: string | null = null;
  await page.route("**/api/chat", (route) => {
    const body = route.request().postDataJSON();
    const base = { sessionId: "test-session", matches: ambiguous ? candidates : [candidates[0]], movie: null, confirmationId: null, saved: false };
    if (body.action === "message" || body.action === "cover") {
      expect(body.action === "message" ? body.message : body.title).toBe("The Archive");
      if (body.action === "cover") suggestedFormat = body.format;
      return route.fulfill({ json: ambiguous
        ? { ...base, suggestedFormat, text: body.action === "cover" ? 'AI suggests "The Archive"; verify the title and year.' : "Choose the correct film." }
        : { ...base, suggestedFormat, text: "Review before adding.", movie, confirmationId: "review-token" } });
    }
    if (body.action === "select") {
      expect(body.tmdbId).toBe(1);
      return route.fulfill({ json: { ...base, suggestedFormat, text: "Review before adding.", movie, confirmationId: "review-token" } });
    }
    if (body.action === "confirm") {
      expect(body.confirmationId).toBe("review-token");
      return route.fulfill({ json: { ...base, text: "The Archive is in your catalog.", matches: [], movie: onSave(body.formats), saved: true } });
    }
    throw new Error(`Unexpected action ${body.action}`);
  });
}

test("confirms a remake, displays every field, saves and removes a catalog entry", async ({ page }) => {
  let catalog: CatalogMovie[] = [];
  let posterRequests = 0;
  const posterFilm = { ...film, posterPath: "/archive.jpg" };
  await page.route("https://image.tmdb.org/t/p/w185/archive.jpg", (route) => {
    posterRequests++;
    return route.fulfill({ contentType: "image/png", body: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=", "base64") });
  });
  await page.route("**/api/catalog", (route) => route.fulfill({ json: { movies: catalog } }));
  await page.route("**/api/catalog/1", async (route) => {
    catalog = [];
    await route.fulfill({ status: 204 });
  });
  await mockFilmChat(page, posterFilm, (formats) => {
    catalog = [{ ...posterFilm, formats, id: "tmdb-1", libraryId: "default", savedAt: film.fetchedAt }];
    return catalog[0];
  }, true);
  await page.goto("/");
  await page.getByRole("textbox", { name: "Chat with CineVault" }).fill("The Archive");
  await page.getByRole("button", { name: "Send message" }).click();
  await expect(page.getByRole("button", { name: "The Archive (2020)" })).toBeVisible();
  expect(posterRequests).toBe(0);
  await page.getByRole("button", { name: "The Archive (1999)" }).click();
  const details = page.getByRole("region", { name: "Chat film details" });
  await expect(details.getByRole("img", { name: "The Archive poster" })).toHaveAttribute("src", "https://image.tmdb.org/t/p/w185/archive.jpg");
  await expect(details.getByRole("heading", { name: "The Archive", exact: true })).toBeVisible();
  await expect(details.getByText("120 minutes")).toBeVisible();
  await expect(details.getByText("France", { exact: true })).toBeVisible();
  await expect(details.getByText("A Director", { exact: true })).toBeVisible();
  await expect(details.getByText("Actor 5", { exact: true })).toBeVisible();
  await expect(details.getByText(film.plot!)).toBeVisible();
  await expect(details.getByText("TMDB synopsis excerpt.", { exact: true })).toBeVisible();
  const awards = details.getByRole("heading", { name: "Awards and nominations" }).locator("..");
  await expect(awards.getByText("Won", { exact: true })).toHaveCount(1);
  await expect(awards.locator("li")).toHaveCount(1);
  await expect(awards.getByText("Award coverage is incomplete.")).toHaveCount(0);
  await details.getByLabel("DVD", { exact: true }).check();
  await page.getByRole("button", { name: "Confirm add The Archive (1999)" }).click();
  await expect(page.getByText("The Archive is in your catalog.", { exact: true })).toBeVisible();
  await page.reload();
  await page.getByRole("button", { name: /My catalog/ }).click();
  await page.locator("summary").click();
  await expect(page.getByRole("heading", { name: "The Archive", exact: true })).toBeVisible();
  await expect(page.getByRole("region", { name: "Saved DVD catalog" }).getByRole("img", { name: "The Archive poster" })).toBeVisible();
  await expect(page.getByText("Saved formats: DVD")).toBeVisible();
  await expect(page.getByRole("button", { name: "Update awards", exact: true })).toHaveCount(0);
  await expect(page.getByText("needs expanded awards coverage", { exact: false })).toHaveCount(0);
  page.on("dialog", (dialog) => dialog.accept());
  await page.getByRole("button", { name: "Remove from catalog" }).click();
  await expect(page.getByText("No DVDs saved yet.", { exact: false })).toBeVisible();
});

test("a missing or unavailable poster does not prevent film review", async ({ page }) => {
  await page.route("**/api/catalog", (route) => route.fulfill({ json: { movies: [] } }));
  await page.route("https://image.tmdb.org/t/p/w185/missing.jpg", (route) => route.abort());
  await mockFilmChat(page, { ...film, posterPath: "/missing.jpg" }, () => { throw new Error("No save expected"); });
  await page.goto("/");
  await page.getByRole("textbox", { name: "Chat with CineVault" }).fill("The Archive");
  await page.getByRole("button", { name: "Send message" }).click();
  const details = page.getByRole("region", { name: "Chat film details" });
  await expect(details.getByRole("img", { name: "The Archive poster" })).toHaveCount(0);
  await expect(details.locator(".film-monogram")).toHaveText("T");
  await expect(details.getByRole("button", { name: "Confirm add The Archive (1999)" })).toBeVisible();
});

test("an unavailable AI plot shows the deterministic fallback and still permits saving", async ({ page }) => {
  const fallback = { ...film, plotShortened: true, aiSummaryFallback: true };
  let catalog: CatalogMovie[] = [];
  await page.route("**/api/catalog", (route) => route.fulfill({ json: { movies: catalog } }));
  await mockFilmChat(page, fallback, (formats) => {
    catalog = [{ ...fallback, formats, id: "tmdb-1", libraryId: "default", savedAt: film.fetchedAt }];
    return catalog[0];
  });
  await page.goto("/");
  await page.getByRole("textbox", { name: "Chat with CineVault" }).fill("The Archive");
  await page.getByRole("button", { name: "Send message" }).click();
  const details = page.getByRole("region", { name: "Chat film details" });
  await expect(details.getByText(film.plot!, { exact: true })).toBeVisible();
  await expect(details.getByText("A validated AI summary was not available;", { exact: false })).toBeVisible();
  await expect(details.getByText("shortened to 29 words", { exact: false })).toBeVisible();
  expect(catalog).toEqual([]);
  await details.getByLabel("DVD", { exact: true }).check();
  await page.getByRole("button", { name: "Confirm add The Archive (1999)" }).click();
  await expect(page.getByText("The Archive is in your catalog.", { exact: true })).toBeVisible();
  expect(catalog[0].aiSummaryFallback).toBe(true);
});

test("displays configuration failures instead of fake data", async ({ page }) => {
  await page.route("**/api/catalog", (route) => route.fulfill({ json: { movies: [] } }));
  await page.route("**/api/chat", (route) => route.fulfill({
    status: 503, json: { error: "Movie lookup needs a TMDB API Read Access Token." },
  }));
  await page.goto("/");
  await page.getByRole("textbox", { name: "Chat with CineVault" }).fill("Film");
  await page.getByRole("button", { name: "Send message" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "TMDB API Read Access Token" })).toBeVisible();
});

test("mobile layout stays within the viewport and handles an empty search", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.route("**/api/catalog", (route) => route.fulfill({ json: { movies: [] } }));
  await page.route("**/api/chat", (route) => route.fulfill({ json: {
    sessionId: "test-session", text: "TMDB found no matches.", matches: [], movie: null, confirmationId: null, saved: false,
  } }));
  await page.goto("/");
  await page.getByRole("textbox", { name: "Chat with CineVault" }).fill("Unknown film");
  await page.getByRole("button", { name: "Send message" }).click();
  await expect(page.getByText("TMDB found no matches.", { exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test("catalog action icons stay aligned and refresh the catalog", async ({ page }) => {
  let requests = 0;
  await page.route("**/api/catalog", (route) => {
    requests++;
    return route.fulfill({ json: { movies: [] } });
  });
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto("/");
  await page.getByRole("button", { name: /My catalog/ }).click();
  const refresh = page.getByRole("button", { name: "Refresh catalog" });
  const upload = page.getByRole("button", { name: "Import CSV" });
  const download = page.getByRole("button", { name: "Export CSV" });
  await expect(refresh).toBeEnabled();
  for (const width of [320, 375, 1024]) {
    await page.setViewportSize({ width, height: 812 });
    const heading = await page.getByText("The collection", { exact: true }).boundingBox();
    const refreshBox = await refresh.boundingBox();
    const uploadBox = await upload.boundingBox();
    const downloadBox = await download.boundingBox();
    expect(heading && refreshBox && uploadBox && downloadBox).toBeTruthy();
    expect(refreshBox!.x).toBeGreaterThan(heading!.x + heading!.width);
    expect(uploadBox!.x).toBeGreaterThan(refreshBox!.x);
    expect(downloadBox!.x).toBeGreaterThan(uploadBox!.x);
    expect(uploadBox!.y).toBe(refreshBox!.y);
    expect(downloadBox!.y).toBe(refreshBox!.y);
    expect(Math.abs((heading!.y + heading!.height / 2) - (refreshBox!.y + refreshBox!.height / 2))).toBeLessThan(2);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  }
  const previousRequests = requests;
  await refresh.click();
  await expect.poll(() => requests).toBe(previousRequests + 1);
});

test("downloads the complete catalog as CSV even when filters show only one movie", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  const catalog: CatalogMovie[] = [
    { ...film, formats: ["dvd"], dvdScreenFormat: "widescreen", id: "tmdb-1", libraryId: "default", savedAt: film.fetchedAt },
    { ...film, tmdbId: 2, title: "A Different Film", originalTitle: "A Different Film", id: "tmdb-2", libraryId: "default", savedAt: film.fetchedAt },
  ];
  const csv = catalogCsv(catalog);
  let exports = 0;
  await page.route("**/api/catalog", (route) => route.fulfill({ json: { movies: catalog } }));
  await page.route("**/api/catalog/export*", (route) => {
    exports++;
    expect(route.request().method()).toBe("GET");
    expect(new URL(route.request().url()).search).toBe("");
    return route.fulfill({
      contentType: "text/csv; charset=utf-8",
      headers: { "Content-Disposition": 'attachment; filename="cinevault-catalog.csv"' },
      body: csv,
    });
  });
  await page.goto("/");
  await page.getByRole("button", { name: /My catalog/ }).click();
  await page.getByRole("button", { name: "Filter your saved films" }).click();
  const filters = page.getByRole("form", { name: "Catalog filters" });
  await filters.getByLabel("Title contains", { exact: true }).fill("The Archive");
  await filters.getByRole("button", { name: "Apply filters" }).click();
  await expect(page.locator("summary")).toHaveCount(1);
  const downloading = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export CSV", exact: true }).click();
  const download = await downloading;
  expect(download.suggestedFilename()).toBe("cinevault-catalog.csv");
  expect(await readFile((await download.path())!, "utf8")).toBe(csv);
  expect(exports).toBe(1);
  await expect(page.locator("summary")).toHaveCount(1);
  await expect(filters.getByLabel("Title contains", { exact: true })).toHaveValue("The Archive");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test("a failed CSV export preserves the catalog and permits retrying an empty-catalog download", async ({ page }) => {
  let attempts = 0;
  await page.route("**/api/catalog", (route) => route.fulfill({ json: { movies: [] } }));
  await page.route("**/api/catalog/export", (route) => {
    attempts++;
    return attempts === 1
      ? route.fulfill({ status: 503, json: { error: "Catalog storage is unavailable." } })
      : route.fulfill({ contentType: "text/csv; charset=utf-8", body: catalogCsv([]) });
  });
  await page.goto("/");
  await page.getByRole("button", { name: /My catalog/ }).click();
  const button = page.getByRole("button", { name: "Export CSV", exact: true });
  await button.click();
  await expect(page.getByRole("alert").filter({ hasText: "Catalog storage is unavailable." })).toBeVisible();
  await expect(button).toBeEnabled();
  await expect(page.getByText("No DVDs saved yet.", { exact: false })).toBeVisible();
  const downloading = page.waitForEvent("download");
  await button.click();
  const download = await downloading;
  expect(await readFile((await download.path())!, "utf8")).toBe(catalogCsv([]));
  expect(attempts).toBe(2);
  await expect(page.getByRole("alert").filter({ hasText: "Catalog storage is unavailable." })).toHaveCount(0);
});

test("identifies a cover, normalizes the photo, and reuses film confirmation and saving", async ({ page }) => {
  let catalog: CatalogMovie[] = [];
  let identifications = 0;
  await page.route("**/api/catalog", (route) => route.fulfill({ json: { movies: catalog } }));
  await page.route("**/api/movies/identify", async (route) => {
    identifications++;
    expect(route.request().headers()["content-type"]).toBe("image/jpeg");
    const image = route.request().postDataBuffer()!;
    expect(image.subarray(0, 3)).toEqual(Buffer.from([0xff, 0xd8, 0xff]));
    const dimensions = await page.evaluate(async (bytes) => {
      const bitmap = await createImageBitmap(new Blob([new Uint8Array(bytes)]));
      const size = [bitmap.width, bitmap.height];
      bitmap.close();
      return size;
    }, [...image]);
    expect(dimensions).toEqual([1600, 800]);
    await route.fulfill({ json: { title: "The Archive", format: "dvd" } });
  });
  await mockFilmChat(page, film, (formats) => {
    catalog = [{ ...film, formats, id: "tmdb-1", libraryId: "default", savedAt: film.fetchedAt }];
    return catalog[0];
  }, true);
  await page.goto("/");
  const image = await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 2000;
    canvas.height = 1000;
    canvas.getContext("2d")!.fillRect(0, 0, canvas.width, canvas.height);
    return canvas.toDataURL("image/png").split(",")[1];
  });
  await page.locator("#chat-cover").setInputFiles({
    name: "cover.png", mimeType: "image/png", buffer: Buffer.from(image, "base64"),
  });
  await expect(page.getByAltText("Chat cover photo preview")).toBeVisible();
  expect(identifications).toBe(0);
  await page.getByRole("button", { name: "Send message" }).click();
  await expect(page.getByText('AI suggests "The Archive"; verify the title and year.', { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "The Archive (1999)" }).click();
  await expect(page.getByText("AI suggests DVD; verify or change the format.")).toBeVisible();
  await expect(page.getByLabel("DVD", { exact: true })).toBeChecked();
  await page.getByLabel("DVD", { exact: true }).uncheck();
  await page.getByLabel("Blu-ray", { exact: true }).check();
  expect(catalog).toEqual([]);
  await page.getByRole("button", { name: "Confirm add The Archive (1999)" }).click();
  await expect(page.getByText("The Archive is in your catalog.", { exact: true })).toBeVisible();
  expect(identifications).toBe(1);
  await page.reload();
  await page.getByRole("button", { name: /My catalog/ }).click();
  await expect(page.locator("summary")).toContainText("The Archive");
  await page.locator("summary").click();
  await expect(page.getByText("Saved formats: Blu-ray")).toBeVisible();
});

test("legacy entries can explicitly add and edit multiple formats without changing film data", async ({ page }) => {
  let saved: CatalogMovie = { ...film, id: "tmdb-1", libraryId: "default", savedAt: film.fetchedAt };
  let updates = 0;
  await page.setViewportSize({ width: 375, height: 812 });
  await page.route("**/api/catalog", (route) => route.fulfill({ json: { movies: [saved] } }));
  await page.route("**/api/catalog/formats", (route) => {
    const body = route.request().postDataJSON();
    updates++;
    if (updates === 1) {
      expect(body).toEqual({ tmdbId: 1, formats: ["dvd", "digital"], expectedFormats: null, dvdScreenFormat: null, expectedDvdScreenFormat: null });
      return route.fulfill({ status: 409, json: { error: "Formats changed. Refresh the catalog." } });
    }
    if (updates === 2) {
      expect(body).toEqual({ tmdbId: 1, formats: ["dvd", "digital"], expectedFormats: null, dvdScreenFormat: null, expectedDvdScreenFormat: null });
      saved = { ...saved, formats: ["dvd", "digital"] };
    } else {
      expect(body).toEqual({ tmdbId: 1, formats: ["digital", "vhs"], expectedFormats: ["dvd", "digital"], dvdScreenFormat: null, expectedDvdScreenFormat: null });
      saved = { ...saved, formats: ["digital", "vhs"] };
    }
    return route.fulfill({ json: { movie: saved } });
  });
  await page.goto("/");
  await page.getByRole("button", { name: /My catalog/ }).click();
  await page.locator("summary").click();
  await expect(page.getByText("Saved formats: Not recorded")).toBeVisible();
  const update = page.getByRole("button", { name: "Update formats" });
  await expect(update).toBeDisabled();
  await page.getByLabel("DVD", { exact: true }).check();
  await page.getByLabel("Digital", { exact: true }).check();
  expect(updates).toBe(0);
  await update.click();
  await expect(page.getByRole("alert").filter({ hasText: "Formats changed" })).toBeVisible();
  await update.click();
  await expect(page.getByText("Saved formats: DVD, Digital")).toBeVisible();
  await page.getByLabel("DVD", { exact: true }).uncheck();
  await page.getByLabel("VHS", { exact: true }).check();
  await update.click();
  await expect(page.getByText("Saved formats: Digital, VHS")).toBeVisible();
  expect(saved.plot).toBe(film.plot);
  expect(saved.savedAt).toBe(film.fetchedAt);
  expect(updates).toBe(3);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test("cover errors permit a typed retry and do not save or search automatically", async ({ page }) => {
  let searches = 0;
  let identifications = 0;
  await page.route("**/api/catalog", (route) => {
    expect(route.request().method()).toBe("GET");
    return route.fulfill({ json: { movies: [] } });
  });
  await page.route("**/api/movies/identify", (route) => {
    identifications++;
    return route.fulfill({ status: 422, json: { error: "No readable movie title was identified." } });
  });
  await page.route("**/api/chat", (route) => {
    searches++;
    expect(route.request().postDataJSON()).toEqual({ action: "message", message: "Manual title" });
    return route.fulfill({ json: { sessionId: "test-session", text: "TMDB found no matches.", matches: [], movie: null, confirmationId: null, saved: false } });
  });
  await page.goto("/");
  const input = page.locator("#chat-cover");
  await input.setInputFiles({
    name: "too-large.png", mimeType: "image/png", buffer: Buffer.alloc(20 * 1024 * 1024 + 1),
  });
  await expect(page.getByRole("alert").filter({ hasText: "20 MB or smaller" })).toBeVisible();
  expect(identifications).toBe(0);
  await expect(page.getByRole("button", { name: "Send message", exact: true })).toBeDisabled();
  await input.setInputFiles({
    name: "cover.png", mimeType: "image/png",
    buffer: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=", "base64"),
  });
  await page.getByRole("button", { name: "Send message", exact: true }).click();
  await expect(page.getByRole("alert").filter({ hasText: "No readable movie title was identified." })).toBeVisible();
  expect(searches).toBe(0);
  await page.getByRole("textbox", { name: "Chat with CineVault" }).fill("Manual title");
  await page.getByRole("button", { name: "Remove attachment" }).click();
  await page.getByRole("button", { name: "Send message" }).click();
  await expect(page.getByText("TMDB found no matches.", { exact: true })).toBeVisible();
  expect(searches).toBe(1);
});

test("catalog filters combine criteria, warn about unknown metadata, clear correctly and fit mobile", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  const saved = { ...film, id: "tmdb-1", libraryId: "default", savedAt: film.fetchedAt };
  await page.route("**/api/catalog", (route) => {
    expect(route.request().method()).toBe("GET");
    return route.fulfill({ json: { movies: [
      { ...saved, genres: ["Science Fiction"], castNames: ["Actor 6"] },
      { ...saved, tmdbId: 2, id: "tmdb-2", title: "Older entry", year: 1994 },
      { ...saved, tmdbId: 3, id: "tmdb-3", title: "A comedy", genres: ["Comedy"], castNames: ["Actor 6"] },
    ] } });
  });
  await page.goto("/");
  await page.getByRole("button", { name: /My catalog/ }).click();
  await expect(page.locator("summary")).toHaveCount(3);
  const toggle = page.getByRole("button", { name: "Filter your saved films" });
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await expect(page.getByLabel("Genre", { exact: true })).toBeHidden();
  await toggle.focus();
  await page.keyboard.press("Enter");
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  const filters = page.getByRole("form", { name: "Catalog filters" });
  await filters.getByLabel("Genre", { exact: true }).fill("sci-fi");
  await filters.getByLabel("Actor", { exact: true }).fill("Actor 6");
  await filters.getByLabel("Director", { exact: true }).fill("A Director");
  await filters.getByLabel("From year").fill("1990");
  await filters.getByLabel("Through year").fill("1999");
  await filters.getByLabel("Award status").selectOption("won");
  await filters.getByRole("button", { name: "Apply filters" }).click();
  await expect(page.locator("summary")).toHaveCount(1);
  await expect(page.locator("summary")).toContainText("The Archive");
  await expect(page.getByText("1 / 3", { exact: true })).toBeVisible();
  await expect(page.getByText("1 of 3 saved films match.")).toHaveClass("sr-only");
  await expect(page.getByRole("status").filter({ hasText: "1 additional film could not be fully evaluated" })).toBeVisible();
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await expect(page.getByLabel("Genre", { exact: true })).toBeHidden();
  await expect(page.getByText("1 / 3", { exact: true })).toBeVisible();
  await toggle.click();
  await expect(filters.getByLabel("Genre", { exact: true })).toHaveValue("sci-fi");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.getByRole("button", { name: "Chat", exact: true }).click();
  await page.getByRole("button", { name: /My catalog/ }).click();
  await expect(filters.getByLabel("Genre", { exact: true })).toHaveValue("sci-fi");
  await expect(page.locator("summary")).toHaveCount(1);
  await filters.getByRole("button", { name: "Clear filters" }).click();
  await expect(filters.getByLabel("Genre", { exact: true })).toHaveValue("");
  await expect(filters.getByLabel("From year")).toHaveValue("");
  await expect(filters.getByLabel("Award status")).toHaveValue("");
  await expect(page.locator("summary")).toHaveCount(3);
  await filters.getByLabel("From year").fill("2000");
  await filters.getByLabel("Through year").fill("1990");
  await filters.getByRole("button", { name: "Apply filters" }).click();
  await expect(filters.getByRole("alert")).toContainText("starting year must not be later");
  await expect(page.locator("summary")).toHaveCount(3);
});

test("missing metadata updates only on explicit confirmed action and remains usable after failure", async ({ page }) => {
  let saved: CatalogMovie = { ...film, id: "tmdb-1", libraryId: "default", savedAt: film.fetchedAt };
  let updates = 0;
  await page.route("**/api/catalog", (route) => {
    expect(route.request().method()).toBe("GET");
    return route.fulfill({ json: { movies: [saved] } });
  });
  await page.route("**/api/catalog/search-metadata", (route) => {
    updates++;
    expect(route.request().postDataJSON()).toEqual({ tmdbId: 1 });
    if (updates === 1) return route.fulfill({ status: 502, json: { error: "TMDB is temporarily unavailable." } });
    saved = { ...saved, genres: ["Science Fiction"], castNames: ["Actor 6"] };
    return route.fulfill({ json: { movie: saved } });
  });
  await page.goto("/");
  await page.getByRole("button", { name: /My catalog/ }).click();
  await expect(page.getByText("1 saved film has missing searchable metadata.", { exact: false })).toBeVisible();
  await page.locator("summary").click();
  const button = page.getByRole("button", { name: "Update searchable metadata" });
  expect(updates).toBe(0);
  page.once("dialog", (dialog) => dialog.dismiss());
  await button.click();
  expect(updates).toBe(0);
  page.on("dialog", (dialog) => dialog.accept());
  await button.click();
  await expect(page.getByRole("alert").filter({ hasText: "TMDB is temporarily unavailable." })).toBeVisible();
  await expect(button).toBeEnabled();
  await button.click();
  await expect(button).toHaveCount(0);
  await expect(page.getByText("Other saved details were preserved.", { exact: false })).toBeVisible();
  await expect(page.getByText(film.plot!)).toBeVisible();
  await page.getByRole("button", { name: "Filter your saved films" }).click();
  await page.getByLabel("Actor", { exact: true }).fill("Actor 6");
  await page.getByRole("button", { name: "Apply filters" }).click();
  await expect(page.locator("summary")).toHaveCount(1);
  await expect(page.getByText("missing searchable metadata", { exact: false })).toHaveCount(0);
  expect(updates).toBe(2);
});

test("real upload and catalog routes accept the browser origin but reject foreign origins", async ({ page }) => {
  await page.route("**/api/catalog", async (route) => {
    if (route.request().method() === "GET") {
      await route.fulfill({ json: { movies: [] } });
    } else {
      await route.continue();
    }
  });
  await page.goto("/");
  const statuses = await page.evaluate(async () => {
    const upload = await fetch("/api/movies/identify", {
      method: "POST",
      headers: { "Content-Type": "text/plain" },
      body: "origin-check",
    });
    const catalog = await fetch("/api/catalog", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}",
    });
    const chat = await fetch("/api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "reset" }),
    });
    const session = await chat.json();
    const forgedConfirmation = await fetch("/api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "confirm", formats: ["dvd"], sessionId: session.sessionId, confirmationId: crypto.randomUUID() }),
    });
    const metadata = await fetch("/api/catalog/search-metadata", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}",
    });
    const awards = await fetch("/api/catalog/awards", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}",
    });
    return [upload.status, catalog.status, chat.status, forgedConfirmation.status, metadata.status, awards.status];
  });
  expect(statuses).toEqual([415, 400, 200, 409, 400, 400]);
  const foreign = await page.request.post("/api/movies/identify", {
    headers: { Origin: "https://other.example", "Content-Type": "text/plain" },
    data: "origin-check",
  });
  expect(foreign.status()).toBe(403);
});

test("saved awards distinguish Berlin outcomes and support filters without refresh controls on mobile", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  const saved: CatalogMovie = {
    ...film, title: "If I Had Legs I'd Kick You", awards: [],
    id: "tmdb-1", libraryId: "default", savedAt: film.fetchedAt,
    awardRecognition: { version: 1, complete: true, checkedAt: "2026-03-01", records: [
      { body: "berlin", category: "Golden Bear", legacyAwardId: "Q154590", outcome: "nominated", year: 2025, recipient: "If I Had Legs I'd Kick You", sourceUrl: "https://en.wikipedia.org/w/index.php?oldid=123" },
      { body: "berlin", category: "Silver Bear for Best Leading Performance", outcome: "won", year: 2025, recipient: "Rose Byrne", sourceUrl: "https://en.wikipedia.org/w/index.php?oldid=123" },
    ] },
  };
  let updates = 0;
  await page.route("**/api/catalog", (route) => {
    expect(route.request().method()).toBe("GET");
    return route.fulfill({ json: { movies: [saved] } });
  });
  await page.route("**/api/catalog/awards", (route) => {
    updates++;
    return route.abort();
  });
  await page.goto("/");
  await page.getByRole("button", { name: /My catalog/ }).click();
  await page.locator("summary").click();
  await expect(page.getByRole("button", { name: "Update awards", exact: true })).toHaveCount(0);
  await expect(page.getByText("Nominated (2025)", { exact: true })).toBeVisible();
  await expect(page.getByText("Won (2025)", { exact: true })).toBeVisible();
  await expect(page.getByText("Rose Byrne", { exact: true })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Berlin Film Festival" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Cannes Film Festival" })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Golden Bear", exact: true })).toHaveAttribute("href", "https://en.wikipedia.org/w/index.php?oldid=123");
  await expect(page.getByText(film.plot!, { exact: true })).toBeVisible();
  await expect(page.getByText("needs expanded awards coverage", { exact: false })).toHaveCount(0);
  await page.getByRole("button", { name: "Filter your saved films" }).click();
  const filters = page.getByRole("form", { name: "Catalog filters" });
  await filters.getByLabel("Award organization / festival").selectOption("berlin");
  await filters.getByLabel("Award status").selectOption("nominated");
  await filters.getByRole("button", { name: "Apply filters" }).click();
  await expect(page.locator("summary")).toHaveCount(1);
  await filters.getByLabel("Specific top prize").selectOption("Q154590");
  await filters.getByLabel("Award status").selectOption("won");
  await filters.getByRole("button", { name: "Apply filters" }).click();
  await expect(page.locator("summary")).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  expect(saved).toMatchObject({ plot: film.plot, savedAt: film.fetchedAt, fetchedAt: film.fetchedAt });
  expect(updates).toBe(0);
});

test("prose awards show only recorded prizes and never turn omissions into negative matches", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  const nomination = "The film was nominated for the Palme d'Or at the Cannes Film Festival.";
  const win = "In the end, it won the Special Jury Prize.";
  const saved: CatalogMovie = {
    ...film, title: "Crash", originalTitle: "Crash", year: 1996, awards: [],
    id: "tmdb-1", libraryId: "default", savedAt: film.fetchedAt,
    awardRecognition: { version: 1, complete: true, checkedAt: "2026-03-01", aiExtractionVersion: 1, records: [
      { body: "cannes", category: "Palme d'Or", legacyAwardId: "Q179808", outcome: "nominated", year: null, recipient: null, evidence: nomination, sourceUrl: "https://en.wikipedia.org/w/index.php?oldid=123" },
      { body: "cannes", category: "Special Jury Prize", outcome: "won", year: null, recipient: null, evidence: win, sourceUrl: "https://en.wikipedia.org/w/index.php?oldid=123" },
    ] },
  };
  await page.route("**/api/catalog", (route) => {
    expect(route.request().method()).toBe("GET");
    return route.fulfill({ json: { movies: [saved] } });
  });
  await page.goto("/");
  await page.getByRole("button", { name: /My catalog/ }).click();
  await page.locator("summary").click();
  const awards = page.getByRole("heading", { name: "Awards and nominations" }).locator("..");
  await expect(awards.getByRole("heading", { level: 4 })).toHaveText(["Cannes Film Festival"]);
  await expect(awards.getByRole("link", { name: "Palme d'Or" })).toBeVisible();
  await expect(awards.getByRole("link", { name: "Special Jury Prize" })).toBeVisible();
  await expect(awards.getByText("Nominated", { exact: true })).toBeVisible();
  await expect(awards.getByText("Won", { exact: true })).toBeVisible();
  await expect(awards.locator("p")).toHaveCount(0);
  await expect(awards.getByText(nomination, { exact: true })).toHaveCount(0);
  await expect(awards.getByText(win, { exact: true })).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.getByRole("button", { name: "Filter your saved films" }).click();
  const filters = page.getByRole("form", { name: "Catalog filters" });
  await filters.getByLabel("Award organization / festival").selectOption("cannes");
  await filters.getByLabel("Award status").selectOption("won");
  await filters.getByRole("button", { name: "Apply filters" }).click();
  await expect(page.locator("summary")).toHaveCount(1);
  await filters.getByLabel("Award organization / festival").selectOption("academy");
  await filters.getByLabel("Award status").selectOption("not-recorded");
  await filters.getByRole("button", { name: "Apply filters" }).click();
  await expect(page.locator("summary")).toHaveCount(0);
  await expect(page.getByRole("status").filter({ hasText: "1 additional film could not be fully evaluated" })).toBeVisible();
});

test("empty expanded and legacy awards show no awards or clarifiers", async ({ page }) => {
  const saved: CatalogMovie[] = [
    { ...film, id: "tmdb-1", libraryId: "default", savedAt: film.fetchedAt,
      awards: film.awards.filter((award) => award.status !== "won") },
    { ...film, id: "tmdb-2", tmdbId: 2, title: "Another film", libraryId: "default", savedAt: film.fetchedAt,
      awardRecognition: { version: 1, complete: false, checkedAt: "2026-03-01", records: [] } },
  ];
  await page.route("**/api/catalog", (route) => route.fulfill({ json: { movies: saved } }));
  await page.goto("/");
  await page.getByRole("button", { name: /My catalog/ }).click();
  await expect(page.locator("summary")).toHaveCount(2);
  for (const summary of await page.locator("summary").all()) await summary.click();
  const sections = page.getByRole("heading", { name: "Awards and nominations" }).locator("..");
  await expect(sections).toHaveCount(2);
  for (const section of await sections.all()) {
    await expect(section).toHaveText("Awards and nominations");
  }
});
