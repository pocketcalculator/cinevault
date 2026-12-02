import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("./azure", () => ({ azureResponse: vi.fn() }));
import { azureResponse } from "./azure";
import { extractAwardPassages, getWikipediaAwards, parseWikipediaAwards } from "./wikipedia-awards";

const source = "https://en.wikipedia.org/w/index.php?oldid=123";
// Reduced to factual table cells from the film's sourced accolades table.
const table = `<table><tr><th>Award</th><th>Date of ceremony</th><th>Category</th><th>Recipient</th><th>Result</th><th>Ref.</th></tr>
<tr><th>Academy Awards</th><td>March 15, 2026</td><td>Best Actress</td><td rowspan="3">Rose Byrne</td><td>Nominated</td><td><sup>[29]</sup></td></tr>
<tr><th>Actor Awards</th><td>2026</td><td>Best Actress</td><td>Nominated</td><td></td></tr>
<tr><th>BAFTA Awards</th><td>February 22, 2026</td><td>Best Actress in a Leading Role</td><td>Nominated</td><td></td></tr>
<tr><th rowspan="2">Berlin International Film Festival</th><td rowspan="2">February 23, 2025</td><td><a href="/wiki/Golden_Bear">Golden Bear</a></td><td>If I Had Legs I'd Kick You</td><td>Nominated</td><td rowspan="2"><sup>[35]</sup></td></tr>
<tr><td>Silver Bear for Best Leading Performance</td><td>Rose Byrne</td><td>Won</td></tr></table>`;

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.mocked(azureResponse).mockReset();
});

describe("source-backed Wikipedia awards", () => {
  it("extracts the example's separate Golden Bear nomination and Silver Bear win with rowspans, years and recipients", () => {
    const result = parseWikipediaAwards(table, source);
    expect(result.complete).toBe(true);
    expect(result.records).toHaveLength(4);
    expect(result.records).toContainEqual({
      body: "berlin", category: "Golden Bear", legacyAwardId: "Q154590", outcome: "nominated",
      year: 2025, recipient: "If I Had Legs I'd Kick You", sourceUrl: source,
    });
    expect(result.records).toContainEqual({
      body: "berlin", category: "Silver Bear for Best Leading Performance", outcome: "won",
      year: 2025, recipient: "Rose Byrne", sourceUrl: source,
    });
    expect(result.records.filter((record) => record.body !== "berlin").map((record) => record.recipient))
      .toEqual(["Rose Byrne", "Rose Byrne"]);
  });

  it("keeps all-category achievements separate from top prizes and ignores television/independent prizes", () => {
    const html = `<table><tr><th>Award</th><th>Year</th><th>Category</th><th>Recipient(s) and nominee(s)</th><th>Result</th></tr>
<tr><td>BAFTA Film Awards</td><td>2025</td><td>Best Film Not in the English Language</td><td>A Director</td><td>Won</td></tr>
<tr><td>Cannes Film Festival</td><td>2025</td><td>Best Actress</td><td>An Actress</td><td>Won</td></tr>
<tr><td>Venice Film Festival</td><td></td><td>Volpi Cup for Best Actor</td><td>An Actor</td><td>Nominated</td></tr>
<tr><td>Venice Film Festival</td><td>2025</td><td>FIPRESCI Prize</td><td>A Film</td><td>Won</td></tr>
<tr><td>Berlin International Film Festival</td><td>2025</td><td>Honorary Golden Bear</td><td>A Career Honoree</td><td>Won</td></tr>
<tr><td>British Academy Television Awards</td><td>2025</td><td>Best Actor</td><td>An Actor</td><td>Won</td></tr></table>`;
    const result = parseWikipediaAwards(html, source);
    expect(result.complete).toBe(true);
    expect(result.records).toHaveLength(3);
    expect(result.records[0]).not.toHaveProperty("legacyAwardId");
    expect(result.records[2]).toMatchObject({ body: "venice", year: null, recipient: "An Actor" });
  });

  it("does not turn screenings or unrecognized results/categories into nominations or definitive negatives", () => {
    expect(parseWikipediaAwards("<p>Selected for the Berlin competition.</p>", source)).toEqual({ complete: false, records: [] });
    for (const change of [
      table.replace("Nominated</td><td rowspan", "In competition</td><td rowspan"),
      table.replace("Silver Bear for Best Leading Performance", "Unknown jury category"),
    ]) {
      expect(parseWikipediaAwards(change, source).complete).toBe(false);
    }
    expect(parseWikipediaAwards(table + table, source).records).toHaveLength(4);
  });

  it("uses a revision link and bypasses provider caching for explicit refreshes", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ parse: { revid: 123, text: table } })));
    const result = await getWikipediaAwards("If I Had Legs I'd Kick You", true);
    expect(result).toMatchObject({ version: 1, complete: true, checkedAt: expect.any(String) });
    expect(result.records.every((record) => record.sourceUrl === source)).toBe(true);
    const [url, options] = vi.mocked(fetch).mock.calls[0];
    expect((url as URL).hostname).toBe("en.wikipedia.org");
    expect((url as URL).searchParams.get("page")).toBe("If I Had Legs I'd Kick You");
    expect(options).toMatchObject({ next: { revalidate: 0 } });
    expect(azureResponse).not.toHaveBeenCalled();
  });

  it("follows at most one identity-matched accolades list linked from the film's awards section", async () => {
    vi.stubGlobal("fetch", vi.fn()
      .mockResolvedValueOnce(Response.json({ parse: { revid: 1, text: `${table}<h2>Accolades</h2><div class="hatnote">Main article:
<a href="/wiki/List_of_accolades_received_by_Another_Film">Other film</a>
<a href="/wiki/List_of_accolades_received_by_The_Archive">The Archive</a></div>` } }))
      .mockResolvedValueOnce(Response.json({ parse: { revid: 123, text: table } })));
    expect((await getWikipediaAwards("The Archive")).records).toHaveLength(4);
    expect(fetch).toHaveBeenCalledTimes(2);
    const url = vi.mocked(fetch).mock.calls[1][0] as URL;
    expect(url.searchParams.get("page")).toBe("List of accolades received by The Archive");
  });

  it("preserves inline positive evidence as incomplete when a linked accolades list is unavailable", async () => {
    vi.stubGlobal("fetch", vi.fn()
      .mockResolvedValueOnce(Response.json({ parse: { revid: 123, text: `${table}<h2>Accolades</h2>
<div class="hatnote"><a href="/wiki/List_of_accolades_received_by_The_Archive">Main article</a></div>` } }))
      .mockResolvedValueOnce(new Response("unavailable", { status: 503 })));
    const result = await getWikipediaAwards("The Archive");
    expect(result.complete).toBe(false);
    expect(result.records).toHaveLength(4);
    expect(result.records.every((record) => record.sourceUrl === source)).toBe(true);
  });

  it("verifies disambiguation-name differences using the exact film backlink in the accolades lead", async () => {
    const herTable = `<table><tr><th>Award</th><th>Date of ceremony</th><th>Category</th><th>Recipient(s)</th><th>Result</th></tr>
<tr><th rowspan="5">Academy Awards</th><td rowspan="5">March 2, 2014</td><td>Best Picture</td><td>Megan Ellison, Spike Jonze and Vincent Landay</td><td>Nominated</td></tr>
<tr><td>Best Original Screenplay</td><td>Spike Jonze</td><td>Won</td></tr>
<tr><td>Best Original Score</td><td>William Butler and Owen Pallett</td><td>Nominated</td></tr>
<tr><td>Best Original Song</td><td>Karen O and Spike Jonze</td><td>Nominated</td></tr>
<tr><td>Best Production Design</td><td>K. K. Barrett and Gene Serdena</td><td>Nominated</td></tr></table>`;
    vi.stubGlobal("fetch", vi.fn()
      .mockResolvedValueOnce(Response.json({ parse: { revid: 1, text: `<h3>Accolades</h3>
<div class="hatnote"><a href="/wiki/List_of_accolades_received_by_Her_(film)">Main article</a></div>` } }))
      .mockResolvedValueOnce(Response.json({ parse: { revid: 123, text: `
<p><a href="/wiki/Her_(2013_film)">Her</a> is a 2013 film.</p>${herTable}` } })));
    const result = await getWikipediaAwards("Her (2013 film)", true);
    expect(result.complete).toBe(true);
    expect(result.records).toHaveLength(5);
    expect(result.records).toContainEqual(expect.objectContaining({
      body: "academy", category: "Best Original Screenplay", outcome: "won", year: 2014, recipient: "Spike Jonze",
    }));
    expect(result.records).toContainEqual(expect.objectContaining({
      legacyAwardId: "Q102427", outcome: "nominated", year: 2014,
    }));
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it.each([
    '<p><a href="/wiki/Her_(1969_film)">Her</a> is an older film.</p>',
    '<p>A different film.</p><div class="navbox"><a href="/wiki/Her_(2013_film)">Her</a></div>',
    '<p><a href="https://other.example/wiki/Her_(2013_film)">Her</a></p>',
  ])("rejects a differently named accolades list without an exact lead backlink: %s", async (lead) => {
    vi.stubGlobal("fetch", vi.fn()
      .mockResolvedValueOnce(Response.json({ parse: { revid: 1, text: `<h3>Accolades</h3>
<div class="hatnote"><a href="/wiki/List_of_accolades_received_by_Her_(film)">Main article</a></div>` } }))
      .mockResolvedValueOnce(Response.json({ parse: { revid: 123, text: lead + table } })));
    expect(await getWikipediaAwards("Her (2013 film)")).toMatchObject({ complete: false, records: [] });
  });

  it("does not follow a linked accolades list for a conflicting release year", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ parse: { revid: 1, text: `<h3>Accolades</h3>
<div class="hatnote"><a href="/wiki/List_of_accolades_received_by_Her_(1969_film)">Main article</a></div>` } })));
    expect(await getWikipediaAwards("Her (2013 film)")).toMatchObject({ complete: false, records: [] });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("leaves missing pages, tables and provider failures unverified without guessing film identity", async () => {
    vi.stubGlobal("fetch", vi.fn());
    expect(await getWikipediaAwards(null)).toMatchObject({ complete: false, records: [] });
    expect(fetch).not.toHaveBeenCalled();
    for (const response of [
      new Response("rate limited", { status: 429 }),
      Response.json({ error: { code: "missingtitle" } }),
      Response.json({ parse: { revid: 1, text: "<p>No awards table.</p>" } }),
    ]) {
      vi.mocked(fetch).mockResolvedValueOnce(response);
      expect(await getWikipediaAwards("A Film")).toMatchObject({ complete: false, records: [] });
    }
  });

  it("extracts only scoped, recognizable film-award links from prose, not navigation, tables or unrelated award bodies", () => {
    const sentence = `The film was nominated for the <a href="/wiki/Palme_d%27Or">Palme d'Or</a>.`;
    const html = `<p>${sentence}</p><h2>Reception</h2><h3>Accolades</h3>
<p>${sentence} In the end, it won the <a href="/wiki/Jury_Prize_(Cannes_Film_Festival)">Special Jury Prize</a>.<sup>[1]</sup></p>
<h4>Other awards</h4><p>It won <a href="/wiki/Genie_Award">Genie Awards</a>.</p>
<div class="navbox"><p>${sentence}</p></div><table><tr><td><p>${sentence}</p></td></tr></table>
<h3>Other films</h3><p>${sentence}</p>`;
    expect(extractAwardPassages(html, source)).toEqual([{
      text: "The film was nominated for the Palme d'Or. In the end, it won the Special Jury Prize.",
      sourceUrl: source,
      categories: [
        { body: "cannes", category: "Palme d'Or", legacyAwardId: "Q179808" },
        { body: "cannes", category: "Special Jury Prize" },
      ],
    }]);
  });

  it("falls back to evidence-backed AI only after verified prose cannot supply an awards table", async () => {
    vi.stubEnv("AZURE_OPENAI_ENDPOINT", "https://test.services.ai.azure.com/openai/v1/");
    vi.stubEnv("AZURE_OPENAI_API_KEY", "test-secret");
    vi.stubEnv("AZURE_OPENAI_DEPLOYMENT_NAME", "test-deployment");
    const evidence = "The film was nominated for the Palme d'Or.";
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ parse: { revid: 123, text: `<h3>Accolades</h3>
<p>The film was nominated for the <a href="/wiki/Palme_d%27Or">Palme d'Or</a>.</p>` } })));
    vi.mocked(azureResponse).mockResolvedValue({
      status: "completed", output: [{ type: "message", content: [{ type: "output_text", text: JSON.stringify({
        complete: true, records: [{ passageId: 0, categoryId: 0, outcome: "nominated", year: null, recipient: null, evidence }],
      }) }] }],
    });
    expect(await getWikipediaAwards("Crash (1996 film)", true)).toMatchObject({
      complete: true, aiExtractionVersion: 1, records: [{
        body: "cannes", legacyAwardId: "Q179808", outcome: "nominated", year: null, evidence, sourceUrl: source,
      }],
    });
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(azureResponse).toHaveBeenCalledTimes(1);
  });
});
