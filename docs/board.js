// The real board, compiled to WebAssembly, with a disk made of an array.
// SPDX-License-Identifier: AGPL-3.0-or-later

export class Disk {
  constructor(data = new Uint8Array(0)) {
    this.data = data;
  }
  read(at, to) {
    const from = this.data.subarray(at, at + to.length);
    to.set(from);
    return from.length;
  }
  write(at, from) {
    const end = at + from.length;
    if (end > this.data.length) {
      const bigger = new Uint8Array(end);
      bigger.set(this.data);
      this.data = bigger;
    }
    this.data.set(from, at);
    return from.length;
  }
}

export class Board {
  constructor(module, disk, seed, ms) {
    const view = (at, len) => new Uint8Array(this.x.memory.buffer, at, len);
    this.x = new WebAssembly.Instance(module, {
      env: {
        bbs_disk_read: (_, at, to, len) => disk.read(at, view(to, len)),
        bbs_disk_write: (_, at, from, len) => disk.write(at, view(from, len)),
      },
    }).exports;
    this.view = view;
    this.booted = ms;
    this.x.bbs_start(seed);
  }

  // Both return the commands the board wants to give its radio

  receive(frame, ms, unix) {
    const input = this.view(this.x.bbs_input(), 256);
    input.set([0x3e, frame.length, 0]);
    input.set(frame, 3);
    return this.#commands(this.x.bbs_receive(frame.length + 3, this.#since(ms), unix));
  }

  tick(ms, unix) {
    return this.#commands(this.x.bbs_tick(this.#since(ms), unix, 1));
  }

  #since(ms) {
    return BigInt(Math.floor(ms - this.booted));
  }

  #commands(len) {
    const out = this.view(this.x.bbs_output(), len).slice();
    const list = [];
    for (let at = 0; at + 3 <= out.length; ) {
      const end = at + 3 + (out[at + 1] | (out[at + 2] << 8));
      list.push(out.subarray(at + 3, end));
      at = end;
    }
    return list;
  }

  get memory() {
    return this.x.bbs_memory();
  }
}
