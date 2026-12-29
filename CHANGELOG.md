# Changelog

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
