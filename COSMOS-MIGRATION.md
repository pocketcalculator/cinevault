# Moving from local MongoDB to Azure Cosmos DB for NoSQL

The app currently uses MongoDB. Cosmos DB for **NoSQL** uses a different SDK and query API: changing environment variables alone will not switch databases. The original implementation, tests, and database check are retained in `reference/cosmos/`; `scripts/configure-cosmos.mjs` is also retained. These are reference snapshots, not an active provider switch. Review them against any later changes before restoring them.

## 1. Prepare Cosmos DB

Create a Cosmos DB **for NoSQL** account, database `cinevault`, and an initially empty container `movies` with partition key `/libraryId`. Use your own names if preferred. Configure the firewall/private networking so the app and migration machine can reach it. Provision appropriate throughput, review pricing, and protect the account key.

In the ignored `.env.local`, retain the MongoDB settings for the migration and add:

```dotenv
MONGODB_URI=mongodb://127.0.0.1:27017
MONGODB_DATABASE=cinevault
MONGODB_COLLECTION=movies
COSMOS_ENDPOINT=https://YOUR-ACCOUNT.documents.azure.com:443/
COSMOS_KEY=YOUR-ACCOUNT-KEY
COSMOS_DATABASE=cinevault
COSMOS_CONTAINER=movies
```

Use your actual settings; never commit credentials or expose them as `NEXT_PUBLIC_` variables. Alternatively, `node scripts/configure-cosmos.mjs <account-name> <resource-group>` uses the Azure CLI to write Cosmos settings to `.env.local`; it does not create resources and sets the default database and container names.

## 2. Copy the catalog

Stop the app and any other MongoDB writers for the entire migration and cutover. Back up MongoDB using `mongodump` and protect the backup. Ensure the target container is empty; do not overwrite or merge an existing Cosmos catalog without a separate conflict-resolution plan.

Install the Cosmos SDK alongside the MongoDB driver:

```bash
npm install @azure/cosmos
```

Run the following from the project root. It copies the `default` library, removes MongoDB and Cosmos system metadata, and retains film IDs, snapshots, formats, and timestamps. Cosmos creates its own `_etag` values. It stops on the first failure; if interrupted or it fails, do not rerun against the partially populated container. Inspect the error, clean up the partial target using your approved process or use a new empty container, and retry from the backup.

```bash
node --env-file=.env.local --input-type=module <<'NODE'
import assert from "node:assert/strict";
import { MongoClient } from "mongodb";
import { CosmosClient } from "@azure/cosmos";

assert(process.env.MONGODB_URI && process.env.COSMOS_ENDPOINT && process.env.COSMOS_KEY,
  "Configure both MongoDB and Cosmos DB in .env.local.");
const mongo = new MongoClient(process.env.MONGODB_URI);
const cosmos = new CosmosClient({ endpoint: process.env.COSMOS_ENDPOINT, key: process.env.COSMOS_KEY });
try {
  await mongo.connect();
  const source = mongo.db(process.env.MONGODB_DATABASE || "cinevault")
    .collection(process.env.MONGODB_COLLECTION || "movies");
  const target = cosmos.database(process.env.COSMOS_DATABASE || "cinevault")
    .container(process.env.COSMOS_CONTAINER || "movies");
  const { resources } = await target.items.query("SELECT VALUE COUNT(1) FROM c").fetchAll();
  assert.equal(resources[0], 0, "The Cosmos container must be empty.");
  let copied = 0;
  for await (const document of source.find({ libraryId: "default" })) {
    const { _id, _revision, _etag, _rid, _self, _attachments, _ts, ...movie } = document;
    assert(typeof movie.id === "string" && movie.id && movie.libraryId === "default", "Invalid catalog document.");
    await target.items.create(movie);
    copied++;
  }
  const sourceCount = await source.countDocuments({ libraryId: "default" });
  const { resources: counts } = await target.items.query("SELECT VALUE COUNT(1) FROM c").fetchAll();
  assert.equal(copied, sourceCount);
  assert.equal(counts[0], sourceCount);
  console.log(`Copied and counted ${copied} films. Verify representative records before cutover.`);
} finally {
  await mongo.close();
  cosmos.dispose();
}
NODE
```

Compare representative records in both databases, including formats and awards, as well as counts. If there are libraries other than `default`, the script does not copy them; migrate and verify those separately.

## 3. Switch the app and verify

With writers still stopped, restore the reference files to their active locations, after reviewing them for compatibility with the current app:

```bash
cp reference/cosmos/catalog.ts.txt src/lib/catalog.ts
cp reference/cosmos/catalog.test.ts.txt src/lib/catalog.test.ts
cp reference/cosmos/check-database.mjs.txt scripts/check-database.mjs
npm test
npm run lint
npm run build
npm run db:check
```

Restart the app using the Cosmos settings and verify listing, saving, duplicate handling, updating formats and metadata, refreshing awards, and deleting a disposable film. The Cosmos check creates and deletes a temporary document. Keep MongoDB and its backup intact until verification succeeds; after cutover, they will not receive new writes. Rolling back later requires reconciling changes made in Cosmos, not simply restarting the old app. Once the switch is complete, remove MongoDB settings and, if no longer needed, remove the MongoDB integration test before removing the MongoDB dependency.
