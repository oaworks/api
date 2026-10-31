import json
import pathlib
import sys
import unittest

sys.path.insert(0, str(pathlib.Path(__file__).parent.parent / 'filter_plugins'))

from onepassword import onepassword_references, onepassword_resolve, onepassword_section  # noqa: E402


def item(title, *fields, id=None):
    return {'id': id or title, 'title': title, 'fields': list(fields)}


def output(*items):
    return '\n'.join(json.dumps(i, indent=2) for i in items)


VAULT = output(
    item('mail.apikey', {'id': 'credential', 'label': 'credential', 'value': 'm'}),
    item('doaj', {'id': 'password', 'purpose': 'PASSWORD', 'label': 'password', 'value': 'd'}, id='abc123'),
    item(
        'zenodo',
        {'id': 'one', 'label': 'token', 'section': {'id': 's1', 'label': 'Sandbox'}, 'value': 'sandbox'},
        {'id': 'two', 'label': 'token', 'section': {'id': 's2', 'label': 'Live'}, 'value': 'live'},
    ),
    item('google', {'id': 'key1', 'label': 'API key', 'value': 'g'}),
    item(
        'live',
        {'id': 'f1', 'label': 'kv', 'value': 'settings-kv'},
        {'id': 'f2', 'label': 'bg', 'section': {'id': 'add more'}, 'value': 'settings-bg'},
        {'id': 'f3', 'label': 'kv', 'section': {'id': 's3', 'label': 'server'}, 'value': 'server-kv'},
        {'id': 'f4', 'label': 'crossref', 'section': {'id': 's3', 'label': 'server'}, 'value': 'c'},
        {'id': 'f5', 'label': 'twice', 'value': 'one'},
        {'id': 'f6', 'label': 'twice', 'value': 'two'},
    ),
    item('empty', {'id': 'credential', 'label': 'credential', 'value': ''}),
    item('twice', {'label': 'credential', 'value': 'one'}),
    item('twice', {'label': 'credential', 'value': 'two'}),
)


class OnepasswordReferencesTest(unittest.TestCase):
    def test_lists_each_reference_once(self):
        data = {
            'a': 'op://Vault/item/field',
            'b': ['op://Vault/item/section/field', 'op://Vault/item/field'],
            'c': {'d': 'op://Other vault/an item/credential', 'e': True},
            'f': 'https://example.org',
            'g': 'not op://a/b/c',
            'h': 'op://a/b',
        }
        self.assertEqual(onepassword_references(data), [
            'op://Other vault/an item/credential',
            'op://Vault/item/field',
            'op://Vault/item/section/field',
        ])


class OnepasswordResolveTest(unittest.TestCase):
    def resolve(self, data):
        return onepassword_resolve(data, {'Backend Secrets': VAULT, 'Other': output(item('mail.apikey', {'label': 'credential', 'value': 'other'}))})

    def test_replaces_references_with_their_values(self):
        data = {
            'mail': {'apikey': 'op://Backend Secrets/mail.apikey/credential', 'domain': 'mail.example.org'},
            'root': ['op://Other/mail.apikey/credential'],
            'bg': True,
        }
        self.assertEqual(self.resolve(data), {
            'mail': {'apikey': 'm', 'domain': 'mail.example.org'},
            'root': ['other'],
            'bg': True,
        })

    def test_finds_items_by_title_or_id_and_fields_by_label_or_id_ignoring_case(self):
        self.assertEqual(self.resolve('op://Backend Secrets/DOAJ/Password'), 'd')
        self.assertEqual(self.resolve('op://Backend Secrets/abc123/password'), 'd')
        self.assertEqual(self.resolve('op://Backend Secrets/google/key1'), 'g')

    def test_finds_fields_in_a_section(self):
        self.assertEqual(self.resolve('op://Backend Secrets/zenodo/Live/token'), 'live')
        self.assertEqual(self.resolve('op://Backend Secrets/zenodo/s1/token'), 'sandbox')
        self.assertEqual(self.resolve('op://Backend Secrets/zenodo/s1/one'), 'sandbox')
        self.assertEqual(self.resolve('op://Backend Secrets/live/server/kv'), 'server-kv')

    def test_finds_fields_without_a_section_only_outside_sections(self):
        self.assertEqual(self.resolve('op://Backend Secrets/live/kv'), 'settings-kv')
        self.assertEqual(self.resolve('op://Backend Secrets/live/bg'), 'settings-bg')
        for reference in ['op://Backend Secrets/live/crossref', 'op://Backend Secrets/zenodo/token', 'op://Backend Secrets/zenodo/one']:
            with self.assertRaises(ValueError, msg=reference):
                self.resolve(reference)

    def test_reports_every_reference_without_a_single_value(self):
        data = [
            'op://Backend Secrets/missing/credential',
            'op://Backend Secrets/mail.apikey/password',
            'op://Backend Secrets/empty/credential',
            'op://Backend Secrets/twice/credential',
            'op://Backend Secrets/live/twice',
            'op://Unread/mail.apikey/credential',
            'op://Backend Secrets/mail.apikey/credential',
        ]
        with self.assertRaises(ValueError) as raised:
            self.resolve(data)
        message = str(raised.exception)
        for reference in data[:-1]:
            self.assertIn(reference, message)
        self.assertNotIn('op://Backend Secrets/mail.apikey/credential', message)

    def test_reads_arrays_of_items_and_no_items(self):
        vaults = {'V': json.dumps([item('a', {'label': 'credential', 'value': '1'})]) + output(item('b', {'label': 'credential', 'value': '2'}))}
        self.assertEqual(onepassword_resolve(['op://V/a/credential', 'op://V/b/credential'], vaults), ['1', '2'])
        self.assertEqual(onepassword_resolve({'a': 1}, {'V': ''}), {'a': 1})

    def test_leaves_its_input_unchanged(self):
        data = {'mail': {'apikey': 'op://Backend Secrets/mail.apikey/credential'}}
        self.resolve(data)
        self.assertEqual(data, {'mail': {'apikey': 'op://Backend Secrets/mail.apikey/credential'}})



class OnepasswordSectionTest(unittest.TestCase):
    VAULTS = {'V': output(
        item(
            'instance',
            {'id': 'f1', 'label': 'root_email', 'value': 'root@example.org'},
            {'id': 'f2', 'label': 'ci', 'section': {'id': 's1', 'label': 'nginx.htpasswd'}, 'value': 'one'},
            {'id': 'f3', 'label': 'ci2', 'section': {'id': 's1', 'label': 'nginx.htpasswd'}, 'value': ''},
            {'id': 'f4', 'label': 'salt', 'section': {'id': 's2', 'label': 'encrypt'}, 'value': 's'},
        ),
        item(
            'twice',
            {'label': 'ci', 'section': {'id': 's1', 'label': 'logins'}, 'value': 'one'},
            {'label': 'ci', 'section': {'id': 's1', 'label': 'logins'}, 'value': 'two'},
        ),
    )}

    def test_reads_a_sections_fields_by_label(self):
        self.assertEqual(onepassword_section(self.VAULTS, 'op://V/instance/nginx.htpasswd'), {'ci': 'one', 'ci2': ''})
        self.assertEqual(onepassword_section(self.VAULTS, 'op://V/INSTANCE/s1'), {'ci': 'one', 'ci2': ''})

    def test_is_empty_without_the_item_or_the_section(self):
        self.assertEqual(onepassword_section(self.VAULTS, 'op://V/missing/nginx.htpasswd'), {})
        self.assertEqual(onepassword_section(self.VAULTS, 'op://V/instance/missing'), {})
        self.assertEqual(onepassword_section(self.VAULTS, 'op://Unread/instance/nginx.htpasswd'), {})

    def test_refuses_two_fields_with_one_label(self):
        with self.assertRaisesRegex(ValueError, 'more than one field labelled ci$'):
            onepassword_section(self.VAULTS, 'op://V/twice/logins')

    def test_refuses_a_reference_that_isnt_to_a_section(self):
        for reference in ['op://V/instance', 'op://V/instance/nginx.htpasswd/ci']:
            with self.assertRaises(ValueError, msg=reference):
                onepassword_section(self.VAULTS, reference)


if __name__ == '__main__':
    unittest.main()
