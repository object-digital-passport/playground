"""Restore the bounded ZIP subset written by the Localnet fixture exporter."""
import re
import shutil
import stat
import struct
import sys
from pathlib import Path
from zipfile import ZIP_STORED, ZipFile, is_zipfile

MIB = 1024 ** 2
ROOTS = {"passport.json", "generation.json", "receipt.json", "manifest.json"}
PAYLOAD = re.compile(r"files/[0-9a-f]{64}", re.ASCII)
EOCD = struct.Struct("<4s4H2IH")
LOCAL = struct.Struct("<4s5H3I2H")


def require(condition, message):
    if not condition:
        raise ValueError(message)


def check_end_record(handle):
    length = handle.seek(0, 2)
    require(EOCD.size <= length <= 520 * MIB, "ZIP file exceeds envelope limits")
    handle.seek(-EOCD.size, 2)
    signature, disk, central_disk, disk_count, count, size, start, comment = EOCD.unpack(handle.read())
    require(signature == b"PK\x05\x06" and not comment and not disk and not central_disk,
            "Expected a single-volume ZIP with no archive comment")
    require(disk_count == count and 4 <= count <= 1000, "ZIP entry count outside limits")
    require(size <= 8 * MIB and start + size == length - EOCD.size, "Invalid central directory")
    return count, start


def check_member(handle, member, start):
    name = member.orig_filename
    require(name in ROOTS or PAYLOAD.fullmatch(name), "Unexpected archive path")
    require(stat.S_IFMT(member.external_attr >> 16) in (0, stat.S_IFREG)
            and not member.external_attr & 0x10, "Expected a regular file")
    require(not member.flag_bits & 1, "Encrypted ZIP entries are unsupported")
    require(member.compress_type == ZIP_STORED and not member.flag_bits & ~0x800,
            "Expected stored ZIP entries with explicit sizes")
    limit = MIB if name in ROOTS else 256 * MIB
    require(member.file_size <= limit and member.compress_size == member.file_size, "Invalid ZIP entry size")

    offset = member.header_offset
    require(0 <= offset <= start - LOCAL.size, "Invalid local header offset")
    handle.seek(offset)
    signature, _, flags, method, _, _, crc, compressed, size, name_length, extra_length = LOCAL.unpack(
        handle.read(LOCAL.size))
    require((signature, flags, method, crc, compressed, size) ==
            (b"PK\x03\x04", member.flag_bits, member.compress_type, member.CRC,
             member.compress_size, member.file_size), "Local and central ZIP headers disagree")
    require(name_length == len(name) and handle.read(name_length) == name.encode("ascii"),
            "Local and central ZIP names disagree")
    return offset + LOCAL.size + name_length + extra_length + compressed


def restore(source, target):
    with source.open("rb") as handle:
        count, start = check_end_record(handle)
        with ZipFile(handle) as archive:
            members = sorted(archive.infolist(), key=lambda entry: entry.header_offset)
            require(len(members) == count, "Central directory entry count mismatch")
            require(sum(member.file_size for member in members) <= 512 * MIB, "Archive exceeds 512 MiB")
            names = {member.orig_filename for member in members}
            require(len(names) == count, "Duplicate archive path")
            require(ROOTS <= names, "Missing bundle root document")
            offset = 0
            for member in members:
                require(member.header_offset == offset, "Overlapping or noncontiguous ZIP entries")
                offset = check_member(handle, member, start)
            require(offset == start, "ZIP entries do not end at the central directory")

            (target / "files").mkdir()
            for member in members:
                destination = target / member.orig_filename
                with archive.open(member) as payload, destination.open("xb") as output:
                    shutil.copyfileobj(payload, output, 64 * 1024)
                if member.orig_filename not in ROOTS:
                    check_payload(destination)


def check_payload(path):
    with path.open("rb") as payload:
        magic = payload.read(4)
    require(magic not in (b"PK\x03\x04", b"PK\x05\x06", b"PK\x07\x08") and
            not is_zipfile(path), "Nested ZIP payload")


def pack(source, output):
    payloads = sorted((source / "files").iterdir())
    for payload in payloads:
        check_payload(payload)
    with ZipFile(output, "x", allowZip64=False) as archive:
        for entry in [*(source / root for root in sorted(ROOTS)), *payloads]:
            archive.write(entry, entry.relative_to(source).as_posix())


if __name__ == "__main__":
    try:
        action, source, target = sys.argv[1:]
        require(action in ("pack", "restore"), "Unknown ZIP operation")
        (pack if action == "pack" else restore)(Path(source), Path(target))
    except Exception as error:
        sys.exit(str(error))
