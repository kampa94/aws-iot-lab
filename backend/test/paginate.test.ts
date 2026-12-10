import assert from "node:assert/strict";
import { test } from "node:test";

import { Page, paginate } from "../src/lib/paginate";

function inMemoryFetch(pages: readonly Page<number, string>[]) {
  const calls: (string | undefined)[] = [];
  let index = 0;
  return {
    calls,
    fetchPage: async (exclusiveStartKey?: string): Promise<Page<number, string>> => {
      calls.push(exclusiveStartKey);
      const page = pages[index];
      assert.ok(page !== undefined, "fetchPage called after the final page");
      index += 1;
      return page;
    },
  };
}

test("follows all pages when no item cap is supplied", async () => {
  const source = inMemoryFetch([
    { items: [1, 2], lastEvaluatedKey: "page-2" },
    { items: [3, 4], lastEvaluatedKey: "page-3" },
    { items: [5] },
  ]);

  assert.deepEqual(await paginate(source.fetchPage), [1, 2, 3, 4, 5]);
  assert.deepEqual(source.calls, [undefined, "page-2", "page-3"]);
});

test("stops as soon as the requested item limit is reached", async () => {
  const source = inMemoryFetch([
    { items: [1, 2, 3], lastEvaluatedKey: "page-2" },
    { items: [4, 5, 6], lastEvaluatedKey: "page-3" },
    { items: [7] },
  ]);

  assert.deepEqual(await paginate(source.fetchPage, 4), [1, 2, 3, 4]);
  assert.deepEqual(source.calls, [undefined, "page-2"]);
});

test("stops at the final page even when below the item limit", async () => {
  const source = inMemoryFetch([
    { items: [], lastEvaluatedKey: "page-2" },
    { items: [1, 2] },
  ]);

  assert.deepEqual(await paginate(source.fetchPage, 100), [1, 2]);
  assert.deepEqual(source.calls, [undefined, "page-2"]);
});
