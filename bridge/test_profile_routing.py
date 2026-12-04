import json
import os
import queue
import subprocess
import sys
import tempfile
import threading
import time
import unittest
from pathlib import Path
from unittest.mock import Mock

from browser_recipes import legacy_account_read, receive, send


class ProfilesTest(unittest.TestCase):
    def test_two_profiles_can_be_selected_by_stable_id_or_name(self):
        with tempfile.TemporaryDirectory() as tmp:
            cli = [sys.executable, str(Path(__file__).with_name("browser-recipes"))]
            env = {**os.environ, "HOME": tmp, "XDG_RUNTIME_DIR": tmp, "USERPROFILE": tmp}

            def command(*args):
                return subprocess.run(cli + list(args), env=env, capture_output=True, text=True, timeout=5)

            def request(host):
                frames = queue.Queue()
                threading.Thread(target=lambda: frames.put(receive(host.stdout)), daemon=True).start()
                return frames.get(timeout=5)

            ids = ["a"*32, "b"*32]
            hosts = []
            try:
                for profile in ids:
                    host = subprocess.Popen(cli + ["chrome-extension://" + "a"*32 + "/"], env=env,
                                            stdin=subprocess.PIPE, stdout=subprocess.PIPE)
                    hosts.append(host)
                    send(host.stdin, {"profile": profile})
                deadline = time.monotonic() + 4
                while time.monotonic() < deadline:
                    if len(json.loads(command("profiles").stdout)) == 2:
                        break
                self.assertEqual([p["id"] for p in json.loads(command("profiles").stdout)], ids)
                self.assertNotEqual(command("tabs").returncode, 0)
                self.assertEqual(command("--profile", ids[1], "profiles.label", "work").returncode, 0)
                self.assertNotEqual(command("--profile", ids[0], "profiles.label", "work").returncode, 0)
                proc = subprocess.Popen(cli + ["--profile", "work", "tabs"], env=env, stdout=subprocess.PIPE)
                frame = request(hosts[1])
                self.assertEqual(frame["command"], "tabs")
                send(hosts[1].stdin, {"id": frame["id"], "result": [27]})
                self.assertEqual(json.loads(proc.communicate(timeout=5)[0]), [27])
                proc = subprocess.Popen(cli + ["run", "--adapter", "outlook", "--account", "work",
                                               "--recipe", "read"], env=env, stdout=subprocess.PIPE)
                for host, account in zip(hosts, ("personal","work")):
                    frame = request(host)
                    self.assertEqual(frame["command"], "accounts.list")
                    send(host.stdin, {"id":frame["id"], "result":[{"adapterId":"outlook",
                                                                   "accounts":[{"label":account}]}]})
                frame = request(hosts[1])
                self.assertEqual(frame["args"]["account"], "work")
                send(hosts[1].stdin, {"id":frame["id"], "result":{"outputs":{"range":"week"}}})
                self.assertEqual(json.loads(proc.communicate(timeout=5)[0])["outputs"]["range"], "week")
                hosts[1].stdin.close()
                hosts[1].wait(timeout=4)
                self.assertEqual([p["id"] for p in json.loads(command("profiles").stdout)], ids[:1])
                self.assertNotEqual(command("--profile", "work", "tabs").returncode, 0)
            finally:
                for host in hosts:
                    if not host.stdin.closed:
                        host.stdin.close()
                    host.wait(timeout=5)
                    host.stdout.close()

    def test_legacy_read_requires_pin_and_never_substitutes_write(self):
        request = {"account": "work", "adapterId": "outlook", "recipeId": "read"}
        def accounts(pin):
            return {"result":[{"adapterId":"outlook", "expectedAccount":pin,
                               "accounts":[{"label":"work","identity":"me"}]}]}
        for pin, effect in [("other","read"),("me","write")]:
            call = Mock(side_effect=[accounts(pin), {"result":{"recipes":[{"adapterId":"outlook",
                                "id":"read","contract":{"effect":effect}}]}}])
            self.assertIsNone(legacy_account_read(request, call))
            self.assertNotIn("run",[item.args[0] for item in call.call_args_list])
