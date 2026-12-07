"""Build a synthetic photo archive for tests and for trying the app. No real photos are involved.

    python tests/sample_archive.py <folder> [--big] [--trips] [--videos]
"""
import datetime as dt
import os
import random
import struct
import sys
from pathlib import Path

try:
    from PIL import Image
except ImportError:
    Image = None

PLACES = {"Beijing": (39.9042, 116.4074), "Delft": (52.0116, 4.3571), "Pisa": (43.7228, 10.4017),
          "Leicester": (52.6369, -1.1398), "New-York": (40.7128, -74.0060), "Kyoto": (35.0116, 135.7681)}


def _dms(value):
    value = abs(value)
    d = int(value)
    m = int((value - d) * 60)
    return (float(d), float(m), round((value - d - m / 60) * 3600, 2))


def jpeg(path: Path, taken: dt.datetime | None = None, gps=None, make="", model="", mtime: dt.datetime | None = None,
         colour=(90, 140, 150), size=(16, 12), orientation=None, fmt="JPEG"):
    """A small JPEG (or HEIC with fmt='HEIF'), with EXIF when Pillow is installed (a bare JPEG otherwise)."""
    path.parent.mkdir(parents=True, exist_ok=True)
    if Image is None:
        path.write_bytes(b"\xff\xd8\xff\xd9" + os.urandom(8))
    else:
        exif = Image.Exif()
        if make:
            exif[0x010F] = make
        if model:
            exif[0x0110] = model
        if orientation:
            exif[0x0112] = orientation
        if taken:
            exif.get_ifd(0x8769)[0x9003] = taken.strftime("%Y:%m:%d %H:%M:%S")
        if gps:
            ifd = exif.get_ifd(0x8825)
            ifd[1], ifd[2] = ("N" if gps[0] >= 0 else "S"), _dms(gps[0])
            ifd[3], ifd[4] = ("E" if gps[1] >= 0 else "W"), _dms(gps[1])
        img = Image.new("RGB", size, colour)
        img.paste(tuple(255 - c for c in colour), (0, 0, size[0] // 2, size[1] // 2))   # a corner mark
        img.save(path, fmt, exif=exif)
    stamp = (mtime or taken or dt.datetime(2021, 6, 1)).timestamp()
    os.utime(path, (stamp, stamp))


def other(path: Path, data: bytes = b"x", mtime: dt.datetime | None = None):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(data)
    if mtime:
        os.utime(path, (mtime.timestamp(), mtime.timestamp()))


class _Bits:
    """Writes the bit fields of an H.264 stream."""

    def __init__(self):
        self.out, self.acc, self.n = bytearray(), 0, 0

    def u(self, n, value):
        for i in range(n - 1, -1, -1):
            self.acc = (self.acc << 1) | ((value >> i) & 1)
            self.n += 1
            if self.n == 8:
                self.out.append(self.acc)
                self.acc = self.n = 0

    def ue(self, value):
        value += 1
        self.u(value.bit_length() - 1, 0)
        self.u(value.bit_length(), value)

    def se(self, value):
        self.ue(2 * value - 1 if value > 0 else -2 * value)

    def align(self):
        while self.n:
            self.u(1, 0)

    def stop(self):
        self.u(1, 1)
        self.align()


def _nal(header: int, payload: bytes) -> bytes:
    """One H.264 unit; a 0x03 goes in wherever the payload would look like a start code."""
    if b"\x00\x00" in payload:
        out, zeros = bytearray(), 0
        for b in payload:
            if zeros >= 2 and b <= 3:
                out.append(3)
                zeros = 0
            out.append(b)
            zeros = zeros + 1 if b == 0 else 0
        payload = bytes(out)
    return bytes([header]) + payload


def _box(kind: bytes, *parts: bytes) -> bytes:
    body = b"".join(parts)
    return struct.pack(">I4s", len(body) + 8, kind) + body


def mp4(path: Path, taken: dt.datetime | None = None, seconds: float = 2, fps: int = 5, size=(96, 64),
        colour=(90, 140, 150), gps=None, model: str = "", mtime: dt.datetime | None = None):
    """A small video that really plays (also as .mov), written without any video program: H.264 pictures
    stored uncompressed (I_PCM blocks) in an MP4 file. A light bar moves from left to right over the colour.
    `taken`, `gps` and `model` go in the way an iPhone writes them."""
    mbw, mbh = max(1, size[0] // 16), max(1, size[1] // 16)
    width, height = mbw * 16, mbh * 16
    frames = max(1, round(seconds * fps))
    r, g, b = colour
    clamp = lambda v: max(1, min(254, round(v)))           # noqa: E731  (never 0: no start codes inside a picture)
    y0 = clamp(16 + 0.257 * r + 0.504 * g + 0.098 * b)
    chroma = bytes([clamp(128 - 0.148 * r - 0.291 * g + 0.439 * b)]) * 64 + \
        bytes([clamp(128 + 0.439 * r - 0.368 * g - 0.071 * b)]) * 64

    sps = _Bits()
    sps.u(8, 66); sps.u(8, 0xC0); sps.u(8, 30)             # noqa: E702  Baseline profile, level 3.0
    sps.ue(0); sps.ue(0); sps.ue(2); sps.ue(1); sps.u(1, 0)   # noqa: E702  ids, frame numbers, picture order, 1 reference
    sps.ue(mbw - 1); sps.ue(mbh - 1)                       # noqa: E702
    sps.u(1, 1); sps.u(1, 1); sps.u(1, 0); sps.u(1, 0)     # noqa: E702  frames only, no cropping, no extras
    sps.stop()
    pps = _Bits()
    pps.ue(0); pps.ue(0); pps.u(1, 0); pps.u(1, 0); pps.ue(0); pps.ue(0); pps.ue(0)   # noqa: E702
    pps.u(1, 0); pps.u(2, 0); pps.se(0); pps.se(0); pps.se(0)                          # noqa: E702
    pps.u(1, 1); pps.u(1, 0); pps.u(1, 0)                  # noqa: E702  deblocking is switched off per picture
    pps.stop()
    sps, pps = _nal(0x67, bytes(sps.out)), _nal(0x68, bytes(pps.out))

    samples = []
    for f in range(frames):
        bar = (f * max(1, (width - 8) // max(1, frames - 1))) % max(1, width - 7)
        row = bytes(235 if bar <= x < bar + 8 else clamp(y0 - 30 + 60 * x / width) for x in range(width))
        s = _Bits()
        s.ue(0); s.ue(7); s.ue(0); s.u(4, 0); s.ue(f % 2)  # noqa: E702  first block, I picture, frame 0, picture id
        s.u(2, 0); s.se(0); s.ue(1)                        # noqa: E702
        for my in range(mbh):
            for mx in range(mbw):
                s.ue(25)                                   # this block is stored as plain samples
                s.align()
                s.out += row[mx * 16:mx * 16 + 16] * 16 + chroma
        s.stop()
        unit = _nal(0x65, bytes(s.out))
        samples.append(struct.pack(">I", len(unit)) + unit)

    scale, delta = 1000, round(1000 / fps)
    length = frames * delta
    stamp = (int(taken.timestamp()) + 2082844800) if taken else 0   # seconds since 1904
    matrix = struct.pack(">9I", 0x10000, 0, 0, 0, 0x10000, 0, 0, 0, 0x40000000)
    avcc = _box(b"avcC", bytes([1, 66, 0xC0, 30, 0xFF, 0xE1]), struct.pack(">H", len(sps)), sps,
                bytes([1]), struct.pack(">H", len(pps)), pps)
    entry = _box(b"avc1", bytes(6), struct.pack(">H", 1), bytes(16), struct.pack(">HHIIIH", width, height, 0x480000,
                 0x480000, 0, 1), bytes(32), struct.pack(">Hh", 24, -1), avcc)
    notes = []
    if taken:
        notes.append((b"\xa9day", taken.strftime("%Y-%m-%dT%H:%M:%S+0100")))
    if model:
        notes.append((b"\xa9mod", model))
    if gps:
        notes.append((b"\xa9xyz", f"{gps[0]:+08.4f}{gps[1]:+09.4f}/"))
    udta = _box(b"udta", *(_box(k, struct.pack(">HH", len(v), 0x15C7), v.encode()) for k, v in notes)) if notes else b""

    def moov(offset):
        stbl = _box(b"stbl",
                    _box(b"stsd", struct.pack(">II", 0, 1), entry),
                    _box(b"stts", struct.pack(">IIII", 0, 1, frames, delta)),
                    _box(b"stsc", struct.pack(">IIIII", 0, 1, 1, frames, 1)),
                    _box(b"stsz", struct.pack(">III", 0, 0, frames), *(struct.pack(">I", len(x)) for x in samples)),
                    _box(b"stco", struct.pack(">III", 0, 1, offset)))
        minf = _box(b"minf", _box(b"vmhd", struct.pack(">IHHHH", 1, 0, 0, 0, 0)),
                    _box(b"dinf", _box(b"dref", struct.pack(">II", 0, 1), _box(b"url ", struct.pack(">I", 1)))), stbl)
        mdia = _box(b"mdia", _box(b"mdhd", struct.pack(">IIIIIHH", 0, stamp, stamp, scale, length, 0x55C4, 0)),
                    _box(b"hdlr", struct.pack(">II4s", 0, 0, b"vide"), bytes(12), b"VideoHandler\x00"), minf)
        trak = _box(b"trak", _box(b"tkhd", struct.pack(">IIIIII", 3, stamp, stamp, 1, 0, length), bytes(8),
                                  struct.pack(">HHHH", 0, 0, 0, 0), matrix, struct.pack(">II", width << 16, height << 16)),
                    mdia)
        return _box(b"moov", _box(b"mvhd", struct.pack(">IIIIIIH", 0, stamp, stamp, scale, length, 0x10000, 0x100),
                                  bytes(10), matrix, bytes(24), struct.pack(">I", 2)), trak, udta)

    ftyp = _box(b"ftyp", b"isom", struct.pack(">I", 0x200), b"isomiso2avc1mp41")
    head = ftyp + moov(len(ftyp) + len(moov(0)) + 8)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(head + _box(b"mdat", *samples))
    when = (mtime or taken or dt.datetime(2021, 6, 1)).timestamp()
    os.utime(path, (when, when))


def build_videos(root: Path) -> Path:
    """What phase 7 has to handle: videos that play, a Live Photo (photo + clip), a video nothing can play."""
    month = root / "2022" / "2022_06"
    mp4(month / "2022_06_18_101500_iphone13pro_Pisa.mp4", dt.datetime(2022, 6, 18, 10, 15), seconds=3,
        colour=(40, 120, 190), gps=PLACES["Pisa"], model="iPhone 13 Pro")
    mp4(month / "2022_06_18_180000_iphone13pro.mov", dt.datetime(2022, 6, 18, 18), seconds=65, fps=1, size=(64, 48),
        colour=(200, 110, 60), model="iPhone 13 Pro")
    jpeg(month / "2022_06_19_090000_iphone13pro.jpg", dt.datetime(2022, 6, 19, 9), PLACES["Pisa"], "Apple",
         "iPhone 13 Pro", colour=(70, 160, 90), size=(400, 300))
    mp4(month / "2022_06_19_090000_iphone13pro.mov", dt.datetime(2022, 6, 19, 9), seconds=2, colour=(70, 160, 90),
        model="iPhone 13 Pro")                             # same name as the photo: its Live Photo clip
    other(month / "2022_06_20_120000_canon.avi", b"RIFF\x00\x00\x00\x00AVI not really", dt.datetime(2022, 6, 20, 12))
    return root


def build(root: Path) -> Path:
    """The small archive the unit tests rely on: every naming and dating case once."""
    t = dt.datetime(2019, 11, 12, 14, 30, 5)
    month = root / "2019" / "2019_11"
    jpeg(month / "2019_11_12_143005_canon_Beijing.jpg", t, PLACES["Beijing"], "Canon", "Canon EOS 700D")
    other(month / "2019_11_12_143005_canon_Beijing.cr2", b"not a real raw file", t)
    jpeg(month / "2019_11_12_150000_iphone13pro.jpg", t.replace(hour=15, minute=0, second=0), PLACES["Beijing"],
         "Apple", "iPhone 13 Pro")
    jpeg(month / "2019_11_00_000000_canon_Pisa_2.jpg", None, None, mtime=dt.datetime(2019, 11, 20))
    other(month / "2019_11_12_160000_iphone13pro.mov", b"\x00\x00\x00\x08free", t)
    other(month / "IMG_0003.AAE", b"<plist/>", t)
    delft = root / "2014" / "2014_08_19 Delft"
    jpeg(delft / "IMG_0001.jpg", dt.datetime(2014, 8, 19, 10, 0, 0), None, "Canon", "Canon PowerShot S95")
    jpeg(delft / "IMG_0002.jpg", None, None, mtime=dt.datetime(2015, 1, 3))
    jpeg(root / "Backup Huawei P9" / "IMG_20180512_143005.jpg", None, None, mtime=dt.datetime(2020, 2, 2))
    jpeg(root / "2020" / "_undated" / "scan.jpg", None, None, mtime=dt.datetime(2021, 3, 3))
    other(root / "notes.pdf", b"%PDF-1.4")
    jpeg(root / "_incoming" / "half.jpg")                 # the import tool's own folder: must be skipped
    other(root / "_manifest.sqlite", b"sqlite")
    return root


def build_library_extras(root: Path, heic: bool = True) -> Path:
    """The cases the Library has to handle: a large photo, a rotated one, HEIC, RAW alone, a Live Photo."""
    month = root / "2021" / "2021_05"
    jpeg(month / "2021_05_05_120000_canon_Kyoto.jpg", dt.datetime(2021, 5, 5, 12), PLACES["Kyoto"], "Canon",
         "Canon EOS 700D", size=(800, 600))
    jpeg(month / "2021_05_04_120000_canon_Kyoto.jpg", dt.datetime(2021, 5, 4, 12), None, "Canon", "Canon EOS 700D",
         size=(600, 400), orientation=6)                   # stored sideways, shown upright
    jpeg(month / "2021_05_03_120000_iphone13pro.jpg", dt.datetime(2021, 5, 3, 12), PLACES["Kyoto"], "Apple",
         "iPhone 13 Pro", size=(400, 300))
    other(month / "2021_05_03_120000_iphone13pro.mov", b"\x00\x00\x00\x08free", dt.datetime(2021, 5, 3, 12))
    other(month / "2021_05_02_090000_canon.cr2", b"raw without a jpg", dt.datetime(2021, 5, 2, 9))
    if heic:
        jpeg(month / "2021_05_01_101500_iphone13pro_Kyoto.heic", dt.datetime(2021, 5, 1, 10, 15), None, "Apple",
             "iPhone 13 Pro", size=(480, 360), fmt="HEIF")
    return root


def build_big(root: Path, seed: int = 7) -> Path:
    """A few hundred files over 2009-2026, for looking at the Home page and the Library."""
    build(root)
    try:
        import pillow_heif
        pillow_heif.register_heif_opener()
        build_library_extras(root, heic=True)
    except ImportError:
        build_library_extras(root, heic=False)
    rnd = random.Random(seed)
    sources = [("canon", "Canon", "Canon EOS 700D"), ("iphone13pro", "Apple", "iPhone 13 Pro"),
               ("huaweip9", "HUAWEI", "EVA-L09"), ("drone", "DJI", "FC220")]
    for year in range(2009, 2027):
        for i in range(rnd.randint(6, 34)):
            t = dt.datetime(year, rnd.randint(1, 12), rnd.randint(1, 28), rnd.randint(7, 21), rnd.randint(0, 59),
                            rnd.randint(1, 59))
            if t > dt.datetime.now():
                continue
            src, make, model = rnd.choice(sources)
            place = rnd.choice(list(PLACES))
            has_gps = src != "canon" and rnd.random() < 0.5
            if year < 2023 or rnd.random() < 0.7:        # already renamed by the organiser
                label = f"_{place}" if rnd.random() < 0.65 else ""
                name = f"{t:%Y_%m_%d_%H%M%S}_{src}{label}"
                folder = root / f"{year}" / f"{year}_{t.month:02d}"
            else:                                        # still in an old-style day folder
                name = f"IMG_{rnd.randint(1000, 9999)}"
                folder = root / f"{year}" / f"{t:%Y_%m_%d} {place}"
            if rnd.random() < 0.06:
                other(folder / f"{name}.mov", b"\x00\x00\x00\x08free", t)
            else:
                colour = (rnd.randint(40, 215), rnd.randint(40, 215), rnd.randint(40, 215))
                shape = rnd.choice([(480, 360), (360, 480), (640, 360)])
                jpeg(folder / f"{name}.jpg", t, PLACES[place] if has_gps else None, make, model, colour=colour,
                     size=shape)
    return root


def build_trips(root: Path) -> Path:
    """A year and a half seen from a home in Pisa: three trips, a day out, and a long stay in Leicester."""
    def shot(day: dt.date, hour: int, place: str | None, how: str = "gps", src: str = "iphone13pro", minute: int = 0):
        """how: 'gps' = position in the file, 'label' = place in the name only, 'none' = no position at all."""
        t = dt.datetime(day.year, day.month, day.day, hour, minute, 0)
        make, model = ("Apple", "iPhone 13 Pro") if src == "iphone13pro" else ("Canon", "Canon EOS 700D")
        label = f"_{place}" if how == "label" else ""
        colour = ((day.toordinal() * 37) % 200 + 30, (hour * 23) % 200 + 30, (day.day * 11 + minute) % 200 + 30)
        jpeg(root / f"{t:%Y}" / f"{t:%Y_%m}" / f"{t:%Y_%m_%d_%H%M%S}_{src}{label}.jpg", t,
             PLACES[place] if how == "gps" else None, make, model, colour=colour, size=(320, 240))

    d = dt.date
    for day in (d(2023, 3, 1), d(2023, 3, 10), d(2023, 4, 2), d(2023, 5, 16), d(2023, 7, 20), d(2023, 12, 24)):
        shot(day, 10, "Pisa")                              # ordinary days at home
        shot(day, 11, "Pisa", "label", "canon")
    # Beijing, 10 to 14 May 2023: leaves home in the morning, no photos on the 13th
    shot(d(2023, 5, 10), 7, "Pisa")
    shot(d(2023, 5, 10), 21, "Beijing")
    for day in (d(2023, 5, 11), d(2023, 5, 12)):
        shot(day, 9, "Beijing")
        shot(day, 15, "Beijing", "label", "canon")
    shot(d(2023, 5, 12), 12, None, "none")                 # a photo without any position still belongs to the trip
    t = dt.datetime(2023, 5, 12, 20, 0, 0)                 # a label that is not a place, on a photo with GPS
    jpeg(root / "2023" / "2023_05" / "2023_05_12_200000_iphone13pro_Marco-birthday.jpg", t, PLACES["Beijing"],
         "Apple", "iPhone 13 Pro", size=(320, 240))
    shot(d(2023, 5, 14), 10, "Beijing", "label", "canon")
    # Kyoto, 1 to 3 August 2023: GPS only, no names in the files
    for i, day in enumerate((d(2023, 8, 1), d(2023, 8, 2), d(2023, 8, 3))):
        shot(day, 9 + i, "Kyoto")
    shot(d(2023, 9, 9), 12, "Delft")                       # a day out: one day is not a trip
    # New York, 1 and 2 November 2023; home on the 3rd; one more day there on the 4th
    shot(d(2023, 11, 1), 10, "New-York")
    shot(d(2023, 11, 2), 10, "New-York", "label", "canon")
    shot(d(2023, 11, 3), 10, "Pisa")
    shot(d(2023, 11, 4), 10, "New-York")
    # Leicester, 5 January to 21 March 2024: a photo every third day, so it reads as one very long trip
    day = d(2024, 1, 5)
    while day <= d(2024, 3, 21):
        shot(day, 13, "Leicester")
        day += dt.timedelta(days=3)
    return root


def textured(path: Path, seed: int, size=(640, 480), quality=90):
    """A picture with something in it (the other sample photos are plain blocks of colour). Needs Pillow."""
    rnd = random.Random(seed)
    path.parent.mkdir(parents=True, exist_ok=True)
    im = Image.frombytes("RGB", (8, 6), bytes(rnd.randrange(256) for _ in range(8 * 6 * 3)))
    im.resize(size, Image.Resampling.BICUBIC).save(path, "JPEG", quality=quality)


def build_duplicates(root: Path) -> Path:
    """What phase 9c has to find: a photo with two exact copies and the same picture saved again smaller,
    a second pair of exact copies, a second pair of look-alikes, and a picture on its own."""
    import shutil
    month = root / "2023" / "2023_05"
    textured(month / "2023_05_01_100000_canon.jpg", 1)
    shutil.copy2(month / "2023_05_01_100000_canon.jpg", month / "2023_05_01_100000_canon_2.jpg")
    shutil.copy2(month / "2023_05_01_100000_canon.jpg", month / "2023_05_01_100000_canon_3.jpg")
    textured(month / "2023_05_01_100500_unknown.jpg", 1, (320, 240), 60)
    textured(month / "2023_05_02_090000_canon.jpg", 2)
    textured(month / "2023_05_06_120000_iphone13pro.jpg", 5, (800, 600))
    shutil.copy2(month / "2023_05_06_120000_iphone13pro.jpg", month / "2023_05_06_120000_iphone13pro_2.jpg")
    textured(month / "2023_05_07_180000_canon.jpg", 6, (800, 600))
    textured(month / "2023_05_07_180200_unknown.jpg", 6, (400, 300), 50)
    return root


if __name__ == "__main__":
    target = Path(sys.argv[1])
    (build_big if "--big" in sys.argv else build)(target)
    if "--trips" in sys.argv:
        build_trips(target)
    if "--videos" in sys.argv:
        build_videos(target)
    if "--dups" in sys.argv:
        build_duplicates(target)
    print("Sample archive written to", target)
