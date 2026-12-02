import "server-only";
import { load, type CheerioAPI } from "cheerio";
import type { Element } from "domhandler";
import { unstable_rethrow } from "next/navigation";
import { z } from "zod";
import { fetchJson } from "./http";
import { getProseAwards, type AwardPassage } from "./award-prose";
import type { AwardBody, AwardCoverage, AwardRecognition } from "./types";

type Cell = { text: string; links: string[] };
const empty: Cell = { text: "", links: [] };
const normalize = (text: string) => text.normalize("NFKD").replace(/\p{M}/gu, "")
  .toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

function linkedTitle(href: string | undefined) {
  if (!href) return null;
  try {
    const url = new URL(href, "https://en.wikipedia.org");
    return url.origin === "https://en.wikipedia.org" && url.pathname.startsWith("/wiki/")
      ? decodeURIComponent(url.pathname.slice(6)).replaceAll("_", " ") : null;
  } catch { return null; }
}

function bodyFor(cell: Cell): AwardBody | undefined {
  const names = [cell.text, ...cell.links].map(normalize);
  if (names.some((name) => /\b(television|tv|games)\b/.test(name))) return undefined;
  if (names.some((name) => /^(academy awards?|academy of motion picture arts and sciences|\d+(st|nd|rd|th) academy awards)$/.test(name))) return "academy";
  if (names.some((name) => /^(bafta( film)? awards?|british academy film awards|\d+(st|nd|rd|th) british academy film awards)$/.test(name))) return "bafta";
  if (names.some((name) => /^(\d+(st|nd|rd|th) )?cannes film festival$/.test(name))) return "cannes";
  if (names.some((name) => /^(\d+(st|nd|rd|th) )?venice (international )?film festival$/.test(name))) return "venice";
  if (names.some((name) => /^(\d+(st|nd|rd|th) )?(berlin (international )?film festival|berlinale)$/.test(name))) return "berlin";
}

function categoryInfo(body: AwardBody, cell: Cell) {
  const names = [cell.text, ...cell.links].map(normalize);
  const text = names.join(" ");
  if (/\b(honorary|honourary|lifetime|career achievement|outstanding british contribution|fellowship|tribute)\b/.test(text)) return null;
  // These independently awarded festival-side prizes are not awards from the festival jury.
  if (/\b(fipresci|ecumenical|queer palm|queer lion|teddy award|palm dog|cinema for unicef|label europa cinemas|netpac|venice days|critics week|directors fortnight)\b/.test(text)) return null;
  const official = body === "academy" || body === "bafta" ||
    (body === "berlin" && /\b(golden bear|golden berlin bear|silver bear|silver berlin bear|alfred bauer|berlinale documentary|gwff|encounters|perspectives)\b/.test(text)) ||
    (body === "venice" && /\b(golden lion|silver lion|volpi cup|grand jury|special jury|marcello mastroianni|best screenplay|luigi de laurentiis|orizzonti|horizons|venice classics|venice immersive)\b/.test(text)) ||
    (body === "cannes" && /\b(palme d or|grand prix|jury prize|best actor|best actress|best director|best screenplay|camera d or|un certain regard)\b/.test(text));
  if (!official) return undefined;
  const legacyAwardId = body === "academy" && names.some((name) => ["academy award for best picture", "best picture"].includes(name)) ? "Q102427" :
    body === "bafta" && names.some((name) => ["bafta award for best film", "best film"].includes(name)) ? "Q139184" :
    body === "cannes" && /\bpalme d or\b/.test(text) && !/\b(short|honorary|special)\b/.test(text) ? "Q179808" :
    body === "venice" && /\bgolden lion\b/.test(text) && !/\b(honorary|lifetime)\b/.test(text) ? "Q209459" :
    body === "berlin" && /\bgolden (berlin )?bear\b/.test(text) && !/\b(honorary|lifetime)\b/.test(text) ? "Q154590" : undefined;
  return { ...(legacyAwardId ? { legacyAwardId } : {}) };
}

function cellData($: CheerioAPI, element: Element): Cell {
  const clone = $(element).clone();
  clone.find("sup, .sortkey, .sorttext, .reference, script, style").remove();
  clone.find("br").replaceWith(", ");
  const links = clone.find("a[href]").toArray().flatMap((anchor) => {
    const title = linkedTitle($(anchor).attr("href"));
    return title ? [title] : [];
  });
  return { text: clone.text().replace(/\s+/g, " ").trim(), links };
}

function uniqueRecords(records: AwardRecognition[]) {
  return records.filter((record, index) => records.findIndex((other) =>
    other.body === record.body && normalize(other.category) === normalize(record.category) &&
    other.outcome === record.outcome && other.year === record.year && other.recipient === record.recipient,
  ) === index);
}

export function extractAwardPassages(html: string, sourceUrl: string): AwardPassage[] {
  const $ = load(html);
  const passages: AwardPassage[] = [];
  let awardLevel = 0;
  $("h2, h3, h4, h5, h6, p, li").each((_, element) => {
    if (/^h[2-6]$/.test(element.tagName)) {
      const level = Number(element.tagName.slice(1));
      if (/^(accolades|awards( and (nominations|accolades))?)$/i.test($(element).text().trim())) awardLevel = level;
      else if (level <= awardLevel) awardLevel = 0;
      return;
    }
    if (!awardLevel || $(element).closest("table, .navbox, .reflist, .references").length ||
      $(element).find("p, li").length) return;
    const categories: AwardPassage["categories"] = [];
    $(element).find("a[href]").each((_, anchor) => {
      const title = linkedTitle($(anchor).attr("href"));
      if (!title) return;
      const name = normalize(title);
      const body: AwardBody | undefined = /^academy award for /.test(name) ? "academy" :
        /^bafta award for /.test(name) ? "bafta" :
        /^(palme d or|camera d or|short film palme d or)$|\bcannes\b.*\b(award|prize|prix)\b|\b(award|prize|prix)\b.*\bcannes\b/.test(name) ? "cannes" :
        /^(golden lion|silver lion|volpi cup|marcello mastroianni award|luigi de laurentiis award)\b/.test(name) ? "venice" :
        /^(golden bear|silver bear|alfred bauer prize|berlinale documentary award)\b/.test(name) ? "berlin" : undefined;
      if (!body) return;
      const cell = cellData($, anchor);
      const info = categoryInfo(body, { ...cell, links: [title] });
      if (!info || !cell.text || categories.some((category) => category.body === body && category.category === cell.text)) return;
      categories.push({ body, category: cell.text, ...info });
    });
    if (categories.length) passages.push({ text: cellData($, element).text, sourceUrl, categories });
  });
  return passages;
}

export function parseWikipediaAwards(html: string, sourceUrl: string): Pick<AwardCoverage, "complete" | "records"> {
  const $ = load(html);
  const records: AwardRecognition[] = [];
  let foundTable = false;
  let complete = true;
  $("table").each((_, table) => {
    const rows: Cell[][] = [];
    const spans: { cell: Cell; remaining: number }[] = [];
    const tableRows = $(table).find("tr").filter((_, row) => $(row).closest("table")[0] === table).toArray();
    if (tableRows.length > 2000) { complete = false; return; }
    for (const tr of tableRows) {
      const row: Cell[] = [];
      for (let column = 0; column < spans.length; column++) {
        if (spans[column]?.remaining > 0) {
          row[column] = spans[column].cell;
          spans[column].remaining--;
        }
      }
      let column = 0;
      for (const element of $(tr).children("th, td").toArray()) {
        while (row[column]) column++;
        const cell = cellData($, element);
        const width = Math.min(20, Math.max(1, Number($(element).attr("colspan")) || 1));
        const height = Math.min(2000, Math.max(1, Number($(element).attr("rowspan")) || 1));
        for (let offset = 0; offset < width; offset++) {
          row[column + offset] = cell;
          spans[column + offset] = { cell, remaining: height - 1 };
        }
        column += width;
      }
      rows.push(row);
    }
    const header = rows.find((row) => row.some((cell) => /^(result|outcome)$/i.test(cell.text)) &&
      row.some((cell) => /^category$/i.test(cell.text)));
    if (!header) return;
    const index = (pattern: RegExp) => header.findIndex((cell) => pattern.test(cell.text));
    const bodyColumn = index(/^(award(s)?( ceremony)?|ceremony|organization|festival|event)$/i);
    const categoryColumn = index(/^category$/i);
    const outcomeColumn = index(/^(result|outcome)$/i);
    const recipientColumn = index(/^(recipient(s)?( and nominee(s)?)?|nominee(s)?|nominee\(s\)|recipient\(s\)|recipient\(s\) and nominee\(s\))$/i);
    const dateColumn = index(/^(date|year|ceremony date|date of ceremony)$/i);
    if (bodyColumn < 0) return;
    foundTable = true;
    for (const row of rows.slice(rows.indexOf(header) + 1)) {
      const body = bodyFor(row[bodyColumn] ?? empty);
      if (!body) continue;
      const category = row[categoryColumn] ?? empty;
      const info = categoryInfo(body, category);
      if (info === null) continue;
      const result = normalize(row[outcomeColumn]?.text ?? "");
      const outcome = result === "won" || result === "winner" ? "won" :
        result === "nominated" || result === "nominee" ? "nominated" : undefined;
      if (!info || !outcome || !category.text) { complete = false; continue; }
      const year = (row[dateColumn]?.text ?? "").match(/\b(18|19|20|21)\d{2}\b/)?.[0];
      records.push({
        body, category: category.text, outcome, year: year ? Number(year) : null,
        recipient: row[recipientColumn]?.text || null, sourceUrl, ...info,
      });
    }
  });
  return { complete: foundTable && complete, records: uniqueRecords(records) };
}

export async function getWikipediaAwards(title: string | null, refresh = false): Promise<AwardCoverage> {
  const unavailable: AwardCoverage = { version: 1, checkedAt: new Date().toISOString(), complete: false, records: [] };
  if (!title) return unavailable;
  let result = unavailable;
  try {
    const page = async (pageTitle: string) => {
      const url = new URL("https://en.wikipedia.org/w/api.php");
      url.search = new URLSearchParams({
        action: "parse", page: pageTitle, prop: "text|revid", format: "json", formatversion: "2", redirects: "1",
      }).toString();
      return fetchJson(url, z.object({
        parse: z.object({ revid: z.number().int().positive(), text: z.string().max(4_000_000) }),
      }), "Wikipedia", { "User-Agent": "CineVault/0.1 (https://github.com/pocketcalculator/cinevault)" }, refresh ? 0 : 86_400);
    };
    const data = await page(title);
    result = {
      ...unavailable,
      ...parseWikipediaAwards(data.parse.text, `https://en.wikipedia.org/w/index.php?oldid=${data.parse.revid}`),
    };
    const passages = extractAwardPassages(data.parse.text, `https://en.wikipedia.org/w/index.php?oldid=${data.parse.revid}`);
    const $ = load(data.parse.text);
    let inAwards = false;
    let list: { title: string; verifyBacklink: boolean } | undefined;
    $("h2, h3, a[href]").each((_, element) => {
      if (element.tagName !== "a") {
        inAwards = /^(accolades|awards( and (nominations|accolades))?)$/i.test($(element).text().trim());
      } else if (inAwards && $(element).closest(".hatnote").length) {
        const candidate = linkedTitle($(element).attr("href"));
        const prefix = "List of accolades received by ";
        if (!candidate?.startsWith(prefix)) return;
        const subject = candidate.slice(prefix.length);
        const exact = normalize(subject) === normalize(title);
        const base = (value: string) => normalize(value.replace(/ \((?:\d{4} )?film\)$/i, ""));
        const year = (value: string) => value.match(/ \((\d{4}) film\)$/i)?.[1];
        const conflictingYears = year(subject) && year(title) && year(subject) !== year(title);
        if (exact || (!list && base(title) && base(subject) === base(title) && !conflictingYears)) {
          list = { title: candidate, verifyBacklink: !exact };
        }
      }
    });
    if (!list) return result.complete || result.records.length ? result :
      { ...result, ...await getProseAwards(title, passages) };
    const additional = await page(list.title);
    if (list.verifyBacklink) {
      const article = load(additional.parse.text);
      const lead = article("p").filter((_, paragraph) => Boolean(article(paragraph).text().trim())).first();
      const identifiesFilm = lead.find("a[href]").toArray().some((anchor) => {
        const target = linkedTitle(article(anchor).attr("href"));
        return target !== null && normalize(target) === normalize(title);
      });
      if (!identifiesFilm) return { ...result, complete: false };
    }
    const parsed = parseWikipediaAwards(additional.parse.text, `https://en.wikipedia.org/w/index.php?oldid=${additional.parse.revid}`);
    const combined = { ...result, ...parsed, records: uniqueRecords([...result.records, ...parsed.records]) };
    if (combined.complete || combined.records.length) return combined;
    return { ...combined, ...await getProseAwards(title, [
      ...passages, ...extractAwardPassages(additional.parse.text, `https://en.wikipedia.org/w/index.php?oldid=${additional.parse.revid}`),
    ]) };
  } catch (error) {
    unstable_rethrow(error);
    return { ...result, complete: false };
  }
}
