"""按预设规则或显式指定的模型复核工作台建议。默认不联网，只创建新的结果文件。"""
from __future__ import annotations

import argparse
import http.client
import json
import math
import os
from pathlib import Path
import re
import sys


MAX_INPUT = 32 * 1024
MAX_RESPONSE = 64 * 1024
TIMEOUT = 30
CHAT_PATH = '/v1/chat/completions'


class ReviewError(ValueError):
    """Only messages defined by this module may appear in diagnostics."""


def require(condition, message='复核文件字段、类型或数值无效。请从工作台重新导出。'):
    if not condition:
        raise ReviewError(message)


def unique(pairs):
    record = dict(pairs)
    require(len(record) == len(pairs), 'JSON 中有重复字段。')
    return record


def reject_number(_):
    raise ReviewError('JSON 中有无效数值。')


def decode(data, message):
    try:
        if isinstance(data, bytes):
            data = data.decode('utf-8-sig')
        return json.loads(data, object_pairs_hook=unique, parse_constant=reject_number)
    except (ValueError, RecursionError):
        raise ReviewError(message) from None


def fields(obj, keys):
    require(type(obj) is dict and set(obj) == set(keys))


def local_target(endpoint):
    # Only literal loopback addresses. Translate localhost before connecting,
    # so even nonstandard host resolution cannot forward request data.
    match = re.fullmatch(
        r'(https?)://(127\.0\.0\.1|localhost|\[::1\]):([1-9][0-9]{0,4})'
        r'(?:/v1(?:/chat/completions)?)?/?', endpoint or '')
    require(match and int(match[3]) <= 65535,
            '请显式提供本机回环地址和端口，例如 --endpoint http://127.0.0.1:1234/v1。')
    client = http.client.HTTPSConnection if match[1] == 'https' else http.client.HTTPConnection
    return client('::1' if match[2] == '[::1]' else '127.0.0.1', int(match[3]), timeout=TIMEOUT)


def post(provider, endpoint, payload):
    # Direct HTTP connections do not consult proxy environment variables
    # or follow redirects. Never attach a cloud credential to a local call.
    headers = {'Content-Type': 'application/json', 'Accept': 'application/json'}
    if provider == 'openai':
        require(endpoint is None, 'OpenAI 使用固定官方地址，请勿提供 --endpoint。')
        secret = os.getenv('OFC_AI_API_KEY', '')
        require(re.fullmatch(r'[!-~]{1,1024}', secret), '请检查 OFC_AI_API_KEY 环境变量。')
        headers['Authorization'] = 'Bearer ' + secret
        client = http.client.HTTPSConnection('api.openai.com', timeout=TIMEOUT)
    else:
        require(provider == 'local', '模型提供方无效。')
        client = local_target(endpoint)
    try:
        body = json.dumps(payload, ensure_ascii=True, allow_nan=False, separators=(',', ':')).encode()
        client.request('POST', CHAT_PATH, body=body, headers=headers)
        response = client.getresponse()
        require(response.status == 200, '模型服务未成功响应，已停止。请检查地址、模型和访问权限。')
        size = response.getheader('Content-Length')
        require(size is None or (re.fullmatch('[0-9]{1,8}', size) and int(size) <= MAX_RESPONSE),
                '模型响应长度超限或无效。')
        data = response.read(MAX_RESPONSE + 1)
        require(len(data) <= MAX_RESPONSE and (size is None or int(size) == len(data)),
                '模型响应过大或不完整。')
        return decode(data, '模型服务没有返回有效的 JSON。')
    finally:
        client.close()


ISSUES = frozenset(('MISSING', 'LAYOUT', 'LOW_DPI', 'CROP', 'AXIS_MISSING',
                    'AXIS_WIDTH', 'AXIS_HEIGHT', 'TEXT_MISSING', 'TEXT_HEIGHT'))
PANEL_FIELDS = ('id', 'dpi', 'visible', 'axisWidth', 'axisHeight', 'textHeight')
CANDIDATE_FIELDS = ('id', 'coverage', 'minDpi', 'lowDpi')
MAX_SAFE_INTEGER = 2**53 - 1


def number(value, limit):
    require(type(value) in (int, float) and 0 <= value <= limit and
            math.isfinite(value) and value == round(value, 3))


def validate(request):
    fields(request, ('format', 'requestId', 'dpi', 'panels', 'candidates', 'issues'))
    require(request['format'] == 'OFC-review-1')
    require(type(request['requestId']) is str and re.fullmatch('[0-9a-f]{32}', request['requestId']))
    require(type(request['dpi']) is int and request['dpi'] in (96, 150, 300, 600, 1200))
    panels = request['panels']
    require(type(panels) is list and 1 <= len(panels) <= 26)
    ids = set()
    for panel in panels:
        fields(panel, PANEL_FIELDS)
        name = panel['id']
        require(type(name) is str and re.fullmatch('[A-Z]', name) and name not in ids)
        ids.add(name)
        number(panel['visible'], 100)
        if panel['dpi'] is None:
            require(panel['visible'] == 0 and panel['axisWidth'] is None)
        else:
            number(panel['dpi'], MAX_SAFE_INTEGER)
        if panel['axisWidth'] is None:
            require(panel['axisHeight'] is None and panel['textHeight'] is None)
        else:
            number(panel['axisWidth'], 1000)
            number(panel['axisHeight'], 1000)
            if panel['textHeight'] is not None:
                number(panel['textHeight'], 1000)
    candidates = request['candidates']
    require(type(candidates) is list and len(candidates) <= 3)
    for i, candidate in enumerate(candidates, 1):
        fields(candidate, CANDIDATE_FIELDS)
        require(candidate['id'] == 'L' + str(i))
        number(candidate['coverage'], 100)
        number(candidate['minDpi'], MAX_SAFE_INTEGER)
        require(type(candidate['lowDpi']) is int and 0 <= candidate['lowDpi'] <= len(ids))
    issues = request['issues']
    require(type(issues) is list and len(issues) <= len(ISSUES))
    codes = set()
    for issue in issues:
        fields(issue, ('code', 'panels'))
        code, refs = issue['code'], issue['panels']
        require(type(code) is str and code in ISSUES and code not in codes)
        codes.add(code)
        require(type(refs) is list and len(refs) <= len(ids) and
                all(type(p) is str and p in ids for p in refs) and len(set(refs)) == len(refs))


def metrics(request):
    # Build a fresh allowlist even after validation. The correlation token,
    # local filename and provider credentials never enter the model prompt.
    return dict(dpi=request['dpi'],
                panels=[{k: p[k] for k in PANEL_FIELDS} for p in request['panels']],
                candidates=[{k: c[k] for k in CANDIDATE_FIELDS} for c in request['candidates']],
                issues=[dict(code=i['code'], panels=i['panels']) for i in request['issues']])


INSTRUCTION = (
    'Review print geometry. Return only a JSON object with choice and priorities. '
    'choice must be an existing candidate id or null. Prefer fewer lowDpi panels, '
    'adequate minimum DPI and high coverage. coverage and visible are percentages. '
    'Axis sizes and text height are in mm. Width, height or glyph spreads over 0.10 mm '
    'can matter. priorities must be an array of every supplied issue code exactly once '
    'in order of urgency. Prioritize missing panels, invalid layout and clipping. '
    'Do not include explanations or any additional fields.'
)


def completion(provider, endpoint, model, request):
    require(type(model) is str and re.fullmatch('[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}', model),
            '请用 --model 或 OFC_AI_MODEL 指定模型 ID，支持英文字母、数字、点、下划线、冒号和短横线。')
    payload = dict(model=model, stream=False, response_format={'type': 'json_object'},
                   messages=[dict(role='system', content=INSTRUCTION),
                             dict(role='user', content=json.dumps(metrics(request), separators=(',', ':')))])
    if provider == 'openai':
        payload.update(store=False, max_completion_tokens=1024)
    else:
        payload.update(max_tokens=256)
    reply = post(provider, endpoint, payload)
    # Chat Completions transport metadata is never copied into the advice.
    require(type(reply) is dict and set(reply) <= {
        'id', 'object', 'created', 'model', 'choices', 'usage', 'service_tier', 'system_fingerprint'
    }, '模型服务响应格式不支持。')
    choices = reply.get('choices')
    require(type(choices) is list and len(choices) == 1, '模型必须返回一个完整结果。')
    item = choices[0]
    require(type(item) is dict and set(item) <= {'index', 'message', 'finish_reason', 'logprobs'} and
            item.get('finish_reason') == 'stop', '模型输出被拒绝或不完整。')
    message = item.get('message')
    require(type(message) is dict and set(message) <= {'role', 'content', 'refusal', 'annotations'} and
            message.get('role') == 'assistant' and message.get('refusal') is None and
            message.get('annotations', []) == [] and type(message.get('content')) is str,
            '模型未返回可用的纯 JSON 建议。')
    return decode(message['content'], '模型输出须为单个 JSON 对象。')


def review(request, provider='rules', model=None, endpoint=None):
    validate(request)
    require(provider in ('rules', 'local', 'openai'), '未知的模型提供方。')
    candidates = [c['id'] for c in request['candidates']]
    codes = [issue['code'] for issue in request['issues']]
    if provider == 'rules':
        require(endpoint is None and model is None, '规则模式无需模型或服务地址。')
        # The workbench already ranked these by layout priority.
        answer = dict(choice=candidates[0] if candidates else None, priorities=codes)
    else:
        answer = completion(provider, endpoint, model or os.getenv('OFC_AI_MODEL'), request)
    require(type(answer) is dict and set(answer) == {'choice', 'priorities'}, '模型建议字段无效。')
    choice, order = answer['choice'], answer['priorities']
    require(choice is None or choice in candidates, '模型选择的版式不在候选列表中。')
    require(type(order) is list and len(order) == len(codes) and
            all(type(code) is str and code in codes for code in order) and set(order) == set(codes),
            '模型必须对现有问题各排序一次。')
    return dict(format='OFC-advice-1', requestId=request['requestId'], provider=provider,
                choice=choice, priorities=order)


class Parser(argparse.ArgumentParser):
    # argparse normally echoes unknown arguments, which may contain secrets.
    def error(self, message):
        raise ReviewError('命令行参数无效。请使用 --help 查看选项，密钥只能通过环境变量提供。')


def main(argv=None):
    parser = Parser(description=__doc__, allow_abbrev=False)
    parser.add_argument('input', type=Path, help='工作台导出的 OFC-review-1 复核 JSON')
    parser.add_argument('-o', '--output', type=Path, help='新建的结果 JSON，默认在输入目录生成 review-result.json')
    parser.add_argument('--provider', choices=['rules', 'openai', 'local'], default='rules',
                        help='默认离线规则。openai 将摘要发送至 OpenAI，local 使用本机回环地址')
    parser.add_argument('--model', help='模型 ID，默认读取 OFC_AI_MODEL')
    parser.add_argument('--endpoint', help='仅供 local 使用，例如 http://127.0.0.1:1234/v1')
    try:
        args = parser.parse_args(argv)
        source = args.input
        target = args.output or source.with_name('review-result.json')
        require(source.is_file() and not source.is_symlink() and source.suffix.lower() == '.json',
                '请指定本地复核 JSON 文件。')
        require(target.suffix.lower() == '.json' and ':' not in target.name and target.parent.is_dir()
                and not target.exists() and not target.is_symlink(), '请指定已有目录下尚未使用的 JSON 文件名。')
        with source.open('rb') as stream:
            raw = stream.read(MAX_INPUT + 1)
        require(len(raw) <= MAX_INPUT, '复核摘要超过 32 KiB，请核对文件。')
        request = decode(raw, '输入文件不是有效的 UTF-8 JSON。')
        answer = review(request, args.provider, args.model, args.endpoint)
        # No writes before the response passes validation. Exclusive creation
        # still protects the destination if it appeared during the request.
        stream = target.open('x', encoding='utf-8')
        try:
            with stream:
                json.dump(answer, stream, indent=2)
                stream.write('\n')
        except BaseException:
            target.unlink(missing_ok=True)
            raise
        print('已生成复核建议。请返回原工作台查看，版式不会自动修改。')
        return 0
    except ReviewError as exc:
        print(str(exc), file=sys.stderr)
    except (OSError, http.client.HTTPException, ValueError):
        # Connection exceptions can contain request details or server text.
        print('读写文件或连接模型服务失败，请检查路径、权限、连通性和超时。', file=sys.stderr)
    except KeyboardInterrupt:
        return 130
    return 1


if __name__ == '__main__':
    sys.exit(main())
