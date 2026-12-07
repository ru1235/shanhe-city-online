from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile


ROOT = Path(__file__).resolve().parent
PUBLIC = ROOT / "public"
ZIP = ROOT / "shanhe-city-online-pages.zip"

worker = (ROOT / "rooms.mjs").read_text(encoding="utf-8")
before, separator, after = worker.rpartition("export default {")
assert separator, "Missing worker request handler"
pages_worker = before + "const roomsWorker = {" + after + """

export default {
  fetch(request, env, context) {
    const path = new URL(request.url).pathname;
    if (path.startsWith('/api/')) return roomsWorker.fetch(request, env, context);
    return env.ASSETS.fetch(request);
  },
};
"""

with ZipFile(ZIP, "w", compression=ZIP_DEFLATED, compresslevel=8) as archive:
    for asset in PUBLIC.iterdir():
        if asset.is_file():
            archive.write(asset, asset.name)
    archive.writestr("_worker.js", pages_worker)
    archive.writestr("_routes.json", '{"version":1,"include":["/api/*"],"exclude":[]}')

with ZipFile(ZIP) as archive:
    assert archive.testzip() is None
    assert {"index.html", "card-art.jpg", "_worker.js", "_routes.json"} <= set(archive.namelist())
    print(f"Verified Pages ZIP: {len(archive.namelist())} entries, {ZIP.stat().st_size} bytes.")
