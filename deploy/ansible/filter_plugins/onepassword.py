"""Read the values of 1Password secret references, op://<vault>/<item>/[<section>/]<field>."""

import json
import re

REFERENCE = re.compile(r'op://([^/]+)/([^/]+)/(?:([^/]+)/)?([^/]+)')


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


def _items(output):
    """Read the stream of items that `op item get - --format json` prints."""
    decoder = json.JSONDecoder()
    items = []
    position = 0
    while True:
        while position < len(output) and output[position].isspace():
            position += 1
        if position == len(output):
            return items
        value, position = decoder.raw_decode(output, position)
        items.extend(value if isinstance(value, list) else [value])


def _named(entry, name, *keys):
    return name.lower() in (str(entry.get(key, '')).lower() for key in keys)


def _value(items, reference):
    vault, item_name, section, field_name = REFERENCE.fullmatch(reference).groups()
    matches = [item for item in items.get(vault, []) if _named(item, item_name, 'title', 'id')]
    if len(matches) != 1:
        return None
    fields = [
        field for field in matches[0].get('fields') or []
        if section is None or _named(field.get('section') or {}, section, 'label', 'id')
    ]
    for key in ('label', 'id'):
        for field in fields:
            if _named(field, field_name, key) and field.get('value') not in (None, ''):
                return field['value']
    return None


def onepassword_resolve(data, vaults):
    """Replace each secret reference in data with its value.

    vaults maps each vault's name to what `op item get - --format json` printed for its items.
    """
    items = {vault: _items(output) for vault, output in vaults.items()}
    missing = set()

    def resolve(value):
        if isinstance(value, dict):
            return {key: resolve(child) for key, child in value.items()}
        if isinstance(value, list):
            return [resolve(child) for child in value]
        if isinstance(value, str) and REFERENCE.fullmatch(value):
            found = _value(items, value)
            if found is None:
                missing.add(value)
            return found
        return value

    resolved = resolve(data)
    if missing:
        raise ValueError('1Password has no single item with a value for ' + ', '.join(sorted(missing)))
    return resolved


class FilterModule:
    def filters(self):
        return {
            'onepassword_references': onepassword_references,
            'onepassword_resolve': onepassword_resolve,
        }
