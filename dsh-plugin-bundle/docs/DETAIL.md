# T-FLEX Assistant MCP

Connects the local Node.js stdio server to DSH as `mcp__tflex__tflex_*` tools.
CAD work runs only through the bridge inside T-FLEX CAD 17 x64.

Before installing this bundle, run `Configure-DSH.ps1` from the copied project
root. It resolves that machine's root and Node.js executable and writes only
`dsh-plugin-bundle/cordis.patch.yml`; it never installs a bundle or edits a profile.
With Node.js outside PATH, pass `-NodePath '<absolute path to node.exe>'`.
Re-run after moving the folder, then explicitly update the same local bundle.
The unconfigured template intentionally cannot launch a server.

The portable packer includes the neighboring MCP modules, catalog, released
recipes, instructions, OCR worker, skills and prebuilt bridge. Copy the whole
folder, not only `mcp`. See [portable setup](../../docs/DSH-PORTABLE.md).

Settings: stdio, 180000 ms tool timeout, 30000 ms startup timeout,
120000 instruction-byte limit, `failOnStartupError: false`. Node starts without
CAD; attachment is explicit: discover → connect selected PID → list documents →
bind selected document. No automatic new document, mutation or CAD install.

`python scripts/smoke-dsh-portable.py` checks initialize/list/discover against
isolated temporary data without CAD or credentials. Empty discovery is expected
in this offline smoke. Live discovery in DSH requires a compatible installed
bridge and T-FLEX running under the same Windows user.
Tesseract is optional; vision round-trip remains available without it.
Journal and passport data stay in `%LOCALAPPDATA%\TflexAssistant`; never copy
that machine-specific data folder or its instance registry into a portable kit.
Nominal measurements and offline smoke do not establish live CAD acceptance.
