import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { clampPosition, clampSize, moveBy } from "../two-frame/src/position.ts";
import { guestStatus, readGuestStatus } from "../two-frame/src/shared.ts";
import { resolveRoute, twoFrameExampleUrl } from "../src/route.ts";

const stage = { width: 1000, height: 600 };
const frame = { width: 320, height: 330 };

test("the floating Assistant can move over the whole stage", () => {
  assert.deepEqual(moveBy({ x: 600, y: 200 }, -400, -150, frame, stage), { x: 200, y: 50 });
  assert.deepEqual(moveBy({ x: 200, y: 50 }, 50, 25, frame, stage), { x: 250, y: 75 });
});

test("the floating Assistant stays fully visible inside the stage", () => {
  assert.deepEqual(moveBy({ x: 10, y: 10 }, -500, -500, frame, stage), { x: 0, y: 0 });
  assert.deepEqual(moveBy({ x: 600, y: 200 }, 5000, 5000, frame, stage), { x: 680, y: 270 });
  // A stage smaller than the frame pins it to the top-left corner instead of producing negative offsets.
  assert.deepEqual(clampPosition({ x: 40, y: 40 }, frame, { width: 200, height: 200 }), { x: 0, y: 0 });
});

test("Assistant resize requests stay between the minimum and the stage size", () => {
  assert.deepEqual(clampSize({ width: 420, height: 420 }, { width: 260, height: 220 }, stage), { width: 420, height: 420 });
  assert.deepEqual(clampSize({ width: 100, height: 100 }, { width: 260, height: 220 }, stage), { width: 260, height: 220 });
  assert.deepEqual(clampSize({ width: 4000, height: 4000 }, { width: 260, height: 220 }, stage), stage);
});

test("demo status messages from guest frames are validated", () => {
  assert.deepEqual(readGuestStatus(guestStatus("assistant", "token", "received")), {
    type: "demo.two-frame.status",
    role: "assistant",
    event: "token",
    detail: "received",
  });
  assert.equal(readGuestStatus({ type: "demo.two-frame.status", role: "host", event: "x" }), null);
  assert.equal(readGuestStatus({ type: "hartren-auth:token-response", role: "assistant", event: "x" }), null);
  assert.equal(readGuestStatus(null), null);
});

test("the two-frame demo has its own deep link", () => {
  assert.deepEqual(resolveRoute({ search: "?example=two-frame", hash: "" }), { route: "/two-frame", embed: false });
  assert.deepEqual(resolveRoute({ search: "?example=two-frame&embed=1", hash: "" }), { route: "/two-frame", embed: true });
  assert.equal(resolveRoute({ search: "", hash: "#/two-frame" }).route, "/two-frame");
});

test("the demo keeps frameless mode when it loads the standalone example", () => {
  assert.equal(twoFrameExampleUrl(""), "./two-frame/index.html");
  assert.equal(twoFrameExampleUrl("?example=two-frame&embed=1"), "./two-frame/index.html?embed=1");
});

test("the example uses the two-frame API from the Reporting UI package and the shared token check", () => {
  const host = readFileSync(new URL("../two-frame/src/host.ts", import.meta.url), "utf8");
  assert.match(host, /import \{ TwoFrameHostRelay, createDragShield \} from "@hartren\/reporting-ui"/);
  assert.match(host, /isAllowedSource: \(source\) => current\.isAllowedSource\(source\)/);
  for (const file of ["reporting.ts", "assistant.ts"]) {
    const src = readFileSync(new URL("../two-frame/src/" + file, import.meta.url), "utf8");
    assert.match(src, /TwoFrameClient \} from "@hartren\/reporting-ui"/);
    assert.match(src, /frameTokenSource/);
  }
});
