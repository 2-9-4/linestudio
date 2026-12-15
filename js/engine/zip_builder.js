(function () {
  var textEncoder = new TextEncoder();
  var crcTable = null;

  function getCRCTable() {
    if (crcTable) return crcTable;
    crcTable = new Uint32Array(256);
    for (var i = 0; i < 256; i += 1) {
      var c = i;
      for (var j = 0; j < 8; j += 1) {
        c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
      }
      crcTable[i] = c >>> 0;
    }
    return crcTable;
  }

  function crc32(bytes) {
    var table = getCRCTable();
    var crc = 0xffffffff;
    for (var i = 0; i < bytes.length; i += 1) {
      crc = table[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
    }
    return (crc ^ 0xffffffff) >>> 0;
  }

  function encodeUint16(value) {
    var bytes = new Uint8Array(2);
    var view = new DataView(bytes.buffer);
    view.setUint16(0, value, true);
    return bytes;
  }

  function encodeUint32(value) {
    var bytes = new Uint8Array(4);
    var view = new DataView(bytes.buffer);
    view.setUint32(0, value >>> 0, true);
    return bytes;
  }

  function getDosDateTime(date) {
    var year = Math.max(1980, date.getFullYear());
    var dosTime = ((date.getHours() & 0x1f) << 11) |
      ((date.getMinutes() & 0x3f) << 5) |
      Math.floor(date.getSeconds() / 2);
    var dosDate = (((year - 1980) & 0x7f) << 9) |
      (((date.getMonth() + 1) & 0x0f) << 5) |
      (date.getDate() & 0x1f);
    return { time: dosTime, date: dosDate };
  }

  function concatChunks(chunks, totalLength) {
    var combined = new Uint8Array(totalLength);
    var offset = 0;
    for (var i = 0; i < chunks.length; i += 1) {
      combined.set(chunks[i], offset);
      offset += chunks[i].length;
    }
    return combined;
  }

  function decodeBase64ToBytes(base64Str) {
    var binaryString = atob(base64Str);
    var bytes = new Uint8Array(binaryString.length);
    for (var i = 0; i < binaryString.length; i += 1) {
      bytes[i] = binaryString.charCodeAt(i);
    }
    return bytes;
  }

  function buildZipArchive(files) {
    if (!Array.isArray(files) || files.length === 0) {
      return new Blob([], { type: "application/zip" });
    }

    var archiveDate = getDosDateTime(new Date());
    var localChunks = [];
    var centralChunks = [];
    var localOffset = 0;

    for (var i = 0; i < files.length; i += 1) {
      var file = files[i];
      var nameBytes = textEncoder.encode(file.name);
      var dataBytes;
      if (file.base64) {
        dataBytes = decodeBase64ToBytes(file.data);
      } else {
        dataBytes = typeof file.data === "string" ? textEncoder.encode(file.data) : file.data;
      }
      var crc = crc32(dataBytes);

      var localHeader = concatChunks([
        encodeUint32(0x04034b50),
        encodeUint16(20),
        encodeUint16(0),
        encodeUint16(0),
        encodeUint16(archiveDate.time),
        encodeUint16(archiveDate.date),
        encodeUint32(crc),
        encodeUint32(dataBytes.length),
        encodeUint32(dataBytes.length),
        encodeUint16(nameBytes.length),
        encodeUint16(0),
        nameBytes
      ], 30 + nameBytes.length);

      localChunks.push(localHeader, dataBytes);

      var centralHeader = concatChunks([
        encodeUint32(0x02014b50),
        encodeUint16(20),
        encodeUint16(20),
        encodeUint16(0),
        encodeUint16(0),
        encodeUint16(archiveDate.time),
        encodeUint16(archiveDate.date),
        encodeUint32(crc),
        encodeUint32(dataBytes.length),
        encodeUint32(dataBytes.length),
        encodeUint16(nameBytes.length),
        encodeUint16(0),
        encodeUint16(0),
        encodeUint16(0),
        encodeUint16(0),
        encodeUint32(0),
        encodeUint32(localOffset),
        nameBytes
      ], 46 + nameBytes.length);

      centralChunks.push(centralHeader);
      localOffset += localHeader.length + dataBytes.length;
    }

    var centralSize = 0;
    for (var j = 0; j < centralChunks.length; j += 1) {
      centralSize += centralChunks[j].length;
    }

    var endRecord = concatChunks([
      encodeUint32(0x06054b50),
      encodeUint16(0),
      encodeUint16(0),
      encodeUint16(files.length),
      encodeUint16(files.length),
      encodeUint32(centralSize),
      encodeUint32(localOffset),
      encodeUint16(0)
    ], 22);

    return new Blob(localChunks.concat(centralChunks, [endRecord]), { type: "application/zip" });
  }

  window.buildZipArchive = buildZipArchive;
})();
