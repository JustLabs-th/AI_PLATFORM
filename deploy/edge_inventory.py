#!/usr/bin/env python3
"""Edge device asset inventory (SQLite).

Tracks every Edge device installed from a freshly-flashed Jetson image.
Hardware fields are collected at install time; the asset number is supplied
at the final step and recorded with `set-asset` to close the job.

Usage:
  python deploy/edge_inventory.py add --model "Jetson Orin Nano" --mac AA:BB:CC:DD:EE:FF \
      --ram 8GB --gpu "Orin Ampere" --module "Orin Nano 8GB" [--hostname h] [--ip 192.168.55.1]
  python deploy/edge_inventory.py list
  python deploy/edge_inventory.py show <id>
  python deploy/edge_inventory.py set-asset <id> <asset_no>   # records asset no. and marks status=done
"""
import argparse
import os
import sqlite3
import sys

DB_PATH = os.path.join(os.path.dirname(os.path.abspath(__file__)), "edge-inventory.db")

SCHEMA = """
CREATE TABLE IF NOT EXISTS edge_devices (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    ip            TEXT    NOT NULL DEFAULT '192.168.55.1',
    hostname      TEXT,
    model         TEXT    NOT NULL,
    mac           TEXT,
    ram           TEXT,
    gpu           TEXT,
    module        TEXT,
    asset_no      TEXT    UNIQUE,
    agent_version TEXT,
    status        TEXT    NOT NULL DEFAULT 'pending',
    created_at    TEXT    NOT NULL DEFAULT (datetime('now')),
    updated_at    TEXT    NOT NULL DEFAULT (datetime('now'))
);
"""


def conn():
    c = sqlite3.connect(DB_PATH)
    c.row_factory = sqlite3.Row
    c.execute(SCHEMA)
    return c


def cmd_add(a):
    with conn() as c:
        # A re-install of the same machine (same MAC) refreshes its row instead of duplicating it.
        row = c.execute("SELECT id FROM edge_devices WHERE mac = ?", (a.mac,)).fetchone() if a.mac else None
        if row:
            c.execute(
                """UPDATE edge_devices SET ip = ?, hostname = COALESCE(?, hostname), model = ?,
                   ram = COALESCE(?, ram), gpu = COALESCE(?, gpu), module = COALESCE(?, module),
                   agent_version = COALESCE(?, agent_version), updated_at = datetime('now') WHERE id = ?""",
                (a.ip, a.hostname, a.model, a.ram, a.gpu, a.module, a.agent_version, row["id"]),
            )
            print(f"updated id={row['id']} (same MAC; asset_no and status unchanged)")
            return
        cur = c.execute(
            """INSERT INTO edge_devices (ip, hostname, model, mac, ram, gpu, module, agent_version, status)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending')""",
            (a.ip, a.hostname, a.model, a.mac, a.ram, a.gpu, a.module, a.agent_version),
        )
        print(f"added id={cur.lastrowid} status=pending (asset no. pending)")


def _print_rows(rows):
    if not rows:
        print("(no devices)")
        return
    cols = ["id", "ip", "hostname", "model", "mac", "ram", "gpu", "module", "asset_no", "agent_version", "status", "updated_at"]
    print(" | ".join(cols))
    for r in rows:
        print(" | ".join(str(r[k] if r[k] is not None else "-") for k in cols))


def cmd_list(a):
    with conn() as c:
        _print_rows(c.execute("SELECT * FROM edge_devices ORDER BY id").fetchall())


def cmd_show(a):
    with conn() as c:
        r = c.execute("SELECT * FROM edge_devices WHERE id = ?", (a.id,)).fetchone()
    if not r:
        sys.exit(f"no device id={a.id}")
    for k in r.keys():
        print(f"{k:14} {r[k]}")


def cmd_set_asset(a):
    with conn() as c:
        cur = c.execute(
            """UPDATE edge_devices SET asset_no = ?, status = 'done',
               updated_at = datetime('now') WHERE id = ?""",
            (a.asset_no, a.id),
        )
        if cur.rowcount != 1:
            sys.exit(f"no device id={a.id}")
        print(f"device id={a.id}: asset_no={a.asset_no} status=done — job closed")


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = p.add_subparsers(dest="cmd", required=True)

    pa = sub.add_parser("add", help="register a freshly-installed device (hardware info)")
    pa.add_argument("--ip", default="192.168.55.1")
    pa.add_argument("--hostname")
    pa.add_argument("--model", required=True, help="device model (e.g. Jetson Orin Nano)")
    pa.add_argument("--mac")
    pa.add_argument("--ram", help="e.g. 8GB")
    pa.add_argument("--gpu", help="e.g. Orin Ampere (8 SM)")
    pa.add_argument("--module", help="module/SOM variant")
    pa.add_argument("--agent-version", help="installed edge-agent version, e.g. 1.9.38")
    pa.set_defaults(fn=cmd_add)

    pl = sub.add_parser("list")
    pl.set_defaults(fn=cmd_list)

    ps = sub.add_parser("show")
    ps.add_argument("id", type=int)
    ps.set_defaults(fn=cmd_show)

    pz = sub.add_parser("set-asset", help="record the asset number (final step) and close the job")
    pz.add_argument("id", type=int)
    pz.add_argument("asset_no")
    pz.set_defaults(fn=cmd_set_asset)

    a = p.parse_args()
    a.fn(a)


if __name__ == "__main__":
    main()
