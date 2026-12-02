# CineVault Chat-First + Azure Foundry Enhancement Plan

## Goal

Transform CineVault into a chat-first experience where users can:

1. Ask whether a movie is already in their catalog.
2. Add movies through explicit confirmation in chat.
3. Upload a DVD/Blu-ray cover image in chat and continue the same add flow.
4. Query existing catalog entries by genre, year, actor, award, and related identifiers.
5. Improve the one-sentence plot summary using AI.

This document records the roadmap and the implemented scope below.

## First Release Scope

The implementation on `feature/chat-first-foundry` covers chat ownership checks, TMDB lookup/disambiguation, details review, explicit confirmed adds, and single-film cover identification inside chat. The UI has Chat and My catalog views; direct title lookup remains available in chat.

App-level guardrails ship with this release rather than waiting for Phase 6: tools are read-only and allowlisted, arguments and request sizes are validated, work/history are bounded, and saves require a session-bound server-held confirmation consumed by an explicit button action. Chat history and confirmations are ephemeral and do not change the Cosmos schema. Existing Azure deployment content filters remain in effect; no new Azure services or guardrail configuration are automatically provisioned.

Explicit **Find as film title** and **Check my catalog** actions search TMDB or saved titles without conversational AI or content-based title filtering, so titles that trigger Azure's filters can still be looked up or checked. They require a title rather than a conversational question; candidate review and confirmation remain unchanged. Azure can still block chat or cover identification; plot and award extraction retain their fallbacks. The server rejects tool calls in a model response containing a refusal. These controls do not guarantee immunity to prompt injection; metadata and tool results remain untrusted.

The server constructs chat replies from current validated tool results instead of showing free-form model responses; without a tool result it asks for a title or supported filters. This prevents a model-only ownership claim from being presented as fact, at the cost of less conversational explanation. The selected title and filters can still be misunderstood by the model.

### Second Increment: Deterministic Catalog Filters

The next increment adds shared title, genre, inclusive year range, full credited-cast actor, director, and award-status filters to chat and My catalog. `search_catalog` is a validated read-only tool; it returns saved candidates, a full match count, and an independently rendered incomplete-data count. Chat caps displayed candidates at 20. Unsupported semantic/mood filters are not implemented; the fourth increment expands the original five top-prize checks.

New TMDB metadata includes optional `genres[]` and `castNames[]`, preserving compatibility with existing Cosmos snapshots and the top-five actor display. Older records can establish positive actor matches from their existing credits, but missing data is never assumed to be a negative. Filters use AND logic with true/false/unknown outcomes; missing fields and unverified awards produce visible completeness warnings.

Compatibility is an explicit, per-film **Update searchable metadata** action in My catalog with a confirmation dialog. It retrieves TMDB genres/full cast only and conditionally patches missing fields, never replacing unrelated snapshot data or recreating a deleted film. Populated fields and dates are preserved; empty source arrays stop repeat update prompts but may remain unknown for filtering. There is no automatic enrichment or model-callable write tool.

This small single-user catalog filters the existing partition read in memory, so no additional database indexes, Azure services, or packages are introduced. Larger catalogs need a separately designed paginated server-side query/index strategy. Azure AI Search, hosted evaluations, and telemetry remain separate infrastructure decisions requiring approval.

### Third Increment: Validated AI Plot Summaries

Fresh TMDB film details automatically generate an English 18–30-word, one-sentence plot through the existing Azure Responses deployment when configured. Generation uses only a bounded TMDB overview as the factual source and asks for the premise/central conflict without spoilers; source text is treated as untrusted data.

The server validates structured JSON, sentence/word count, punctuation, plain text, and numeric details against the source. Invalid output gets one stricter retry within a shared 12-second AI deadline; provider errors, refusals, missing configuration/source, and repeated invalid output retain the deterministic fallback. These checks do not prove complete factual accuracy, grammar or spoiler avoidance; the labeled review card remains important.

Successful snapshots store optional `aiPlotSummary` and `aiSummaryVersion`, retaining the original `plot` and `plotShortened`. Fallback snapshots are labeled with `aiSummaryFallback`; legacy entries remain compatible and unchanged. Confirmation/write rules are unchanged, and the search-metadata action never updates plots.

A bounded process-local cache reuses generation by film/source/deployment/version and coalesces concurrent work: 200 entries, 24-hour success lifetime, five-minute fallback lifetime. Each uncached retrieval may make up to two paid requests; no automatic catalog backfill, additional Azure resources, dependencies or model write tools are added. Further guardrails/evaluations/observability and optional semantic search remain future work requiring approval.

### Fourth Increment: Source-Backed Awards and Nominations

Categories from the Academy, BAFTA Film Awards, Cannes, Venice and Berlin now include wins and explicit nominations, including individual achievements recorded for the film. Source records carry category, outcome, award year/recipient when available, and provenance. Wikipedia accolades tables supplement the existing Wikidata top-prize win checks, resolving the missing 2025 Golden Bear nomination and Silver Bear performance win for *If I Had Legs I'd Kick You*. All recognitions require a linked source; competition entry alone is not treated as a nomination.

Wikipedia identity comes only from the verified film's English Wikidata sitelink; one explicitly linked, identity-matched dedicated accolades list may be followed. Cheerio parses table rowspans/column spans deterministically. Recognized third-party festival prizes, television and career honors are excluded; unsupported formats/categories/outcomes leave incomplete coverage rather than guesses. Revision links provide source attribution/citations. Coverage is not exhaustive even when a table is successfully read.

Versioned optional `awardRecognition` records preserve legacy snapshots. Organization/festival and win/nomination/either filters are shared by chat and My catalog, retaining specific top-prize filters and positive legacy wins. Unrefreshed/incomplete data cannot establish expanded negatives. A confirmed per-film **Update awards** action bypasses source caches and conditionally patches only awards/provenance, preserving prior positive evidence and all other saved metadata/dates. Source failures, incomplete extraction, concurrent changes and deleted films are not overwritten. There are no automatic writes, additional Azure resources or paid awards-data APIs.

An approved Azure fallback handles eligible prose-only awards sections, such as *Crash* (1996), when table parsing supplies no records. It sends at most eight source passages / 8,000 characters and server-classified linked prize candidates, then accepts only selected IDs with exact source evidence and explicit outcome/year/recipient support. It can make two paid requests at most within a shared 12-second deadline; provider errors/refusals do not retry. A bounded/coalescing cache stores successful extraction for 24 hours and partial/failure results for five minutes, keyed by source revision/text, film, deployment and extraction version. Stored `aiExtractionVersion` and per-record `evidence` distinguish AI-assisted extraction, while cards show linked prizes and outcomes only; AI omissions cannot establish negative filter matches. No model write tool is introduced, and missing AI/source coverage cannot prevent ordinary lookup.

## Recommended Target Architecture

1. **Chat UI (frontend)**: A primary conversational interface with message history, upload control, and action confirmations.
2. **Chat Orchestrator API**: A new backend route (for example, `/api/chat`) that calls Azure OpenAI Responses API and mediates tool calls.
3. **Deterministic Tool Layer**: Server-side functions exposed to the model:
   - `checkMovieOwnership(title)`
   - `searchCatalog(filters)`
   - `identifyCoverAndSuggestTitle(image)`
   - `getMovieDetails(tmdbId)`
   - `addMovieToCatalog(tmdbId)`
4. **Cosmos DB as source of truth**: Keep persistence deterministic and enforce write rules server-side.
5. **Optional Foundry IQ (Azure AI Search)**: Add semantic/hybrid retrieval for fuzzy catalog questions.
6. **AI Summary Service**: Generate a constrained one-sentence summary from trusted metadata and store it with versioning.

## Why This Design

- Preserves reliability for ownership checks and writes.
- Uses AI where it adds clear value (conversation, intent parsing, better summaries).
- Creates direct hands-on paths for Azure Foundry skills (models, tools, guardrails, evaluations, observability).

## Phased Delivery Plan

## Phase 0: Product Contract and UX Definition

Define intent classes and exact chat behaviors before implementation.

**Core intents**

- Ownership check ("Do I already have *Interstellar*?")
- Add request ("Add *Interstellar (2014)*")
- Catalog query by attributes ("Show 90s sci-fi with major wins")
- Cover-based lookup and add continuation
- Detail retrieval and confirmation flow

**Acceptance requirements**

- Every turn resolves to: clarify, retrieve, suggest-add, confirm-add, or error.
- No write operation occurs without explicit confirmation.

**Learning opportunity**

- Prompt/system design for predictable tool routing.

## Phase 1: Data Model and Query Readiness

Ensure stored records support chat retrieval quality and filtering.

**Persist/index key fields**

- `genres[]`
- `castNames[]` for all credited actors; existing top-five `actors[]` and `directors[]` preserved, normalized at query time
- `year`
- awards with status
- optional `aiPlotSummary`, `aiSummaryVersion`, and `aiSummaryFallback` (implemented in the third increment)

**Cosmos considerations**

- Validate indexing policy for frequent filter predicates.
- Retain `libraryId` partition model for future multi-user expansion.

**Learning opportunity**

- Cosmos indexing and partition strategy for conversational workloads.

## Phase 2: Chat Orchestration with Responses API

Implement chat orchestration using Azure OpenAI Responses API.

**Execution pattern**

- Model chooses tool.
- Server validates and executes tool.
- Tool output is returned to the model for routing; user-facing replies are constructed from server-held results.
- Write tools are hard-gated by explicit confirmation state.

**Learning opportunity**

- Stateful multi-turn interactions, function/tool calling, structured outputs.

## Phase 3: Cover Upload in Chat

Move cover identification into the conversational workflow.

**Flow**

1. User uploads image in chat.
2. Server runs existing cover-identification logic.
3. Chat returns suggestion + ambiguity/readability state.
4. User confirms candidate and year.
5. Chat offers add action with explicit confirmation.

**Rule**

- Never auto-add from image identification alone.

**Learning opportunity**

- Multimodal chat integration and fallback design.

## Phase 4: Conversational Catalog Retrieval

Support deterministic and natural-language catalog search.

**Deterministic filters first**

- genre, year range, actor, director, award status, free-text title

**Optional semantic layer**

- Add Foundry IQ (Azure AI Search) for fuzzy retrieval and hybrid search.

**Learning opportunity**

- Hybrid retrieval design: strict filters + semantic ranking.

## Phase 5: AI One-Sentence Plot Summary Upgrade (implemented)

Replace deterministic truncation with constrained AI generation.

**Summary contract**

- Exactly one sentence
- 18-30 words enforced for accepted AI output
- Factual and source-grounded
- Minimal spoilers
- No invented details

**Resilience**

- Validate output format.
- Retry once with stricter constraints on violation.
- Keep deterministic fallback if generation fails.

**Learning opportunity**

- Prompting for constrained, faithful generation and output validation.

## Phase 6: Guardrails and Trust Boundaries

Apply Foundry guardrails and app-level controls.

**Guardrail scope**

- User input moderation
- Output moderation
- Prompt attack/jailbreak protection
- Optional tool call/response controls as applicable

**App enforcement**

- Allowlist tool names and argument schemas.
- Maintain same-origin and backend authorization boundaries.

**Learning opportunity**

- Defense-in-depth with Foundry guardrails plus server-side policy.

## Phase 7: Evaluation and Observability

Create repeatable eval datasets and monitor behavior over prompt/model changes.

Local evaluation is implemented with existing mocked regression tests and an opt-in seven-case live Azure suite using synthetic data, mock catalog/movie providers, and a hard limit of 18 Azure requests. Results and generated examples are stored locally for comparison and human review; no hosted Foundry evaluation service is provisioned. The first live baseline passed six cases and failed the blank-cover case because the model returned an invented title. This small sample does not establish general model accuracy; broader real-cover evaluation and observability remain future work.

**Evaluation sets**

- Ownership-check correctness
- Attribute-filter retrieval correctness
- Add-flow confirmation compliance
- Summary quality and faithfulness

**Operational metrics**

- Tool-call precision
- Hallucination rate
- Confirmation compliance rate
- Conversation completion rate
- Cost per successful task

**Learning opportunity**

- Foundry evaluations, traces, and iterative quality tuning.

## Suggested Implementation Sequence

1. MVP chat: ownership check + explicit add flow.
2. Cover upload in chat + confirm/add continuation.
3. Advanced deterministic catalog filters (implemented in the second increment).
4. AI summary v1 + validation/fallback (implemented in the third increment).
5. Guardrails + evaluations + observability hardening.
6. Optional Foundry IQ semantic retrieval.

## Azure Foundry Hands-On Learning Checklist

- Create and manage a Foundry project and model deployments.
- Integrate the Responses API for stateful tool-using chat.
- Configure guardrails for user input/output and tool boundaries.
- Build and run evaluations in Foundry portal.
- Instrument tracing/monitoring for tool chains and failure classes.
- (Optional) Add Foundry IQ index + hybrid query path.

## Risks and Mitigations

- **Unauthorized writes by model flow** -> Server-side confirmation gate for all add operations.
- **Ambiguous movie identity** -> Mandatory disambiguation turns before add.
- **Summary hallucination** -> Strict prompt contract + validation + deterministic fallback.
- **Token/cost growth** -> Usage telemetry, budget alerts, and bounded context windows.

## Expected Outcome

After this plan, CineVault will provide:

- A chat-first UX for lookup, disambiguation, and catalog actions.
- Reliable ownership/add/search behavior grounded in deterministic backend tools.
- Higher-quality one-sentence summaries with controlled AI usage.
- Practical, end-to-end Azure Foundry experience across build, safety, and evaluation workflows.
