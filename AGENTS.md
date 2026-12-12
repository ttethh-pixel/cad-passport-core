# T-FLEX Assistant development rules

## When the user says «Подключи tflex-mcp из этой папки» after copying it to another PC

The copied repository is the deployment payload. Do not download another bridge or rebuild it by default.
Read `HARNESS-README.md` and the scripts below before acting. Resolve every path from THIS copied root,
not a developer username, drive, old `TFLEX_MCP_ROOT`, or the DSH implementation checkout.

1. Load the installed DSH `dsh-doc` skill and inspect the available MCP-client Config schema. Verify
   `mcp/engineer-server.mjs`, `mcp/dsh-raster.mjs`, neighboring `catalog`, `dsh-plugin-bundle/skills`,
   and `dist/TflexAssistantBridge.dll`. Find an actual Windows x64 Node.js executable (PATH or the DSH
   runtime dependency helper); for a Git checkout run npm.cmd ci --prefix mcp --ignore-scripts when pngjs or jpeg-js is missing. The Harness-only archive already includes these modules. If missing, report it.
2. Run `Configure-DSH.ps1 -NodePath '<confirmed absolute node.exe>'` from this copied root. It writes only
   the local bundle patch with the new machine's paths. Do not copy credentials or hand-edit the DSH profile.
   Optionally run `scripts/smoke-dsh-portable.py --node '<node.exe>'` if Python is available; this checks only
   isolated offline stdio, not live CAD discovery. Do not install Python just to run MCP: Node is sufficient.
3. Through DSH plugin management list the existing bundles, then install/update the SAME `@local/tflex-mcp`
   from this root's `dsh-plugin-bundle`. Never create duplicate `serverName: tflex` / `providerName: tflex`.
   Observe activation and tool availability; follow any reported restart/new-session requirement.
4. Check live `tflex_discover_instances` before deciding a CAD bridge install is needed. Files on disk alone
   do not register or load the DLL in T-FLEX. If no compatible bridge is loaded, identify the actual T-FLEX 17
   x64 installation. Ask the user to save documents and close T-FLEX normally; NEVER force-kill CAD.
   Read `Install.ps1`, then, with required user authorization/OS permissions, use the shipped installer:
   `Install.ps1 -TflexRoot '<confirmed CAD root>' -BridgeBuildDir '<this root>\dist' -ApplicationRoot '<this root>'`.
   It installs the existing DLL/TFA, registers Applications.ini, and saves rollback backups. Preserve those
   backups. Do not invoke legacy installers, silently modify another CAD installation, or claim a missing
   DLL/permission is fixed. If a compatible bridge already works, do not reinstall it without reason.
5. Restart T-FLEX normally after registration (or ask the user to do so). Then discover → connect selected PID
   → list documents → explicitly bind the intended document → get context. With multiple instances or
   documents, ask for the target. Do not create/open/modify a CAD document just to prove connection.
6. Report three separate results: DSH bundle/tools available; bridge visible and connected; document bound.
   Offline smoke does not establish live CAD success. If no document is open, report that rather than inventing
   a successful bind. Geometry smoke requires a separate explicit request using an owned test document.

Vision-first is the default for raster passports: `tflex_prepare_drawing_passport` returns a whole-sheet image
and `model_task`; read enlarged anchored crops with `tflex_ocr_with_model`, commit text/box/kind/role through
`tflex_ocr_commit`, then save the full passport and independent requirements using the current revision.
External OCR is optional (`ocr_engine=auto/windows/tesseract`); empty OCR does not mean an unreadable image.

## Development rules

- The target is T-FLEX CAD 17 on Windows. Use documented vendor APIs and cite the relevant local CHM/XML member before adding an operation. Reflection experiments alone are not an API contract.
- CAD execution belongs to the C# in-process bridge; the chat and Node transport orchestrate. Keep all CAD calls on the CAD dispatcher thread. Journal/status reads must remain responsive without calling CAD from a worker thread.
- A session pins one process lifetime and document. Never substitute the active document or create a new document to recover from a missing target. New/open/bind are explicit actions.
- Every mutation has a UUID, expected document/revision and durable before/after journal. Unknown outcome prohibits automatic repeat. A timeout does not cancel native CAD work.
- A recipe is a candidate until code/dependency hashes, live evidence and named review match. Only reviewed declarative workflows compose the exposed basic operations. C# sources are retained for engineering review, never auto-executed by the model.
- Keep the catalogue as the source for schemas, labels and executable capabilities. Documentation-only inventory entries are not runnable operations.
- Build and verify every applicable drawing-passport item in the 3D model and on the drawing. Geometry belongs in the model and its views, while drawing-only dimensions, designations, and notes belong on the drawing. If the current catalogue offers neither a runnable operation nor a usable reviewed recipe for an item, it may be omitted from the affected deliverable. Record the omission in the result passport and name the item, affected deliverable, and missing capability in the final response. If a supported operation fails or an item cannot be verified, report that outcome separately. An item listed in the source passport is not evidence that it was built.
- Tests use owned test documents and isolated mock data. Do not mutate an existing user document or silently close/save documents during acceptance.
- User wants to watch live tests: keep the main owned T-FLEX GUI visible and explicitly activate its owned test document before construction. The user also authorized a separate second owned CAD when required for independent checks; pin each client to its exact process lifetime and avoid idle abandoned instances. Preliminary standalone API research is separate and must not be described as visible MCP acceptance. Keep a completed viewer open only when the user asks; preserve user documents and process-lifetime checks during cleanup.
- An explicitly user-designated empty instance can be registered for tests after checking its lifetime and documents. This does not imply permission to terminate a user-started process. Obtain separate restart authorization and record it in the local run journal; still check that all owned files were saved and all documents closed before restarting.
- Run `node --test tests/*.test.mjs`, Python chat/GUI tests, and Build.ps1. Real CAD acceptance is separate and requires the new installed plugin. Record actual evidence and limitations in docs/VALIDATION.md.
- Preserve credentials with DPAPI. Never log bridge secret, auth token or API key. No automatic antivirus exclusions or disabling protection.
- Research helpers must catch exceptions at their entry point, save structured diagnostics and exit with an error code; do not leave unhandled Windows application-error dialogs or idle helper processes.
