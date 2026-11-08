# Local API documentation roots

`tflex_docs` searches local files without connecting to CAD. There is no assumed installation drive. Per-call `roots` overrides all defaults. Otherwise `TFLEX_DOCS_ROOTS` (a platform-delimited list; `;` on Windows) overrides defaults.

Without that list, configure `TFLEX_EXE_PATH` (executable path), `TFLEX_ROOT` (installation directory containing `Program` and `API`), or optional `TFLEX_API_ROOT` (additional documentation directory). Relative configured paths resolve against the assistant package directory, including per-call roots. Drive-relative paths such as `C:docs` are ignored. Configured directories precede learned installation directories; the assistant package is the final fallback.

After a successful authenticated `tflex_connect`, `versions.bridge_loaded_path` can provide the actual `Program` directory and its sibling `API`. Each new successful connection resets this discovery. Missing/invalid metadata or a DLL outside a directory named `Program` leaves only configured/package roots; arbitrary DLL parents are never treated as CAD installation roots. Documentation setup cannot fail the CAD connection.

Every documentation result includes `documentation.roots`, per-root `provenance`, and `discovery` (`not_connected`, `bridge_program`, or `bridge_program_unavailable`). These describe configured/discovered locations, not a guarantee that vendor files exist. Missing directories are skipped; an empty result does not prove that an API member is absent.

Focused verification: `node --test tests/docs-roots.test.mjs tests/server.test.mjs` covers both C/D metadata, separators, configuration/caller precedence, package-relative paths, invalid metadata, reconnect reset, and searching an actual temporary XML document through the MCP server without any CAD mutation.
