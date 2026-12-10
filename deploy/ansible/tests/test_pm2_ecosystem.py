import pathlib
import sys
import unittest

sys.path.insert(0, str(pathlib.Path(__file__).parent.parent / 'roles' / 'api' / 'filter_plugins'))

from pm2_ecosystem import pm2_ecosystem  # noqa: E402

PROCESSES = [
    {'suffix': '', 'heap': 8192},
    {'suffix': '_async', 'heap': 3072, 'serves': ['async']},
    {'suffix': '_report_doqueue', 'heap': 8192, 'serves': ['async_runner', 'report._doqueue']},
]
SERVER = {
    'async': 'http://127.0.0.1:3001',
    'async_runner': {'report._doqueue': 'http://127.0.0.1:3143'},
}


class Pm2EcosystemTest(unittest.TestCase):
    def test_names_and_ports_each_process(self):
        apps = pm2_ecosystem(PROCESSES, 'paradigm', 3000, SERVER, '/home/oaw/api')['apps']
        self.assertEqual([(app['name'], app['env']['port']) for app in apps], [
            ('paradigm', '3000'),
            ('paradigm_async', '3001'),
            ('paradigm_report_doqueue', '3143'),
        ])

    def test_runs_the_main_process_in_cluster_mode_and_the_rest_in_fork_mode(self):
        apps = pm2_ecosystem(PROCESSES, 'paradigm', 3000, SERVER)['apps']
        self.assertEqual([app['exec_mode'] for app in apps], ['cluster', 'fork', 'fork'])
        self.assertEqual({app['instances'] for app in apps}, {1})

    def test_sets_the_script_folder_heap_and_stop_timeout(self):
        app = pm2_ecosystem(PROCESSES, 'paradigm_b', 4000, SERVER, '/home/oaw/api', kill_timeout=5000)['apps'][1]
        self.assertEqual(app['cwd'], '/home/oaw/api')
        self.assertEqual(app['script'], 'server/dist/server.min.js')
        self.assertEqual(app['node_args'], ['--max_old_space_size=3072'])
        self.assertEqual(app['kill_timeout'], 5000)
        self.assertEqual(app['listen_timeout'], 30000)
        self.assertNotIn('watch', app)

    def test_watches_the_bundle_when_asked(self):
        app = pm2_ecosystem(PROCESSES[:1], 'paradigm_b', 4000, watch=True)['apps'][0]
        self.assertEqual(app['watch'], ['server/dist/server.min.js'])
        self.assertIn('watch_delay', app)

    def test_leaves_out_the_heap_when_none_is_given(self):
        app = pm2_ecosystem([{'suffix': ''}], 'paradigm_b', 4000)['apps'][0]
        self.assertNotIn('node_args', app)

    def test_preloads_the_json_logs_and_names_the_environment_in_every_process(self):
        apps = pm2_ecosystem(PROCESSES + [{'suffix': '_light'}], 'paradigm', 3000, SERVER,
                             preload='/home/oaw/json-logs.cjs', environment='live')['apps']
        preload = ['--require=/home/oaw/json-logs.cjs', '--no-warnings']
        self.assertEqual(apps[1]['node_args'], ['--max_old_space_size=3072'] + preload)
        self.assertEqual(apps[3]['node_args'], preload)
        self.assertEqual({app['env']['OTEL_RESOURCE_ATTRIBUTES'] for app in apps}, {'deployment.environment.name=live'})

    def test_names_no_environment_when_none_is_given(self):
        app = pm2_ecosystem([{'suffix': ''}], 'paradigm_b', 4000, preload='/home/oaw/json-logs.cjs')['apps'][0]
        self.assertEqual(app['env'], {'port': '4000'})

    def test_starts_tracing_before_the_json_logs_and_sends_it_to_the_collector(self):
        apps = pm2_ecosystem(PROCESSES[:2], 'paradigm', 3000, SERVER, preload='/home/oaw/json-logs.cjs',
                             environment='live', tracing='/home/oaw/tracing/tracing.cjs')['apps']
        self.assertEqual(apps[1]['node_args'], [
            '--max_old_space_size=3072', '--require=/home/oaw/tracing/tracing.cjs',
            '--require=/home/oaw/json-logs.cjs', '--no-warnings'])
        self.assertEqual([app['env']['OTEL_RESOURCE_ATTRIBUTES'] for app in apps], [
            'deployment.environment.name=live,service.instance.id=paradigm',
            'deployment.environment.name=live,service.instance.id=paradigm_async',
        ])
        self.assertEqual(apps[0]['env']['OTEL_SERVICE_NAME'], 'oaworks.api')
        self.assertEqual(apps[0]['env']['OTEL_EXPORTER_OTLP_ENDPOINT'], 'http://127.0.0.1:4318')
        self.assertEqual(apps[0]['env']['OTEL_LOGS_EXPORTER'], 'none')

    def test_sets_no_opentelemetry_exporters_without_tracing(self):
        app = pm2_ecosystem([{'suffix': ''}], 'paradigm_b', 4000, preload='/home/oaw/json-logs.cjs', environment='dev')['apps'][0]
        self.assertEqual(sorted(name for name in app['env'] if name.startswith('OTEL_')), ['OTEL_RESOURCE_ATTRIBUTES'])

    def test_fails_when_server_json_lacks_a_process_setting(self):
        with self.assertRaises(ValueError) as raised:
            pm2_ecosystem(PROCESSES, 'paradigm', 3000, {'async': 'http://127.0.0.1:3001'})
        self.assertIn('async_runner.report._doqueue', str(raised.exception))
        self.assertIn('paradigm_report_doqueue', str(raised.exception))


if __name__ == '__main__':
    unittest.main()
