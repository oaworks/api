import base64
import json
import pathlib
import sys
import unittest

sys.path.insert(0, str(pathlib.Path(__file__).parent.parent / 'roles' / 'api' / 'filter_plugins'))

from settings_drift import settings_drift  # noqa: E402

ROOT = '/home/oaw/api'
GOOGLE = 'worker/secrets/google.json'


def slurped(files):
    return [
        {'source': ROOT + '/' + path, 'content': base64.b64encode(content if isinstance(content, bytes) else json.dumps(content).encode()).decode()}
        for path, content in files.items()
    ]


def drift(expected, files):
    return settings_drift(expected, slurped(files), ROOT)


class SettingsDriftTest(unittest.TestCase):
    def test_reports_nothing_when_the_files_match(self):
        settings = {GOOGLE: {'apikey': 'key'}, 'server/secrets/server.json': {'index': {'url': 'http://localhost:9200'}, 'port': 3000, 'root': ['a']}}
        self.assertEqual(drift(settings, settings), [])

    def test_reports_a_value_that_would_be_emptied(self):
        self.assertEqual(drift({GOOGLE: {'apikey': ''}}, {GOOGLE: {'apikey': 'set-by-hand'}}), [
            GOOGLE + ': apikey has a value on the host, and would be emptied',
        ])

    def test_reports_a_value_that_would_be_replaced_or_set(self):
        self.assertEqual(drift({GOOGLE: {'a': 'new', 'b': 'new'}}, {GOOGLE: {'a': 'old', 'b': ''}}), [
            GOOGLE + ': a differs on the host, and would be replaced',
            GOOGLE + ': b is empty on the host, and would be set',
        ])

    def test_reports_keys_on_only_one_side(self):
        self.assertEqual(drift({GOOGLE: {'wanted': 'x'}}, {GOOGLE: {'_comment': 'y'}}), [
            GOOGLE + ': _comment is only on the host, and would be removed',
            GOOGLE + ": wanted isn't on the host, and would be added",
        ])

    def test_names_nested_keys(self):
        self.assertEqual(drift({GOOGLE: {'index': {'url': 'a'}}}, {GOOGLE: {'index': {'url': 'b'}}}), [
            GOOGLE + ': index.url differs on the host, and would be replaced',
        ])

    def test_reports_files_on_only_one_side(self):
        self.assertEqual(drift({GOOGLE: {'a': 1}}, {'worker/secrets/extra.json': {'b': 2}}), [
            'worker/secrets/extra.json: is only on the host, and would be removed',
            GOOGLE + ": isn't on the host, and would be added",
        ])

    def test_reports_files_that_arent_json_objects(self):
        self.assertEqual(drift({GOOGLE: {'a': 1}}, {GOOGLE: b'{not json'}), [GOOGLE + ": isn't valid JSON on the host, and would be replaced"])
        self.assertEqual(drift({GOOGLE: {'a': 1}}, {GOOGLE: [1]}), [GOOGLE + ": isn't an object on the host, and would be replaced"])

    def test_never_includes_a_value(self):
        lines = drift({GOOGLE: {'a': 'expected-secret', 'b': '', 'c': {'d': 'expected-nested'}}}, {GOOGLE: {'a': 'host-secret', 'b': 'host-value', 'c': {'d': 'host-nested'}}})
        self.assertEqual(len(lines), 3)
        for value in ['expected-secret', 'host-secret', 'host-value', 'expected-nested', 'host-nested']:
            self.assertNotIn(value, '\n'.join(lines))


if __name__ == '__main__':
    unittest.main()
