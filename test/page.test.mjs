// The page itself: nothing it points at is missing.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";

const docs = new URL("../docs/", import.meta.url);
const html = readFileSync(new URL("index.html", docs), "utf8");
const ids = [...html.matchAll(/ id="([^"]+)"/g)].map((m) => m[1]);

test("every link on the page leads somewhere", () => {
  const links = [...html.matchAll(/(?:href|src)="([^"]+)"/g)].map((m) => m[1]);
  assert.ok(links.length > 20);
  for (const l of links) {
    if (l.startsWith("#")) assert.ok(ids.includes(l.slice(1)), l);
    else if (!l.startsWith("https://")) assert.ok(existsSync(new URL(l, docs)), l);
  }
  assert.equal(new Set(ids).size, ids.length, "an id is used twice");
});

test("the page keeps its own security rules", () => {
  assert.match(html, /http-equiv="Content-Security-Policy"/);
  assert.ok(!/ style="|<script>|<style| on[a-z]+="/.test(html));
});
