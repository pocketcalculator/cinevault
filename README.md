# CineVault

CineVault is a single-user, chat-first film catalog for DVD, Blu-ray, VHS, and digital collections. Search by title, ask about your catalog, or attach a photo of a case. Review the matching film and its details before adding it.

The app runs locally using Next.js, React, and TypeScript. It uses TMDB for film metadata, Wikidata and Wikipedia for awards, Azure Cosmos DB for saved films, and optionally Azure OpenAI through Microsoft Foundry for chat, cover identification, plots, and prose awards.

**This is not an offline app:** lookup requires internet access and the catalog is stored in Azure. The current app is intended for local, single-user use and is not secured for public hosting.

## Get started

### Prerequisites

- Node.js 22.13 or later and npm.
- A [TMDB API Read Access Token](https://www.themoviedb.org/settings/api). Use the read access token, not the shorter API key.
- An Azure Cosmos DB for NoSQL account with a database and container. Create the container with partition key **`/libraryId`**. The default database and container names are `cinevault` and `movies`.
- Optional: a Microsoft Foundry Azure OpenAI deployment that supports vision and function calling, such as GPT-4.1 mini. This enables conversational chat and cover identification as well as AI-assisted plots and prose awards.

Use an existing Cosmos account if you have one. For a small catalog, a single-region shared database with 400 RU/s is a reasonable starting point. [Cosmos DB free tier](https://learn.microsoft.com/en-us/azure/cosmos-db/free-tier), when enabled at account creation, includes the first 1,000 RU/s and 25 GB for one eligible account per subscription; it does not apply to serverless. Check your account and pricing rather than assuming it is free.

### Install and configure

```bash
npm ci
cp .env.example .env.local
```

Set the following values in `.env.local`:

| Variable | Value |
| --- | --- |
| `TMDB_READ_ACCESS_TOKEN` | Your TMDB API Read Access Token |
| `COSMOS_ENDPOINT` | Your Cosmos DB account endpoint |
| `COSMOS_KEY` | An account key |
| `COSMOS_DATABASE` | Existing database name; defaults to `cinevault` |
| `COSMOS_CONTAINER` | Existing container name; defaults to `movies` |
| `AZURE_OPENAI_ENDPOINT` | Optional Azure OpenAI base URL ending in `/openai/v1/` |
| `AZURE_OPENAI_API_KEY` | Optional Azure OpenAI key |
| `AZURE_OPENAI_DEPLOYMENT_NAME` | Optional model **deployment name**, which may differ from the model name |

For Azure OpenAI, use the base URL, not the Foundry project endpoint or the full `/responses` URL. Endpoints on `.openai.azure.com` and `.services.ai.azure.com` are supported. Set all three Azure OpenAI variables to enable the AI features.

Alternatively, after signing in with Azure CLI, configure Cosmos without printing the key:

```bash
node scripts/configure-cosmos.mjs <account-name> <resource-group>
```

This writes the account endpoint and key to `.env.local` and sets the database and container names to `cinevault` and `movies`; change those names afterward if yours differ. It does **not** create Azure resources. Keep `.env.local` private and never commit it, put credentials in the client, or prefix them with `NEXT_PUBLIC_`.

### Run

```bash
npm run db:check
npm run dev
```

Open [http://localhost:3000](http://localhost:3000). The database check writes, reads, and deletes a temporary document in a separate verification partition. The development server listens only on the local loopback interface.

For a local production build:

```bash
npm run build
npm start
```

Without Azure OpenAI, use the direct title actions described below; the catalog and title lookup still work. Without TMDB, the saved catalog can still be viewed, but new film lookup cannot run. A database error is reported rather than silently using temporary local storage.

## Use CineVault

### Find and add a film

1. In **Chat**, enter a title, ask a film question, or attach a cover photo using the paperclip and select **Send**.
2. If there are multiple matches, select the correct film and original release year. A single match opens automatically.
3. Review the film details and select at least one format: **DVD**, **Blu-ray**, **VHS**, or **Digital**. You can select more than one.
4. Select **Confirm add**. AI suggestions and typed confirmations never save a film automatically.

For a direct search without conversational AI, enter only the title and select **Find as film title** or **Check my catalog**. These buttons do not interpret questions. If Azure blocks a legitimate title or question, edit the input to the title alone and use a direct action. Details may still attempt AI plot or award extraction, with fallbacks if unavailable.

For a cover, attach one JPEG, PNG, or WebP image up to 5 MB; convert HEIC first. Front and back covers can work if the title and format are legible. The image is resized and re-encoded in the browser before upload. Text sent alongside the image appears in chat but is not used to identify it. AI may suggest a format, but it can misread or guess the title or format, even for blank images: **review both before saving**. Multi-film compilations are not identified as collections; add their films individually.

### Manage your catalog

**My catalog** shows saved films. Expand an entry to review details, update its formats, or remove it with confirmation. There is one entry per film, with multiple formats rather than separate editions or copies. Re-adding an existing film does not overwrite it; update its formats in My catalog.

Chat and My catalog can filter by title, genre, year, actor, director, award organization/festival, and award status. Selected filters are combined. Missing or older metadata can make a result **unknown**, rather than a definite non-match. Award coverage is not exhaustive; “no win recorded” does not prove a film lost.

Saved films are snapshots and do not refresh automatically. To update an older entry, clear the filters, expand the film, and select **Update searchable metadata** or **Update awards**, then confirm. The first fills missing genres and full cast without changing other details. The second refreshes award information and may incur Azure AI charges for prose-only sources; incomplete retrievals do not overwrite saved awards.

### Chat behavior

Try “Do I own Interstellar?”, “Find The Thing”, or “Show 90s sci-fi in my catalog with major wins.” Chat uses four read-only tools to search films, retrieve details, check ownership, and filter the catalog. Responses are based on tool results, but the model can misunderstand the request; check the results. Ownership is a title-text match, including normalized original titles, not an exhaustive alias search.

Chats and pending confirmations are held in server memory, not Cosmos DB. Reloading starts a separate conversation; **New chat** clears the current session, and abandoned sessions expire after 30 minutes of inactivity. Restarts end chats and pending confirmations but do not delete saved films.

## Film data and sources

| Data | Source and behavior |
| --- | --- |
| Film identity, year, runtime, countries, directors, actors, genres | TMDB; the detail card shows up to five actors, while full credited cast is saved for filtering when available |
| Poster | A TMDB poster path is saved when available; the browser loads the image from TMDB. It may not match your physical cover |
| Plot | An optional AI-generated one-sentence summary of the TMDB overview, or a labeled deterministic excerpt if AI is unavailable or validation fails |
| Awards and nominations | Wikidata top-prize checks and linked Wikipedia awards sources, with source links; eligible prose may be extracted with AI |
| Formats and timestamps | Your selected formats and the times the film was fetched and saved |

Saved entries include the metadata above, source links, and available award provenance; they do not contain the uploaded cover photo or poster image. Older entries may lack poster paths, formats, or searchable metadata. Reviewing an older film in chat may display a newly fetched poster without changing its saved snapshot.

Awards cover selected Academy, BAFTA, Cannes, Venice, and Berlin categories where supported sources record them. A screening alone is not treated as a nomination. Missing or unsupported sources, and the limitations of AI extraction, mean coverage is not authoritative or complete; consult the linked sources. AI plot format and award-evidence checks reduce errors but do not prove factual accuracy or prevent spoilers.

## Privacy and costs

- Azure OpenAI receives chat messages and relevant movie/catalog tool results; cover identification receives the prepared image. Plot and eligible prose-award requests include the relevant source text. Requests use `store: false`, but this does not disable [Azure abuse-monitoring retention](https://learn.microsoft.com/en-us/azure/foundry/responsible-ai/openai/data-privacy); global deployments may process data outside the resource region.
- Photos are processed in memory, not written to disk or Cosmos DB, and are not included in application logs. Conversations are not persisted in the catalog.
- AI requests can incur charges, including automatic plot and eligible prose-award extraction when retrieving fresh details. Cover identification makes one request; plot and prose extraction can each make up to two per uncached source. Caches are process-local and temporary, so restarts and expiry can cause new requests.
- Cosmos throughput and storage beyond any applicable free allowance, AI usage, and additional Azure resources can incur charges. Use pay-as-you-go rather than provisioned model throughput for a small workload, review your deployment's rates, and consider Azure budget alerts. Alerts are not hard spending caps.

## Troubleshooting

| Problem | Check |
| --- | --- |
| Film lookup is not configured | Set `TMDB_READ_ACCESS_TOKEN` to the read access token, then restart the app. |
| Catalog or database check fails | Verify the endpoint, key, database and container names, `/libraryId` partition key, and Cosmos firewall. If your public IP changed, update the firewall rather than opening it to all networks. |
| Chat or cover identification is unavailable | Set all three Azure OpenAI variables, verify the base URL and deployment name, and restart. Use direct title lookup while troubleshooting. |
| Azure content filter blocks a request | Enter only the film title and use **Find as film title** or **Check my catalog**. Cover identification can also be blocked; type the title instead. |
| Film or award data is missing | Refine the title; TMDB search displays only its first page of matches. Sources may lack data. Older saved snapshots can be explicitly updated as described above. |

## Development and checks

```bash
npm run lint
npm test
npm run build
```

Unit tests mock external providers and do not require credentials. Browser tests also use mocked provider responses; they require a production build and Playwright's Chromium:

```bash
npx playwright install chromium
npm run build
npm run test:e2e
```

`npm run db:check` uses the real Cosmos account and temporarily writes a document. `npm run eval:offline` runs a focused set of mocked tests without Azure charges.

`npm run eval:live` uses `.env.local` and Chromium to run seven synthetic cases against the configured Azure deployment. It makes up to 18 paid Azure requests, but no TMDB or Cosmos requests or database writes. Results are written to ignored `evals/results/` files and overwritten on the next run. Compare with [`evals/baseline.json`](evals/baseline.json), and manually review plot faithfulness and award evidence. The checked-in baseline is a single small sample: its blank-image case returned an invented title, and its positive cover is synthetic rather than a real case.

## Hosting

There is currently no Dockerfile. Both `npm run dev` and `npm start` bind to loopback; a container or cloud host needs an appropriate listening address and port. The app already uses cloud services, so containerizing it would not eliminate the Cosmos DB or Azure AI dependencies.

Before exposing the app remotely, add authentication and authorization or restrict access through a properly secured private network, implement rate limiting, protect runtime secrets, use HTTPS, and plan Cosmos firewall access for the host's outbound addresses. Same-origin checks are not authentication; verify their behavior behind an HTTPS-terminating proxy. The single fixed library partition and in-memory sessions are not designed for multiple users or instances. Managed identity would require changes to the current account-key-based connection.

## Credits

Film metadata is supplied by [TMDB](https://www.themoviedb.org). This product uses the TMDB API but is not endorsed or certified by TMDB. Award records use [Wikidata](https://www.wikidata.org) data under CC0 and Wikipedia contributions under [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/), with source links for attribution and citations. Review TMDB's terms if your use becomes commercial.
