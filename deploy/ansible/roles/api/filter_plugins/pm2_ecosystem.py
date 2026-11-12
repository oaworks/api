"""Describe the API's processes to pm2."""

from urllib.parse import urlsplit


def pm2_ecosystem(processes, name, port, server=None, cwd='.', watch=False, kill_timeout=60000, listen_timeout=30000):
    """Write pm2's process list for the API.

    Each process is named <name><suffix>, which decides its role. A process that serves a
    server.json setting listens on that setting's port, set through the port variable:
    left to the server, its port can depend on its pm_id. The main process runs in cluster
    mode, so that pm2 reload replaces it without downtime.
    """
    apps = []
    for process in processes:
        serves = process.get('serves')
        if serves:
            url = server or {}
            for key in serves:
                if not isinstance(url, dict) or key not in url:
                    raise ValueError('server.json has no ' + '.'.join(serves) + ' for ' + name + process['suffix'])
                url = url[key]
            process_port = urlsplit(url).port
        else:
            process_port = port
        app = {
            'name': name + process['suffix'],
            'cwd': cwd,
            'script': 'server/dist/server.min.js',
            'exec_mode': 'fork' if serves else 'cluster',
            'instances': 1,
            'kill_timeout': kill_timeout,
            'listen_timeout': listen_timeout,
            'env': {'port': str(process_port)},
        }
        if process.get('heap'):
            app['node_args'] = ['--max_old_space_size=' + str(process['heap'])]
        if watch:
            app['watch'] = ['server/dist/server.min.js']
            app['watch_delay'] = 2000
        apps.append(app)
    return {'apps': apps}


class FilterModule:
    def filters(self):
        return {'pm2_ecosystem': pm2_ecosystem}
