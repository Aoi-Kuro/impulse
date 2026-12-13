"""Runs a course's site on this computer, from the files as they are.

    python serve.py phys161     http://localhost:8161   Impulse
    python serve.py phys162     http://localhost:8162   Lumen
    python serve.py             both at once

Edit a file and refresh to see the change. Each course has its own port, so
the browser keeps their logins and saved files apart. The sites use their
LIVE databases: a forum post made here is real.

    --port 8000                 another port (one course only)

Ctrl+C stops it. Needs only Python 3.
"""
import http.server
import mimetypes
import os
import sys
import threading
import urllib.parse

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), 'tools'))
import courses  # noqa: E402

TYPES = {'.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.json': 'application/json',
         '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml', '.webp': 'image/webp', '.ico': 'image/x-icon',
         '.woff': 'font/woff', '.woff2': 'font/woff2'}


def handler(course):
    class Handler(http.server.BaseHTTPRequestHandler):
        protocol_version = 'HTTP/1.1'

        def do_GET(self):
            address = urllib.parse.unquote(urllib.parse.urlsplit(self.path).path).lstrip('/')
            if any(p in ('..', '.git') or ':' in p or '\\' in p for p in address.split('/')):
                return self.reply(403, b'')
            if address and not address.endswith('/') and os.path.isdir(os.path.join(courses.ROOT, address)):
                self.send_response(301)
                self.send_header('Location', f'/{address}/')
                self.send_header('Content-Length', '0')
                return self.end_headers()
            if not address or address.endswith('/'):
                address += 'index.html'
            # /privacy is privacy.html, as on Cloudflare Pages.
            for name in (address, address + '.html'):
                body = courses.read_bytes(course, name)
                if body is not None:
                    return self.reply(200, body, os.path.splitext(name)[1].lower())
            self.reply(404, b'Not found', '.txt')

        do_HEAD = do_GET

        def reply(self, status, body, ext=''):
            kind = TYPES.get(ext) or mimetypes.types_map.get(ext, 'application/octet-stream')
            self.send_response(status)
            self.send_header('Content-Type', kind + ('; charset=utf-8' if kind.startswith('text/') else ''))
            self.send_header('Content-Length', str(len(body)))
            self.send_header('Cache-Control', 'no-cache')
            self.end_headers()
            if self.command != 'HEAD':
                self.wfile.write(body)

        def log_message(self, *args):
            pass
    return Handler


class Server(http.server.ThreadingHTTPServer):
    daemon_threads = True
    request_queue_size = 256     # a page asks for a hundred files at once; the default 5 refuses some

    def handle_error(self, request, client_address):
        if not isinstance(sys.exc_info()[1], ConnectionError):   # a tab closed mid-download
            super().handle_error(request, client_address)


def default_port(course):
    return 8000 + int(''.join(c for c in course if c.isdigit()))


def main():
    args = sys.argv[1:]
    port = None
    if '--port' in args:
        i = args.index('--port')
        port = int(args[i + 1])
        del args[i:i + 2]
    chosen = args or courses.COURSES
    unknown = [a for a in chosen if a not in courses.COURSES]
    if unknown or (port is not None and len(chosen) != 1):
        raise SystemExit(__doc__)
    servers = []
    for course in chosen:
        number = port if port is not None else default_port(course)
        try:
            server = Server(('127.0.0.1', number), handler(course))
        except OSError:
            raise SystemExit(f'Port {number} is taken: is serve.py already running? --port picks another.')
        servers.append(server)
        print(f'{courses.config_field(course, "appName")} ({course}):  http://localhost:{server.server_port}/', flush=True)
        threading.Thread(target=server.serve_forever, daemon=True).start()
    print('Ctrl+C to stop.', flush=True)
    try:
        threading.Event().wait()
    except KeyboardInterrupt:
        print('Stopped.')


if __name__ == '__main__':
    main()
