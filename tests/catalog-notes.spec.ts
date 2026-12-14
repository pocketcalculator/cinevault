import { expect, test } from "@playwright/test";
import type { CatalogMovie } from "../src/lib/types";

test("catalog notes are plain text, limited to 500 characters, saved, edited, and cleared", async ({ page }) => {
  let movie: CatalogMovie = {
    tmdbId: 7, title: "The Archive", originalTitle: "The Archive", year: 1999,
    runtimeMinutes: 99, countries: ["France"], directors: ["A Director"], actors: [],
    plot: "A film archive.", plotShortened: false, awards: [], awardWarning: null,
    wikidataId: null, sourceUrl: "https://www.themoviedb.org/movie/7",
    id: "tmdb-7", libraryId: "default", fetchedAt: "2026-01-01", savedAt: "2026-01-02",
    genres: ["Drama"], castNames: [], formats: ["dvd"], dvdScreenFormat: "widescreen",
  };
  let failSave = false;
  await page.route("**/api/catalog", (route) => route.fulfill({ json: { movies: [movie] } }));
  await page.route("**/api/catalog/notes", (route) => {
    const body = route.request().postDataJSON();
    expect(body.tmdbId).toBe(7);
    expect(body.expectedNotes).toBe(movie.notes ?? "");
    expect(body.notes.length).toBeLessThanOrEqual(500);
    if (failSave) return route.fulfill({ status: 503, json: { error: "Could not save notes." } });
    movie = { ...movie, notes: body.notes };
    return route.fulfill({ json: { movie } });
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await page.getByRole("button", { name: /My catalog/ }).click();
  await page.locator("summary").click();
  const notes = page.getByRole("textbox", { name: "Notes", exact: true });
  const save = page.getByRole("button", { name: "Save notes", exact: true });
  await expect(notes).toHaveValue("");
  await expect(save).toBeDisabled();
  const presentationBox = await page.getByLabel("Presentation", { exact: true }).boundingBox();
  const notesBox = await notes.boundingBox();
  const removeBox = await page.getByRole("button", { name: "Remove from catalog" }).boundingBox();
  expect(notesBox!.y).toBeGreaterThan(presentationBox!.y + presentationBox!.height);
  expect(removeBox!.y).toBeGreaterThan(notesBox!.y + notesBox!.height);
  await notes.fill("x".repeat(499));
  await notes.press("End");
  await notes.pressSequentially("yz");
  await expect(notes).toHaveValue("x".repeat(499) + "y");
  await expect(page.getByText("Plain text only. 500/500 characters.")).toBeVisible();
  await save.click();
  await expect(save).toBeDisabled();
  await page.reload();
  await page.getByRole("button", { name: /My catalog/ }).click();
  await page.locator("summary").click();
  await expect(notes).toHaveValue("x".repeat(499) + "y");

  const plainText = "First pressing.\n<b>Not bold</b><script>window.notesExecuted = true</script>";
  await notes.fill(plainText);
  failSave = true;
  await save.click();
  await expect(page.getByRole("alert").filter({ hasText: "Could not save notes." })).toBeVisible();
  await expect(notes).toHaveValue(plainText);
  await expect(save).toBeEnabled();
  failSave = false;
  await save.click();
  await expect(save).toBeDisabled();
  await expect(notes).toHaveValue(plainText);
  expect(await page.evaluate(() => "notesExecuted" in window)).toBe(false);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

  await notes.fill("");
  await save.click();
  await expect(save).toBeDisabled();
  await page.reload();
  await page.getByRole("button", { name: /My catalog/ }).click();
  await page.locator("summary").click();
  await expect(notes).toHaveValue("");
});
