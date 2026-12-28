import { test } from "node:test";
import assert from "node:assert/strict";
import { resolveRoute, EXAMPLE_IDS } from "../src/route.ts";

test("query deep links select a demo", () => {
  for (const id of EXAMPLE_IDS) {
    assert.deepEqual(resolveRoute({ search: "?example=" + id, hash: "" }), { route: "/" + id, embed: false });
  }
});

test("embed mode is detected from ?embed=1", () => {
  assert.deepEqual(resolveRoute({ search: "?example=iframe&embed=1", hash: "" }), { route: "/iframe", embed: true });
  assert.deepEqual(resolveRoute({ search: "?embed=true", hash: "" }), { route: "/", embed: true });
  assert.deepEqual(resolveRoute({ search: "?embed=0", hash: "" }), { route: "/", embed: false });
});

test("hash routes keep working and win over the query", () => {
  assert.equal(resolveRoute({ search: "", hash: "#/assistant" }).route, "/assistant");
  assert.equal(resolveRoute({ search: "?example=ohif", hash: "#/assistant" }).route, "/assistant");
  assert.equal(resolveRoute({ search: "?example=ohif", hash: "#/" }).route, "/");
  // The iframe demo loads its Reporting frame at ?example=iframe#/embed/reporting
  assert.equal(resolveRoute({ search: "?example=iframe&embed=1", hash: "#/embed/reporting" }).route, "/embed/reporting");
});

test("no route falls back to the gallery", () => {
  assert.deepEqual(resolveRoute({ search: "", hash: "" }), { route: "/", embed: false });
  assert.deepEqual(resolveRoute({ search: "?example=", hash: "" }), { route: "/", embed: false });
});
