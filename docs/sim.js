// A simulated MeshCore radio and the people around it. It speaks the same
// protocol as the real firmware, and messages take as long as on the air.
// SPDX-License-Identifier: AGPL-3.0-or-later

import { Board } from "./board.js";

const encoder = new TextEncoder();
const decoder = new TextDecoder();
const u32 = (n) => [n & 255, (n >>> 8) & 255, (n >>> 16) & 255, n >>> 24];
const at32 = (b, i) => (b[i] | (b[i + 1] << 8) | (b[i + 2] << 16) | (b[i + 3] << 24)) >>> 0;

const SF = 8;
const BANDWIDTH = 62500;

/** Milliseconds on air for a packet of this many bytes. */
export function airtime(bytes) {
  const symbol = (2 ** SF / BANDWIDTH) * 1000;
  const blocks = Math.ceil((8 * bytes - 4 * SF + 44) / (4 * SF));
  return (32 + 12.25 + blocks * 8) * symbol;
}

const packet = (text) => 10 + Math.ceil((5 + encoder.encode(text).length) / 16) * 16;
const RECEIPT = 14;

/** Runs hours of events in an instant, for preparing the demo and testing. */
export class VirtualClock {
  #time = 0;
  #events = [];
  now() {
    return this.#time;
  }
  later(ms, run) {
    this.#events.push({ at: this.#time + ms, run });
    this.#events.sort((a, b) => a.at - b.at);
  }
  run(ms) {
    const end = this.#time + ms;
    while (this.#events.length && this.#events[0].at <= end) {
      const next = this.#events.shift();
      this.#time = next.at;
      next.run();
    }
    this.#time = end;
  }
}

export class RealClock {
  now() {
    return performance.now();
  }
  later(ms, run) {
    setTimeout(run, ms);
  }
}

export function person(id, name, extra = {}) {
  const key = Uint8Array.from({ length: 32 }, (_, i) => (id * 57 + i * 31) & 255);
  return { name, key, inRange: true, owner: false, last: 0, seen: new Set(), messages: [], ...extra };
}

const REPEATERS = [
  { name: "Hill", id: 0xa3, paths: [[]] },
  { name: "Tower", id: 0x2f, paths: [[0xa3], []] },
  { name: "Mill", id: 0xc8, paths: [[0xa3, 0x2f], [0x2f]] },
];

export class Sim {
  constructor({ module, disk, clock, unix, people, on = () => {} }) {
    Object.assign(this, { module, disk, clock, unix, people, on });
    this.inbox = [];
    this.free = 0;
    this.receipts = 0;
    this.air = [];
    this.power();
  }

  // The board

  power() {
    this.board = new Board(this.module, this.disk, (Math.random() * 2 ** 32) >>> 0, this.clock.now());
    const mine = this.board;
    const beat = () => {
      if (this.board !== mine) return;
      this.#obey(mine.tick(this.clock.now(), this.unix()));
      this.clock.later(250, beat);
    };
    beat();
    this.on("power", true);
  }

  cut() {
    this.board = null;
    this.on("power", false);
  }

  #tell(frame) {
    const mine = this.board;
    this.clock.later(4, () => {
      if (mine && this.board === mine) this.#obey(mine.receive(frame, this.clock.now(), this.unix()));
    });
  }

  #obey(commands) {
    for (const c of commands) this.#command(c);
  }

  // The radio

  #command(c) {
    switch (c[0]) {
      case 22:
        return this.#tell(new Uint8Array(82).fill(13));
      case 1: {
        const info = new Uint8Array(58).fill(5);
        info.set([...u32(869618), ...u32(BANDWIDTH), SF, 8], 48);
        return this.#tell(info);
      }
      case 4:
        this.#tell(Uint8Array.of(2, 0, 0, 0, 0));
        for (const p of this.people) {
          const contact = new Uint8Array(148);
          contact.set([3, ...p.key, 1, p.owner ? 1 : 0]);
          this.#tell(contact);
        }
        return this.#tell(Uint8Array.of(4, 0, 0, 0, 0));
      case 7:
        this.#send({ from: "board", what: "advert", ms: airtime(110) }, () => {});
        return this.#tell(Uint8Array.of(0));
      case 10:
        return this.#tell(this.inbox.shift() ?? Uint8Array.of(10));
      case 2:
        return this.#transmit(c);
      default:
        return this.#tell(Uint8Array.of(0));
    }
  }

  #transmit(c) {
    const to = this.people.find((p) => p.key.slice(0, 6).every((b, i) => b === c[7 + i]));
    if (!to) return this.#tell(Uint8Array.of(1, 2));
    const text = decoder.decode(c.subarray(13));
    const receipt = ++this.receipts;
    const ms = airtime(packet(text));
    this.#tell(Uint8Array.of(6, 0, ...u32(receipt), ...u32(Math.round(ms + airtime(RECEIPT) + 2500))));
    this.#send({ from: "board", to, what: "message", ms }, () => {
      if (!to.inRange) return;
      const id = `${at32(c, 3)} ${text}`;
      if (!to.seen.has(id)) {
        to.seen.add(id);
        this.#show(to, { mine: false, text });
      }
      this.#send({ from: to, to: "board", what: "receipt", ms: airtime(RECEIPT) }, () => {
        if (to.inRange) this.#tell(Uint8Array.of(0x82, ...u32(receipt), 0, 0, 0, 0));
      });
    });
  }

  /** One transmission at a time: everyone shares the channel. */
  #send(t, done) {
    const start = Math.max(this.clock.now(), this.free) + 40;
    this.free = start + t.ms;
    this.clock.later(start - this.clock.now(), () => {
      if (t.from === "board") this.air.push({ at: this.clock.now(), ms: t.ms });
      this.on("air", { ...t, unix: this.unix() });
    });
    this.clock.later(this.free - this.clock.now(), done);
  }

  /** Seconds the board has been on air in the last hour. */
  used() {
    this.air = this.air.filter((a) => a.at > this.clock.now() - 3_600_000);
    return this.air.reduce((sum, a) => sum + a.ms, 0) / 1000;
  }

  // The people

  say(from, text) {
    from.last = Math.max(this.unix(), from.last + 1);
    const time = from.last;
    const message = this.#show(from, { mine: true, text, state: "sending" });
    this.#send({ from, to: "board", what: "message", ms: airtime(packet(text)) }, () => {
      if (!from.inRange) {
        message.state = "lost";
        return this.on("state", from, message);
      }
      this.inbox.push(Uint8Array.of(16, 32, 0, 0, ...from.key.slice(0, 6), 255, 0, ...u32(time), ...encoder.encode(text)));
      this.#tell(Uint8Array.of(0x83));
      this.#send({ from: "board", to: from, what: "receipt", ms: airtime(RECEIPT) }, () => {
        message.state = from.inRange ? "delivered" : "lost";
        this.on("state", from, message);
      });
    });
  }

  #show(who, message) {
    who.messages.push(message);
    this.on("message", who, message);
    return message;
  }

  // The network around them

  /** One repeater announces itself, heard once for each path. */
  advert(which = Math.floor(Math.random() * REPEATERS.length)) {
    const r = REPEATERS[which];
    const body = new Uint8Array(101).fill(r.id);
    body.set(u32(this.unix()), 32);
    body.set(u32(Math.random() * 2 ** 32), 36);
    body[100] = 0x82;
    this.#send({ from: r.name, what: "advert", ms: airtime(110) }, () => {
      for (const path of r.paths) this.#tell(Uint8Array.of(0x88, 28, 176, 0x11, path.length, ...path, ...body));
    });
  }
}

/** Fill a disk with a little history by running the real board through it. */
export function prepare(module, disk, unix) {
  const clock = new VirtualClock();
  const people = {
    alice: person(1, "Alice", { owner: true }),
    bob: person(2, "Bob"),
    kuba: person(3, "Kuba"),
    kasia: person(4, "Kasia"),
  };
  const start = unix - 5 * 3600;
  const time = () => Math.floor(start + clock.now() / 1000);
  const sim = new Sim({ module, disk, clock, unix: time, people: Object.values(people) });
  const story = [
    ["alice", "REGISTER alice", 1],
    ["bob", "REGISTER bob", 1],
    ["kuba", "REGISTER kuba", 1],
    ["alice", "V bob", 1],
    ["alice", "V kuba", 1],
    ["alice", ".C Repeaters", 1],
    ["alice", "E Welcome! Keep it short, the whole town shares this channel.", 90],
    ["kuba", "E The water tower repeater is back. Thanks to whoever climbed up!", 60],
    ["alice", "M", 1],
    ["alice", "E bob Can you bring the tall antenna on Saturday?", 1],
    ["alice", "C 1", 20],
    ["kasia", "REGISTER kasia", 5],
  ];
  for (const [who, text, minutes] of story) {
    sim.say(people[who], text);
    clock.run(minutes * 60_000);
  }
  sim.cut();
  return people;
}
