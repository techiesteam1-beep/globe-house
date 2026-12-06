"""
WSGI entry point for hosting Globe House (e.g. on PythonAnywhere).
It reuses all the logic in server.py - nothing is duplicated.
"""
import io
from http.client import HTTPMessage

import server

server.USE_THREADS = False  # most WSGI hosts don't run background threads
server.seed()


class _WsgiHandler(server.Handler):
    """Runs server.Handler without a socket, collecting the response."""

    def __init__(self, environ):  # noqa - deliberately skips the socket setup
        self.environ = environ
        self.command = environ["REQUEST_METHOD"].upper()
        query = environ.get("QUERY_STRING", "")
        self.path = (environ.get("PATH_INFO") or "/") + (("?" + query) if query else "")
        headers = HTTPMessage()
        for key, value in environ.items():
            if key.startswith("HTTP_"):
                headers[key[5:].replace("_", "-").title()] = value
        for key in ("CONTENT_TYPE", "CONTENT_LENGTH"):
            if environ.get(key):
                headers[key.replace("_", "-").title()] = environ[key]
        self.headers = headers
        ip = environ.get("HTTP_X_REAL_IP") or environ.get("HTTP_X_FORWARDED_FOR", "").split(",")[0].strip() \
            or environ.get("REMOTE_ADDR", "0.0.0.0")
        self.client_address = (ip, 0)
        self.is_https = environ.get("wsgi.url_scheme") == "https" or environ.get("HTTP_X_FORWARDED_PROTO") == "https"
        self.rfile = environ["wsgi.input"]
        self.wfile = io.BytesIO()
        self.status = "500 Internal Server Error"
        self.out_headers = []

    def send_response(self, code, message=None):
        from http import HTTPStatus
        try:
            phrase = HTTPStatus(code).phrase
        except ValueError:
            phrase = "OK"
        self.status = f"{code} {message or phrase}"

    def send_header(self, keyword, value):
        self.out_headers.append((keyword, str(value)))

    def end_headers(self):
        pass


def application(environ, start_response):
    h = _WsgiHandler(environ)
    method = h.command if h.command in ("GET", "POST", "PUT", "DELETE") else None
    if method is None:
        start_response("405 Method Not Allowed", [("Content-Type", "text/plain")])
        return [b"Method not allowed"]
    h.route(method)
    start_response(h.status, h.out_headers)
    return [h.wfile.getvalue()]
