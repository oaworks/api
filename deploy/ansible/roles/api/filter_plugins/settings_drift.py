"""Compare the settings files in a running release with the ones Ansible would write."""

import base64
import json

EMPTY = (None, '', [], {})


def _differences(expected, actual, prefix=''):
    for key in list(actual) + [key for key in expected if key not in actual]:
        name = prefix + key
        if key not in expected:
            yield name + ' is only on the host, and would be removed'
        elif key not in actual:
            yield name + " isn't on the host, and would be added"
        elif isinstance(expected[key], dict) and isinstance(actual[key], dict):
            yield from _differences(expected[key], actual[key], name + '.')
        elif expected[key] != actual[key]:
            if expected[key] in EMPTY:
                yield name + ' has a value on the host, and would be emptied'
            elif actual[key] in EMPTY:
                yield name + ' is empty on the host, and would be set'
            else:
                yield name + ' differs on the host, and would be replaced'


def settings_drift(expected, slurped, root):
    """List what differs between the settings files Ansible would write and those on the host, without any values.

    expected maps each file's path, relative to root, to its settings. slurped is the results of slurping the files
    on the host.
    """
    found = {result['source'].removeprefix(root.rstrip('/') + '/'): result['content'] for result in slurped}
    lines = []
    for path in sorted(set(expected) | set(found)):
        if path not in found:
            lines.append(path + ": isn't on the host, and would be added")
        elif path not in expected:
            lines.append(path + ': is only on the host, and would be removed')
        else:
            try:
                actual = json.loads(base64.b64decode(found[path]))
            except ValueError:
                lines.append(path + ": isn't valid JSON on the host, and would be replaced")
                continue
            if isinstance(actual, dict):
                lines.extend(path + ': ' + difference for difference in _differences(expected[path], actual))
            else:
                lines.append(path + ": isn't an object on the host, and would be replaced")
    return lines


class FilterModule:
    def filters(self):
        return {'settings_drift': settings_drift}
