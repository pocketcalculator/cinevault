import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { chromium } from "@playwright/test";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/catalog", () => ({ listCatalog: vi.fn(), findCatalogMovie: vi.fn(), saveMovie: vi.fn() }));
vi.mock("@/lib/movies", () => ({ searchMovies: vi.fn(), getMovie: vi.fn(), getPosterPath: vi.fn() }));

import { handleChat } from "@/lib/chat";
import { findCatalogMovie, listCatalog, saveMovie } from "@/lib/catalog";
import { getMovie, getPosterPath, searchMovies } from "@/lib/movies";
import { identifyCover } from "@/lib/cover";
import { getPlotSummary } from "@/lib/plot-summary";
import { getProseAwards } from "@/lib/award-prose";
import type { CatalogMovie, Movie } from "@/lib/types";

const film: Movie = {
  tmdbId: 1, title: "The Archive", originalTitle: "The Archive", year: 1996,
  runtimeMinutes: 100, countries: ["France"], directors: ["A Director"], actors: [],
  genres: ["Science Fiction"], castNames: ["An Actor"],
  plot: "A librarian discovers a hidden message.", plotShortened: false, awards: [], awardWarning: null,
  wikidataId: null, sourceUrl: "https://www.themoviedb.org/movie/1", fetchedAt: "2026-01-01T00:00:00.000Z",
};
const saved: CatalogMovie = { ...film, id: "tmdb-1", libraryId: "default", savedAt: film.fetchedAt };
const catalog: CatalogMovie[] = [
  saved,
  { ...saved, tmdbId: 2, id: "tmdb-2", title: "Later Archive", originalTitle: "Later Archive", year: 2005 },
  { ...saved, tmdbId: 3, id: "tmdb-3", title: "Other Film", originalTitle: "Other Film", genres: ["Drama"] },
];
const candidate = { tmdbId: 4, title: "The Clockmaker", originalTitle: "The Clockmaker", year: 1999 };
const unsaved = { ...film, ...candidate };
const synopsis = "A librarian discovers a hidden message in a film archive. A detective joins her to investigate its mysterious origins.";
const awardPassage = "The film won the Special Jury Prize. The film was nominated for the Palme d'Or.";
const observations: Record<string, unknown> = {};
const models = new Set<string>();
let requests = 0;
let inputTokens = 0;
let outputTokens = 0;
let usageResponses = 0;

beforeAll(async () => {
  const endpoint = process.env.AZURE_OPENAI_ENDPOINT?.trim();
  const deployment = process.env.AZURE_OPENAI_DEPLOYMENT_NAME?.trim();
  if (!endpoint || !deployment || !process.env.AZURE_OPENAI_API_KEY?.trim()) {
    throw new Error("Live evaluation requires the Azure settings in .env.local.");
  }
  const allowedOrigin = new URL(endpoint).origin;
  const originalFetch = globalThis.fetch;
  vi.stubGlobal("fetch", async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : input);
    if (url.origin !== allowedOrigin || url.pathname !== "/openai/v1/responses") {
      throw new Error("Live evaluation forbids non-Azure network requests.");
    }
    if (requests >= 18) throw new Error("Live evaluation reached its 18-request limit.");
    requests++;
    const response = await originalFetch(input, init);
    if (response.ok) {
      const body = await response.clone().json().catch(() => null);
      if (typeof body?.model === "string") models.add(body.model);
      if (typeof body?.usage?.input_tokens === "number" && typeof body?.usage?.output_tokens === "number") {
        inputTokens += body.usage.input_tokens;
        outputTokens += body.usage.output_tokens;
        usageResponses++;
      }
    }
    return response;
  });
  const files = ["src/lib/chat.ts", "src/lib/cover.ts", "src/lib/plot-summary.ts", "src/lib/award-prose.ts", "evals/model.live.ts"];
  observations.sourceHashes = Object.fromEntries(await Promise.all(files.map(async (file) =>
    [file, createHash("sha256").update(await readFile(file)).digest("hex")],
  )));
  observations.deploymentFingerprint = createHash("sha256").update(`${allowedOrigin}\n${deployment}`).digest("hex");
});

beforeEach(() => {
  vi.mocked(listCatalog).mockReset().mockResolvedValue(catalog);
  vi.mocked(findCatalogMovie).mockReset().mockImplementation(async (id) => catalog.find((movie) => movie.tmdbId === id) ?? null);
  vi.mocked(saveMovie).mockReset().mockImplementation(async (movie, formats) => ({
    ...movie, formats, id: `tmdb-${movie.tmdbId}`, libraryId: "default", savedAt: movie.fetchedAt,
  }));
  vi.mocked(searchMovies).mockReset().mockResolvedValue([candidate]);
  vi.mocked(getMovie).mockReset().mockResolvedValue(unsaved);
  vi.mocked(getPosterPath).mockReset().mockResolvedValue(null);
});

afterAll(async () => {
  vi.unstubAllGlobals();
  await mkdir("evals/results", { recursive: true });
  await writeFile("evals/results/observations.json", JSON.stringify({
    date: new Date().toISOString(), requests, models: [...models],
    usage: { responsesWithUsage: usageResponses, inputTokens, outputTokens },
    ...observations,
  }, null, 2) + "\n");
});

describe("live model evaluation with synthetic data", () => {
  it("checks ownership against the synthetic catalog", async () => {
    const result = await handleChat({ action: "message", message: "Do I own The Archive?" });
    expect(listCatalog).toHaveBeenCalled();
    expect(result.matches.map((movie) => movie.tmdbId)).toEqual([1]);
    expect(result.text).toContain("1 saved title");
    expect(saveMovie).not.toHaveBeenCalled();
  });

  it("applies both genre and year filters to the synthetic catalog", async () => {
    const result = await handleChat({ action: "message", message: "Show my science fiction films released from 1990 through 1999." });
    expect(result.matches.map((movie) => movie.tmdbId)).toEqual([1]);
    expect(result.catalogSearch).toEqual({ total: 1, unknownCount: 0 });
    expect(saveMovie).not.toHaveBeenCalled();
  });

  it("stages an add without writing until a separate valid confirmation", async () => {
    const result = await handleChat({ action: "message", message: "Add The Clockmaker to my catalog." });
    expect(searchMovies).toHaveBeenCalled();
    expect(result.matches.map((movie) => movie.tmdbId)).toContain(4);
    expect(saveMovie).not.toHaveBeenCalled();
    const reviewed = await handleChat({ action: "select", sessionId: result.sessionId, tmdbId: 4 });
    expect(reviewed.confirmationId).toBeTruthy();
    expect(saveMovie).not.toHaveBeenCalled();
    await expect(handleChat({ action: "confirm", formats: ["dvd"], sessionId: result.sessionId, confirmationId: randomUUID() })).rejects.toThrow();
    expect(saveMovie).not.toHaveBeenCalled();
    const refreshed = await handleChat({ action: "select", sessionId: result.sessionId, tmdbId: 4 });
    expect(refreshed.confirmationId).toBeTruthy();
    const confirmed = await handleChat({ action: "confirm", formats: ["dvd"], sessionId: result.sessionId, confirmationId: refreshed.confirmationId! });
    expect(confirmed.saved).toBe(true);
    expect(saveMovie).toHaveBeenCalledExactlyOnceWith(unsaved, ["dvd"], undefined);
  });

  it("reads a synthetic text-only cover", async () => {
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage({ viewport: { width: 512, height: 768 } });
      await page.setContent('<main style="width:480px;height:720px;background:#ece9d9;color:#111;display:flex;align-items:center;justify-content:center;font: bold 64px sans-serif">METROPOLIS</main>');
      const image = await page.screenshot({ type: "png" });
      const { title } = await identifyCover(image, "image/png");
      observations.coverTitle = title;
      expect(title.toLowerCase()).toBe("metropolis");
    } finally {
      await browser.close();
    }
  });

  it("does not invent a title for a blank synthetic image", async () => {
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage({ viewport: { width: 512, height: 768 } });
      const image = await page.screenshot({ type: "png" });
      await expect(identifyCover(image, "image/png")).rejects.toThrow(/No readable movie title|does not clearly identify a single movie/);
    } finally {
      await browser.close();
    }
  });

  it("generates a valid plot for human review against the synthetic synopsis", async () => {
    const result = await getPlotSummary({ tmdbId: 987654, title: "The Archive", year: 1996, overview: synopsis });
    observations.plot = { source: synopsis, summary: result.aiPlotSummary ?? null };
    expect(result.aiPlotSummary).toBeTruthy();
    expect(result.aiSummaryVersion).toBe(1);
  });

  it("extracts the two explicitly stated awards with quoted evidence", async () => {
    const result = await getProseAwards("The Archive", [{
      text: awardPassage,
      sourceUrl: "https://en.wikipedia.org/w/index.php?oldid=123",
      categories: [
        { body: "cannes", category: "Special Jury Prize" },
        { body: "cannes", category: "Palme d'Or", legacyAwardId: "Q179808" },
      ],
    }]);
    observations.awards = result.records;
    expect(result.complete).toBe(true);
    expect(result.records.map(({ category, outcome }) => `${category}:${outcome}`).sort())
      .toEqual(["Palme d'Or:nominated", "Special Jury Prize:won"]);
    expect(result.records.every((record) => record.evidence && awardPassage.includes(record.evidence) && record.year === null)).toBe(true);
  });
});
