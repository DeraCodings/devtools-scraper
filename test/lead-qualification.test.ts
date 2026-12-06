import assert from "node:assert/strict";
import test from "node:test";
import {
  getCompanyIdentityKey,
  getKnownUrlReason,
} from "../src/storage/registry.js";
import { isPostingDateRecent } from "../src/utils/posting-recency.js";

test("posting dates accept only today through 14 days ago", () => {
  const now = new Date("2026-12-05T18:00:00.000Z");

  assert.equal(isPostingDateRecent("2026-12-05", now), true);
  assert.equal(isPostingDateRecent("2026-11-21", now), true);
  assert.equal(isPostingDateRecent("2026-11-20", now), false);
  assert.equal(isPostingDateRecent("2026-12-06", now), false);
  assert.equal(isPostingDateRecent("2026-02-31", now), false);
  assert.equal(isPostingDateRecent(undefined, now), false);
});

test("company identity prefers its name over a generic job-board slug", () => {
  assert.equal(
    getCompanyIdentityKey("Layers AI", "https://layers.ai", "wellfound"),
    "layersai",
  );
  assert.equal(
    getCompanyIdentityKey("Manufact", "https://manufact.com", "workatastartup"),
    "manufact",
  );
});

test("a new job remains eligible when its source page was already seen", () => {
  const seenJobUrls = {
    "https://jobs.example.com/old-role": "example",
  };
  const seenSourceUrls = {
    "https://example.com/careers": "example",
  };

  assert.equal(
    getKnownUrlReason({
      jobUrl: "https://jobs.example.com/new-role",
      sourceUrl: "https://example.com/careers",
      seenJobUrls,
      seenSourceUrls,
    }),
    undefined,
  );
  assert.match(
    getKnownUrlReason({
      jobUrl: "https://jobs.example.com/old-role",
      seenJobUrls,
      seenSourceUrls,
    }) || "",
    /Job URL already seen/,
  );
});
