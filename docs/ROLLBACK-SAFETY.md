# Rollback safety source merge

MAIN now carries the family5 E3F transaction proof and geometry guards. `CancelChanges()` returning normally records `native_cancel_returned: true`; it does not establish restored geometry. The journal publishes `rollback: verified_against_snapshot` only after two healthy, stable snapshots have identical semantic measured facts, pinned object identity and authenticated synchronous UI transaction ownership. The durable baseline precedes `BeginChanges`. Each revision advance must be attributed to an existing supported native event during build/cancel; external references still require the current revision.

An absent, unhealthy, changed or unowned snapshot publishes `rollback: unverified`, `status: outcome_unknown`, and `partial_changes_possible: true`. The unresolved UUID blocks later mutations. A timeout does not cancel native work. Inspect operation status and the pinned document before deciding how to reconcile; never repeat the failed mutation blindly. Old `rollback: completed` rows establish only that cancellation returned, and must not be presented as verified restoration. Fresh read-only measurements do not retroactively upgrade those old rows.

Proof covers measured model/input/context invariants, not complete or bitwise document equality. Existing synchronous event attribution cannot detect every same-thread reentrant user change. After proof, a separate publication revision increment updates the returned document reference. Preflight input checks include topological owners, and whole-model diagnostics cannot be hidden by a healthy selected result. The source merge retains the candidate regeneration/array/mirror native branches to keep the tested bridge source identical; MAIN's catalog remains at 33 operations and exposes none of those three candidate operations.

## Exact source equivalence

On 2026-11-09 these five MAIN files matched `work/candidates/family5/bridge` byte for byte. MAIN UI, Python runtime, self-contained packaging and catalog files were not replaced.

| File in bridge | SHA256 |
| --- | --- |
| Engineering.cs | 08E876820F2FED7B473A743716F18CB7273EB90D4295AE9CBCB5AEFEF0C33BC8 |
| GeometrySafety.cs | 9E322DE6F4A1F5E14B462D03EC878426848CE3EF6564189168121C2860AD4363 |
| RollbackProof.cs | 5132A23059D93CE13E2E5789D3436E73B6C077F8CDA2EDD55E1A80B362F9E21D |
| BridgePlugin.cs | D7CDFAFA90C9BE2DEB12BF644D3CD1E61AF879A731B948B26AD7A6E272574AFD |
| TflexCodexBridge.csproj | 5C2EE7DAE4A38FBB1D4333F16F17A89859B18049EFFD9F71D5DAB59878B5F2E8 |

## Native evidence and build boundary

Existing candidate evidence under `work/candidates/family5/coverage-runs` records loaded DLL SHA256 `E3F2E1905A3DC7970ACB8D19C6AFFED06D228B21E8093A29F4540E690E7A1A4D`, T-FLEX/API 17.1.33.0:

- `native-rollback-v2-001/state.json` and `native-rollback-v2-002/state.json`: two independent `verified_rollback` runs, restored independent inventory/model/source measurements, followed by a distinct successful cylinder UUID and two measured healthy bodies.
- `regeneration-lifecycle-E3F-001/orchestration.json`: completed 20 scenes across ten case runs. Each scene includes source save/close/reopen, one explicit 3d/full regeneration, post-regeneration save, final third-document reopen and fresh measurement of the hashed artifact. This persistence evidence does not establish recovery of historically lost geometry.

Older candidate narrative documents describe earlier implementation-only or historical runs; the specific state files above are the current E3F evidence. They are local acceptance artifacts, not shipped models. Array/mirror catalog promotion and named human review remain separate.

MAIN `Build.ps1` succeeded with the Windows Framework64 MSBuild 4.8 toolchain. It warned MSB3644 because .NET 4.7.2 reference assemblies were unavailable and GAC resolution was used, plus existing obsolete `ModelObject.ID` warnings. The resulting local MAIN DLL SHA256 is `AFDFD249AFB758D759DFEF40408FF8AAA4BE58224A6D775BFF451E3727BB3831`; it differs from E3F. Source equivalence is not binary equivalence: this newly built MAIN DLL has not been installed or accepted in native CAD. No CAD, installation, DLL publication, or user-model changes were performed during this merge.

## MAIN checks

- `node --test tests/*.test.mjs`: 177 passed, zero failed.
- `scripts/test-rollback-safety.ps1`: 56 real C# proof assertions, GeometrySafety policy suite and seven Node wiring/catalog-boundary tests passed.
- `scripts/test-bridge-transport.ps1`: four transport checks passed.
- `python/python.exe -m unittest discover -s tests -p 'test_*.py'`: this sandboxed attempt could not initialize Tk (`Can't find a usable init.tcl`) and did not exercise the three GUI cases. Explicit bundled Tcl/Tk library paths gave the same environment result. Python/UI sources were unchanged. This records the sandbox attempt, not a UI regression; verification in the real user environment is recorded separately by the integrating task.

Run the safety script from PowerShell to compile the CAD-independent policies into ignored `test-artifacts` and verify production wiring. These automated checks do not replace acceptance of the actual installed DLL.

Integrating verification outside the filesystem sandbox passed on 2026-11-09: three GUI tests and nine chat tests. The root Node suite was repeated: 177/177 passed; compiled rollback/geometry policy and transport suites also passed. The completed 72-cycle E3F matrix and final persistence evidence are summarized in E3F-NATIVE-BLOCK-EVIDENCE.json.
