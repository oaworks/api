import json
import pathlib
import sys
import unittest

sys.path.insert(0, str(pathlib.Path(__file__).parent.parent / 'filter_plugins'))

from onepassword import onepassword_fill, onepassword_references, onepassword_section, onepassword_unread  # noqa: E402


def read(reference, value='', error=''):
    """One result of a loop of `op read`, as Ansible registers it."""
    return {'item': reference, 'rc': 1 if error else 0, 'stdout': value, 'stderr': error}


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


class OnepasswordUnreadTest(unittest.TestCase):
    def test_lists_references_without_a_value_with_ops_error(self):
        reads = [
            read('op://V/item/kv', 'secret'),
            read('op://V/item/missing', error="[ERROR] could not read secret 'op://V/item/missing'\n"),
            read('op://V/item/empty'),
            {'item': 'op://V/item/no-op', 'rc': 2, 'msg': '[Errno 2] No such file or directory'},
        ]
        self.assertEqual(onepassword_unread(reads), [
            "op://V/item/missing ([ERROR] could not read secret 'op://V/item/missing')",
            'op://V/item/empty',
            'op://V/item/no-op ([Errno 2] No such file or directory)',
        ])


class OnepasswordFillTest(unittest.TestCase):
    def test_replaces_references_with_what_op_read(self):
        data = {
            'mail': {'apikey': 'op://V/item/mail/apikey', 'domain': 'mail.example.org'},
            'root': ['op://V/item/root_email'],
            'bg': True,
        }
        reads = [read('op://V/item/mail/apikey', 'm'), read('op://V/item/root_email', 'root@example.org')]
        self.assertEqual(onepassword_fill(data, reads), {
            'mail': {'apikey': 'm', 'domain': 'mail.example.org'},
            'root': ['root@example.org'],
            'bg': True,
        })
        self.assertEqual(data['mail']['apikey'], 'op://V/item/mail/apikey')


class OnepasswordSectionTest(unittest.TestCase):
    ITEM = json.dumps({'id': 'i1', 'title': 'instance', 'fields': [
        {'id': 'f1', 'label': 'root_email', 'value': 'root@example.org'},
        {'id': 'f2', 'label': 'ci', 'section': {'id': 's1', 'label': 'nginx.htpasswd'}, 'value': 'one'},
        {'id': 'f3', 'label': 'ci2', 'section': {'id': 's1', 'label': 'nginx.htpasswd'}, 'value': ''},
        {'id': 'f4', 'label': 'salt', 'section': {'id': 's2', 'label': 'encrypt'}, 'value': 's'},
        {'id': 'f5', 'label': 'ci', 'section': {'id': 's3', 'label': 'twice'}, 'value': 'one'},
        {'id': 'f6', 'label': 'ci', 'section': {'id': 's3', 'label': 'twice'}, 'value': 'two'},
    ]})

    def test_reads_a_sections_fields_by_label(self):
        self.assertEqual(onepassword_section(self.ITEM, 'op://V/instance/nginx.htpasswd'), {'ci': 'one', 'ci2': ''})
        self.assertEqual(onepassword_section(self.ITEM, 'op://V/instance/NGINX.htpasswd'), {'ci': 'one', 'ci2': ''})
        self.assertEqual(onepassword_section(self.ITEM, 'op://V/instance/s1'), {'ci': 'one', 'ci2': ''})

    def test_is_empty_without_the_item_or_the_section(self):
        self.assertEqual(onepassword_section('', 'op://V/missing/nginx.htpasswd'), {})
        self.assertEqual(onepassword_section(self.ITEM, 'op://V/instance/missing'), {})

    def test_refuses_two_fields_with_one_label(self):
        with self.assertRaisesRegex(ValueError, 'more than one field labelled ci$'):
            onepassword_section(self.ITEM, 'op://V/instance/twice')

    def test_reads_only_the_fields_of_a_type(self):
        item = json.dumps({'fields': [
            {'label': 'ci', 'section': {'label': 's'}, 'type': 'CONCEALED', 'value': 'secret'},
            {'label': 'ci2', 'section': {'label': 's'}, 'type': 'STRING', 'value': '$6$hash'},
            {'label': 'site', 'section': {'label': 's'}, 'type': 'URL', 'value': 'https://example.org'},
            {'label': 'untyped', 'section': {'label': 's'}, 'value': 'x'},
        ]})
        self.assertEqual(onepassword_section(item, 'op://V/i/s', type='CONCEALED'), {'ci': 'secret'})
        self.assertEqual(onepassword_section(item, 'op://V/i/s', type='string'), {'ci2': '$6$hash'})
        self.assertEqual(onepassword_section(item, 'op://V/i/s', type='EMAIL'), {})
        self.assertEqual(len(onepassword_section(item, 'op://V/i/s')), 4)

    def test_refuses_a_label_used_by_fields_of_different_types(self):
        item = json.dumps({'fields': [
            {'label': 'ci', 'section': {'label': 's'}, 'type': 'CONCEALED', 'value': 'a'},
            {'label': 'ci', 'section': {'label': 's'}, 'type': 'STRING', 'value': 'b'},
        ]})
        with self.assertRaisesRegex(ValueError, 'more than one field labelled ci$'):
            onepassword_section(item, 'op://V/i/s', type='STRING')

    def test_refuses_a_reference_that_isnt_to_a_section(self):
        for reference in ['op://V/instance', 'op://V/instance/nginx.htpasswd/ci']:
            with self.assertRaises(ValueError, msg=reference):
                onepassword_section(self.ITEM, reference)


if __name__ == '__main__':
    unittest.main()
