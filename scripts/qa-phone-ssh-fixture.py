"""Disposable AgentLink acceptance fixture; never listens beyond Windows loopback or runs real shell commands.

Requires Paramiko. Pass only a freshly generated test client's OpenSSH public key.
The server creates a transient host identity and writes its public known_hosts line
for the test AVD. The only successful SSH command is the literal b"uptime".
"""
import argparse
import hmac
import json
from pathlib import Path
import socket
import threading
import time

import paramiko


class UptimeOnly(paramiko.ServerInterface):
    def __init__(self, client_pubkey):
        self.client_pubkey = client_pubkey
        self.request = threading.Event()
        self.command = None

    def get_allowed_auths(self, username):
        return "publickey"

    def check_auth_publickey(self, username, key):
        allowed = username == "agentlink-qa" and hmac.compare_digest(key.get_base64(), self.client_pubkey)
        print(json.dumps({"event": "auth", "accepted": allowed}), flush=True)
        return paramiko.AUTH_SUCCESSFUL if allowed else paramiko.AUTH_FAILED

    def check_channel_request(self, kind, chanid):
        return paramiko.OPEN_SUCCEEDED if kind == "session" else paramiko.OPEN_FAILED_ADMINISTRATIVELY_PROHIBITED

    def check_channel_exec_request(self, channel, command):
        self.command = command
        self.request.set()
        print(json.dumps({"event": "command", "accepted": command == b"uptime"}), flush=True)
        return command == b"uptime"


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--public-key", type=Path, required=True)
    parser.add_argument("--known-host", type=Path, required=True)
    parser.add_argument("--port", type=int, default=0, help="Reuse a disposable loopback test port")
    args = parser.parse_args()
    key_type, key_content, *_ = args.public_key.read_text(encoding="utf-8").split()
    if key_type != "ssh-ed25519":
        parser.error("Use a fresh Ed25519 test client key")

    host = paramiko.RSAKey.generate(2048)
    deadline = time.monotonic() + 900
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as listener:
        listener.bind(("127.0.0.1", args.port))
        port = listener.getsockname()[1]
        listener.listen(3)
        listener.settimeout(1)
        with args.known_host.open("x", encoding="ascii") as output:
            output.write(f"[127.0.0.1]:{port} {host.get_name()} {host.get_base64()}\n")
        print(json.dumps({"event": "ready", "port": port}), flush=True)
        while time.monotonic() < deadline:
            try:
                connection, _ = listener.accept()
            except TimeoutError:
                continue
            with connection:
                transport = paramiko.Transport(connection)
                try:
                    transport.add_server_key(host)
                    server = UptimeOnly(key_content)
                    transport.start_server(event=threading.Event(), server=server)
                    channel = transport.accept(8)
                    if channel is None:
                        print(json.dumps({"event": "no_channel"}), flush=True)
                        continue
                    with channel:
                        if server.request.wait(5) and server.command == b"uptime":
                            response_deadline = time.monotonic() + 2
                            channel.sendall(b"AgentLink QA fixture: up 7 minutes\n")
                            channel.send_exit_status(0)
                            channel.shutdown_write()
                            # Let the peer consume stdout/status, then close the channel before the transport.
                            while not channel.closed and transport.is_active() and time.monotonic() < response_deadline:
                                time.sleep(0.05)
                    # Windows TCP can otherwise reset before OpenSSH consumes the channel close.
                    time.sleep(0.2)
                finally:
                    transport.close()


if __name__ == "__main__":
    main()
