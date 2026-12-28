import test from "node:test";
import assert from "node:assert/strict";
import { buildFrameAncestorsHeader } from "../iframe/src/csp.ts";

test("frame-ancestors keeps exact HTTPS and local development origins", () => {
  assert.equal(buildFrameAncestorsHeader([]), "frame-ancestors 'none'");
  for (const [input, origin] of [
    ["https://host.example.org", "https://host.example.org"],
    ["https://host.example.org/", "https://host.example.org"],
    ["https://HOST.example.org:443", "https://host.example.org"],
    ["https://host.example.org:8443", "https://host.example.org:8443"],
    ["https://bücher.example", "https://xn--bcher-kva.example"],
    ["https://host.example.org/;sandbox?x=*#y", "https://host.example.org"],
    ["https://user:pw@host.example.org", "https://host.example.org"],
    ["https://localhost:5173", "https://localhost:5173"],
    ["http://localhost:5173", "http://localhost:5173"],
    ["http://127.0.0.1:5173", "http://127.0.0.1:5173"],
  ]) {
    assert.equal(buildFrameAncestorsHeader([input]), `frame-ancestors 'self' ${origin}`);
  }
  assert.equal(
    buildFrameAncestorsHeader(["https://a.example", "https://b.example"]),
    "frame-ancestors 'self' https://a.example https://b.example"
  );
});

for (const [name, reason, inputs] of [
  ["wildcards", /exact hostname/, ["https://*", "https://*.example.org", "https://%2A.example.org", "https://*:8443", "http://*.localhost"]],
  ["characters that change the header", /exact hostname/, ["https://a.example;sandbox", "https://a.example,b.example"]],
  ["addresses that are not HTTPS", /non-HTTPS/, ["http://host.example.org", "ftp://localhost", "ws://127.0.0.1", "http://localhost.example.org"]],
  ["text that is not an address", /invalid/, ["", "*", "'self'", "a.example", "https://", "https://a.example https://b.example"]],
] as const) {
  test(`frame-ancestors refuses ${name}`, () => {
    for (const input of inputs) {
      assert.throws(() => buildFrameAncestorsHeader([input]), reason, input);
      assert.throws(() => buildFrameAncestorsHeader(["https://ok.example", input]), reason, input);
    }
  });
}
