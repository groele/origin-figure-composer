"""Check FigureLink's XML and optionally run the builder on synthetic OOXML.

No real macro bytes or Office applications are used. Set OFC_PWSH to the
path of a PowerShell executable if pwsh is not on PATH.
"""
import os
from pathlib import Path
import re
import shutil
import subprocess
from tempfile import TemporaryDirectory
import unittest
from xml.etree import ElementTree as ET
from zipfile import ZipFile, ZIP_DEFLATED


HERE = Path(__file__).resolve().parent
SCRIPT = HERE / 'Build-FigureLink.ps1'
SHELL = os.getenv('OFC_PWSH') or shutil.which('pwsh')
UI = 'http://schemas.microsoft.com/office/2006/01/customui'
RELS = 'http://schemas.openxmlformats.org/package/2006/relationships'
TYPES = 'http://schemas.openxmlformats.org/package/2006/content-types'
OFFICE = 'http://schemas.microsoft.com/office/2006/relationships'
EXTENSION = OFFICE + '/ui/extensibility'
RIBBON = 'customUI/customUI.xml'
CALLBACKS = ['FLWorkbenchRibbon', 'FLImportRibbon', 'FLExportRibbon']
# Header marker only. Deliberately neither executable nor a valid VBA project.
STUB = bytes.fromhex('D0CF11E0A1B11AE1') + b'FigureLink test placeholder'


def fixture(path, *, kind='addin', extra_rel='', extra_part=None, macro=STUB):
    with ZipFile(path, 'w', compression=ZIP_DEFLATED) as z:
        z.writestr('[Content_Types].xml', f'''<Types xmlns="{TYPES}">
          <Default Extension="xml" ContentType="application/xml"/>
          <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
          <Override PartName="/ppt/presentation.xml" ContentType="application/vnd.ms-powerpoint.{kind}.macroEnabled.main+xml"/>
          <Override PartName="/ppt/vbaProject.bin" ContentType="application/vnd.ms-office.vbaProject"/>
        </Types>''')
        z.writestr('_rels/.rels', f'''<Relationships xmlns="{RELS}">
          <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="ppt/presentation.xml"/>
          {extra_rel}
        </Relationships>''')
        z.writestr('ppt/presentation.xml',
                   '<p:presentation xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"/>')
        z.writestr('ppt/_rels/presentation.xml.rels', f'''<Relationships xmlns="{RELS}">
          <Relationship Id="rId2" Type="{OFFICE}/vbaProject" Target="vbaProject.bin"/>
        </Relationships>''')
        z.writestr('ppt/vbaProject.bin', macro)
        if extra_part:
            z.writestr(extra_part, b'placeholder')


class SourceChecks(unittest.TestCase):
    def test_tab_and_callbacks(self):
        root = ET.parse(HERE / 'customUI.xml').getroot()
        self.assertEqual(root.tag, f'{{{UI}}}customUI')
        tab, = root.findall('u:ribbon/u:tabs/u:tab', {'u': UI})
        self.assertEqual(tab.get('label'), '图联 FigureLink')
        ids = [node.get('id') for node in root.iter() if 'id' in node.attrib]
        self.assertEqual(len(ids), len(set(ids)))
        buttons = tab.findall('u:group/u:button', {'u': UI})
        self.assertEqual([b.get('onAction') for b in buttons], CALLBACKS)
        source = (HERE / 'FigureLink.bas').read_text(encoding='ascii')
        self.assertIn('ppShapeFormatPNG, scaleW, scaleH, ppRelativeToSlide', source)
        self.assertNotIn('ppScaleXY', source)
        for button in buttons:
            self.assertTrue(button.get('label'))
            self.assertRegex(source, r'(?im)^Public Sub '+button.get('onAction')+
                             r'\(control As Office\.IRibbonControl\)\s*$')

    def test_builder_guards(self):
        script = SCRIPT.read_text(encoding='ascii')
        for token in (UI, EXTENSION, RIBBON, 'application/vnd.ms-powerpoint.addin.macroEnabled.main+xml',
                      '[IO.File]::OpenRead($from)', 'CreateNew', '[IO.File]::Move', 'signature', 'Prohibit'):
            self.assertIn(token, script)
        self.assertNotRegex(script, r'(?i)Set-ExecutionPolicy|Set-ItemProperty|VBProject|ComObject|'
                             r'Invoke-Expression|Start-Process|Invoke-WebRequest')


@unittest.skipUnless(SHELL, 'Set OFC_PWSH or install pwsh to run the offline package tests.')
class BuildChecks(unittest.TestCase):
    def setUp(self):
        directory = TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.folder = Path(directory.name)
        self.source = self.folder / '基础 add-in.ppam'
        self.dest = self.folder / '图联 FigureLink.ppam'
        self.env = dict(os.environ, POWERSHELL_TELEMETRY_OPTOUT='1', POWERSHELL_UPDATECHECK='Off')
        if os.name != 'nt':
            self.env.update(HOME=str(self.folder), XDG_CACHE_HOME=str(self.folder / '.cache'),
                            XDG_CONFIG_HOME=str(self.folder / '.config'),
                            XDG_DATA_HOME=str(self.folder / '.local' / 'share'))

    def build(self, *, valid=False, source=None, output=None):
        source, output = source or self.source, output or self.dest
        before = source.read_bytes()
        existing = output.read_bytes() if output.exists() else None
        proc = subprocess.run([SHELL, '-NoProfile', '-NonInteractive', '-File', str(SCRIPT),
                               '-Source', str(source), '-Output', str(output)],
                              cwd=self.folder, env=self.env, timeout=30, capture_output=True)
        self.assertEqual(before, source.read_bytes())
        if valid:
            self.assertEqual(proc.returncode, 0, proc.stderr.decode(errors='replace'))
        else:
            self.assertNotEqual(proc.returncode, 0)
            if existing is None:
                self.assertFalse(output.exists())
            else:
                self.assertEqual(output.read_bytes(), existing)

    def test_add_once_and_preserve_original(self):
        fixture(self.source)
        self.build(valid=True)
        with ZipFile(self.source) as old, ZipFile(self.dest) as new:
            self.assertIsNone(new.testzip())
            self.assertEqual(set(new.namelist()), set(old.namelist()) | {RIBBON})
            for name in old.namelist():
                if name not in ('_rels/.rels', '[Content_Types].xml'):
                    self.assertEqual(old.read(name), new.read(name))
            root = ET.fromstring(new.read('_rels/.rels'))
            links = root.findall(f'{{{RELS}}}Relationship')
            self.assertEqual([r.get('Target') for r in links if r.get('Type') == EXTENSION], [RIBBON])
            self.assertEqual(len({r.get('Id') for r in links}), 2)
            types = ET.fromstring(new.read('[Content_Types].xml'))
            self.assertEqual([e.get('ContentType') for e in types if e.get('PartName') == '/'+RIBBON],
                             ['application/xml'])
            ui = ET.fromstring(new.read(RIBBON))
            self.assertEqual([b.get('onAction') for b in ui.iter(f'{{{UI}}}button')], CALLBACKS)
        self.build()  # do not overwrite a valid destination
        self.build(source=self.dest, output=self.folder / 'again.ppam')

    def test_reject_other_formats_ribbons_and_signatures(self):
        for options in [dict(kind='presentation'), dict(macro=b'not a project'),
                        dict(extra_part='_xmlsignatures/sig1.xml'),
                        dict(extra_part='ppt/vbaProjectSignatureAgile.bin'),
                        dict(extra_part='customUI/customUI14.xml'),
                        dict(extra_rel=f'<Relationship Id="prior" Type="{EXTENSION}" Target="other.xml"/>')]:
            with self.subTest(options=options):
                fixture(self.source, **options)
                self.build()


if __name__ == '__main__':
    unittest.main()
