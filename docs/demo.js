// The page: two phones, a map, and a picture of the program.
// SPDX-License-Identifier: AGPL-3.0-or-later

import { Disk } from "./board.js";
import { RealClock, Sim, prepare } from "./sim.js";

const $ = (s, within = document) => within.querySelector(s);
const make = (tag, props = {}) => Object.assign(document.createElement(tag), props);

// The picture

async function picture() {
  const bytes = new Uint8Array(await (await fetch("get/nanobbs-linux-arm64")).arrayBuffer());
  const canvas = $("#bytes");
  const caption = $("#caption");
  const usual = caption.textContent;
  canvas.height = Math.ceil(bytes.length / canvas.width);
  const words = new Array(bytes.length);
  for (let i = 0, from = 0; i <= bytes.length; i++) {
    if (bytes[i] >= 32 && bytes[i] < 127) continue;
    if (i - from > 6) words.fill(String.fromCharCode(...bytes.subarray(from, i)), from, i);
    from = i + 1;
  }
  const paint = canvas.getContext("2d");
  const image = paint.createImageData(canvas.width, canvas.height);
  bytes.forEach((b, i) => {
    const color = words[i] ? [255, 90, 31, 255] : b === 0 ? [230, 236, 251, 255] : [26, 53, 160, 90 + b * 0.64];
    image.data.set(color, i * 4);
  });
  paint.putImageData(image, 0, 0);
  canvas.addEventListener("pointermove", (e) => {
    const x = Math.floor((e.offsetX / canvas.clientWidth) * canvas.width);
    const y = Math.floor((e.offsetY / canvas.clientHeight) * canvas.height);
    const found = words[y * canvas.width + x];
    caption.textContent = found ? `“${found.trim().slice(0, 130)}”` : usual;
  });
  canvas.addEventListener("pointerleave", () => (caption.textContent = usual));
}

// The demo

const CHIPS = {
  bob: ["N", "K", "M", "E Hello everyone!", "MESH", "H"],
  alice: ["N", "P", "V kasia", "M", ".AD", "MESH", "H"],
};
const HINTS = {
  bob: "Bob has been away for a few hours. Send N to read what is new, or M for his mail.",
  alice: "Alice runs this board. Send P to see who is waiting to join.",
};

const module = WebAssembly.compileStreaming(fetch("nanobbs.wasm"));
let sim;

async function start() {
  const compiled = await module;
  const unix = () => Math.floor(Date.now() / 1000);
  const disk = new Disk();
  const people = prepare(compiled, disk, unix());
  sim?.cut();
  const phones = new Map();
  $("#traffic").replaceChildren($("#traffic .none") ?? make("li", { className: "none" }));

  for (const who of ["bob", "alice"]) {
    const person = people[who];
    const phone = $(`[data-who=${who}]`);
    phones.set(person, phone);
    person.messages.length = 0;
    $(".chat", phone).replaceChildren(make("li", { className: "hint", textContent: HINTS[who] }));
    const say = (text) => text.trim() && sim.say(person, text.trim());
    $("form", phone).onsubmit = (e) => {
      e.preventDefault();
      say(e.target.text.value);
      e.target.reset();
    };
    $(".chips", phone).replaceChildren(
      ...CHIPS[who].map((c) => make("button", { type: "button", textContent: c, onclick: () => say(c) })),
    );
    const range = $(".range input", phone);
    range.checked = false;
    $(`[data-at=${who}]`).classList.remove("gone");
    range.onchange = () => {
      person.inRange = !range.checked;
      $(`[data-at=${who}]`).classList.toggle("gone", range.checked);
    };
  }

  const STATES = { sending: "Sending", delivered: "Delivered", lost: "Not delivered" };
  const name = (x) => (x === "board" ? "Board" : (x?.name ?? x));
  const place = (x) => (x?.name ? x.name.toLowerCase() : x);

  const on = {
    message(who, m) {
      const chat = phones.has(who) && $(".chat", phones.get(who));
      if (!chat) return;
      m.row = make("li", { className: m.mine ? "mine" : "", textContent: m.text.trimEnd() });
      if (m.mine) m.row.append(make("small", { textContent: STATES[m.state] }));
      chat.append(m.row);
      chat.scrollTop = chat.scrollHeight;
    },
    state(who, m) {
      if (m.row) $("small", m.row).textContent = STATES[m.state];
    },
    air(t) {
      const spot = $(`[data-at=${place(t.from)}]`);
      spot.classList.add("talking");
      const at = spot.transform.baseVal[0].matrix;
      const rings = [0, 1].map(() => {
        const c = document.createElementNS("http://www.w3.org/2000/svg", "circle");
        c.setAttribute("cx", at.e);
        c.setAttribute("cy", at.f - 10);
        return c;
      });
      $("#waves").append(...rings);
      setTimeout(() => {
        spot.classList.remove("talking");
        for (const r of rings) r.remove();
      }, t.ms);
      const what = t.what === "advert" ? `${name(t.from)} says it is here` : `${name(t.from)} to ${name(t.to)}${t.what === "receipt" ? ", receipt" : ""}`;
      const row = make("li");
      row.append(make("span", { textContent: what }), make("span", { textContent: `${(t.ms / 1000).toFixed(1)} s` }));
      const list = $("#traffic");
      if ($(".none", list)) list.replaceChildren();
      list.prepend(row);
      while (list.children.length > 7) list.lastChild.remove();
    },
    power(isOn) {
      $("#power").textContent = isOn ? "Cut the power" : "Turn the power on";
      $("[data-at=board]").classList.toggle("gone", !isOn);
    },
  };

  sim = new Sim({ module: compiled, disk, clock: new RealClock(), unix, people: Object.values(people), on: (kind, ...a) => on[kind](...a) });
  $("#power").onclick = () => (sim.board ? sim.cut() : sim.power());
  $("#memory").textContent = `${(sim.board.memory / 1024).toFixed(0)} KB`;
}

function facts() {
  if (!sim) return;
  $("#used").textContent = `${sim.used().toFixed(1)} s of 180 s`;
  $("#disk").textContent = `${sim.disk.data.length.toLocaleString("en")} bytes`;
}

picture();
try {
  await start();
  $("#again").onclick = start;
  setInterval(facts, 500);
  // Repeaters announce themselves now and then, while someone is watching
  setInterval(() => !document.hidden && sim.advert(), 14_000);
} catch (e) {
  console.error(e);
  $("#stage").hidden = true;
  $("#broken").hidden = false;
}
