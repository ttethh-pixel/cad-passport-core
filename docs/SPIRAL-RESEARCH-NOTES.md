# Spiral research — T-FLEX CAD 17.1.33

Research date: 2026-11-08. All runtime probes used a standalone TFlexAPI session and newly created owned hidden documents. No GUI actions or user documents were used. Research was stopped on the parent's request following a managed exception dialog; no further CAD probes are authorized by this note.

## Result

A documented alternative creates an actual continuous solid: `ParametricSweep` with `VariableParametric`, a closed profile, a copy-number variable, rotating axes and an axial translation. The output contains 5 boundary faces and 9 edges, rather than hundreds of disjoint rings or a triangle mesh. Its helical side faces are spline surfaces; the kernel recognized one inner cylindrical surface at the highest tested density. This is an interpolated native BRep, **not an exact analytical helix**.

The exact cause of `Spiral` returning zero bodies is **not established**. Additional isolated probes of all three `Spiral.LengthType` values and a `SketchProfile` instead of `AreaProfile` still returned `EndChanges=OK`, `Complete=True`, `Solid/Sheet/Wire=0`, `TopLevel=False`. A `Spring` control produced a solid, ruling out a blanket inability to construct any helical geometry in the hidden session. The Spring control is not a thread replacement and its dimensional semantics were not validated.

## Documented contract

Installed source: `D:/Program Files/T-FLEX CAD/Program/TFlexAPI3D.xml`; CHM export: `D:/progs/API TFLEX/tflex_api/llm/chm_pages.jsonl`.

Relevant public members:
- `TFlex.Model.Model3D.ParametricSweep.#ctor(Document)`; `ParamType`, `Parametric` (XML around 1446).
- `Sweep.Profile` and `GeometricArray.Add(Geometry)` (around 6599 and 26155).
- `Profile.GeometryData.SheetContour` (around 19300).
- `VariableParametric.Origin`, `AxisX`, `AxisY`, `AxisZ`, and `Coords.X/Y/Z` (around 21717).
- `Parametric.Number`: an independent, required variable; the API changes it from 1 to Quantity. `Parametric.Quantity`: greater than one, rounded down (around 21759).
- `BaseEdge.Interval`, `BaseEdge.Curve`, `BaseCurve.Eval`; `BaseSurface.Parameterize2`, `Eval` for independent inspection of generated geometry.

No tolerance/accuracy property was found on the documented `ParametricSweep` or `Parametric` contracts. The number of sections is the tested accuracy control. **After save/reopen the native model enumerates the operation as `TFlex.Model.Model3D.Swept`, named `По траектории_1`, not `ParametricSweep`.** `Swept.Accuracy` is separately documented around XML 5680 but was not tested. A future investigation must verify whether setting that property on the migrated operation influences accuracy and preserves parameter dependencies. Do not assume it does.

Static REA inspection of the installed assembly confirmed version 17.1.33.0 and its public Spiral wrapper but did not establish a native cause. No decompiled vendor source has been saved or included here.

## Probe geometry and formulas

Research triangle in a Front workplane: `(3.7,-0.3), (4.3,0), (3.7,0.3)` mm. This is a diagnostic triangle, **not the requested standard 60-degree metric thread**. Area 0.18 mm²; radial centroid 3.9 mm. In this standard workplane the initial world X coordinate is negative. Sweep is 5 complete turns, nominal pitch 1 mm, radii 3.7 and 4.3 mm. The intended helical body extends from Z=-0.3 to 5.3 mm.

For sections per turn `D`, independent variable `sn=1`, Quantity=`5*D+1`:
- `theta=(sn-1)*360/D` degrees; API expression sin/cos use degrees.
- AxisX=`(cos(theta), sin(theta), 0)`.
- AxisY=`(-sin(theta), cos(theta), 0)`.
- AxisZ=`(0,0,1)`.
- Origin=`(0,0,(sn-1)/D)` mm.

Theoretical swept volume is `area * centroidRadius * 2*pi * turns = 22.053980427... mm³`. This nominal integral includes the full unsliced triangle and complete turns.

## Convergence evidence

All three cases returned EndChanges=OK, Solid=1, Sheet=0, Wire=0, TopLevel=True, 5 faces and 9 edges.

| Sections/turn | Total sections | Volume mm³ | Max long-edge radial deviation mm | Max pitch residual mm | Max off-grid nominal-to-surface projection distance mm |
|---:|---:|---:|---:|---:|---:|
| 24 | 121 | 22.0524224270462 | 0.014491771979 | 0.0000674330593 | 0.0124510560733 |
| 48 | 241 | 22.0538017133866 | 0.003613149569 | 0.00000833300127 | 0.00304046256387 |
| 96 | 481 | 22.0538972448868 | 0.000902679292 | 0.00000104052997 | 0.000397098654781 |

Long edges were each evaluated at 2401 parameter samples from the actual BRep curve, independently of the construction-section variable. For all three edges the unwrapped polar angle increases by +5 turns while Z increases by +5 mm: right-handed about world +Z. Pitch residual compares actual delta-Z to unwrapped-angle/(2*pi), not the construction parameter. Radial error compares actual sqrt(X²+Y²) to the nominal vertex radius.

A further 7200 off-grid analytical points per density sample the three lateral faces at 480 axial/angular stations and five positions per profile edge. Angles have a fractional offset (.371) from a 96-per-turn grid. For each nominal point the minimum distance to `surface.Eval(surface.Parameterize2(point))` among the three lateral supporting surfaces is measured. This is a sampled projection check, not a mathematical bound, not a verified closest-point solver, and not a full trimmed-face intersection test.

The kernel bounding boxes are conservative: at density 96 the box gives X/Y roughly ±4.35307, Z=-0.3500001..5.3500001 mm; evaluated helical edge extrema are X/Y ±4.3 and Z=-0.3..5.3 mm. Do not treat the loose boxes as measured radial excess.

## Managed exception and recovery evidence

The final `SpiralResearchSweep.exe` invocation completed and saved all three geometry cases and all measurements above. It then failed in the probe's post-save reopening code, at `.OfType<ParametricSweep>().Single()`, with `System.InvalidOperationException: Последовательность не содержит элементов`. The process displayed a .NET/GDI+ exception dialog (0xe0434352) and eventually exited with code 1. **That complete invocation is NONPASS.** The exception was an unhandled managed assertion/filter error in our own probe after save, not evidence of a kernel crash during helical generation.

Before the parent's stop instruction, a separate owned `SpiralResearchReopen.exe` reopened the three saved files, enumerated their actual operation types, and exited with code 0. It found one `Swept` solid in each file and exactly the original volumes:
- D24: 22.0524224270462 mm³
- D48: 22.0538017133866 mm³
- D96: 22.0538972448868 mm³

After stop, exact-name Get-Process checks found no SpiralResearchSweep or SpiralResearchReopen process remaining. No termination was necessary. CIM process inspection was denied; an Application event-log query for the last 20 minutes returned no matching SpiralResearch entries. No user CAD process was touched.

After the stop instruction, source-only corrections were authorized: `SpiralResearchSweep.cs` and `SpiralResearchReopen.cs` now catch outer managed exceptions, log FAILED and return exit 1. The sweep source now reopens by physical solid instead of the obsolete wrapper type and counts case failures. No corrected-source CAD execution has been performed. Existing executables/logs are from the prior runs; compile the corrected source before any authorized future probe. The historical failed invocation remains NONPASS.

## Owned artifacts

Relative to workspace `C:/Users/Vova/Documents/Codex/2026-11-08/yfq-2`:
- `work/SpiralResearchSweep.cs`, `.log`: construction and convergence measurements; post-save reopen filter failure as described.
- `work/SpiralResearchSweep-24.grb`, `-48.grb`, `-96.grb`: saved owned test documents.
- `work/SpiralResearchReopen.cs`, `.log`: separate successful reopen-only check (exit 0).
- `work/SpiralResearchModes.cs`, `.log`: additional all-length-mode zero-body Spiral result.
- `work/SpiralResearchSketch.cs`, `.log`: additional SketchProfile zero-body Spiral result.
- `work/SpiralResearch.cs`, `.log`: Spring control and public property inventory.

## Limits and next proof

No physical metric thread recipe or housing geometry has been modified or validated by this work. No Boolean subtraction/unite using the new helix has been tested. The nominal thread profile, clipping, tolerances, radial basis, length/pitch, runout and variable update persistence still require their own evidence. Scaling from radius4 to M45 increases interpolation deviations; density96 at radius4 does not establish a tolerance at radius22.5. Root must choose and validate a bounded modeling tolerance before using this route on the requested part. The saved sweeps prove continuous physical helical BRep is available through the public API, but do not certify a finished thread.

## Minimal proposed production contract (not implemented)

Expose a distinctly named `create_profile_helix_brep` candidate with a verified closed profile reference, positive pitch, positive turns, right/left hand, explicit sections-per-turn, an axial placement, and a requested geometric tolerance. Never present the density as a proven tolerance guarantee. For noninteger turn counts choose `N=ceil(turns*density)+1`, and use `theta=(sn-1)*360*turns/(N-1)`, `Z=(sn-1)*pitch*turns/(N-1)`; flip the angle sign for left hand. This avoids silently truncating the requested length through the integer Quantity contract. Use unique independent/dependent variables and document a migration-safe operation reference based on ID/revision, not an assumed CLR wrapper class.

Minimal tested typed route: `new ParametricSweep(document)`, `Profile.Add(profile.Geometry.SheetContour)`, `ParamType=VariableParam`, cast `Parametric` to `VariableParametric`, assign `Number`, `Quantity`, `Origin` and all three axes. Geometry verification must require positive physical volume, one connected solid, expected axial progression and handedness. On the eventual standard metric profile validate the radii and 60-degree flanks independently before a Boolean. This research does not choose the standard truncations or actual tolerance values for that recipe.

Static modern Swept documentation confirms: `Accuracy` is a read/write `Parameter`; `GuidePath` is a read-only `WiresArray`; `TwistLaw` is a `TableFunction` describing twist angle against path position in percent. `Simplify` also exists. The Accuracy page gives only “Точность геометрии” and no units, legal range, or guaranteed bound. Therefore a numeric assignment such as `Accuracy=0.001` cannot yet be called a verified 1-micron tolerance. The API migration observation makes this worth a future isolated test, but no accuracy mutation was run after stop.

## Static adapter draft prepared after stop

Files are outside production fingerprints: `work/HelicalDefinitions.mjs` and `work/HelicalAdapterDraft.cs.txt`. The temporary orphan `mcp/helical-definitions.mjs` was moved out immediately when the parent requested fingerprint stability. Nothing imports or dispatches these drafts.

The definitions provide an explicit canonical local+Z, initial180degree profile contract, offsets relative to radius, positive pitch/turns, right/left hand, densities24/48/96, maximum1025sections, maximum40turns and16polygonvertices. Cross-field caps and simple-polygon checks run independently in JS and the C# draft.1025 is a resource cap, not a claim that all1025-section cases have live validation. The draft handles fractional turns mathematically without truncating Quantity, but fractional/left/placement cases are still unverified live.

C# draft supplies Prepare, BuildCanonical, InspectCanonical and a separate nominal basic-profile cutter function. It preserves caller transaction/journal ownership. Inspection reports physical volume, nominal integral, body.Check diagnostics, independent BRep-edge radial/pitch/turn residuals, actual cap endpoint placement against nominal points, and off-grid supporting-surface projection samples. All accuracy results are observations with `global_error_bound_mm=null` and `unknown_between_samples=true`. The generic inspection code itself has compile-only validation; only the original research probes provide live numerical evidence.

Static validation: JavaScript syntax/import and representative valid/invalid inputs passed, including the research triangle, fractional turns, cap overflow, self-crossing polygon, repeated closing vertex, nonfinite radius and axial profile overlap. The C# draft compiled as an isolated library against installed TFlexAPI/TFlexAPI3D with no errors. The compiler library was not loaded or executed. No native CAD test ran during this phase.

### Nominal metric profile boundary

Primary documents checked: [ISO68-1:2023 official record](https://www.iso.org/standard/85107.html), [ISO68-1 primary preview](https://cdn.standards.iteh.ai/samples/85107/2562fb7b223244f5a95c287e78f257a6/ISO-68-1-2023.pdf), and [ISO724:2023 primary preview](https://cdn.standards.iteh.ai/samples/85104/9815392ad8904c9aa23cf7727e7b1dde/ISO-724-2023.pdf).

The helper returns only the flat basic profile from ISO68-1 clause5, using60degree flanks, H=√3P/2 and radial height5H/8. Independently derived external/internal complementary cutter polygons are labeled `iso68_basic_flat_root_no_fits`. Their small radial overlap extends the cutter into the nonmaterial side of the separately prepared cylindrical blank/bore. No standard text or figure is copied.

This is not the rounded-root external design profile: ISO724 distinguishes external design minor diameter d3 from the internal basic minor diameter D1. A straight-sided polygon cannot implement the rounded root exactly. Any full external design-profile recipe requires genuine arc geometry and separate proof; this draft deliberately does not relabel its flat external root as that design profile. No tolerance class, fit, runout or axial clipping is supplied automatically.
