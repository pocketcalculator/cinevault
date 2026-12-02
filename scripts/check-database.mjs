import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { MongoClient } from "mongodb";

const uri = process.env.MONGODB_URI;
assert(uri, "Configure MongoDB in .env.local first.");
const client = new MongoClient(uri);
const id = `connection-check-${randomUUID()}`;
try {
  await client.connect();
  const collection = client.db(process.env.MONGODB_DATABASE || "cinevault")
    .collection(process.env.MONGODB_COLLECTION || "movies");
  const result = await collection.insertOne({ id, libraryId: "connection-check", check: true });
  assert(result.acknowledged, "MongoDB did not acknowledge the verification write.");
  try {
    const document = await collection.findOne({ _id: result.insertedId });
    assert.equal(document?.check, true);
    console.log("MongoDB write/read confirmed.");
  } finally {
    await collection.deleteOne({ _id: result.insertedId });
    console.log("Temporary verification document removed.");
  }
} finally {
  await client.close();
}
