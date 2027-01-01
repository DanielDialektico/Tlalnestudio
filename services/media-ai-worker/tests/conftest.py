import os

# TestClient se presenta con el host "testserver".
os.environ["TLALNE_ALLOWED_HOSTS"] = "testserver"
os.environ.pop("TLALNE_WORKER_TOKEN", None)
