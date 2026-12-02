# CineVault

A single-user, locally run, chat-first web app for cataloging films in a DVD and Blu-ray library. Built with Next.js, React, TypeScript, and Azure Cosmos DB for NoSQL, with Azure OpenAI through Microsoft Foundry for conversation, cover identification, and one-sentence plot summaries. Direct title lookup in chat still works without Azure configured, using deterministic plot excerpts.

Search by film title, select the correct film and release year, review its details, and add it to your catalog. Saved films persist in Azure; expand an entry to view its metadata, or remove it with confirmation. Duplicate additions keep the existing entry.

You can also upload a DVD or Blu-ray front-cover photo. Azure AI suggests a title and the app runs the same TMDB lookup; review the film and release year before saving. Film identity and factual metadata come from TMDB, Wikidata and Wikipedia; the optional AI plot is clearly labeled. AI never automatically adds a film.

## How it works

1. In **Chat**, enter a title, ask a film question, or attach a cover photo using the paperclip and send it.
2. Select the correct title and original release year if there are multiple matches; a single match opens its details automatically.
3. Review the details, select at least one format (DVD, Blu-ray, VHS or Digital), then click **Confirm add**. Select multiple formats if you own the film in more than one.

The catalog stores one entry per film with one or more formats, not separate editions or copies. Expand a saved film in **My catalog** to update its formats; older entries show "Not recorded" until explicitly updated. Multi-film compilations are not identified as collections: search for each included movie by title and add it separately. The app does not infer a collection's contents from its packaging name.

```text
Title search -----------------------------> TMDB matches
Cover photo -> Azure AI title suggestion -> TMDB matches
    -> Review film details, awards and nominations -> Save to Cosmos DB
```

The app runs on your machine, but it is not an offline catalog: lookup requires internet access, saved films live in Azure, chat sends your messages and relevant catalog/movie tool results to Azure AI, cover identification sends the prepared image, and automatic plot generation sends the film title, year and up to 8,000 characters of its TMDB overview. Prose-only award extraction can additionally send the film title, recognized prize labels and up to 8,000 characters of Wikipedia award-section text.

## Chat and catalog search

Try **Do I own Interstellar?**, **Find The Thing**, **Add Interstellar (2014)**, or **Show 90s sci-fi in my catalog with major wins**. Azure chooses from four validated, read-only tools: saved-title ownership lookup, saved-catalog filtering, TMDB title search, and details retrieval for known candidates. Ownership matches include normalized original titles and distinguish release years, but are title-text matches, not exhaustive alias matching. An unavailable catalog produces an error, never a false "not owned."

The server constructs chat replies from the latest tool result rather than displaying free-form model text. Ownership replies name the title actually checked and report only matching saved titles; if no tool was called, the app asks for a title or filters rather than presenting an unverified claim. This limits conversational explanations, and the model can still misunderstand which title or filters were requested, so review the displayed results.

Candidate buttons select the film and year when results are ambiguous. A single TMDB result is reviewed automatically. Select at least one format before confirming; for cover photos, AI may suggest a format, which must be reviewed and can be changed. The server then uses an opaque, session-bound confirmation for that film's metadata. **Only clicking Confirm add creates a catalog entry through chat**; typing "yes" or asking the model to save cannot write. If the catalog is unavailable, details can still be displayed, but ownership is unknown and saving is disabled. There is no model-callable write tool. New turns invalidate previous confirmations, and a used, expired, or failed confirmation requires a fresh review. Duplicate additions keep the existing entry; change its formats in My catalog.

Azure content filters can reject legitimate film titles. The app identifies these blocks instead of showing a generic server failure; it does not weaken the filters or automatically retry blocked chat requests. Failed messages stay in the input for editing and an explicit direct title search. That search uses TMDB rather than conversational AI; automatic plot generation can still fall back to the TMDB excerpt if Azure blocks it.

For a direct search without conversational AI, enter only the film title in chat and select **Find as film title** to search TMDB, or **Check my catalog** to look for saved title matches. These actions do not interpret conversational requests: after a blocked question such as "Do I own ...?", edit the input to contain just the title. TMDB lookup offers the usual candidate selection and explicit confirmation; catalog checks preserve the same alias and remake caveats as chat. Film details may still use Azure for optional plot or awards extraction, with the existing fallbacks. Cover identification itself requires Azure and can still be blocked; type the title in that case. TMDB search retains its existing `include_adult=false` setting.

Chats and pending confirmations live only in server memory; browser history lives only in page memory. **New chat** clears the current session. Reloading starts a separate conversation; abandoned server sessions expire after 30 minutes of inactivity and are cleaned up on subsequent requests. Server restarts also end chats, but never remove saved films. The current single-process design is for local use, not multi-instance hosting.

Each conversational turn can make up to four conversational Azure requests and execute at most three tool calls, with no automatic conversation retries. Each fresh film-details retrieval can additionally make up to two plot-summary requests and, for eligible prose-only awards, up to two award-extraction requests, as described below. Context keeps at most six complete turns / 48,000 serialized characters; a session allows 40 requests, and the server allows 50 active sessions. These bounds limit runaway work, not total Azure spending. The app does not stream replies or persist conversations in Cosmos DB. Use the existing GPT-4.1 mini deployment below; no additional Azure resource is required.

### Filtering saved films

Chat and **My catalog** share the same deterministic filters: title/original title, genre, inclusive year range, actor, director, award organization/festival, and award status. All selected filters are combined with AND. Names and titles use case/accent-insensitive substring matching; genres use exact names, with `sci-fi` / `scifi` accepted for Science Fiction. Awards support **Winner**, **Nominated**, or **Winner or nominee** across categories from the Academy, BAFTA Film Awards, Cannes, Venice and Berlin. The optional **Specific top prize** filter retains Best Picture, Best Film, Palme d'Or, Golden Lion and Golden Bear. Selecting an organization/prize without a status defaults to Winner. "No win recorded" never means a verified loss.

Newly retrieved films include genres and all credited-cast names for searching, while detail cards still show only the top five actors. Legacy records can prove a match from their saved top-five actors, but cannot prove another actor is absent. Missing/empty required metadata or unverified awards produce **unknown**, not a false negative. Results list confirmed matches and warn about additional films that could not be fully evaluated. A known mismatch in another filter still rules a film out. Chat shows up to 20 results with the full match count; refine the filters for more.

Older entries show a missing-search-metadata notice. In **My catalog**, clear filters, expand each affected film and click **Update searchable metadata**, then confirm the dialog. This explicit action fetches only genres and full credited cast from TMDB, and conditionally patches only missing search fields. It preserves titles, plots, displayed actors, directors, awards, `fetchedAt`, and `savedAt`; already populated search fields are not refreshed. Failed, deleted, or concurrently updated records are not overwritten or recreated. No AI calls, automatic migration, or background writes are involved. Empty arrays returned by TMDB stop the update prompt but can still leave searches incomplete; this action cannot repair unavailable years, directors, or awards.

For this small, single-user catalog, filtering runs in memory over the existing single-partition catalog read (in the browser for My catalog, on the server for chat). No new Cosmos index, container, Azure AI Search service, or dependency is needed. A larger catalog would need paginated server-side retrieval and indexing work.

Azure AI Search, hosted Foundry evaluations, and cloud telemetry remain future work. Same-origin checks, strict action/tool schemas, confirmation enforcement, and Azure's configured deployment content filters are used now; additional Foundry guardrail configuration is not provisioned automatically.

### Awards and nominations

Fresh details include source-recorded wins and explicit nominations across award categories, including individual achievements tied to the film. Cards show only organizations/festivals with records, displaying the linked category, outcome and award year when recorded. For example, **If I Had Legs I'd Kick You** has a **2025 Golden Bear nomination**, separate from **Rose Byrne's Silver Bear for Best Leading Performance win**. A screening or competition entry alone is not converted into a nomination.

Wikidata's existing five top-prize win checks are supplemented by deterministic parsing of Wikipedia accolades tables, using Cheerio. The English article must be linked from the film's verified Wikidata entity, not guessed from its title. At most one identity-matched dedicated accolades list, explicitly linked from the film's awards section, is followed. Differences such as `Her (2013 film)` versus `Her (film)` require an exact backlink to the film in the list's lead paragraph; conflicting release years are rejected. Rowspans and column spans are resolved before interpreting category/outcome/recipient/year. Wikipedia records link to the exact source revision and its citations. Recognizable independently awarded festival-side prizes, television awards and lifetime/career honors are excluded. Unrecognized festival categories or outcomes leave expanded coverage incomplete rather than being guessed.

When table extraction supplies neither a usable table nor records, **eligible prose-only awards sections can use Azure AI extraction**. For example, *Crash* (1996) states its Palme d'Or nomination and Special Jury Prize win in paragraphs. Only paragraphs/list items in an awards section, containing recognizable linked prizes from the five supported organizations/festivals, are eligible; navigation, reference lists, tables and unrelated bodies are excluded. Inputs are limited to eight passages, 2,000 characters per passage, 8,000 characters total and 12 candidate prizes per passage; oversized/unsupported sources stay unverified rather than being truncated into apparent completeness.

The model selects server-held passage/prize IDs, not invented categories or URLs. Each result must include a contiguous source quote containing its prize and an explicit, non-negated win/nomination cue. The surrounding sentence is also checked for negation, including contractions, so a shortened quote cannot simply omit it. Award years and recipients must appear in that same quote; a film's release year is never substituted for its award year. Invalid output gets one stricter retry within a shared 12-second AI deadline. Missing configuration, refusals, provider/content-filter errors, empty extraction or repeated invalid output retain unverified coverage; lookup still works. Saved records retain `aiExtractionVersion` and quoted `evidence`, though cards do not display them. These constraints check provenance and basic wording, **not complete semantic accuracy or exhaustive coverage**; use the linked sources to review results. Positive matches are searchable, but omissions from AI-assisted coverage always remain unknown, including for "No win recorded" filters.

Prose extraction can incur **up to two paid Azure requests per uncached source**, including explicit awards updates, using the existing deployment and no model write tools. A separate bounded process-local cache (200 entries) coalesces requests and reuses successful extraction for 24 hours or partial/failed results for five minutes. Its key includes source revisions/text, film, extraction version and deployment; unchanged source revisions can reuse extraction even during an explicit source refresh. Restarts, eviction or expiry can incur new requests. Reading saved entries and searchable-metadata updates do not call this model, and supported tables incur no award-extraction calls.

This is **source coverage, not an exhaustive awards database**. Missing articles, unsupported tables/categories, incomplete sources and provider failures can leave records unverified. A successfully read table supplies the checked-source statuses when legacy Wikidata classification is unresolved; existing positive evidence is preserved, rather than reporting the whole lookup as incomplete. A successfully read table does not prove that every recognition was reported. Old saved snapshots retain their top-prize checks but cannot establish an all-category or nomination negative. Positive legacy wins remain searchable; expanded searches warn about unknown entries.

For saved entries, clear **My catalog** filters, expand the film, select **Update awards**, and confirm the dialog, which warns about potential prose-extraction charges. This fetches fresh award sources without their usual 24-hour cache and conditionally patches only awards/provenance fields, preserving titles, plots (including AI summaries), credits, searchable metadata, `fetchedAt` and `savedAt`. Previously verified positives are retained when absent from newer sources. Failed/incomplete retrievals and concurrent updates/deletions leave the saved record unchanged. There is no automatic migration, new Azure resource or paid awards-data API.

### One-sentence AI plots

With Azure configured, retrieving fresh film details automatically attempts an English, **18–30-word, single-sentence** summary of the TMDB overview. Selecting a candidate, or looking up a single match, retrieves its details and may generate a summary. This uses the existing Azure deployment, with no new services or dependencies.

The prompt restricts generation to source facts and the premise/central conflict, avoiding endings and revelations. The server requires strict JSON, one sentence with terminal punctuation, the word limit, no markup/links/line breaks/ellipses, and no numeric details absent from the source. Invalid output gets **one** stricter retry within a shared 12-second AI deadline. Provider errors, missing configuration, refusals, insufficient source, or repeated validation failures use the original deterministic TMDB excerpt; a missing synopsis remains explicitly unavailable and makes no AI call. Lookup and saving do not fail just because summary generation fails.

These are format checks and limited grounding checks, **not a proof of factual accuracy, grammatical completeness or spoiler avoidance**. Review the plot before saving. The model is instructed to return no summary rather than invent or pad facts. Cards label AI summaries and fallbacks distinctly. Successful results save as optional `aiPlotSummary` / `aiSummaryVersion` fields while retaining the original `plot` / `plotShortened` fallback; fallback snapshots carry `aiSummaryFallback`. Existing saved entries are neither regenerated nor migrated, and searchable-metadata updates never change plots.

Generation can incur up to two paid Azure requests per uncached film/source combination, including when adding directly through the catalog API. A bounded, process-local cache (200 entries) coalesces concurrent work and reuses successful results for 24 hours, or fallbacks for five minutes, keyed by film, source, deployment and summary version. This reduces repeated review/save charges, but is not durable: restarts, expiry, eviction or separate server processes can cause new requests. Reading saved catalog entries or reviewing a saved film in chat does not regenerate its plot. No background backfill is performed.

## Run locally

Requires Node.js 22.13+ (for the database check) and npm.

```bash
npm ci
cp .env.example .env.local
```

Obtain a free **API Read Access Token** from [TMDB API settings](https://www.themoviedb.org/settings/api). Set `TMDB_READ_ACCESS_TOKEN` in `.env.local`. Use the read access token, not the shorter API key. Credentials stay server-side; never prefix them with `NEXT_PUBLIC_` or commit `.env.local`.

Set `COSMOS_ENDPOINT`, `COSMOS_KEY`, `COSMOS_DATABASE`, and `COSMOS_CONTAINER` in the same file. The database and container must already exist, with partition key `/libraryId`. With an authenticated Azure CLI, you can configure an account without printing its key:

```bash
node scripts/configure-cosmos.mjs <account-name> <resource-group>
npm run db:check
npm run dev
```

Open **http://localhost:3000**. The server binds to the loopback interface only. To run the production build locally:

```bash
npm run build
npm start
```

Without a TMDB token, the app still opens and your saved catalog works, but lookup displays a configuration error. Database failures are also shown explicitly; the app never substitutes a temporary local catalog.

## Film data and limitations

| Field | Source / behavior |
| --- | --- |
| Title and year | TMDB record; review the automatic single match or select among remakes |
| Poster thumbnail | TMDB poster path when available; the browser loads the image from TMDB |
| Run time | TMDB minutes; missing or zero values show as unavailable |
| Country | Countries of origin/production, not release markets |
| Director | All credits whose job is Director |
| Top five actors | TMDB billing order, deduplicated by person; fewer if unavailable |
| Searchable genres and full cast | TMDB genres and all credited-cast names; optional for legacy snapshots until explicitly updated |
| Awards and nominations | Wikipedia's film-linked accolades tables or quoted AI-assisted prose across Academy/BAFTA/Cannes/Venice/Berlin categories, plus Wikidata's five top-prize win checks; category, outcome, year, recipient and revision/source links |
| Plot | Versioned AI summary of the TMDB overview when valid; otherwise its first sentence, shortened to 29 words when necessary with an ellipsis and notice |

Fallback shortening is deterministic extraction, **not** AI rewriting, and may end mid-thought on long source sentences. Direct title search does not use conversational AI; fresh details can incur automatic summary charges when Azure is configured. Without Azure, direct lookup and saving still work with the deterministic fallback.

Wikidata checks use the film's Wikidata ID, or match its TMDB/IMDb ID when missing. Its legacy top-prize checks use **award received** (`P166`), including edition-specific instance/subclass links, and never count nominations as wins. Expanded categories/nominations come from the film's linked Wikipedia awards tables as described above. All coverage remains a catalog aid, not an authoritative awards database.

Title lookup displays TMDB's first page of closest matches; refine the title if needed. TMDB, Wikidata and Wikipedia lookup responses are cached for up to 24 hours; explicit awards updates bypass the award-source cache. Azure chat and cover requests are not cached; plot results use the bounded in-memory cache above. Saved entries are snapshots and are not automatically refreshed; use the separate explicit searchable-metadata and awards updates described above.

Newly saved films retain the TMDB poster path, not the image itself. Older catalog entries remain unchanged; reviewing one in chat attempts to fetch its poster without updating its saved snapshot. If a poster is missing or unavailable, the film's initial is shown instead. Poster images are loaded from TMDB by the browser and may not match the physical disc cover.

## Azure chat, cover identification, plots and prose awards (optional for direct title lookup)

Deploy a vision- and function-calling-capable Azure OpenAI model, such as GPT-4.1 mini, in Microsoft Foundry using Standard pay-as-you-go pricing, not provisioned throughput. Chat, cover identification and automatic plot summaries share the deployment. Add these server-only settings to `.env.local`:

```dotenv
AZURE_OPENAI_ENDPOINT=https://your-resource.services.ai.azure.com/openai/v1/
AZURE_OPENAI_API_KEY=your-key
AZURE_OPENAI_DEPLOYMENT_NAME=your-deployment-name
```

Use the OpenAI **base URL** ending in `/openai/v1/`, not the project endpoint or the full `/responses` URL. Azure endpoints ending in `.openai.azure.com` are also supported. Use the actual deployment name, which may differ from the model name. Restart the app after changing environment settings. Without this configuration, direct title search in chat and the catalog still work.

Use the paperclip in the chat composer to attach one JPEG, PNG, or WebP photo up to 5 MB, then select **Send**. Text entered with an attachment appears in the conversation but is not used to identify the cover. Remove the attachment to send a text-only message; the direct title actions also remove it. Convert HEIC files first. The browser resizes the photo to at most 1,600 pixels on its longest side and re-encodes it as JPEG, removing original metadata before sending it. The server independently checks upload size and image format. Front or back covers can be used, though the title and medium must be legible. The model can suggest a format from visible labeling, but can be wrong or uncertain; review it or select the format yourself. Glare, remakes, and localized artwork can be ambiguous. The model is instructed to reject unreadable or uncertain covers, but can still guess incorrectly, even for a blank image. Check the suggested title and candidate carefully, or use direct title search.

Photos are processed in memory, not written to disk or Cosmos DB, and are not included in application logs. Chat messages, tool results and plot-generation content are also excluded from application logs. All Azure requests use `store: false`; chat supplies local history, not Azure-stored conversation IDs. Chat and cover identification are not cached; summary results use the process-local cache above and are saved only with a confirmed film. This does not disable Azure abuse-monitoring retention; see [Azure data privacy](https://learn.microsoft.com/en-us/azure/foundry/responsible-ai/openai/data-privacy). Global deployments may process messages and images outside the resource's region.

Each explicit identification sends one billable model request; the app does not automatically retry. Image input and the short response incur token charges. Check your deployment's current rates and configure budget alerts (not hard spending caps). No agents, image storage, or additional database resources are required.

## Azure database and cost

Use **Cosmos DB for NoSQL** with the lifetime free-tier discount, not Azure DocumentDB's MongoDB-compatible offering. The [free tier](https://learn.microsoft.com/en-us/azure/cosmos-db/free-tier) includes 1,000 RU/s and 25 GB for one account per subscription and must be enabled at account creation. Serverless does not support this discount.

For a small catalog, use a single region and a shared database with **400 RU/s**, plus one container. The approved initial setup also caps total account throughput at 1,000 RU/s and uses local redundant periodic backups. This does **not** cap storage costs: monitor storage and any extra resources or throughput. Do not add regions, paid diagnostics, or containers with dedicated throughput without reviewing costs.

Keep the account firewall restricted to your machine's public IPv4 address. If your IP changes, update the firewall before using the app. Do not open access to all networks to work around connection errors.

The application uses a single `default` library partition. `npm run db:check` writes, reads, and deletes a uniquely named temporary document in a separate verification partition.

## Checks

```bash
npm run lint
npm test
npm run build
npm run db:check
```

Unit tests mock providers and do not require credentials. They cover film metadata, AI plot validation/retry/fallback/caching/versioned persistence, award-table rowspans/outcomes/identity/source failures, prose-award evidence validation/retry/fallback/caching/source bounds, organization-wide nomination filters and legacy/AI uncertainty, safe awards-only refreshes and positive-evidence preservation, combined catalog filters, conditional search-metadata patches, catalog writes, upload limits and formats, Azure identification responses and failures, chat tool routing/history, ownership lookup, confirmation binding/replay/expiry, unsupported tools, request limits, and same-origin validation. The database check requires the real Azure account. Never commit tokens, keys, or data exports; this repository is public.

Browser checks exercise chat title disambiguation, labeled AI plots and deterministic fallback saves, metadata display, combined filters and completeness warnings, explicit metadata/awards updates with cancellation/failure recovery, distinct Berlin nomination/win display and filters, concise award displays and conservative omitted-award filters, catalog interactions, cover preview and resizing, confirmation before saving, reset/error fallback, safe text rendering, and mobile layout with mocked API responses. An additional check exercises real upload, catalog, metadata/awards-update, and chat routes' same-origin/confirmation validation, without calling Azure AI or writing to the database:

```bash
npx playwright install chromium
npm run build
npm run test:e2e
```

### Evaluations

Use the local-only baseline first:

```bash
npm run eval:offline
```

This runs existing mocked tests for ownership, catalog filters, confirmation, cover handling, plots and awards. It incurs no Azure charges, but it does not measure the model.

With the existing `.env.local` Azure configuration and Playwright Chromium installed, **`npm run eval:live`** runs seven fixed synthetic cases through the real application prompts and existing deployment. It makes at most 18 paid Azure requests, sends synthetic titles, synopsis, award text and generated test images to Azure, and makes no TMDB or Cosmos requests or database writes. Catalog and film data are mocked; confirmation writes only to a mock. The run restricts Node network requests to the configured Azure endpoint. It creates no Foundry evaluation service or other Azure resources.

The command writes ignored local files `evals/results/latest.json` (per-case pass/fail) and `evals/results/observations.json` (synthetic plot, award evidence, response model, token usage when returned, source hashes and a deployment fingerprint). These files are overwritten on the next run. Compare the same cases with the checked-in [`evals/baseline.json`](evals/baseline.json) after model or prompt changes; a nonzero exit means a case failed, not necessarily that the provider was unavailable. The baseline is one small sample, not a measure of overall model accuracy. Review the synthetic plot against its source for faithfulness and spoilers, and review award evidence manually; format and exact-quote checks alone cannot prove semantic accuracy. The cover test uses a synthetic text-only image and does not establish real-cover accuracy.

The initial live baseline passed six of seven checks; the model invented a title for a blank image. Users must review cover suggestions and the correct candidate before saving. Real-cover testing and a larger, reviewed evaluation set remain necessary before drawing broader conclusions.

## Before deploying the web app to Azure

This initial app is **single-user and local-only**. Before public hosting, add authentication and authorization, per-user library partitions, request rate limits, and an appropriate network-access policy. Prefer managed identity over account keys in Azure. The loopback start command must also be changed for the hosting platform. No web hosting resources have been provisioned.

## Credits

Film metadata is supplied by [TMDB](https://www.themoviedb.org). This product uses the TMDB API but is not endorsed or certified by TMDB. Award records are supplied by [Wikidata](https://www.wikidata.org) under CC0 and Wikipedia contributors under [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/); extracted Wikipedia facts are reorganized into catalog records with revision links for attribution and citations. Review TMDB's terms if your use becomes commercial.
