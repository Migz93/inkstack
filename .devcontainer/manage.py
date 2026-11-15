#!/usr/bin/env python3
"""Host lifecycle management; project commands run inside the disposable container."""
import argparse
import fcntl
import json
import os
from pathlib import Path
import shutil
import signal
import subprocess
import sys

NAME = "zdev-inkstack"
WORKSPACE = Path(__file__).resolve().parent.parent
TARGET = "/workspaces/inkstack"


def inspect():
    result = subprocess.run(["docker", "container", "inspect", NAME],
                            capture_output=True, text=True)
    if result.returncode:
        if "No such container" in result.stderr or "No such object" in result.stderr:
            return None
        raise SystemExit("Docker inspection failed; no resources changed.")
    return json.loads(result.stdout)[0]


def verify(container):
    if (container["Config"].get("Labels") or {}).get("devcontainer.local_folder") != str(WORKSPACE):
        raise SystemExit("Container belongs to another checkout; preserved.")
    mounts = container.get("Mounts", [])
    source = [m for m in mounts if m["Destination"] == TARGET]
    deps = [m for m in mounts if m["Destination"] in {TARGET + "/node_modules", TARGET + "/ui/node_modules"}]
    if len(mounts) != 3 or len(source) != 1 or len(deps) != 2 or {m["Destination"] for m in deps} != {TARGET + "/node_modules", TARGET + "/ui/node_modules"}:
        raise SystemExit("Unexpected mounts; preserved.")
    if source[0]["Type"] != "bind" or source[0]["Source"] != str(WORKSPACE) or not source[0]["RW"]:
        raise SystemExit("Unexpected source mount; preserved.")
    if any(m["Type"] != "volume" or not m["RW"] for m in deps):
        raise SystemExit("Expected a disposable dependency volume; preserved.")
    if container["Config"].get("User") != "node":
        raise SystemExit("Expected the non-root node user; preserved.")
    host = container["HostConfig"]
    ports = host.get("PortBindings") or {}
    expected = {"5600/tcp": [{"HostIp": "127.0.0.1", "HostPort": "9340"}],
                "5173/tcp": [{"HostIp": "127.0.0.1", "HostPort": "9341"}]}
    if host.get("Privileged") or host.get("Tmpfs") or ports != expected:
        raise SystemExit("Unexpected container configuration; preserved.")
    return [m["Name"] for m in sorted(deps, key=lambda m: m["Destination"])]


def run(*args, **kwargs):
    return subprocess.run(args, check=True, **kwargs)


def ensure_idle(container):
    if container["State"]["Running"]:
        rows = subprocess.check_output(
            ["docker", "top", container["Id"], "-eo", "pid,comm"], text=True
        ).splitlines()[1:]
        commands = [row.split(maxsplit=1)[1].strip() for row in rows]
        if any(c not in {"sh", "sleep", "docker-init", "tini"} for c in commands) or commands.count("sh") > 1:
            raise SystemExit("Development processes remain; cleanup deferred.")


def remove(container):
    volumes = verify(container)
    for volume in volumes:
        users = subprocess.check_output(
            ["docker", "ps", "-aq", "--no-trunc", "--filter", "volume=" + volume], text=True
        ).split()
        if users != [container["Id"]]:
            raise SystemExit("Dependency volume is shared; cleanup deferred.")
    ensure_idle(container)
    if container["State"]["Running"]:
        run("docker", "stop", container["Id"])
    run("docker", "rm", "-v", container["Id"])



def initialize_dependencies(container):
    volumes = verify(container)
    for volume in volumes:
        users = subprocess.check_output(
            ["docker", "ps", "-aq", "--no-trunc", "--filter", "volume=" + volume], text=True
        ).split()
        if users != [container["Id"]]:
            raise SystemExit("Dependency volume is shared; initialization deferred.")
    uid = subprocess.check_output(
        ["docker", "exec", "--user", "node", container["Id"], "id", "-u"], text=True
    ).strip()
    gid = subprocess.check_output(
        ["docker", "exec", "--user", "node", container["Id"], "id", "-g"], text=True
    ).strip()
    if not uid.isdecimal() or not gid.isdecimal() or uid == "0":
        raise SystemExit("Invalid development identity; preserved.")
    # This narrow administrative operation runs on the trusted Docker host.
    # The application user has no sudo rule or socket to repeat it.
    run("docker", "exec", "--user", "root", container["Id"],
        "chown", uid + ":" + gid, TARGET + "/node_modules", TARGET + "/ui/node_modules")

def interrupted(signum, _frame):
    raise SystemExit(128 + signum)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=["up", "exec", "down", "status"])
    parser.add_argument("command", nargs=argparse.REMAINDER)
    args = parser.parse_args()
    if args.action == "exec" and not args.command:
        parser.error("exec requires a command")
    if args.action != "exec" and args.command:
        parser.error("only exec accepts command arguments")
    cli = shutil.which("devcontainer")
    if not cli:
        raise SystemExit("The official Dev Container CLI is required on the host.")
    state = Path.home() / ".local/state/inkstack-dev"
    state.mkdir(parents=True, exist_ok=True, mode=0o700)
    state.chmod(0o700)
    with (state / "lifecycle.lock").open("a") as lock:
        try:
            fcntl.flock(lock, (fcntl.LOCK_SH if args.action in {'exec', 'status'} else fcntl.LOCK_EX) | fcntl.LOCK_NB)
        except BlockingIOError:
            raise SystemExit("Another Inkstack container command is active.")
        container = inspect()
        if container:
            verify(container)
        if args.action == "up":
            fresh = container is None
            if container:
                ensure_idle(container)
            try:
                log = state / "up.log"
                with os.fdopen(os.open(log, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600), "w") as output:
                    os.fchmod(output.fileno(), 0o600)
                    run(cli, "up", "--skip-post-create", "--workspace-folder", str(WORKSPACE),
                        stdout=output, stderr=subprocess.STDOUT)
                container = inspect()
                if not container:
                    raise SystemExit("Startup did not create the expected container.")
                verify(container)
                if fresh:
                    initialize_dependencies(container)
                command = ["sh", ".devcontainer/setup.sh"] + ([] if fresh else ["--check"])
                run(cli, "exec", "--workspace-folder", str(WORKSPACE), *command)
            except BaseException:
                print("Startup failed; see " + str(state / "up.log"), file=sys.stderr)
                # Only resources created by this invocation are eligible for rollback.
                if fresh:
                    try:
                        current = inspect()
                        if current:
                            remove(current)
                    except BaseException as cleanup_error:
                        print("Rollback incomplete; inspect development resources: " +
                              str(cleanup_error), file=sys.stderr)
                raise
            print("Ready: " + NAME)
        elif args.action == "exec":
            if not container or not container["State"]["Running"]:
                raise SystemExit("Start the Inkstack devcontainer first.")
            run(cli, "exec", "--workspace-folder", str(WORKSPACE), *args.command)
        elif args.action == "down" and container:
            remove(container)
            print("Removed: " + NAME)
        elif args.action == "status":
            print(container["State"]["Status"] if container else "absent")


if __name__ == "__main__":
    for sig in (signal.SIGTERM, signal.SIGHUP):
        signal.signal(sig, interrupted)
    try:
        main()
    except subprocess.CalledProcessError as error:
        sys.exit(error.returncode)
    except KeyboardInterrupt:
        sys.exit(130)
