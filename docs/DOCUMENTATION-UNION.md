# Documentation union accounting

`scripts/documentation-union.mjs` stages a separate documentation accounting interface. It does not modify the coverage registry, engineering capability denominator, catalogue mappings or live-verification claims.

The current vendor inputs produce:

| Accounting scope | Count |
|---|---:|
| XML records / unique assembly-qualified XML symbols | 17,929 / 17,929 |
| Distinct XML IDs ignoring assembly | 15,705 |
| CHM HTML pages | 19,350 |
| CHM API leaf pages / unique assembly-qualified leaf IDs | 15,319 / 15,319 |
| CHM member lists / overload lists | 3,204 / 662 |
| CHM namespaces / root / other topics | 25 / 1 / 139 |
| CHM leaves matched to XML | 10,035 |
| Additional CHM documented symbols | 5,284 |
| Canonical documentation union | 23,213 |

The additional symbols include 617 types, 2,528 methods/constructors, 2,018 properties, 68 fields and 53 events. Explicit declaration visibility is public for 4,974, protected for 257 and internal for seven; 46 have unspecified syntax visibility, including implicit interface contracts and finalizers. Unspecified does not mean public or absent. No leaf lacks an assembly in these inputs. All CHM leaves identify version 17.1.30.0; this script does not inspect installed DLLs or infer member availability for other versions. The existing 281 engineering capabilities retain their separate meaning.

## API and outputs

The module exports `parseChmMetadata(bytes, page)`, `classifyHelpId(id)`, `buildDocumentationUnion(symbols, pages)` and `generateDocumentationUnion(options)`.

`buildDocumentationUnion` returns `{summary, records}`. `summary` separates XML counts, CHM page accounting and union counts. `records` retain canonical assembly-qualified IDs plus XML record provenance and CHM original IDs, signature IDs, assembly, version, visibility, page filename and raw-byte SHA-256. XML evidence uses a one-based JSONL record number, not a line number in the vendor XML file.

Canonicalization changes nested-type `+` separators to `.` and omits terminal empty `()`. It keeps parameter lists, generic markers, reference markers and return-type suffixes. Methods sharing a name remain separate overloads. Source duplicates retain evidence while contributing one union key. Leaves without assembly metadata are reported as unresolved and excluded from union keys. Member lists, overload lists, namespaces and topics remain page-accounting entries. C#/VB/C++ tabs never become separate symbols.

The parser retains no page title, vendor prose, raw HTML, declaration attributes or attribute messages. Signatures use the original documentation ID. Visibility is read only from the C# declaration after stripping leading attributes.

The generated `docs/documentation-union-summary.json` contains compact aggregate counts and provenance hashes. It hashes the original symbols JSONL bytes, a deterministic sorted HTML filename/hash manifest, and the generator source. Absolute vendor paths and a timestamp are omitted. Full records are written only when an explicit `localIndexFile` is supplied; keep that index outside distributable project files.

Run from the project directory:

```powershell
node scripts/documentation-union.mjs <extracted-html-directory> <symbols.jsonl> docs/documentation-union-summary.json [local-index-outside-project.jsonl]
node --test tests/documentation-union.test.mjs
```

Generation fails on empty inputs or XML records without assembly/ID. The command catches entry-point errors and returns a nonzero exit code. Synthetic tests cover source hashing, prose exclusion, language tabs and aggregate classification, overload/assembly identity, conservative aliases, duplicate evidence, visibility and unresolved leaves, and deterministic summary/index generation.

## Optional registry integration

`build-coverage.mjs` optionally accepts `documentationUnionIndex` (the fifth CLI argument, or `TFLEX_DOCUMENTATION_UNION_INDEX`). After installed type metadata reconciliation it calls the pure union classifier, adds 5,284 records in `registry.documentation_symbols` and stores their triage summary/source fingerprints in `registry.documentation_union`. `registry.symbols`, its historical XML summary and the 281 engineering capabilities remain separate. Existing XML records and their statuses/evidence remain unchanged. Additional records stay documentation-only with installed-member, version and execution reviews pending.

The attachment binds to the exact original XML symbols-input hash and raw canonical-union-index hash, plus its serialized additions hash and classifier/domain/canonicalization code hashes. It does not depend on a whole previous registry hash, so unrelated registry metadata regeneration does not invalidate the source binding. The compact documentation sidecar now includes the deterministic union-index hash even when no full index is published.

`tflex_get_coverage` exposes global source accounting in `documentation_accounting`. A validated attachment makes all 23,213 symbols available to the existing domain/status filters and results and reports union classification ratio 1. The response `summary` describes selected combined symbols; `xml_summary` describes selected original XML symbols. `global_summary` remains the historical XML/group summary. Engineering capability metrics still use only the existing groups and acquire no verification from added documentation.

Without an optional union index, generation remains XML-only: 17,929/23,213 union symbols classified (77.24%), with 5,284 pending. The reader requires matching count and XML input fingerprints; attachments additionally require matching union/content hashes, disjoint canonical identities, valid type/kind/domain/status/reason/accessibility/evidence and explicit pending reconciliation boundaries. A missing or invalid sidecar or attachment reports `not_generated`/`invalid` and fails closed to XML-only results. It cannot promote attachment records to executable or verified status.

Example isolated build, from the project directory:

```powershell
node scripts/build-coverage.mjs <local-api-docs-root> <installed-program-directory> <isolated-output-directory> <local-canonical-union-index.jsonl>
node --test tests/documentation-union-integration.test.mjs
```

The real optional integration test uses `TFLEX_DOCUMENTATION_INTEGRATED_REGISTRY` to point to an isolated generated registry. It checks that all 23,213 symbols are included across domain filters, the XML set remains 17,929, engineering capabilities remain 281, and verified capabilities remain zero. No installed method-signature availability is inferred by this integration.
