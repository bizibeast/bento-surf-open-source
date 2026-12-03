"""Test onboarding activation without hosted data, credentials or paid calls.

Uses the same local PostgreSQL discovery as test-home-weekly-pulse-db.py.
"""
import glob
import os
from pathlib import Path
import shutil
import subprocess
import tempfile

root = Path(__file__).resolve().parent.parent
configured = os.environ.get("BENTO_POSTGRES_BIN")
candidates = [shutil.which("initdb"), *sorted(glob.glob("/usr/lib/postgresql/*/bin/initdb")), "/opt/homebrew/opt/postgresql@17/bin/initdb"]
pgbin = Path(configured) if configured else next((Path(path).parent for path in candidates if path and Path(path).is_file()), Path("/nonexistent"))
if not (pgbin / "initdb").is_file():
    raise SystemExit("PostgreSQL tools are required; set BENTO_POSTGRES_BIN.")

with tempfile.TemporaryDirectory(prefix="bento-onboarding-timezone-") as temporary:
    directory = Path(temporary)
    database = directory / "data"
    subprocess.run([str(pgbin / "initdb"), "-D", str(database), "-U", "postgres", "-A", "trust", "--no-locale"], check=True, stdout=subprocess.DEVNULL)
    started = False
    command = [str(pgbin / "psql"), "-h", temporary, "-p", "55450", "-U", "postgres", "-d", "postgres", "-At", "-v", "ON_ERROR_STOP=1"]
    def sql(query):
        subprocess.run(command, input=query, text=True, check=True, stdout=subprocess.DEVNULL)
    try:
        subprocess.run([str(pgbin / "pg_ctl"), "-D", str(database), "-l", str(directory / "postgres.log"), "-o", f"-F -k {temporary} -h '' -p 55450", "-w", "start"], check=True, stdout=subprocess.DEVNULL)
        started = True
        sql("create role anon; create role authenticated; create role service_role;")
        sql((root / "scripts/fixtures/onboarding-timezone-schema.sql").read_text())
        migration = (root / "supabase/migrations/20261202195000_preserve_onboarding_workspace_timezone.sql").read_text()
        sql(migration)
        sql(migration)
        sql((root / "scripts/fixtures/onboarding-timezone.sql").read_text())
        print("Onboarding timezone SQL passed: saved India, stale briefs, browser detection, posting defaults, explicit UTC, automatic mode, later settings, repeat activation and role permissions.")
    finally:
        if started:
            subprocess.run([str(pgbin / "pg_ctl"), "-D", str(database), "-m", "immediate", "-w", "stop"], check=True, stdout=subprocess.DEVNULL)
