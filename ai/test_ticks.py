"""Use local Tesseract on four analytic Matplotlib plots with known glyph pixels."""
from pathlib import Path
from tempfile import TemporaryDirectory
import json
import os
import subprocess
import sys

from measure_ticks import measure

if __name__=='__main__':
    with TemporaryDirectory() as folder:
        root=Path(folder)
        project=root/'input.json'
        script=Path(__file__).resolve().parent.parent/'integrations'/'example_matplotlib.py'
        subprocess.run([sys.executable,'-B',str(script),str(project)],check=True,
                       env=dict(os.environ,MPLCONFIGDIR=str(root/'cache')))
        doc=json.loads(project.read_bytes())
        slots=doc['plan']['slots']
        actual=[s['axis'].pop('textPx') for s in slots]
        project.write_text(json.dumps(doc),encoding='utf-8')
        original=project.read_bytes()
        target=root/'suggestion.json'
        result=measure(project,output=target)
        assert len(result)==4
        error=max(abs(result[k]-px) for k,px in zip('ABCD',actual))
        assert error<=2
        assert project.read_bytes()==original
        updated=json.loads(target.read_bytes())
        assert updated['plan']['axisMode']=='off'
        for before,after in zip(slots,updated['plan']['slots']):
            assert before['photo']==after['photo']
        try:
            measure(project,output=target)
            raise AssertionError('existing target accepted')
        except ValueError:
            pass
        slots[0]['axis']['textPx']=17
        slots[1]['fit']='cover'
        doc['plan']['pattern']='AB'
        project.write_text(json.dumps(doc),encoding='utf-8')
        missing=root/'empty.json'
        assert not measure(project,output=missing)
        assert not missing.exists()
        print('OCR passed 4 analytic images, max height error',error,'px. Skipped marked, cropped and spare panels.')
