"""Regression checks for host lifecycle boundaries; Docker calls are mocked."""
import importlib.util
import io
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import call, patch

spec = importlib.util.spec_from_file_location("manager", Path(__file__).with_name("manage.py"))
manager = importlib.util.module_from_spec(spec)
spec.loader.exec_module(manager)


def container():
    return {
        "Id": "owned-container",
        "Config": {"User": "node", "Labels": {"devcontainer.local_folder": str(manager.WORKSPACE)}},
        "State": {"Running": True},
        "Mounts": [
            {"Type": "bind", "Source": str(manager.WORKSPACE),
             "Destination": manager.TARGET, "RW": True},
            {"Type": "volume", "Name": "dependency-volume",
             "Destination": manager.TARGET + "/node_modules", "RW": True},
            {"Type": "volume", "Name": "ui-dependency-volume",
             "Destination": manager.TARGET + "/ui/node_modules", "RW": True},
        ],
        "HostConfig": {"PortBindings": {
            "5600/tcp": [{"HostIp": "127.0.0.1", "HostPort": "9340"}],
            "5173/tcp": [{"HostIp": "127.0.0.1", "HostPort": "9341"}],
        }},
    }


class LifecycleTests(unittest.TestCase):
    def test_foreign_or_unexpected_resources_are_preserved(self):
        for kind in ["owner", "source", "extra", "deps", "ports", "root"]:
            with self.subTest(kind=kind):
                data = container()
                if kind == "owner":
                    data["Config"]["Labels"]["devcontainer.local_folder"] = "/foreign"
                elif kind == "source":
                    data["Mounts"][0]["Source"] = "/foreign"
                elif kind == "extra":
                    data["Mounts"].append({"Type": "bind", "Destination": "/credentials"})
                elif kind == "deps":
                    data["Mounts"][1]["Type"] = "bind"
                elif kind == "ports":
                    data["HostConfig"]["PortBindings"]["5600/tcp"][0]["HostIp"] = "0.0.0.0"
                else:
                    data["Config"]["User"] = "root"
                with self.assertRaises(SystemExit):
                    manager.verify(data)

    def test_daemon_failure_is_not_a_missing_container(self):
        result = subprocess.CompletedProcess([], 1, stdout="", stderr="Cannot connect to daemon")
        with patch.object(manager.subprocess, "run", return_value=result):
            with self.assertRaisesRegex(SystemExit, "inspection failed"):
                manager.inspect()

    def test_shared_volume_is_never_removed(self):
        with (
            patch.object(manager.subprocess, "check_output", return_value="owned-container\nother\n"),
            patch.object(manager, "run") as action,
        ):
            with self.assertRaisesRegex(SystemExit, "shared"):
                manager.remove(container())
            action.assert_not_called()

    def test_busy_container_is_preserved(self):
        with (
            patch.object(manager.subprocess, "check_output",
                         side_effect=["owned-container\n", "owned-container\n", "PID COMM\n1 sh\n2 node\n"]),
            patch.object(manager, "run") as action,
        ):
            with self.assertRaisesRegex(SystemExit, "cleanup deferred"):
                manager.remove(container())
            action.assert_not_called()

    def test_idle_container_removes_only_its_own_id_and_anonymous_volume(self):
        with (
            patch.object(manager.subprocess, "check_output",
                         side_effect=["owned-container\n", "owned-container\n", "PID COMM\n1 sh\n2 sleep\n"]),
            patch.object(manager, "run") as action,
        ):
            manager.remove(container())
            self.assertEqual(action.call_args_list, [
                call("docker", "stop", "owned-container"),
                call("docker", "rm", "-v", "owned-container"),
            ])

    def test_lock_contention_precedes_docker_actions(self):
        with tempfile.TemporaryDirectory() as temp:
            with (
                patch.object(manager.Path, "home", return_value=Path(temp)),
                patch.object(sys, "argv", ["manage.py", "down"]),
                patch.object(manager.shutil, "which", return_value="/cli"),
                patch.object(manager.fcntl, "flock", side_effect=BlockingIOError),
                patch.object(manager, "inspect") as inspect,
            ):
                with self.assertRaisesRegex(SystemExit, "command is active"):
                    manager.main()
                inspect.assert_not_called()

    def test_failed_fresh_setup_rolls_back_only_new_resources(self):
        with tempfile.TemporaryDirectory() as temp:
            with (
                patch.object(manager.Path, "home", return_value=Path(temp)),
                patch.object(sys, "argv", ["manage.py", "up"]),
                patch.object(manager.shutil, "which", return_value="/cli"),
                patch.object(manager, "inspect", side_effect=[None, container(), container()]),
                patch.object(manager, "initialize_dependencies"),
                patch.object(manager, "run",
                             side_effect=[None, subprocess.CalledProcessError(1, ["setup"])]),
                patch.object(manager, "remove") as remove,
            ):
                with self.assertRaises(subprocess.CalledProcessError):
                    manager.main()
                remove.assert_called_once_with(container())

    def test_failed_reuse_does_not_delete_existing_resources(self):
        with tempfile.TemporaryDirectory() as temp:
            with (
                patch.object(manager.Path, "home", return_value=Path(temp)),
                patch.object(sys, "argv", ["manage.py", "up"]),
                patch.object(manager.shutil, "which", return_value="/cli"),
                patch.object(manager, "inspect", return_value=container()),
                patch.object(manager, "ensure_idle"),
                patch.object(manager, "run",
                             side_effect=[None, subprocess.CalledProcessError(1, ["check"])]),
                patch.object(manager, "remove") as remove,
            ):
                with self.assertRaises(subprocess.CalledProcessError):
                    manager.main()
                remove.assert_not_called()


    def test_exec_uses_shared_lock_so_preview_and_checks_can_overlap(self):
        with tempfile.TemporaryDirectory() as temp:
            with (
                patch.object(manager.Path, "home", return_value=Path(temp)),
                patch.object(sys, "argv", ["manage.py", "exec", "node", "--version"]),
                patch.object(manager.shutil, "which", return_value="/cli"),
                patch.object(manager.fcntl, "flock") as lock,
                patch.object(manager, "inspect", return_value=container()),
                patch.object(manager, "run") as action,
            ):
                manager.main()
                self.assertEqual(lock.call_args.args[1], manager.fcntl.LOCK_SH | manager.fcntl.LOCK_NB)
                action.assert_called_once_with("/cli", "exec", "--workspace-folder",
                                               str(manager.WORKSPACE), "node", "--version")


    def test_dependency_ownership_initialization_is_scoped_to_verified_volume(self):
        with (
            patch.object(manager.subprocess, "check_output",
                         side_effect=["owned-container\n", "owned-container\n", "1000\n", "1000\n"]),
            patch.object(manager, "run") as action,
        ):
            manager.initialize_dependencies(container())
            action.assert_called_once_with(
                "docker", "exec", "--user", "root", "owned-container",
                "chown", "1000:1000", manager.TARGET + "/node_modules", manager.TARGET + "/ui/node_modules")

    def test_shared_dependency_ownership_is_never_changed(self):
        with (
            patch.object(manager.subprocess, "check_output",
                         return_value="owned-container\nother\n"),
            patch.object(manager, "run") as action,
        ):
            with self.assertRaisesRegex(SystemExit, "shared"):
                manager.initialize_dependencies(container())
            action.assert_not_called()


    def test_startup_failure_reports_private_log_without_changing_resources(self):
        for existing in (False, True):
            with self.subTest(existing=existing), tempfile.TemporaryDirectory() as temp:
                state = Path(temp) / ".local/state/inkstack-dev"
                log = state / "up.log"
                if existing:
                    state.mkdir(parents=True)
                    log.write_text("old log")
                    log.chmod(0o644)
                errors = io.StringIO()

                def fail_startup(*args, **kwargs):
                    self.assertEqual(log.stat().st_mode & 0o777, 0o600)
                    kwargs["stdout"].write("startup failed\n")
                    kwargs["stdout"].flush()
                    self.assertEqual(log.read_text(), "startup failed\n")
                    raise subprocess.CalledProcessError(17, ["devcontainer", "up"])

                with (
                    patch.object(manager.Path, "home", return_value=Path(temp)),
                    patch.object(sys, "argv", ["manage.py", "up"]),
                    patch.object(sys, "stderr", errors),
                    patch.object(manager.shutil, "which", return_value="/cli"),
                    patch.object(manager, "inspect", side_effect=[None, None]),
                    patch.object(manager, "run", side_effect=fail_startup),
                    patch.object(manager, "remove") as remove,
                ):
                    with self.assertRaises(subprocess.CalledProcessError) as failure:
                        manager.main()
                    self.assertEqual(failure.exception.returncode, 17)
                    self.assertIn(str(log), errors.getvalue())
                    remove.assert_not_called()


    def test_rollback_failure_preserves_startup_error_and_interrupt(self):
        for stage in ("inspect", "remove"):
            for original in (subprocess.CalledProcessError(17, ["startup"]),
                             SystemExit(130), KeyboardInterrupt()):
                with self.subTest(stage=stage, original=type(original).__name__):
                    with tempfile.TemporaryDirectory() as temp:
                        errors = io.StringIO()
                        inspection = [None, SystemExit("Docker unavailable")] if stage == "inspect" else [None, container()]
                        with (
                            patch.object(manager.Path, "home", return_value=Path(temp)),
                            patch.object(sys, "argv", ["manage.py", "up"]),
                            patch.object(sys, "stderr", errors),
                            patch.object(manager.shutil, "which", return_value="/cli"),
                            patch.object(manager, "inspect", side_effect=inspection),
                            patch.object(manager, "run", side_effect=original),
                            patch.object(manager, "remove", side_effect=SystemExit("Container busy")) as remove,
                        ):
                            with self.assertRaises(type(original)) as failure:
                                manager.main()
                            self.assertIs(failure.exception, original)
                            self.assertIn("Rollback incomplete", errors.getvalue())
                            if stage == "inspect":
                                remove.assert_not_called()
                            else:
                                remove.assert_called_once_with(container())


    def test_shared_ui_volume_blocks_all_cleanup_and_initialization(self):
        for action in [manager.remove, manager.initialize_dependencies]:
            with (
                self.subTest(action=action.__name__),
                patch.object(manager.subprocess, "check_output",
                             side_effect=["owned-container\n", "owned-container\nother\n"]),
                patch.object(manager, "run") as mutation,
            ):
                with self.assertRaisesRegex(SystemExit, "shared"):
                    action(container())
                mutation.assert_not_called()

    def test_missing_or_duplicate_ui_mount_is_preserved(self):
        for kind in ["missing", "duplicate", "bind"]:
            with self.subTest(kind=kind):
                data = container()
                if kind == "missing":
                    data["Mounts"].pop()
                elif kind == "duplicate":
                    data["Mounts"][-1]["Destination"] = manager.TARGET + "/node_modules"
                else:
                    data["Mounts"][-1]["Type"] = "bind"
                with self.assertRaises(SystemExit):
                    manager.verify(data)


if __name__ == "__main__":
    unittest.main()
