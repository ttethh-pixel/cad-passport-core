# T-FLEX Assistant development rules

- The target is T-FLEX CAD 17 on Windows. Use documented vendor APIs and cite the relevant local CHM/XML member before adding an operation. Reflection experiments alone are not an API contract.
- CAD execution belongs to the C# in-process bridge; the chat and Node transport orchestrate. Keep all CAD calls on the CAD dispatcher thread. Journal/status reads must remain responsive without calling CAD from a worker thread.
- A session pins one process lifetime and document. Never substitute the active document or create a new document to recover from a missing target. New/open/bind are explicit actions.
- Every mutation has a UUID, expected document/revision and durable before/after journal. Unknown outcome prohibits automatic repeat. A timeout does not cancel native CAD work.
- A recipe is a candidate until code/dependency hashes, live evidence and named review match. Only reviewed declarative workflows compose the exposed basic operations. C# sources are retained for engineering review, never auto-executed by the model.
- Keep the catalogue as the source for schemas, labels and executable capabilities. Documentation-only inventory entries are not runnable operations.
- Tests use owned test documents and isolated mock data. Do not mutate an existing user document or silently close/save documents during acceptance.
- User wants to watch live tests: keep exactly one visible owned T-FLEX GUI instance during a run, explicitly activate its owned test document before construction, and avoid leaving idle duplicate CAD processes. Preliminary standalone API research is separate and must not be described as visible MCP acceptance. Keep a completed viewer open only when the user asks; preserve user documents and process-lifetime checks during cleanup.
- An explicitly user-designated empty instance can be registered for tests after checking its lifetime and documents. This does not imply permission to terminate a user-started process. Obtain separate restart authorization and record it in the local run journal; still check that all owned files were saved and all documents closed before restarting.
- Run `node --test tests/*.test.mjs`, Python chat/GUI tests, and Build.ps1. Real CAD acceptance is separate and requires the new installed plugin. Record actual evidence and limitations in docs/VALIDATION.md.
- Preserve credentials with DPAPI. Never log bridge secret, auth token or API key. No automatic antivirus exclusions or disabling protection.
