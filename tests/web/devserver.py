"""Serve the site locally with tests/web/fake-supabase.js in place of the real database client.

For looking at the signed-in pages on a machine without Node:  python tests/web/devserver.py [port]
Nothing is sent to the real project. Not a test in itself; the tests are lib.test.js, smoke.js and tests/db.
"""
import http.server, os, sys

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
FAKE = os.path.join(ROOT, 'tests', 'web', 'fake-supabase.js')


class Handler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *a, **k):
        super().__init__(*a, directory=ROOT, **k)

    def translate_path(self, path):
        if path.split('?')[0].endswith('/vendor/supabase.js'):
            return FAKE
        return super().translate_path(path)

    def end_headers(self):
        self.send_header('Cache-Control', 'no-store')
        super().end_headers()


if __name__ == '__main__':
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 8765
    http.server.ThreadingHTTPServer(('127.0.0.1', port), Handler).serve_forever()
