"""Offline Chromium regression. Set OFC_CHROMIUM to choose a browser executable."""
import json
import os
from pathlib import Path
import shutil
import sys

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "native"))
from compile_grid import compile_grid


def exercise(p):
    def check(text, element="stats"):
        p.locator("#" + element).filter(has_text=text).wait_for()

    def download(element):
        assert p.is_enabled("#" + element), p.inner_text("#help")
        with p.expect_download() as dl:
            p.click("#" + element)
        return dl.value.path().read_text(encoding="utf-8")

    def compare():
        data = json.loads(download("native"))
        assert compile_grid(data) == download("source")
        return data

    def enter(element, value):
        p.fill("#" + element, str(value))
        p.press("#" + element, "Tab")

    def load(contents):
        p.set_input_files("#file", {"name": "layout.json", "mimeType": "application/json",
                                    "buffer": contents.encode()})

    check("42 × 32")
    if os.environ.get("OFC_SCREENSHOT"):
        p.screenshot(path=os.environ["OFC_SCREENSHOT"])
    original = compare()
    old = json.loads(download("save"))
    del old["plan"]["fonts"]
    p.click("#sizes summary")
    check("ofc_merge_fonts 8 9 8;", "command")
    enter("titlePt", 10)
    check("ofc_merge_fonts 8 10 8;", "command")
    enter("tickPt", 0)
    assert p.input_value("#tickPt") == "8"
    with_sizes = download("save")
    load(json.dumps(old))
    check("ofc_merge_fonts 8 9 8;", "command")
    load(with_sizes)
    check("ofc_merge_fonts 8 10 8;", "command")
    p.click("#sizes summary")

    p.click('svg g[data-i="0"]')
    check("(a)", "selected")
    p.press('svg g[data-i="0"]', "ArrowRight")
    check("(b)", "selected")
    p.click('#tbl button[data-i="2"]')
    check("(c)", "selected")
    p.click("#long")
    check("39 × 32")
    assert p.is_disabled("#source")
    p.uncheck("#auto")
    check("27 mm", "msg")
    assert p.is_disabled("#csv")
    p.check("#auto")
    enter("locklockW", 42)
    check("189 mm", "msg")
    assert p.is_disabled("#native")
    p.click("#undo")
    check("39 × 32")
    p.click("#uniform")
    check("36 × 32")
    compare()

    p.click("#batch summary")
    for text in ["A A B C D E", "A a B C D E", "A B", "a B C D E 1F", 'A B C D E G"']:
        p.fill("#batchNames", text)
        assert p.is_disabled("#batchApply")
    p.fill("#batchNames", "A, B，C\nD\tE F")
    p.press("#batchNames", "Control+Enter")
    assert p.input_value("#outleft") == "22"
    assert compare()["graphs"] == list("ABCDEF")
    p.click("#undo")
    assert p.input_value("#name") == original["graphs"][2]
    p.click("#redo")
    assert p.input_value("#name") == "C"
    p.click("#batch summary")
    enter("name", "Sample3")
    p.click("#prev")
    assert "Sample3" in download("csv")
    saved = download("save")
    p.click("#four")
    check("72 × 54")
    compare()
    load(saved)
    check("36 × 32")
    compare()
    p.click("#undo")
    check("72 × 54")
    p.click("#redo")
    check("36 × 32")
    for bad in [saved.replace("Sample3", "<svg>"), saved.replace('"titlePt": 10', '"titlePt": 101')]:
        assert saved != bad
        load(bad)
        check("无效", "alert")
        assert json.loads(download("save")) == json.loads(saved)
    p.click("#two")
    compare()
    p.click("#six")
    enter("pagecols", 4)
    compare()
    enter("pagerows", 8)
    enter("pagecols", 8)
    enter("pagewidth", 450)
    enter("pageheight", 450)
    p.wait_for_function("document.querySelectorAll('svg polyline').length===64")
    assert p.is_disabled("#source")
    assert "(ab)" in p.inner_text("#tbl")
    p.click("#six")
    p.click("#sizes summary")
    p.click("#batch summary")
    for width in [320, 360, 390, 710, 780, 1080, 1081, 1366]:
        p.set_viewport_size({"width": width, "height": 800})
        assert p.evaluate("document.documentElement.scrollWidth<=innerWidth"), width


def test_design(p):
    p.click("#replace")
    assert "9 mm" in p.inner_text("#status")
    p.check("#reflow")
    assert "39 × 32" in p.inner_text("#stats")
    p.check("#second")
    assert "38 × 32" in p.inner_text("#stats") and "30 mm" in p.inner_text("#stats")
    p.check("#lock")
    assert "189 mm" in p.inner_text("#status")
    p.click("#reset")
    assert "足够" in p.inner_text("#status")


if __name__ == "__main__":
    with sync_playwright() as pw:
        executable = os.environ.get("OFC_CHROMIUM") or shutil.which("chromium")
        browser = pw.chromium.launch(executable_path=executable)
        for filename, test in [("Workbench.html", exercise), ("Origin-Figure-Design.html", test_design)]:
            page = browser.new_page(viewport={"width": 1440, "height": 1050})
            page.set_default_timeout(5000)
            errors = []
            page.on("pageerror", lambda err: errors.append(str(err)))
            page.context.set_offline(True)
            page.set_content((ROOT / filename).read_text(encoding="utf-8"))
            test(page)
            assert not errors, errors
            print("Passed", filename)
            page.close()
        browser.close()
