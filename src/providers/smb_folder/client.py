"""Read-only JSON-lines interface to Samba's Python bindings."""

import base64
from collections import deque
import json
import os
import sys
from urllib.parse import quote

import smbc


MAX_FILE_BYTES = 32 * 1024 * 1024
MAX_ENTRIES = 50000


def reply(**response):
    print(json.dumps(response, ensure_ascii=True, separators=(",", ":")), flush=True)


def list_photos(context, url, extensions):
    queue = deque([[]])
    photos = []
    count = 0
    while queue:
        directory = queue.popleft()
        for entry in context.opendir(url(directory)).getdents():
            name = entry.name
            if name in (".", "..") or "/" in name or "\\" in name:
                continue
            count += 1
            if count > MAX_ENTRIES:
                raise ValueError("too_many")
            parts = [*directory, name]
            if entry.smbc_type == smbc.DIR:
                if len(parts) < 32:
                    queue.append(parts)
            elif entry.smbc_type == smbc.FILE and os.path.splitext(name)[1].lower() in extensions:
                photos.append("/".join(parts))
    return photos


def read_photo(context, uri, limit):
    photo = context.open(uri, os.O_RDONLY)
    try:
        chunks = []
        while limit:
            data = photo.read(min(64 * 1024, limit))
            if not data:
                break
            chunks.append(data)
            limit -= len(data)
        return b"".join(chunks)
    finally:
        photo.close()


def main():
    settings = json.loads(sys.stdin.readline())
    server = settings["server"]
    share = settings["share"]
    prefix = [share, *settings["folder"]]

    def authorize(remote_server, remote_share, default_domain, _username, _password):
        if remote_server.casefold() != server.casefold():
            return "", "", ""
        return settings.get("domain") or default_domain, settings["username"], settings["password"]

    def url(parts):
        return "smb://" + server + "/" + "/".join(quote(part, safe="") for part in [*prefix, *parts])

    context = smbc.Context(auth_fn=authorize)
    context.timeout = 8000
    context.optionNoAutoAnonymousLogin = True
    context.optionDebugToStderr = True

    for line in sys.stdin:
        request = json.loads(line)
        try:
            operation = request["op"]
            if operation in ("folders", "probe"):
                entries = context.opendir(url([])).getdents()
                if len(entries) > MAX_ENTRIES:
                    raise ValueError("too_many")
                if operation == "probe":
                    reply(value=sum(entry.smbc_type == smbc.FILE and
                                    os.path.splitext(entry.name)[1].lower() in settings["extensions"]
                                    for entry in entries))
                    continue
                reply(value=[entry.name for entry in entries
                             if entry.smbc_type == smbc.DIR and entry.name not in (".", "..")
                             and "/" not in entry.name and chr(92) not in entry.name])
                continue
            if operation == "list":
                reply(value=list_photos(context, url, settings["extensions"]))
                continue
            parts = request["path"].split("/")
            if any(not part or part in (".", "..") or "\\" in part for part in parts):
                reply(error="file")
                continue
            uri = url(parts)
            if operation == "stat":
                info = context.stat(uri)
                reply(value={"size": info[6], "stamp": [info[8], info[9]]})
            elif operation == "read":
                limit = min(request["limit"], MAX_FILE_BYTES + 1)
                data = read_photo(context, uri, limit)
                if len(data) > MAX_FILE_BYTES:
                    reply(error="size")
                else:
                    reply(value=base64.b64encode(data).decode("ascii"))
            else:
                reply(error="failed")
        except smbc.PermissionError:
            reply(error="permission")
        except ValueError as exc:
            reply(error="too_many" if str(exc) == "too_many" else "failed")
        except (OSError, RuntimeError):
            reply(error="folder" if operation in ("list", "folders", "probe") else "file")


if __name__ == "__main__":
    main()
