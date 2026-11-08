# Bridge result contracts and measurement scopes

`Engineering.cs` no longer treats every `Operation` as a solid. The bridge chooses the expected result from its implemented operation ID before entering CAD. A caller cannot change this contract with an input flag. An unmapped operation fails preflight with `RESULT_CONTRACT_NOT_DEFINED`.

## Result kinds

- `solid`: block, cylinder, extrusion, boolean/hole, fillet/chamfer, and the currently implemented profile-based spiral.
- `profile`: rectangle, polygon, and native circular area profiles.
- `document`: create, open, and save.
- `transform_operation`: preserves the selected object's actual geometric result (`solid`, `surface`, or `curve`); the current builder still requires a top-level `Operation`.
- The result verifier also understands actual `surface`, `curve`, `node`, and `plane` geometry. This does not advertise new builders. No node/plane/path constructor or arbitrary new operation is silently exposed.

`result_evidence` contains `expected_kind`, `actual_kind`, `verified`, and `scope: result`. Solids require physical bodies with valid native bounds and a positive measured volume. Surfaces/wires require their respective native body collection, curves require valid curve geometry, profiles require a valid sheet/wire bound, nodes a valid point, and planes a valid native plane. Bounds availability is not a general manifold or manufacturing-quality proof. Invalid result evidence produces `verification_failed` after commit; it never authorizes blindly repeating a mutation.

## Explicit scopes without breaking existing workflows

Mutation replies retain `before` and `measurement` as **model** scope (all top-level solid operations), so existing `expected.volume_mm3`, `expected.volume_delta_mm3`, `body_count`, and `size_mm` checks retain their meaning. Each check now states `scope: model`.

Additional `measurements`:

- `model.before` / `model.after`: whole-model physical solid totals.
- `target.before`: selected `target_ref`, or `profile_ref` if there is no target, captured before constructors, transformations, or `BeginChanges` can alter the document/revision.
- `tool.before`: selected `tool_ref` captured at the same point. A hole with an internally generated cylinder also reports `tool.after` and `origin: generated_by_operation`; its `before` is null because that tool did not exist before the mutation.
- `result.after`: the actual created/modified object after a successful `EndChanges`, or the document for document operations.

`before_selected` aliases the two selected-before measurements. Every non-null measurement carries `scope`. Selected measurements include the reference. Face/edge references measure that topology's own bounds, not the owning operation's volume. Non-volume entities report `volume_mm3: null`, `body_count: null`, and `volume_applicable: false`; a plane does not receive a fabricated finite bounding box. The model solid summary intentionally continues to report 0 bodies/0 volume for a document containing no solid bodies.

## Typed references and context

Context still exposes `operations` and `profiles`, and now also returns native `nodes`, `planes`, and `paths`. `sketches` is explicitly the `SketchProfile` subset of native profiles, not a made-up independent sketch entity. Profile references remain accepted as `profile`; the sketch subset additionally accepts `sketch`.

The resolver enforces document ID, revision, object ID, and kind. It resolves `operation` plus its existing topology owners, `profile`, `sketch`, `node`, `plane`, and `path` through the corresponding documented collections. Unknown or mismatched kinds are rejected rather than falling back to whichever object happens to have the same numeric ID. Face and edge selection indices remain guarded by the same revision.

Connect replies include measured `versions`: CAD process file version (`tflex_version`), bridge assembly version (`bridge_version`), `TFlexAPI` assembly version (`api_version`), and `TFlexAPI3D` assembly version (`api3d_version`). These are read from loaded binaries, not declared by the caller.

## API evidence and limitations

Sources: local T-FLEX CAD 17 API XML and extracted CHM at `D:\progs\API TFLEX\tflex_api`. Relevant documented members:

- `TFlex.Application.Documents`; `Document.IsDisposed`; `Document.BeginChanges`, `EndChanges`, and `CancelChanges`.
- `Document3D.GetOperations`, `GetProfiles`, `GetNodes3D`, `GetWorkplanes`, `GetPaths3D` and native `SketchProfile`.
- `Operation.GeometryData.Solid`, `Sheet`, `Wire`, `Curve`; `BaseBody.FindBoundBox`; `BaseBody.EvalMassProperty`; `MassProperty.Volume`.
- `Profile.GeometryData.SheetBox` / `WireBox`; `Path3D.GeometryData.Box`; `Node3D.GeometryData.Point`; `Workplane.GeometryData.Plane`; `Geometry.Valid`.
- CAD physical geometry is measured in metres and converted to mm / mm3, consistent with the existing installed-version helper evidence. Object parameters remain in the existing builder conventions.

Existing numeric `ModelObject.ID` references are preserved for wire compatibility with prior sessions/tests. The vendor marks this property obsolete in favour of `ObjectId`; a future wire migration must be versioned rather than changing IDs silently.

Validation for this change: built with the repository `Build.ps1` against the installed CAD 17 API. No installation, CAD restart, or new live CAD acceptance was performed by this change. Build can emit the pre-existing missing .NET 4.7.2 reference-pack warning and obsolete numeric-ID warnings; these are not counted as live geometry validation.

Additional non-CAD verification: BridgeTransportTests.cs compiled against the current BridgeServer and passed all 4 HTTP/status/disconnected-client/invalid-JSON checks. Node tests/server.test.mjs passed all 8 transport, UUID replay, revision rejection, and unknown-outcome tests. These do not validate the new geometry measurement code on a live model.

## Saved-owned-file lifecycle ledger

A successful `save_document` records the canonical absolute file path, SHA-256, and current session **only** when the document is already owned by that same session. Opening a file inherits test-document ownership only when its canonical path is in that session's ledger and its SHA-256 matches both before and after the native `OpenDocument` call. Unlisted files, another session's entry, or mismatched bytes never gain ownership. The ledger is deliberately instance-memory scoped; it is not reconstructed from arbitrary paths or journal claims after restart.

`close_test_document` still requires same-session ownership and `Document.Changed == false`, and additionally checks that the saved file still matches the current owned-file ledger. It never closes external or changed files. A successfully reopened matching owned file can therefore be closed after a save-close-reopen measurement test without broadening the guard to all opened documents.

Regression: `work/OwnershipProbe.cs` used its own hidden, writable T-FLEX API session. To isolate ledger mechanics it seeded one owned hidden document as controlled fixture, then exercised the built bridge's native save/open ledger and real `Call(run close_test_document)` path. Fourteen checks passed: matching saved bytes reacquire ownership and close/unpin; unlisted external files, modified saved bytes, and a different session are not owned and remain open after rejected close. The probe closes only its own fixtures in cleanup and leaves its API instance empty. This is additional native evidence, not an MCP verification/promotion.

`connect.versions` now also includes `bridge_loaded_path` and SHA-256 of the assembly file at the actual loaded path (`bridge_sha256`). Coverage runners should compare that hash to the newly built DLL before accepting evidence; an unchanged AssemblyVersion alone does not establish binary identity.


## Family2 builders (native evidence; MCP acceptance pending)

`create_sphere`, `create_torus`, `revolve_profile`, `sweep_profile`, and `loft_profiles`
now use the documented Sphere/Torus/Rotation/Swept/LoftOperation API. Native oracle
results are in `FAMILY2-NATIVE-EVIDENCE.json`: two scales/positions per family,
one solid, analytic volume and BaseBody.FindBoundBox, absolute 1e-6 tolerances.
These are native tests, not proof of installed MCP transport or UUID/ref guards.
Modern LoftOperation.AddSection is required: deprecated Loft.AddProfile failed
native regeneration. Rotation accepts full 360 only. Internal sweep paths accept
two points along +Z; external Path3D references are resolved before mutation.
Every multi-reference builder resolves all external refs before any constructor
can advance the document revision. Axis/path points are real CoordinateNode3D.

Profile builders accept `plane` (six StandardWorkplane names, Top default) or
`profile_workplane_ref`, mutually exclusive. Plane refs resolve before creating
any source object. `profile_translation_mm` is an optional world XYZ shift of the
created profile. These placements require separate live MCP coverage. Local 2D
plane axes must not be assumed to match world +X/+Y: the tested Top maps local
positive u/v to world negative X/Y.

`activate_test_document` is a diagnostic document mutation: only a document owned
by the same session may call documented Document.Activate. It uses UUID/revision
journal handling and is intended to be gated by research mode in Node. Activation
is never injected automatically into ordinary modeling operations.

## Volume-zero forensic experiments

The saved forensic-volume0.grb was opened twice in separate owned hidden API
contexts, without save/rebuild or mutations. Original SHA remained unchanged.
Both ReadOnly=true and ReadOnly=false session modes reported one Solid, six faces,
twelve edges and retained physical bounds, but zero area/volume and native
BaseBody.Check state 13803 (missing geometry). Singleton mass, snapshot mass and
repeated getter mass agreed. Evidence is `work/forensic-volume-readonly.json` and
`work/forensic-volume-kernel-enabled.json` in the development workspace.

Transient-wrapper GC hypothesis was not reproduced: 240 owned native documents
covered no keepalive + forced GC, keepalive + forced GC, and ordinary GC; each
kept its 60 mm3 rectangle extrusion and clean native Check. The stronger second
run exits a NoInlining creation frame before GC, then resolves the operation
again. Results are `work/profile-lifetime-evidence*.json`. No keepalive fix or
volume substitution is justified by these experiments. Check() may return null
for a healthy body; it must be treated as no diagnostics, not enumerated blindly.


## Family3 integration (native passed; live MCP acceptance pending)

Added PolylineSplinePath3D builder for open polylines, LCSWorkplane builder for XY
and signed AddOffset, and ThickenExtrusion of an open Path3D contour with explicit
axis endpoints and zero Thickness1. External lcs/path refs resolve before any CAD
constructor; closed-wire input is rejected for sheet extrusion. UUID, ownership,
pinning and revision semantics remain in the existing mutation pipeline.

Path measurements expose native `length_mm`, `wire_count`, physical bounds and
kernel Check diagnostics. Surface operation measurements expose native
`area_mm2`, `surface_count`, physical bounds and diagnostics; `volume_applicable`
remains false and volume null for these selected results. Native invalid metrics
mark the mutation verification_failed. Plane measurements expose Origin in mm,
unit Normal and XAxis. Profile area is deliberately not inferred or reported.

`expected.length_mm`, `expected.area_mm2`, `min_mm`, `max_mm` and `origin_mm` are
checked against result-scoped actual metrics. Existing volume, body_count, size
and volume_delta checks retain model scope. New descriptors export
expectedMetricProperties for root catalog integration; family3-definitions is
not imported into the catalog by this patch. `tests/family3.test.mjs` passes two
focused schema/contract tests; Build.ps1 succeeds. No CAD/installer was launched.
