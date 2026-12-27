// The demo without a browser: the real board, hours in a second.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { Disk } from "../docs/board.js";
import { Sim, VirtualClock, airtime, prepare } from "../docs/sim.js";

const wasm = readFileSync(new URL("../docs/nanobbs.wasm", import.meta.url));
const module = new WebAssembly.Module(wasm);

function world() {
  const disk = new Disk();
  const people = prepare(module, disk, 1_800_000_000);
  for (const p of Object.values(people)) p.messages.length = 0;
  const clock = new VirtualClock();
  const seen = [];
  const sim = new Sim({
    module,
    disk,
    clock,
    unix: () => 1_800_000_000 + Math.floor(clock.now() / 1000),
    people: Object.values(people),
    on: (kind, t) => kind === "air" && seen.push(t),
  });
  const ask = (who, text) => {
    const before = people[who].messages.length;
    sim.say(people[who], text);
    clock.run(20_000);
    return people[who].messages.slice(before).filter((m) => !m.mine).map((m) => m.text).join("");
  };
  return { sim, clock, people, ask, seen, disk };
}

test("the program can't crash and needs nothing but a disk", () => {
  assert.deepEqual(WebAssembly.Module.imports(module).map((i) => i.name).sort(), ["bbs_disk_read", "bbs_disk_write"]);
});

test("visitors find something to read, and can answer", () => {
  const w = world();
  assert.match(w.ask("bob", "N"), /alice 4h: Welcome!.*\n.*kuba \dh: The water tower/s);
  assert.match(w.ask("bob", "M"), /tall antenna/);
  assert.match(w.ask("bob", "E alice I will"), /Posted/);
  assert.match(w.ask("alice", "M"), /bob 1m: I will/);
  assert.equal(w.ask("alice", "P"), "Waiting: kasia");
  assert.equal(w.ask("alice", "V kasia"), "Done.");
  assert.match(w.ask("bob", "K"), /3 Repeaters/);
});

test("nothing is lost when the power goes, and time does not go backwards", () => {
  const w = world();
  w.ask("bob", "E before the storm");
  w.sim.cut();
  w.sim.say(w.people.alice, "N");
  w.clock.run(60_000);
  w.sim.power();
  w.clock.run(20_000);
  assert.match(w.people.alice.messages.at(-1).text, /before the storm/);
});

test("a message only counts as read once it arrives", () => {
  const w = world();
  w.sim.say(w.people.bob, "N");
  w.clock.run(1_000);
  w.people.bob.inRange = false;
  w.clock.run(120_000);
  assert.equal(w.people.bob.messages.filter((m) => !m.mine).length, 0);
  w.people.bob.inRange = true;
  assert.match(w.ask("bob", "N"), /Welcome!/);
});

test("the network report shows repeaters", () => {
  const w = world();
  for (let i = 0; i < 9; i++) {
    w.sim.advert(i % 3);
    w.clock.run(5_000);
  }
  assert.match(w.ask("bob", "MESH"), /RX 15, adverts 9\nHops 0:3 1:3 2:3 3:0 4\+:0\nHubs A3 66% 2F 33%/);
});

test("silent unless spoken to", () => {
  const w = world();
  w.clock.run(3_600_000);
  assert.equal(w.seen.length, 0);
});

test("airtime is realistic", () => {
  assert.ok(airtime(170) > 1200 && airtime(170) < 1800, String(airtime(170)));
});
