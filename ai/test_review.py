"""Standard-library tests. No HTTP request leaves this process."""
from contextlib import ExitStack, redirect_stderr, redirect_stdout
from io import StringIO
import json
import os
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

import ofc_review as app


SECRET = 'mock-value-only'
TOKEN = 'abcabc12' * 4
LOCAL = ['--provider', 'local', '--endpoint', 'http://localhost:1234/v1']
CLOUD = ['--provider', 'openai']


def fixture():
    return dict(format='OFC-review-1', requestId=TOKEN, dpi=300,
                panels=[
                    dict(id='A', dpi=200.025, visible=98, axisWidth=22.025, axisHeight=18, textHeight=1),
                    dict(id='D', dpi=340, visible=100, axisWidth=None, axisHeight=None, textHeight=None)
                ],
                candidates=[dict(id='L1', coverage=80, minDpi=240, lowDpi=1),
                            dict(id='L2', coverage=71, minDpi=310, lowDpi=0)],
                issues=[dict(code='LOW_DPI', panels=['A']), dict(code='CROP', panels=['A']),
                        dict(code='AXIS_MISSING', panels=['D'])])


def valid_reply():
    content = dict(choice='L2', priorities=['CROP', 'LOW_DPI', 'AXIS_MISSING'])
    message = dict(role='assistant', content=json.dumps(content), refusal=None, annotations=[])
    return dict(id='untrusted', choices=[dict(index=0, finish_reason='stop', message=message)])


class ReviewTests(unittest.TestCase):
    def setUp(self):
        stack = ExitStack()
        self.addCleanup(stack.close)
        folder = Path(stack.enter_context(TemporaryDirectory()))
        self.source = folder / 'private-title.json'
        self.output = folder / 'review-result.json'
        self.write(fixture())
        stack.enter_context(patch.dict(os.environ, OFC_AI_MODEL='test-model:1',
                                        OFC_AI_API_KEY=SECRET, HTTPS_PROXY='http://invalid.invalid'))
        stack.enter_context(patch('socket.create_connection', side_effect=AssertionError('network blocked')))
        self.http = stack.enter_context(patch('http.client.HTTPConnection'))
        self.https = stack.enter_context(patch('http.client.HTTPSConnection'))
        for client in [self.http.return_value, self.https.return_value]:
            response = client.getresponse.return_value
            response.status = 200
            response.getheader.return_value = None
            response.read.return_value = json.dumps(valid_reply()).encode()

    def write(self, data):
        self.source.write_text(json.dumps(data), encoding='utf-8')

    def run_cli(self, *options, success=False):
        log = StringIO()
        with redirect_stderr(log), redirect_stdout(log):
            status = app.main([str(self.source), *options])
        self.assertEqual(status, 0 if success else 1, log.getvalue())
        for private in (SECRET, TOKEN, 'private-title', 'untrusted'):
            self.assertNotIn(private, log.getvalue())

    def result(self, path=None):
        data = json.loads((path or self.output).read_bytes())
        self.assertEqual(set(data), {'format', 'provider', 'requestId', 'choice', 'priorities'})
        self.assertEqual(data['format'], 'OFC-advice-1')
        self.assertEqual(data['requestId'], TOKEN)
        return data

    def test_defaults_stay_offline_even_with_model_variables(self):
        self.run_cli(success=True)
        data = self.result()
        self.assertEqual(data['provider'], 'rules')
        self.assertEqual(data['choice'], 'L1')
        self.assertEqual(data['priorities'], ['LOW_DPI', 'CROP', 'AXIS_MISSING'])
        self.http.assert_not_called()
        self.https.assert_not_called()

    def test_missing_panels_and_no_candidates(self):
        req = fixture()
        req['panels'] = [dict(id='Z', dpi=None, visible=0, axisWidth=None, axisHeight=None, textHeight=None)]
        req['candidates'] = []
        req['issues'] = [dict(code='MISSING', panels=['Z']), dict(code='LAYOUT', panels=[])]
        self.assertIsNone(app.review(req)['choice'])
        req['issues'] = []
        self.assertEqual(app.review(req)['priorities'], [])

    def test_cloud_origin_and_minimal_prompt(self):
        self.run_cli(*CLOUD, '--model', 'my-model', success=True)
        self.https.assert_called_once_with('api.openai.com', timeout=app.TIMEOUT)
        client = self.https.return_value
        call = client.request.call_args
        self.assertEqual(call.args, ('POST', '/v1/chat/completions'))
        self.assertEqual(call.kwargs['headers']['Authorization'], 'Bearer '+SECRET)
        body = call.kwargs['body'].decode()
        for private in (SECRET, TOKEN, 'private-title', 'requestId'):
            self.assertNotIn(private, body)
        data = json.loads(body)
        self.assertEqual(data['model'], 'my-model')
        self.assertIs(data['store'], False)
        self.assertIs(data['stream'], False)
        expected = fixture()
        del expected['requestId'], expected['format']
        self.assertEqual(json.loads(data['messages'][1]['content']), expected)
        self.assertEqual(self.result()['choice'], 'L2')
        self.assertEqual(self.result()['provider'], 'openai')
        self.assertEqual(self.result()['priorities'][0], 'CROP')
        client.close.assert_called_once()

    def test_local_only_loopback_and_never_uses_cloud_key(self):
        path = self.source.with_name('custom.json')
        self.run_cli(*LOCAL, '-o', str(path), success=True)
        self.http.assert_called_once_with('127.0.0.1', 1234, timeout=app.TIMEOUT)
        call = self.http.return_value.request.call_args
        self.assertNotIn('Authorization', call.kwargs['headers'])
        self.assertNotIn(SECRET, str(call))
        self.assertEqual(json.loads(call.kwargs['body'])['model'], 'test-model:1')
        self.https.assert_not_called()
        self.assertEqual(self.result(path)['provider'], 'local')
        app.local_target('http://[::1]:8000/v1/chat/completions')
        self.http.assert_called_with('::1', 8000, timeout=app.TIMEOUT)

    def test_invalid_configuration_never_connects(self):
        self.run_cli('--provider', 'local')
        self.run_cli(*CLOUD, '--endpoint', 'http://127.0.0.1:1')
        self.run_cli(*CLOUD, '--api-key', SECRET)
        self.run_cli(*CLOUD, '--model', '../private-title')
        with patch.dict(os.environ, OFC_AI_API_KEY=''):
            self.run_cli(*CLOUD)
        with patch.dict(os.environ, OFC_AI_MODEL=''):
            self.run_cli(*LOCAL)
        for url in ['http://0.0.0.0:1234', 'https://example.org:443', 'http://localhost:99999',
                    'http://127.0.0.1:1234@host', 'http://localhost:1234/?token='+SECRET,
                    'http://localhost.example:8080/v1', 'file:///test', 'http://127.0.0.1:8080/api']:
            self.run_cli('--provider', 'local', '--endpoint', url)
        self.http.assert_not_called()
        self.https.assert_not_called()
        self.assertFalse(self.output.exists())

    def test_strict_input_and_duplicate_keys_before_network(self):
        for section, key, value in [
                (None, 'file', 'private-title'), (None, 'requestId', 'not-a-token'), (None, 'dpi', 301),
                ('panels', 'dpi', True), ('panels', 'dpi', float('nan')), ('panels', 'visible', 100.1),
                ('panels', 'axisWidth', 1001), ('panels', 'textHeight', .0001),
                ('panels', 'caption', 'untrusted'), ('panels', 'id', 'D'), ('panels', 'axisHeight', None),
                ('candidates', 'id', 'L3'), ('candidates', 'lowDpi', 3), ('candidates', 'coverage', -1),
                ('issues', 'code', 'CROP'), ('issues', 'code', 'URL'), ('issues', 'panels', ['A', 'A']),
                ('issues', 'panels', ['Z'])]:
            with self.subTest(section=section, key=key, value=value):
                data = fixture()
                part = data if section is None else data[section][0]
                part[key] = value
                self.write(data)
                self.run_cli(*CLOUD)
        self.source.write_bytes(b'{"dpi":300,'+json.dumps(fixture()).encode()[1:])
        self.run_cli(*CLOUD)
        self.source.write_bytes(b' '*(app.MAX_INPUT+1))
        self.run_cli(*CLOUD)
        self.http.assert_not_called()
        self.https.assert_not_called()
        self.assertFalse(self.output.exists())

    def test_no_free_text_omissions_or_unknown_actions(self):
        ok = json.loads(valid_reply()['choices'][0]['message']['content'])
        for content in [dict(ok, choice='L3'), dict(ok, command='untrusted'),
                        dict(ok, priorities=['CROP']), dict(ok, priorities=['CROP', 'CROP', 'LOW_DPI']),
                        dict(ok, priorities=['CROP', 'LOW_DPI', 'LAYOUT']), [], None,
                        'not-json', '{"choice":"L2",'+json.dumps(ok)[1:]]:
            reply = valid_reply()
            reply['choices'][0]['message']['content'] = content if isinstance(content, str) else json.dumps(content)
            self.https.return_value.getresponse.return_value.read.return_value = json.dumps(reply).encode()
            self.run_cli(*CLOUD)
            self.assertFalse(self.output.exists())
        for extra in [dict(tool_calls=[]), dict(refusal='untrusted'), dict(role='user')]:
            reply = valid_reply()
            reply['choices'][0]['message'].update(extra)
            self.https.return_value.getresponse.return_value.read.return_value = json.dumps(reply).encode()
            self.run_cli(*CLOUD)
            self.assertFalse(self.output.exists())

    def test_no_redirect_no_oversized_response_or_error_echo(self):
        client = self.http.return_value
        response = client.getresponse.return_value
        response.status = 307
        self.run_cli(*LOCAL)
        client.request.assert_called_once()
        response.read.assert_not_called()
        response.status = 200
        response.getheader.return_value = str(app.MAX_RESPONSE+1)
        self.run_cli(*LOCAL)
        response.read.assert_not_called()
        response.getheader.return_value = None
        response.read.return_value = b' '*(app.MAX_RESPONSE+1)
        self.run_cli(*LOCAL)
        response.read.assert_called_once_with(app.MAX_RESPONSE+1)
        client.request.side_effect = TimeoutError(SECRET)
        self.run_cli(*LOCAL)
        self.assertFalse(self.output.exists())

    def test_existing_file_protected_before_and_during_request(self):
        self.output.write_bytes(b'prior')
        self.run_cli(*CLOUD)
        self.https.assert_not_called()
        self.assertEqual(self.output.read_bytes(), b'prior')
        self.output.unlink()

        def race(*args, **kwargs):
            self.output.write_bytes(b'other output')

        self.http.return_value.request.side_effect = race
        self.run_cli(*LOCAL)
        self.assertEqual(self.output.read_bytes(), b'other output')


if __name__ == '__main__':
    unittest.main()
