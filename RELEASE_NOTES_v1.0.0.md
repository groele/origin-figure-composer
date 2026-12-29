# FigureLink v1.0.0 · OriginPro × PowerPoint

[Download the complete source ZIP](https://github.com/groele/origin-figure-composer/archive/refs/tags/v1.0.0.zip) · [Two-slide comparison](https://raw.githubusercontent.com/groele/origin-figure-composer/v1.0.0/demo/alignment.pptx) · [双端协同与安装](https://github.com/groele/origin-figure-composer/blob/v1.0.0/LINK.md) · [中文功能地图](https://github.com/groele/origin-figure-composer/blob/v1.0.0/FEATURES.md)

## Overview

FigureLink is the new name of Origin Figure Composer. It helps researchers keep plot frames, margins and measured lettering consistent when moving figures from OriginPro to PowerPoint. The 1.0 milestone covers the offline toolkit. The optional Windows host integrations remain experimental and ship as source.

Extract the source ZIP and open **Workbench.html** in a current desktop version of Chrome or Edge. In the packaged toolkit, open **OriginFigureComposer/Workbench.html**. Try **体验四图对齐**, then **图片拼图与 PPT → 双端协同**. The browser workflow requires no macros, Office installation or network connection.

## Highlights

- Import images, extract embedded Office media or bring in calibrated Matplotlib plots. Compare frame width, height and reference glyphs at the final print size. Export a worksheet for source font corrections.
- Use the OriginPro toolbar to capture named graph pages. Reapply revised pages by exact name while preserving panel order, captions and candidate images. Check new calibration before switching alignment back on.
- Choose a layout by image balance, coverage or effective DPI. Reuse templates and review per-panel measurements before delivery.
- Export PNG, self-contained SVG, single-page raster PDF and single- or multi-slide PPTX. Pictures, labels and captions are separate PowerPoint objects. A book stores snapshots of visible content.
- Try the optional PowerPoint VBA module for selecting the local workbench, exporting selected shapes to a new folder and appending slides. A PowerShell script can add a Ribbon to an unsigned, locally created PPAM.
- Automate repeated jobs with the batch CLI, apply quality thresholds and verify existing outputs before reuse. Integrate the geometry engine through FigureKit API 1.
- Use local checks and optional Tesseract digit measurement. The separate review CLI defaults to offline rules. An explicitly configured model may choose from supplied layouts and prioritize existing issues using measurements and codes. The user decides whether to apply a suggestion.

## Breaking changes

No confirmed breaking change to previously supported plan, grid or uncalibrated collage inputs. The major version marks the first 1.0 toolkit milestone. The repository URL, OriginFigureComposer installation directory and OFC identifiers remain unchanged.

The main downgrade constraint is file format. Saving a project with any calibrated image writes OFC-collage-2. Earlier releases read OFC-collage-1 only. OFC-book-1, OFC-recipe-1, OFC-proof-1 and the OFC-review-1 / OFC-advice-1 exchange are for newer tools. Keep original projects before using these formats.

## Migration guide

1. Back up the original OriginPro project, presentations, earlier plans and image collages. Store complete collage files privately. They include original images and unused candidates.
2. Extract the new version into a separate directory. Open an existing plan or v1 collage. No conversion or account setup is required. Recheck dimensions and save a new copy after calibration.
3. For optional desktop use, follow the linked setup guide on test copies. Retain the same graph short names when recapturing. Choose **按图名换图** to preserve a layout. Check panel identity even when names match. Keep old slide snapshots until replacements have been reviewed.
4. Open the comparison presentation. Each page has four pictures and eight text boxes. Confirm page dimensions, label positions and fonts in your presentation software.

## Compatibility

The desktop bridges target Windows OriginPro with embedded Python and desktop PowerPoint with VBA. No compiled OPX, signed PPAM or change to macro policy is included. When macros are unavailable, use ordinary images and PPTX files. The optional batch runner requires Python and Chromium. Separate instructions cover the [batch tools](https://github.com/groele/origin-figure-composer/blob/v1.0.0/batch/README.md) and [review providers](https://github.com/groele/origin-figure-composer/blob/v1.0.0/ai/README.md).

## Verification performed

- The offline suite passed with `python -B src/verify.py --all` on Linux using Chromium, LibreOffice, Inkscape and Tesseract. It covered 2,091 recommended layouts, 30,852 calibrated placements, browser and CLI recapture equivalence, slide readback, PDF checks and batch recovery.
- The same 12 analytic plots were located with and without a background worker. The maximum observed boundary error was two source pixels. OCR measured a reference digit on four controlled charts within one source pixel.
- PowerShell 7.4.19 passed four Ribbon source and synthetic package checks, including protection against overwrites and modifying signed packages. Host calls were simulated or statically reviewed.
- The extracted toolkit passed checksum verification. The comparison slides were parsed with python-pptx. A sample batch met the DPI and alignment thresholds and reused validated outputs on a second run.
- [Detailed tests and measurements](https://github.com/groele/origin-figure-composer/blob/v1.0.0/TESTS.md) include performance data tied to the workbench hash.

## Rollback and recovery

Keep the previous toolkit and v1 files available. Restore those files to resume work with v0.4.0. Unload the optional PowerPoint add-in and remove custom Origin buttons before returning to an older setup. Preserve original projects and newly calibrated files separately. The previous version cannot recover calibration or books from the new formats.

## Known limitations

No real Windows OriginPro, PowerPoint or WPS session was available. Direct file navigation was blocked on the test computer, so browser tests loaded the actual offline HTML into memory. Native add-in compilation, Office theme behavior, fonts, device printing and host-specific permissions still require local validation. The optional model interfaces used simulated connections only. Transfers are file-based. Existing slide snapshots do not refresh automatically, and plot text embedded in images remains raster content.

Workbench.html SHA-256

`6241bfefedc9fbc916fe3ad99d17bba508c7b67be13c02acbc37dc160172a3be`
