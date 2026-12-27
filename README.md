# The MeshBBS website

[meshbbs.github.io](https://meshbbs.github.io): what the boards are, how to
install them, and [NanoBBS](https://github.com/meshbbs/meshbbs-nano) running in
the page with a simulated radio around it.

- `docs/` is the site. GitHub serves it as it is, with no build step.
- `docs/nanobbs.wasm` and `docs/get/` are built by meshbbs-nano: its README says
  how, and every release has them.
- `node --test 'test/*.test.mjs'` runs the demo without a browser and checks the links.

## License

[AGPL-3.0-or-later](LICENSE). The font is Archivo, under the
[Open Font License](docs/font/OFL.txt). An independent project, not part of
MeshCore.
