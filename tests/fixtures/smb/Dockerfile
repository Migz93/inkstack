FROM debian:bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends samba python3 \
    && rm -rf /var/lib/apt/lists/*
RUN useradd -M -s /usr/sbin/nologin fixture \
    && printf '%s\n%s\n' 'disposable-smb-test-pass' 'disposable-smb-test-pass' | smbpasswd -s -a fixture
RUN mkdir -p '/srv/smb/Album #1' && python3 - <<'PY'
import pathlib, struct, zlib
root = pathlib.Path('/srv/smb/Album #1')
def chunk(tag, data):
    return struct.pack('!I', len(data)) + tag + data + struct.pack('!I', zlib.crc32(tag + data))
def photo(name, width, height, colour):
    header = struct.pack('!IIBBBBB', width, height, 8, 2, 0, 0, 0)
    pixels = (bytes([0]) + bytes(colour) * width) * height
    (root/name).write_bytes(bytes.fromhex('89504e470d0a1a0a') + chunk(b'IHDR', header) +
                            chunk(b'IDAT', zlib.compress(pixels)) + chunk(b'IEND', b''))
photo('a red #;%.png', 12, 24, [255, 0, 0])
photo('b green.png', 24, 12, [0, 255, 0])
photo('c blue.png', 12, 24, [0, 0, 255])
PY
COPY <<'EOF' /etc/samba/fixture.conf
[global]
  server role = standalone server
  security = user
  map to guest = Never
  server min protocol = SMB2
  server signing = mandatory
  smb ports = 445
  load printers = no
  printing = bsd
[photos]
  path = /srv/smb
  valid users = fixture
  read only = yes
  browseable = yes
EOF
CMD ["smbd", "--foreground", "--no-process-group", "--configfile=/etc/samba/fixture.conf"]
