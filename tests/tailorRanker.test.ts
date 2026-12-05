import test from "node:test";
import assert from "node:assert/strict";
import { configuredRanker, type RankPacket } from "../src/lib/tailor/model.ts";

// Mock the transport, not the endpoint's proof gates. Do not read account credentials.
test("provider integration requires operator opt-in, sends no-store JSON, and returns indices only", async (t) => {
  const local = {
    TAILOR_OPENAI_API_KEY: "test-placeholder",
    TAILOR_OPENAI_MODEL: "test-model",
    TAILOR_ZERO_RETENTION: "",
  };
  const config = () => configuredRanker(local);
  assert.equal(config(), null);
  local.TAILOR_ZERO_RETENTION = "confirmed";
  const rank = config();
  assert.ok(rank);
  const packet: RankPacket = {
    target: {
      ats: "Lever",
      requirements: [{ concepts: ["NRR"], tier: 1 }],
      values: [],
      mission: [],
      problems: ["retention"],
    },
    options: [
      {
        index: 0,
        role: 0,
        track: "CUSTOMER_SUCCESS",
        framework: "XYZ",
        concepts: ["NRR"],
        match: 12,
      },
    ],
  };
  let calls = 0;
  t.mock.method(
    globalThis,
    "fetch",
    async (url: string, options: RequestInit) => {
      calls++;
      assert.equal(url, "https://api.openai.com/v1/chat/completions");
      assert.equal(options.cache, "no-store");
      assert.equal(options.redirect, "error");
      const b = JSON.parse(String(options.body));
      assert.equal(b.store, false);
      assert.deepEqual(b.response_format, { type: "json_object" });
      assert.deepEqual(JSON.parse(b.messages[1].content), packet);
      return Response.json({
        choices: [{ message: { content: JSON.stringify({ order: [0] }) } }],
      });
    },
  );
  assert.deepEqual(await rank(packet), [0]);
  assert.equal(calls, 1);
});
