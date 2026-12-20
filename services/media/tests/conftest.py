import os
import shutil
import subprocess
from pathlib import Path

import pytest

os.environ.setdefault("INTERNAL_SERVICE_TOKEN", "test-internal-token-0123456789")
SAMPLES = Path(__file__).parent / "fixtures"
SAMPLES.mkdir(exist_ok=True)


@pytest.fixture(scope="session")
def media_server():
    """Serves fixture files over HTTP, the same way the API exposes signed storage URLs."""
    if shutil.which("ffmpeg") and not (SAMPLES / "clip.mp4").exists():
        subprocess.run(["ffmpeg", "-v", "error", "-y", "-f", "lavfi", "-i", "testsrc=duration=4:size=320x240:rate=25",
                        "-f", "lavfi", "-i", "sine=frequency=440:duration=4", "-c:v", "libx264", "-preset", "ultrafast",
                        "-c:a", "aac", "-shortest", str(SAMPLES / "clip.mp4")], check=True)
    (SAMPLES / "not-a-video.mp4").write_text("this is plain text pretending to be a video")
    from tests.range_server import serve
    srv, url = serve(str(SAMPLES))
    yield url
    srv.shutdown()


@pytest.fixture()
def client():
    from fastapi.testclient import TestClient
    from app import main
    main.TOKEN = os.environ["INTERNAL_SERVICE_TOKEN"]
    main._jobs.clear()
    return TestClient(main.app, headers={"x-internal-token": main.TOKEN})
