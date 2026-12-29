# Changelog

## Unreleased

## v1.0.0 - 2026-12-29

### Highlights

FigureLink brings OriginPro capture, repeatable scientific layout and multi-slide PowerPoint delivery into one offline toolkit. The workbench is the 1.0 release scope. The Windows host integrations are experimental. See the [migration and verification notes](RELEASE_NOTES_v1.0.0.md).

### Added

- Refresh an existing figure by matching OriginPro graph names. Preserve layout, captions and unused pictures. Validate the entire replacement set before applying it and require review of new measurements.
- Add optional PowerPoint VBA commands to open the workbench, export selected objects to PNG and append matching slides. Include a local Ribbon builder and setup guide.
- Recommend layouts based on coverage, image balance or resolution. Add an offline feature map, focused preview, source-font worksheet, multi-slide snapshots, editable PPTX objects and raster PDF output.
- Add FigureKit API 1, batch preflight with verified output reuse, optional local OCR and constrained review through an offline CLI or an explicitly selected model.

- Align plot frames across images with different margins and resolutions. Review automatic axis suggestions, fine-tune at up to 8× zoom and choose equal axis width, height or measured glyph height.
- Report final-size differences in millimetres and estimate source font adjustments relative to a selected panel. Keep all image content in proportion and exclude calibration guides from exports.
- Save calibrated projects as OFC-collage-2. Keep reading v1 and writing v1 for uncalibrated projects. Clear measurements on replacement and suspend them for crops or unused images.
- Export calibrated figures from Matplotlib using Agg. Warn about labels that may extend beyond the canvas. Include a runnable example with four separate figures.
- Add an interactive four-plot example, independent SVG and PPTX geometry checks, project migration tests and a Matplotlib detection suite.
- Add a preview Origin toolbar kit. Export named graph pages from embedded Python into an offline collage without replacing existing projects. Windows host validation remains pending.
- Add reusable layout recipes and per-panel print checks. Both formats omit source images, filenames and caption text.

### Changed

- Reuse SVG preview nodes and cached visible crops. Bound concurrent encoding and retained download URLs. Keep caption-only candidates out of shared exports when importing extra images.
- Add a reproducible benchmark, toolbar packaging checks and offline tests from a simulated Origin project to an editable PowerPoint slide. Existing plans, v1 collages and native grids can still be opened.

### Compatibility

No migration is required for original plans and uncalibrated collages. Earlier versions cannot read calibrated v2 collages or slide books. Keep the OriginFigureComposer installation directory and OFC file identifiers. No OPX or compiled PPAM is included.

## v0.4.0 - 2026-12-29

### Highlights

Build a multi-panel figure from real images and export one PowerPoint slide with separate pictures, panel labels and editable captions. Open Workbench.html offline and select **图片拼图与 PPT**. The Origin layout planner remains available in the other tab.

### Added

- Choose from 20 picture layouts or describe rectangular spans and empty cells with a letter grid. Arrange up to 26 images, preserve aspect ratios, adjust crop positions and retain unused pictures in a separate tray.
- Import static PNG, JPEG and WebP files or extract embedded raster images from PPTX, DOCX and XLSX packages. Include a local copy of PptxGenJS 4.0.1 and its bundled dependencies with notices.
- Export a PPTX at the document size, including 16:9 and 4:3 presets, a self-contained SVG or a PNG with density metadata. Copy a PNG when the browser grants clipboard access.
- Add offline tests for malformed input, image dimensions, output geometry, editable text and crop privacy. Add optional round trips with LibreOffice and Inkscape.

### Changed

- Offer 16 quick grids, seven paper sizes, orientation controls and one-step application of panel overhangs in the Origin planner.
- Limit the workbench to local resources. Check media sizes before decoding. Re-encode only the visible part of each placed picture for shared exports.

### Fixed

- Keep ordered graph names and panel overhangs together when changing the row and column counts through a quick grid. A single undo restores a reduced grid.

### Compatibility and limitations

Existing Origin layout files and the version 1 native grid format remain compatible. The separate OFC-collage-1 project file includes original images, filenames and unused pictures. Keep it private. Office extraction follows internal media names and may include hidden images. It does not reconstruct document layouts, charts, formulas or original text. Embedded raster labels remain pixels.

The offline Chromium suite and optional LibreOffice and Inkscape checks passed using generated documents. Windows Origin, Microsoft Office and WPS desktop validation remains outstanding. The experimental Origin C source still requires a test project and a local build. No OPX installer is included.

## v0.3.0 - 2026-12-29

### Highlights

Plan multi-panel figures offline and export the frame coordinates or generate an experimental Origin C source file. Download Workbench.html and open it in a desktop browser to try the planner.

### Added

- Paste ordered graph names in batches, validate them before applying, and undo a batch as one edit.
- Navigate frames with the arrow keys and update names even when the layout is too small to render.
- Save tick, title and legend sizes with the plan and preview the optional Origin command.
- Check the standalone build against its inputs and run the offline test suite from a single command.

### Fixed

- Reject duplicate names regardless of case and detect unrepresentable frame coordinates.
- Keep equal decimal gutter budgets from creating false spacing warnings.
- Check the number and types of plots, source structure and new graph count before attempting font changes. Report skipped text objects explicitly.

### Compatibility

Plans saved by the 0.2 prototype load with default tick, title and legend sizes of 8, 9 and 8 pt. The native grid JSON format remains at version 1.
The browser supports up to 8 rows by 8 columns. Native generation supports 2 to 24 graphs on a uniform grid with integer millimetre margins, page dimensions and gaps.

### Verification and limitations

The layout tests, seeded property checks, Python generator tests and offline Chromium workflows passed. Origin C compilation and rendering require a Windows Origin installation and remain unverified. Use a project copy. The font experiment targets Origin 2024b or later. The release contains no installable OPX.
