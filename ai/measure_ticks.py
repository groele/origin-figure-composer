"""Estimate an isolated numeric tick's ink height on calibrated local images."""
import argparse
import base64
import csv
from io import BytesIO, StringIO
import json
import math
from pathlib import Path
import re
import shutil
import subprocess
import sys

from PIL import Image, ImageOps

LIMIT = 48 * 1024**2


def tick(image, rect, digit, executable):
    """Only accept a separate digit in a line of consistent numeric labels."""
    x, y, w, h = rect
    bottom = y + h
    left, right = max(0, round(x-.05*w)), min(image.width, round(x+1.05*w))
    top = round(bottom+.025*h)
    end = min(image.height, round(bottom+.15*h))
    width, height = right-left, end-top
    if height < 10 or width < 80 or width*height > 4_000_000:
        return None
    patch = image.crop((left, top, right, end)).convert('RGBA')
    strip = Image.new('L', patch.size, 255)
    strip.paste(patch.convert('L'), mask=patch.getchannel('A'))
    if sum(strip.histogram()[128:]) < width*height/2:
        strip = ImageOps.invert(strip)
    data = BytesIO()
    strip.save(data, format='PNG')
    run = subprocess.run([executable, 'stdin', 'stdout', '-l', 'eng', '--psm', '6', 'tsv'],
                         input=data.getvalue(), stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                         timeout=12, check=True)
    words = csv.DictReader(StringIO(run.stdout.decode('utf-8')), delimiter='\t', quoting=csv.QUOTE_NONE)
    lines = {}
    for word in words:
        if word['level'] != '5' or not re.fullmatch(r'[+−-]?\d+(?:[.,]\d+)?', word['text']):
            continue
        if float(word['conf']) < 70:
            continue
        line = tuple(word[k] for k in ('block_num','par_num','line_num'))
        lines.setdefault(line, []).append(word)
    matches = []
    for line in lines.values():
        if len(line) < 3:
            continue
        for word in line:
            if word['text'] != digit:
                continue
            a,b,c,d = [int(word[k]) for k in ('left','top','width','height')]
            if a <= 0 or b <= 0 or a+c >= width or b+d >= height or d < 7 or not .1 < c/d < 1.2:
                continue
            if sum(abs(int(other['height'])-d) <= .25*d for other in line) < 3:
                continue
            matches.append((d, round(float(word['conf'])), left+a, top+b))
    return matches[0] if len(matches)==1 else None


def read_image(slot, remaining):
    src = slot['photo']['src']
    header, data = src.split(',', 1)
    if header not in ('data:image/png;base64','data:image/jpeg;base64','data:image/webp;base64'):
        raise ValueError('不支持的图片格式')
    with Image.open(BytesIO(base64.b64decode(data, validate=True)), formats=('PNG','JPEG','WEBP')) as original:
        if (getattr(original,'is_animated',False) or max(original.size)>16384 or
                original.width*original.height > min(remaining,32_000_000)):
            raise ValueError('图片超出限制或是动画')
        return ImageOps.exif_transpose(original)


def visible(plan):
    rows = re.split(r'/|\r?\n|\r', plan['pattern'].strip())
    if not (1<=len(rows)<=8 and 1<=len(rows[0])<=8 and
            all(len(r)==len(rows[0]) and re.fullmatch(r'[.A-Z]+',r) for r in rows)):
        raise ValueError('版式不受支持')
    ids = list(dict.fromkeys(''.join(rows).replace('.', '')))
    if not 1<=len(ids)<=len(plan['slots'])<=26:
        raise ValueError('版式与面板数不符')
    return zip(ids, plan['slots'])


def measure(path, digit='0', output=None):
    engine=shutil.which('tesseract')
    if not engine:
        raise ValueError('需要在本机安装 Tesseract 和英文识别模型 eng。')
    if path.stat().st_size>LIMIT or not re.fullmatch(r'[0-9]',digit):
        raise ValueError('请选择不超过 48 MiB 的拼图工程和一个数字。')
    if output and (output.suffix.lower()!='.json' or output.exists()):
        raise ValueError('请使用新的 .json 输出文件名。')
    packet=json.loads(path.read_bytes())
    if packet['format']!='OFC-collage-2':
        raise ValueError('请先标定轴框并保存为新版拼图工程。')
    plan=packet['plan']
    remaining=96_000_000
    found={}
    for key,slot in visible(plan):
        axis=slot.get('axis')
        if slot['fit']!='contain' or not axis or 'textPx' in axis:
            continue
        with read_image(slot,remaining) as image:
            remaining-=image.width*image.height
            rect=tuple(axis[k] for k in ('x','y','w','h'))
            x,y,w,h=rect
            if not (all(type(v) in (float,int) and math.isfinite(v) for v in rect)
                    and x>=0 and y>=0 and w>=2 and h>=2 and x+w<=image.width and y+h<=image.height):
                raise ValueError('标定范围无效。')
            result=tick(image,rect,digit,engine)
            if result:
                px,confidence,left,top=result
                axis['textPx']=px
                found[key]=px
                print(f'{key}   {digit} 位于 ({left}, {top})，候选字高 {px} px，识别置信度 {confidence}/100')
            else:
                print(f'{key}   未找到可靠的独立数字 {digit}，请手动标定。')
    if not found:
        print('没有新增测量值，未写入文件。')
    elif output:
        # Open exclusively. Never replace the source or a prior result.
        plan['axisMode']='off'
        data=json.dumps(packet, ensure_ascii=False, separators=(',',':'), allow_nan=False).encode('utf-8')
        if len(data)>LIMIT:
            raise ValueError('新工程超出大小限制。')
        stream=output.open('xb')
        try:
            with stream:
                stream.write(data)
        except BaseException:
            output.unlink(missing_ok=True)
            raise
        print('已保存含完整原图的本地副本，对齐已暂停。请逐图核对后再应用。')
    return found


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('project',type=Path)
    parser.add_argument('--digit',choices=list('0123456789'),default='0')
    parser.add_argument('-o','--output',type=Path,help='新工程路径。不指定时仅预览测量结果')
    args=parser.parse_args()
    try:
        measure(args.project,args.digit,args.output)
    except (ValueError,KeyError,TypeError,AttributeError,OSError,OverflowError,Image.DecompressionBombError,
            subprocess.SubprocessError,RecursionError):
        sys.exit('测量失败。请检查已标定的拼图工程、Tesseract 英文模型和未使用的输出路径。')
