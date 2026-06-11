from flask import Flask, send_file, send_from_directory, request, jsonify
from flask_cors import CORS
from PIL import ImageGrab
import io
import os
import time
import threading
import collections
import queue
import minescript
import requests

import json

_CONFIG_PATH = os.path.join(os.path.dirname(os.path.abspath(__file__)), "config.json")
with open(_CONFIG_PATH) as _f:
    _cfg = json.load(_f)

NTFY_URL        = _cfg.get("ntfy_url", "")
PORT            = int(_cfg.get("port", 5000))
API_KEY         = _cfg.get("api_key", "")
PREDEFINED_JOBS = _cfg.get("predefined_jobs", [])
FRONTEND        = os.path.dirname(os.path.abspath(__file__))

def send_alert(msg):
    if not NTFY_URL:
        return
    threading.Thread(
        target=lambda: requests.post(NTFY_URL, data=msg.encode()),
        daemon=True,
    ).start()

app = Flask(__name__, static_folder=FRONTEND, static_url_path="")
CORS(app)

_STATIC_EXTS = (".html", ".css", ".js", ".ico", ".png", ".jpg", ".svg", ".woff", ".woff2")

@app.before_request
def check_api_key():
    if request.path == "/" or request.path == "/auth-required" or request.path.endswith(_STATIC_EXTS):
        return
    if not API_KEY:
        return
    if request.headers.get("X-API-Key") != API_KEY:
        return jsonify({"error": "unauthorized"}), 401

@app.route("/")
def index():
    return send_from_directory(FRONTEND, "index.html")

_incoming = collections.deque()   # Minecraft chat -> frontend
_outgoing = queue.Queue()          # frontend -> Minecraft chat
_exec_queue = queue.Queue()        # frontend -> minescript.execute
_key_queue = queue.Queue()         # frontend -> press_key_bind
_kill_queue = queue.Queue()        # frontend -> killjob
_job_cache = []
_job_cache_lock = threading.Lock()
_held_keys = set()
_pending_release = set()

@app.route("/auth-required")
def auth_required():
    return jsonify({"required": bool(API_KEY)})

@app.route("/screenshot")
def screenshot():
    live = request.args.get("live") == "1"
    img = ImageGrab.grab()
    buf = io.BytesIO()
    if live:
        img.save(buf, format="JPEG", quality=70)
        buf.seek(0)
        return send_file(buf, mimetype="image/jpeg")
    img.save(buf, format="PNG")
    buf.seek(0)
    return send_file(buf, mimetype="image/png")

@app.route("/chat/messages")
def chat_messages():
    msgs = []
    while _incoming:
        msgs.append(_incoming.popleft())
    return jsonify(msgs)

@app.route("/presskey", methods=["POST"])
def press_key():
    data = request.get_json(silent=True) or {}
    key = data.get("key", "").strip()
    action = data.get("action", "press")
    if key:
        _key_queue.put((action, key))
    return jsonify({"ok": True})

@app.route("/execute", methods=["POST"])
def execute_command():
    data = request.get_json(silent=True) or {}
    cmd = data.get("command", "").strip()
    if cmd:
        _exec_queue.put(cmd)
    return jsonify({"ok": True})

@app.route("/chat", methods=["POST"])
def send_chat():
    data = request.get_json(silent=True) or {}
    msg = data.get("message", "").strip()
    if msg:
        _outgoing.put(msg)
    return jsonify({"ok": True})

@app.route("/predefined-jobs")
def predefined_jobs():
    return jsonify(PREDEFINED_JOBS)

@app.route("/runjob", methods=["POST"])
def run_predefined_job():
    data = request.get_json(silent=True) or {}
    cmd = data.get("command", "").strip()
    if cmd:
        _exec_queue.put(cmd)
    return jsonify({"ok": True})

@app.route("/jobs")
def get_jobs():
    with _job_cache_lock:
        return jsonify(_job_cache)

@app.route("/killjob", methods=["POST"])
def kill_job():
    data = request.get_json(silent=True) or {}
    job_id = data.get("job_id")
    if job_id is not None:
        _kill_queue.put(int(job_id))
    return jsonify({"ok": True})

def run_flask():
    import logging
    import socket
    logging.getLogger("werkzeug").setLevel(logging.ERROR)
    try:
        local_ip = socket.gethostbyname(socket.gethostname())
    except Exception:
        local_ip = "localhost"
    print(f"\n  Remote server running!")
    print(f"  Local:   http://localhost:{PORT}")
    print(f"  Network: http://{local_ip}:{PORT}\n")
    app.run(host="0.0.0.0", port=PORT)

_ERROR_PATTERNS = ("traceback", "error:", "exception:", "nameerror", "syntaxerror",
                   "valueerror", "attributeerror", "typeerror", "importerror")

def _is_error_message(msg):
    low = msg.lower()
    return any(p in low for p in _ERROR_PATTERNS)

if __name__ == "__main__":
    threading.Thread(target=run_flask, daemon=True).start()

    last_job_refresh = 0

    try:
        with minescript.EventQueue() as event_queue:
            event_queue.register_chat_listener()
            while True:
                while not _outgoing.empty():
                    try:
                        minescript.chat(_outgoing.get_nowait())
                    except queue.Empty:
                        break

                while not _exec_queue.empty():
                    try:
                        minescript.execute(_exec_queue.get_nowait())
                    except queue.Empty:
                        break

                for key in _pending_release:
                    if key not in _held_keys:
                        minescript.press_key_bind(key, False)
                _pending_release.clear()

                while not _key_queue.empty():
                    try:
                        action, key = _key_queue.get_nowait()
                        if action == "hold":
                            _held_keys.add(key)
                            minescript.press_key_bind(key, True)
                        elif action == "release":
                            _held_keys.discard(key)
                            minescript.press_key_bind(key, False)
                        else:
                            _pending_release.add(key)
                            minescript.press_key_bind(key, True)
                    except queue.Empty:
                        break

                for key in _held_keys:
                    minescript.press_key_bind(key, True)

                while not _kill_queue.empty():
                    try:
                        job_id = _kill_queue.get_nowait()
                        minescript.execute(f"\\killjob {job_id}")
                    except queue.Empty:
                        break

                now = time.time()
                if now - last_job_refresh >= 2.0:
                    jobs = minescript.job_info()
                    with _job_cache_lock:
                        _job_cache = [
                            {"job_id": j.job_id, "command": j.command, "status": j.status, "self": j.self}
                            for j in jobs
                        ]
                    last_job_refresh = now

                try:
                    event = event_queue.get(block=True, timeout=0.1)
                    if event.type == minescript.EventType.CHAT:
                        msg = event.message
                        _incoming.append(msg)
                        if _is_error_message(msg):
                            send_alert(f"Script error: {msg[:300]}")
                except queue.Empty:
                    pass

    except Exception as e:
        send_alert(f"remotesrvr crashed: {type(e).__name__}: {e}")
        raise
