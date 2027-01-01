"""Inspect the GL.iNet IPK without installing or executing its contents."""
import gzip
import json
import sys
import tarfile
from pathlib import Path

root = Path(__file__).resolve().parents[1]
expected = {
    "usr/bin/starlink-dish": "output/starlink-dish",
    "usr/lib/oui-httpd/rpc/starlink": "files/oui-rpc-starlink.lua",
    "usr/libexec/rpcd/starlink": "files/luci.starlink-panel",
    "usr/libexec/rpcd/luci.starlink-panel": "files/luci.starlink-panel",
    "usr/share/rpcd/acl.d/starlink.json": "files/starlink-acl.json",
    "usr/share/rpcd/acl.d/luci-app-starlink-panel.json": "files/luci-app-starlink-panel-acl.json",
    "usr/share/luci/menu.d/luci-app-starlink-panel.json": "files/luci-app-starlink-panel-menu.json",
    "usr/share/oui/menu.d/starlink.json": "files/starlink-oui-menu.json",
    "www/luci-static/resources/view/starlink-panel/status.js": "files/status.js",
    "www/views/gl-sdk4-ui-starlink.common.js.gz": "files/gl-sdk4-ui-starlink.common.js",
}

with tarfile.open(sys.argv[1]) as package:
    with tarfile.open(fileobj=package.extractfile("./control.tar.gz")) as control:
        metadata = control.extractfile("./control").read()
        assert b"Architecture: aarch64_cortex-a53" in metadata
        script = control.extractfile("./postinst-pkg").read()
        assert b'"$IPKG_INSTROOT"' in script and b'install-grpcurl' not in script
    with tarfile.open(fileobj=package.extractfile("./data.tar.gz")) as data:
        for entry in data:
            if entry.isdir():
                continue
            name = entry.name.removeprefix("./")
            original = root / expected.pop(name)
            content = data.extractfile(entry).read()
            if name.endswith(".gz"):
                content = gzip.decompress(content)
            if name.endswith(".json"):
                json.loads(content)
            if name.startswith(("usr/bin/", "usr/libexec/")):
                assert entry.mode & 0o111, name
            assert content == original.read_bytes(), name
            assert b"disable_hw_offloading" not in content, name
        assert not expected, expected
print("IPK matches the local build and sources")
