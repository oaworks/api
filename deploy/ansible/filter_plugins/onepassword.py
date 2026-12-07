"""Find 1Password secret references, op://<vault>/<item>/[<section>/]<field>, fill in what `op read` read for them,
and read sections' fields from what `op item get` printed."""

import json
import re

REFERENCE = re.compile(r'op://([^/]+)/([^/]+)/(?:([^/]+)/)?([^/]+)')
SECTION = re.compile(r'op://([^/]+)/([^/]+)/([^/]+)')


def _strings(value):
    if isinstance(value, dict):
        for child in value.values():
            yield from _strings(child)
    elif isinstance(value, list):
        for child in value:
            yield from _strings(child)
    elif isinstance(value, str):
        yield value


def onepassword_references(data):
    """List the values in data that are secret references."""
    return sorted({value for value in _strings(data) if REFERENCE.fullmatch(value)})


def onepassword_unread(reads):
    """List the references that a loop of `op read` read no value for, each with op's error if it gave one."""
    unread = []
    for read in reads:
        if not read.get('stdout'):
            error = (read.get('stderr') or read.get('msg') or '').strip()
            unread.append(read['item'] + (' (' + error + ')' if error else ''))
    return unread


def onepassword_fill(data, reads):
    """Replace each secret reference in data with the value that a loop of `op read` read for it."""
    values = {read['item']: read['stdout'] for read in reads}

    def fill(value):
        if isinstance(value, dict):
            return {key: fill(child) for key, child in value.items()}
        if isinstance(value, list):
            return [fill(child) for child in value]
        if isinstance(value, str) and REFERENCE.fullmatch(value):
            return values[value]
        return value

    return fill(data)


def onepassword_section(item, reference, type=None):
    """Read the fields of a section, op://<vault>/<item>/<section>, as {label: value}.

    item is what `op item get --format json` printed for the reference's item. It's empty if op printed nothing,
    or the item has no such section.

    With a type, such as CONCEALED (a password field) or STRING (a text field), only the fields of that type are
    read, whatever its case. Two fields in the section can't have one label, even when only one is of that type.
    """
    match = SECTION.fullmatch(reference)
    if not match:
        raise ValueError(reference + " isn't a reference to a section, op://<vault>/<item>/<section>")
    section = match.group(3).lower()
    fields = [
        field for field in (json.loads(item) if item.strip() else {}).get('fields') or []
        if section in (str((field.get('section') or {}).get(key, '')).lower() for key in ('label', 'id'))
    ]
    labels = [field.get('label', '') for field in fields]
    twice = sorted({label for label in labels if labels.count(label) > 1})
    if twice:
        raise ValueError(reference + ' has more than one field labelled ' + ', '.join(twice))
    return {
        field.get('label', ''): field.get('value') for field in fields
        if type is None or str(field.get('type', '')).lower() == type.lower()
    }


class FilterModule:
    def filters(self):
        return {
            'onepassword_references': onepassword_references,
            'onepassword_unread': onepassword_unread,
            'onepassword_fill': onepassword_fill,
            'onepassword_section': onepassword_section,
        }
