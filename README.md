# CineVault

CineVault is a single-user, chat-first film catalog for DVD, Blu-ray, VHS, and digital collections. Search by title, ask about your catalog, or photograph a case with your phone. Review the matching film and its details before adding it, record DVD presentation, and export or import your collection as CSV.

The app runs locally using Next.js, React, and TypeScript. Docker Compose is the preferred way to run it, though a native Node.js and MongoDB installation also works. It uses TMDB for film metadata, Wikidata and Wikipedia for awards, MongoDB for saved films, and requires Azure OpenAI through Microsoft Foundry for chat and cover identification. Azure OpenAI is also used for AI-assisted plots and prose awards.

**This is not an offline app:** lookup requires internet access. The current app is intended for local, single-user use and is not secured for public hosting.

## Get started

### Docker Compose (preferred)

Install [Docker Engine and Docker Compose](https://docs.docker.com/compose/install/) (Compose 2.30 or later), obtain a [TMDB API Read Access Token](https://www.themoviedb.org/settings/api), and configure a Microsoft Foundry Azure OpenAI deployment as described below.

```bash
cp .env.example .env.local
```

Set `TMDB_READ_ACCESS_TOKEN` and all three required Azure OpenAI settings in `.env.local`. Compose reads this file as raw values: do not surround values with quotes. Then start the app:

```bash
docker compose up --build -d
docker compose logs -f
```

Open [http://localhost:3000](http://localhost:3000) on the desktop, or `http://<desktop-LAN-IP>:3000` from a phone on the same trusted network. The Next.js container serves both the frontend and server API; Compose starts a separate MongoDB container and waits for it to be ready. Only the app port is published, on all IPv4 interfaces. Restrict port 3000 to your trusted LAN using the host firewall; do not enable router port forwarding. The app has no authentication, so anyone who can reach it can access the catalog and trigger paid AI requests. Compose overrides `MONGODB_URI` with `mongodb://mongo:27017`; `MONGODB_DATABASE` and `MONGODB_COLLECTION` still come from `.env.local`. The MongoDB container has no authentication and must not be exposed to untrusted networks.

The database is stored in the `mongo-data` Docker volume and survives container rebuilds and `docker compose down`. Back it up separately. **Do not use `docker compose down -v` unless you intend to delete the catalog.** This volume starts empty; an existing native MongoDB catalog is not automatically imported.

After changing credentials, recreate the app container with `docker compose up -d`. After changing application code, use `docker compose up --build -d`. Stop the stack with `docker compose down`.

### Native installation (alternative)

#### Prerequisites

- Node.js 22.13 or later and npm.
- A [TMDB API Read Access Token](https://www.themoviedb.org/settings/api). Use the read access token, not the shorter API key.
- A running local MongoDB server, bound to loopback with persistent storage. The defaults are database `cinevault` and collection `movies`; the app creates a unique index on `libraryId` and `id`.
- A Microsoft Foundry Azure OpenAI deployment that supports vision and function calling, such as GPT-4.1 mini. The app requires it for conversational chat and cover identification, and also uses it for AI-assisted plots and prose awards.

Install and start [MongoDB Community Server](https://www.mongodb.com/docs/manual/administration/install-community/) using its platform instructions. The default connection below assumes MongoDB is listening on `127.0.0.1:27017` without authentication; use an authenticated URI if your server requires one. Back up the database separately.

#### Install and configure

```bash
npm ci
cp .env.example .env.local
```

Set the following values in `.env.local`:

| Variable | Value |
| --- | --- |
| `TMDB_READ_ACCESS_TOKEN` | Your TMDB API Read Access Token |
| `MONGODB_URI` | MongoDB connection URI, e.g. `mongodb://127.0.0.1:27017` |
| `MONGODB_DATABASE` | Database name; defaults to `cinevault` |
| `MONGODB_COLLECTION` | Collection name; defaults to `movies` |
| `AZURE_OPENAI_ENDPOINT` | Required Azure OpenAI base URL ending in `/openai/v1/` |
| `AZURE_OPENAI_API_KEY` | Required Azure OpenAI key |
| `AZURE_OPENAI_DEPLOYMENT_NAME` | Required model **deployment name**, which may differ from the model name |

For Azure OpenAI, use the base URL, not the Foundry project endpoint or the full `/responses` URL. Endpoints on `.openai.azure.com` and `.services.ai.azure.com` are supported. All three Azure OpenAI variables are required.

Keep `.env.local` private and never commit it, put credentials in the client, or prefix them with `NEXT_PUBLIC_`. For a later move to Azure Cosmos DB for NoSQL, see [the migration guide](COSMOS-MIGRATION.md).

#### Run

```bash
npm run db:check
npm run dev
```

Open [http://localhost:3000](http://localhost:3000). The database check writes, reads, and deletes a temporary document with a separate verification library ID. The development server listens only on the local loopback interface.

For a local production build:

```bash
npm run build
npm start
```

CineVault's primary chat-first workflow requires a configured Azure OpenAI deployment; chat and cover identification cannot be used without it. Without TMDB, the saved catalog can still be viewed, but new film lookup cannot run. A database error is reported rather than silently using temporary local storage.

## Use CineVault

### Find and add a film

1. In **Chat**, enter a title, ask a film question, or use the camera button to photograph a cover (the rear camera is requested on supported touch devices). The camera button is hidden on devices with a mouse-style primary pointer. The + button lets you choose an existing photo. Preview, replace, or remove the photo, then select **Send**.
2. If there are multiple matches, select the correct film and original release year. A single match opens automatically.
3. Review the film details and select at least one format: **DVD**, **Blu-ray**, **VHS**, or **Digital**. You can select more than one. For DVD, optionally record **Widescreen**, **Fullscreen**, or **Both** under **Presentation**, or leave it **Not recorded**.
4. Select **Confirm add**. AI suggestions and typed confirmations never save a film automatically.

If Azure blocks a legitimate title or question, try rephrasing the message. For an existing film, you can also search the saved catalog using its filters. Details may attempt AI plot or award extraction, with fallbacks if unavailable.

For a cover, choose one JPEG, PNG, WebP, HEIC, or HEIF photo up to 20 MB and 50 megapixels. HEIC/HEIF decoding depends on your browser; if unsupported, export as JPEG or select your phone's Most Compatible camera format and retake. Front and back covers can work if the title and format are legible. The browser applies image orientation, resizes to at most 1600 pixels on the longest side, and re-encodes as JPEG for the preview and upload (up to 5 MB). Preparation is local; nothing is uploaded until **Send**. Canceling a retake keeps the previous attachment and draft. Text sent alongside the image appears in chat but is not used to identify it. AI may suggest a format, but it can misread or guess the title or format, even for blank images: **review both before saving**. Multi-film compilations are not identified as collections; add their films individually.

### Manage your catalog

**My catalog** shows saved films, with DVD presentation alongside the medium in each row (for example, **DVD &middot; Widescreen**). Expand an entry to review details, update its formats and **Presentation** using **Update formats**, or remove it with confirmation. Re-adding an existing film does not overwrite it; edit its saved details in My catalog.

#### DVD presentation

Select **Widescreen**, **Fullscreen**, **Both**, or **Not recorded** in the **Presentation** dropdown when DVD is selected. Cover AI suggests a presentation only when explicitly labeled; it does not infer one from the movie or numeric aspect ratio alone. Review or correct the suggestion before saving.

**Both** can represent a disc offering both versions or owning both editions; the app still has one entry per film, not separate editions or copies. Existing entries require no migration and remain **Not recorded** until edited. Removing DVD from an entry clears its presentation. Presentation tracking currently applies only to DVD: when a film has both DVD and Blu-ray, the recorded presentation describes the DVD, not the Blu-ray.

#### Filtering and saved metadata

Chat and My catalog can filter by title, genre, year, actor, director, award organization/festival, and award status. Selected filters are combined. Missing or older metadata can make a result **unknown**, rather than a definite non-match. Award coverage is not exhaustive; “no win recorded” does not prove a film lost.

Saved films are snapshots and do not refresh automatically. To fill missing genres and full cast on an older entry, clear the filters, expand the film, and select **Update searchable metadata**, then confirm. Other saved details, including awards, are preserved. Awards are retrieved during the initial film lookup; the catalog does not offer an awards-refresh control.

#### Export your catalog as CSV

Select **Export CSV** beside **Refresh catalog** in **My catalog** to download `cinevault-catalog.csv`. The export reads the full saved collection, regardless of active filters, with one row per film. It includes formats, DVD presentation, notes, film metadata, plots, awards, source links, and timestamps. Exporting does not modify the catalog, refresh metadata, or call AI services.

The UTF-8 CSV can be opened in Excel, LibreOffice Calc, or other spreadsheet applications. Lists use semicolons; structured actor and award records are preserved in JSON columns. Missing values are blank, and an empty catalog produces a header-only file. Text that could be interpreted as a spreadsheet formula is prefixed with an apostrophe.

#### Import a catalog CSV

Select **Import CSV** in **My catalog** and choose a UTF-8 CineVault export, optionally edited with the same columns. Files may contain up to 5,000 films and be at most 5 MB. Review the preview and select **Confirm import**. Films already in the catalog, identified by TMDB ID, are skipped and never overwritten. Invalid files are rejected before any films are imported; correct the reported rows and try again. Older exports without a Notes column are supported.

The CSV format is not a lossless MongoDB backup: semicolon-separated lists, blank values, and spreadsheet-safety apostrophes can be ambiguous. Back up MongoDB separately for an exact restoration. Import uses saved CSV data without checking it against TMDB or refreshing metadata. If a database failure interrupts an import, some films may already be saved; refresh and retry to import the rest.

### Chat behavior

Try “Do I own Interstellar?”, “Find The Thing”, or “Show 90s sci-fi in my catalog with major wins.” Chat uses four read-only tools to search films, retrieve details, check ownership, and filter the catalog. Responses are based on tool results, but the model can misunderstand the request; check the results. Ownership is a title-text match, including normalized original titles, not an exhaustive alias search.

If you don't know a film's title, describe what you remember. Chat can search TMDB using cast names and a year or decade, or try a likely title based on other clues. Results depend on the AI interpreting those clues and TMDB matching the names; review the candidates and details.

Chats and pending confirmations are held in server memory, not MongoDB. Reloading starts a separate conversation; **New chat** clears the current session, and abandoned sessions expire after 30 minutes of inactivity. Restarts end chats and pending confirmations but do not delete saved films.

## Film data and sources

| Data | Source and behavior |
| --- | --- |
| Film identity, year, runtime, countries, directors, actors, genres | TMDB; the detail card shows up to five actors, while full credited cast is saved for filtering when available |
| Poster | A TMDB poster path is saved when available; the browser loads the image from TMDB. It may not match your physical cover |
| Plot | An optional AI-generated one-sentence summary of the TMDB overview, or a labeled deterministic excerpt if AI is unavailable or validation fails |
| Awards and nominations | Wikidata top-prize checks and linked Wikipedia awards sources, with source links; eligible prose may be extracted with AI |
| Formats, DVD presentation, and timestamps | Your selected formats, optional DVD widescreen/fullscreen/both value, and the times the film was fetched and saved |

Saved entries include the metadata above, source links, and available award provenance; they do not contain the uploaded cover photo or poster image. Older entries may lack poster paths, formats, or searchable metadata. Reviewing an older film in chat may display a newly fetched poster without changing its saved snapshot.

Awards cover selected Academy, BAFTA, Cannes, Venice, and Berlin categories where supported sources record them. A screening alone is not treated as a nomination. Missing or unsupported sources, and the limitations of AI extraction, mean coverage is not authoritative or complete; consult the linked sources. AI plot format and award-evidence checks reduce errors but do not prove factual accuracy or prevent spoilers.

## Privacy and costs

- Azure OpenAI receives chat messages and relevant movie/catalog tool results; cover identification receives the prepared image. Plot and eligible prose-award requests include the relevant source text. Requests use `store: false`, but this does not disable [Azure abuse-monitoring retention](https://learn.microsoft.com/en-us/azure/foundry/responsible-ai/openai/data-privacy); global deployments may process data outside the resource region.
- Photos are processed in memory, not written to disk or MongoDB, and are not included in application logs. Conversations are not persisted in the catalog.
- AI requests can incur charges, including automatic plot and eligible prose-award extraction when retrieving fresh details. Cover identification makes one request; plot and prose extraction can each make up to two per uncached source. Caches are process-local and temporary, so restarts and expiry can cause new requests.
- AI usage and additional Azure resources can incur charges. Use pay-as-you-go rather than provisioned model throughput for a small workload, review your deployment's rates, and consider Azure budget alerts. Alerts are not hard spending caps.

## Troubleshooting

| Problem | Check |
| --- | --- |
| Film lookup is not configured | Set `TMDB_READ_ACCESS_TOKEN` to the read access token, then restart the app. |
| Catalog or database check fails | Verify MongoDB is running and accessible from the app, and check the URI, credentials, database and collection names. Existing duplicate `libraryId`/`id` pairs prevent creation of the required unique index. |
| Chat or cover identification is unavailable | Configure all three required Azure OpenAI variables, verify the base URL and deployment name, and restart. |
| Azure content filter blocks a request | Try rephrasing the message or search the saved catalog using its filters. If cover identification is blocked, remove the attachment and try typing the title in chat. |
| Film or award data is missing | Refine the title; TMDB search displays only its first page of matches. Sources may lack data. Older saved snapshots can be explicitly updated as described above. |

## Development and checks

```bash
npm run lint
npm test
npm run build
```

Unit tests mock external providers and do not require credentials. To include the MongoDB integration tests, run `MONGODB_TEST_URI=mongodb://127.0.0.1:27017 npm test` against a server where the test user can create and drop a uniquely named test database. Browser tests also use mocked provider responses; they require a production build and Playwright's Chromium:

```bash
npx playwright install chromium
npm run build
npm run test:e2e
```

`npm run db:check` uses the configured MongoDB server and temporarily writes a document. `npm run eval:offline` runs a focused set of mocked tests without Azure charges.

`npm run eval:live` uses `.env.local` and Chromium to run seven synthetic cases against the configured Azure deployment. It makes up to 18 paid Azure requests, but no TMDB or database requests or writes. Results are written to ignored `evals/results/` files and overwritten on the next run. Compare with [`evals/baseline.json`](evals/baseline.json), and manually review plot faithfulness and award evidence. The checked-in baseline is a single small sample: its blank-image case returned an invented title, and its positive cover is synthetic rather than a real case.

## Hosting

The included Compose setup is intended for a trusted LAN: it publishes the app on all IPv4 interfaces and keeps MongoDB on the Compose network. To restrict Docker access to the desktop again, change the app port mapping to `127.0.0.1:3000:3000` and recreate the app container. Native `npm run dev` and `npm start` bind to loopback. `127.0.0.1` inside a container refers to that container, not the host.

Before exposing the app remotely, add authentication and authorization or restrict access through a properly secured private network, implement rate limiting, protect runtime secrets, and use HTTPS. Secure MongoDB separately; do not expose an unauthenticated database to the network. Same-origin checks are not authentication; verify their behavior behind an HTTPS-terminating proxy. The single fixed library and in-memory sessions are not designed for multiple users or instances.

## Credits

Film metadata is supplied by [TMDB](https://www.themoviedb.org). This product uses the TMDB API but is not endorsed or certified by TMDB. Award records use [Wikidata](https://www.wikidata.org) data under CC0 and Wikipedia contributions under [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/), with source links for attribution and citations. Review TMDB's terms if your use becomes commercial.
