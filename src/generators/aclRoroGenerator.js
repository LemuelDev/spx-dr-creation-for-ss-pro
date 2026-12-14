const fsp = require("fs/promises");
const os = require("os");
const path = require("path");
const { execFile } = require("child_process");
const { promisify } = require("util");
const ExcelJS = require("exceljs");
const JSZip = require("jszip");
const { PDFDocument } = require("pdf-lib");

const ivsiMap = require("../services/ivsiMap");
const { ACL_RORO_MAP } = require("../services/aclRoroMap");

const execFileAsync = promisify(execFile);
const MAX_LINE_CHARS = 35;
const MAX_ADDR_LINES = 5;
const LINES_PER_ITEM_BOX = 25;
const IVSI_DESC_START_ROW = 37;
const IVSI_CHECK_COLS = ["A", "B", "C", "D", "E", "F", "G"];
const IVSI_DESC_COLS = ["D", "E", "F", "G"];
const IVSI_UNIT_COORDS = ["C38", "C58", "C68"];
const ITEMS_OVERFLOW_PDF_NAME = "items_page2.pdf";

const NUMBER_WORDS = {
  1: "ONE",
  2: "TWO",
  3: "THREE",
  4: "FOUR",
  5: "FIVE",
  6: "SIX",
  7: "SEVEN",
  8: "EIGHT",
  9: "NINE",
  10: "TEN",
  11: "ELEVEN",
  12: "TWELVE",
  13: "THIRTEEN",
  14: "FOURTEEN",
  15: "FIFTEEN",
  16: "SIXTEEN",
  17: "SEVENTEEN",
  18: "EIGHTEEN",
  19: "NINETEEN",
  20: "TWENTY",
};

const INVALID_TOKENS = new Set([
  "",
  "[OBJECT OBJECT]",
  "#N/A",
  "#REF!",
  "#VALUE!",
  "#NAME?",
  "#NUM!",
  "#DIV/0!",
  "#NULL!",
]);

function sanitizeFileToken(val) {
  return String(val || "")
    .replace(/[<>:"/\\|?*\x00-\x1F]/g, "-")
    .replace(/\s+/g, " ")
    .trim();
}

function unwrapExcelCellValue(value) {
  if (value === null || value === undefined) return "";
  if (typeof value !== "object") return String(value);

  if (Array.isArray(value.richText)) {
    let out = "";
    for (let i = 0; i < value.richText.length; i++) {
      const part = value.richText[i];
      out += unwrapExcelCellValue(
        part && part.text !== undefined ? part.text : part
      );
    }
    return out;
  }
  if (value.error !== undefined) return "";
  if (value.result !== undefined) return unwrapExcelCellValue(value.result);
  if (typeof value.text === "string") return value.text;
  return "";
}

function sanitizeAscii(value, { keepTrailingColon = false } = {}) {
  const raw = unwrapExcelCellValue(value);
  if (!raw) return "";

  const stripPattern = keepTrailingColon ? /[\s,]+$/g : /[\s,:]+$/g;

  const cleaned = raw
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\u00A0/g, " ")
    .replace(/[“”]/g, '"')
    .replace(/[‘’]/g, "'")
    .replace(/[–—]/g, "-")
    .replace(/[^\x20-\x7E]/g, " ")
    .replace(/\s+/g, " ")
    .replace(stripPattern, "")
    .trim()
    .toUpperCase();

  if (INVALID_TOKENS.has(cleaned) || /^#+$/.test(cleaned)) {
    return "";
  }

  return cleaned;
}

function normalizeValue(val, { keepDecimals = null, keepAsString = true } = {}) {
  if (val === undefined || val === null) return "";
  if (typeof val === "number") {
    if (!Number.isFinite(val)) return "";
    return keepDecimals != null ? Number(val.toFixed(keepDecimals)) : val;
  }
  const str = sanitizeAscii(String(val).replace(/^'+/, ""), {
    keepTrailingColon: true,
  });
  if (!str) return "";
  if (!keepAsString && /^[+-]?(\d+\.?\d*|\.\d+)$/.test(str)) {
    const num = Number(str);
    if (Number.isFinite(num)) {
      return keepDecimals != null ? Number(num.toFixed(keepDecimals)) : num;
    }
  }
  return str;
}

function formatUnitsInWords(noUnits, unitType = "UNIT") {
  const n = parseInt(String(noUnits || "").trim(), 10);
  if (!Number.isFinite(n) || n <= 0) return "ONE (1) UNIT(S) ONLY";
  const word = NUMBER_WORDS[n] || String(n);
  const cleanType = sanitizeAscii(unitType) || "UNIT";
  const label = cleanType === "PACKAGES" ? "PACKAGE(S)" : "UNIT(S)";
  return `${word} (${n}) ${label} ONLY`;
}

function toSixDigitHsCode(rawHsCode) {
  if (rawHsCode === null || rawHsCode === undefined) return "";
  const digitsOnly = sanitizeAscii(rawHsCode).replace(/\D+/g, "");
  return digitsOnly ? digitsOnly.slice(0, 6) : "";
}

function wrapSingleLineMaxChars(text, maxLen = MAX_LINE_CHARS) {
  const clean = sanitizeAscii(text, { keepTrailingColon: true });
  if (!clean) return [""];
  if (clean.length <= maxLen) return [clean];

  const wrapped = [];
  const words = clean.split(" ");
  let current = "";

  for (let w = 0; w < words.length; w++) {
    const word = words[w];
    if (word.length > maxLen) {
      if (current) {
        wrapped.push(current);
        current = "";
      }
      for (let i = 0; i < word.length; i += maxLen) {
        const chunk = word.slice(i, i + maxLen);
        if (chunk.length === maxLen) {
          wrapped.push(chunk);
        } else {
          current = chunk;
        }
      }
      continue;
    }

    if (!current) {
      current = word;
    } else if (current.length + 1 + word.length <= maxLen) {
      current += ` ${word}`;
    } else {
      wrapped.push(current);
      current = word;
    }
  }

  if (current) wrapped.push(current);
  return wrapped.length > 0 ? wrapped : [""];
}

function collectWrappedLines(input, maxLen = MAX_LINE_CHARS) {
  const sourceList = Array.isArray(input) ? input : [input];
  const allLines = [];
  for (let i = 0; i < sourceList.length; i++) {
    const chunks = wrapSingleLineMaxChars(sourceList[i], maxLen);
    for (let j = 0; j < chunks.length; j++) {
      allLines.push(chunks[j]);
    }
  }
  return allLines;
}

function toLinesMaxChars(input, maxLines, maxLen = MAX_LINE_CHARS) {
  const lines = new Array(maxLines).fill("");
  const wrapped = collectWrappedLines(input, maxLen);
  const limit = Math.min(maxLines, wrapped.length);
  for (let i = 0; i < limit; i++) {
    lines[i] = wrapped[i];
  }
  return lines;
}

function appendMarker(line, marker = "*", maxLen = MAX_LINE_CHARS) {
  const cleanMarker = String(marker || "*").trim();
  const base = String(line || "").trim();
  if (!base) return cleanMarker;
  const candidate = `${base} ${cleanMarker}`;
  if (candidate.length <= maxLen) return candidate;
  const trimmedBase = base
    .slice(0, Math.max(0, maxLen - cleanMarker.length - 1))
    .trim();
  return trimmedBase ? `${trimmedBase} ${cleanMarker}` : cleanMarker;
}

function processPartyLines(rawCols, overflowMarker = "*") {
  const cols = Array.isArray(rawCols) ? rawCols : [];
  const nameLines = toLinesMaxChars(cols.slice(0, 1), 2);

  const rawAddrLines = collectWrappedLines(cols.slice(1));
  const addrWrapped = [];
  for (let i = 0; i < rawAddrLines.length; i++) {
    if (rawAddrLines[i] !== "") addrWrapped.push(rawAddrLines[i]);
  }

  const addressLines = new Array(MAX_ADDR_LINES).fill("");
  const overflowLines = [];

  if (addrWrapped.length <= MAX_ADDR_LINES) {
    for (let i = 0; i < addrWrapped.length; i++) {
      addressLines[i] = addrWrapped[i];
    }
  } else {
    for (let i = 0; i < MAX_ADDR_LINES; i++) {
      addressLines[i] = addrWrapped[i];
    }
    addressLines[MAX_ADDR_LINES - 1] = appendMarker(
      addressLines[MAX_ADDR_LINES - 1],
      overflowMarker
    );

    overflowLines.push(overflowMarker);
    for (let i = MAX_ADDR_LINES; i < addrWrapped.length; i++) {
      overflowLines.push(addrWrapped[i]);
    }
  }

  return { nameLines, addressLines, overflowLines };
}

function buildItemBoxesWithFreight(
  sourceList,
  addressOverflowLines = [],
  linesPerBox = LINES_PER_ITEM_BOX,
  maxBoxes = 3
) {
  const list = Array.isArray(sourceList) ? sourceList : [sourceList];
  let freightLine = "";
  const bodyItems = [];

  for (let i = 0; i < list.length; i++) {
    const item = list[i];
    const clean = sanitizeAscii(item, { keepTrailingColon: true });
    if (!freightLine && clean.includes("FREIGHT")) {
      freightLine = clean;
      continue;
    }
    bodyItems.push(item);
  }

  for (let i = 0; i < addressOverflowLines.length; i++) {
    bodyItems.push(addressOverflowLines[i]);
  }

  const wrappedBody = collectWrappedLines(bodyItems, MAX_LINE_CHARS);
  const freightText = freightLine
    ? wrapSingleLineMaxChars(freightLine, MAX_LINE_CHARS)[0] ||
      freightLine.slice(0, MAX_LINE_CHARS)
    : "";

  const boxes = Array.from({ length: maxBoxes }, () =>
    new Array(linesPerBox).fill("")
  );

  let cursor = 0;
  let lastActiveBox = 0;

  for (let b = 0; b < maxBoxes; b++) {
    if (cursor >= wrappedBody.length && b > 0) {
      break;
    }
    lastActiveBox = b;
    for (let s = 0; s < linesPerBox && cursor < wrappedBody.length; s++, cursor++) {
      boxes[b][s] = wrappedBody[cursor];
    }
  }

  if (freightText) {
    const targetBox = boxes[lastActiveBox];
    let lastUsedIdx = -1;
    for (let s = linesPerBox - 1; s >= 0; s--) {
      if (String(targetBox[s] || "").trim() !== "") {
        lastUsedIdx = s;
        break;
      }
    }

    if (lastUsedIdx + 1 < linesPerBox) {
      targetBox[lastUsedIdx + 1] = freightText;
    } else if (lastActiveBox + 1 < maxBoxes) {
      boxes[lastActiveBox + 1][0] = freightText;
    } else {
      targetBox[linesPerBox - 1] = freightText;
    }
  }

  const hasOverflow =
    boxes[1].some((line) => String(line || "").trim() !== "") ||
    boxes[2].some((line) => String(line || "").trim() !== "");

  return {
    item1Lines: boxes[0],
    item2Lines: boxes[1],
    item3Lines: boxes[2],
    hasOverflow,
  };
}

function vbsStr(val) {
  if (val === null || val === undefined) return '""';
  const s = String(val).replace(/"/g, '""').replace(/\r?\n/g, " ");
  return `"${s}"`;
}

function getCellText(worksheet, colLetter, rowNumber, opts = {}) {
  const cell = worksheet.getCell(`${colLetter}${rowNumber}`);
  return sanitizeAscii(cell.value, opts);
}

function resolveCarrierCoord(map) {
  return (
    map?.topBookings?.carrierName ||
    map?.topBookings?.carrier ||
    map?.carrierName ||
    map?.carrier ||
    null
  );
}

function resolveZipOutPath(input) {
  if (typeof input === "string" && input.trim()) {
    return path.resolve(input.trim());
  }
  if (input && typeof input === "object") {
    const candidate = input.zipOutPath || input.outPath || input.zipPath;
    if (typeof candidate === "string" && candidate.trim()) {
      return path.resolve(candidate.trim());
    }
  }
  throw new TypeError(
    `Expected zipOutPath to be a non-empty string, received: ${typeof input} (${JSON.stringify(input)})`
  );
}

function parseVesselAndVoyage(rawVessel = "", explicitVoyage = "") {
  const clean = sanitizeAscii(rawVessel);
  const explicitVoy = sanitizeAscii(explicitVoyage);

  if (!clean) {
    return { vesselName: "", voyageNo: explicitVoy };
  }

  const match = clean.match(/^(.*?)\s*\bV\s*-\s*([A-Z0-9_-]+)$/i);
  if (match) {
    return {
      vesselName: sanitizeAscii(match[1]),
      voyageNo: explicitVoy || sanitizeAscii(match[2]),
    };
  }

  return {
    vesselName: clean,
    voyageNo: explicitVoy,
  };
}

function extractHsCode(wsBase, dataRow, descriptionLines) {
  if (ivsiMap.hsCode) {
    const direct = getCellText(wsBase, ivsiMap.hsCode, dataRow);
    const formattedDirect = toSixDigitHsCode(direct);
    if (formattedDirect) return formattedDirect;
  }

  const joinedDesc = (descriptionLines || []).join(" ");
  const match = joinedDesc.match(/\bH\.?\s*S\.?\s*CODE\s*[:\-]?\s*([0-9.\-]+)/i);
  return match ? toSixDigitHsCode(match[1]) : "";
}

function getOrderedIvsiSheets(wb) {
  const ivsiEntries = [];

  for (let i = 0; i < wb.worksheets.length; i++) {
    const ws = wb.worksheets[i];
    const upperName = ws.name.trim().toUpperCase();
    if (upperName === "IVSI") {
      ivsiEntries.push({ ws, seq: 1 });
    } else {
      const m = upperName.match(/^IVSI\s*\((\d+)\)$/);
      if (m) {
        ivsiEntries.push({ ws, seq: parseInt(m[1], 10) });
      }
    }
  }

  ivsiEntries.sort((a, b) => a.seq - b.seq);
  return ivsiEntries;
}

function extractUnitsFromIvsiSheet(wsIvsi, fallbackBlPcs = "") {
  for (let i = 0; i < IVSI_UNIT_COORDS.length; i++) {
    const raw = unwrapExcelCellValue(wsIvsi.getCell(IVSI_UNIT_COORDS[i]).value);
    const numMatch = String(raw || "").match(/\d+/);
    if (numMatch) {
      const parsed = parseInt(numMatch[0], 10);
      if (Number.isFinite(parsed) && parsed > 0) {
        return String(parsed);
      }
    }
  }

  const fallbackMatch = String(fallbackBlPcs || "").match(/\d+/);
  return fallbackMatch ? fallbackMatch[0] : "1";
}

function extractDescriptionFromIvsiSheet(wsIvsi) {
  const maxRow = wsIvsi.rowCount || IVSI_DESC_START_ROW;
  const lines = [];

  for (let r = IVSI_DESC_START_ROW; r <= maxRow; r++) {
    let hasFreight = false;
    for (let c = 0; c < IVSI_CHECK_COLS.length; c++) {
      if (
        getCellText(wsIvsi, IVSI_CHECK_COLS[c], r, {
          keepTrailingColon: true,
        }).includes("FREIGHT")
      ) {
        hasFreight = true;
        break;
      }
    }

    const parts = [];
    for (let c = 0; c < IVSI_DESC_COLS.length; c++) {
      const text = getCellText(wsIvsi, IVSI_DESC_COLS[c], r, {
        keepTrailingColon: true,
      });
      if (text) parts.push(text);
    }

    lines.push(parts.join(" "));

    if (hasFreight) {
      break;
    }
  }

  return lines;
}

async function extractRecordsFromWorkbook(filePath) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(filePath);

  const wsBase =
    wb.getWorksheet(ivsiMap.sheet) ||
    wb.worksheets.find(
      (s) => s.name.toUpperCase() === String(ivsiMap.sheet).toUpperCase()
    );

  if (!wsBase) {
    throw new Error(`Sheet "${ivsiMap.sheet}" not found in ${path.basename(filePath)}`);
  }

  const ivsiSheets = getOrderedIvsiSheets(wb);
  if (ivsiSheets.length === 0) {
    throw new Error(`No "IVSI" worksheet found in ${path.basename(filePath)}`);
  }

  const baseFileName = path.parse(filePath).name;
  const records = [];

  for (let i = 0; i < ivsiSheets.length; i++) {
    const { ws: wsIvsi, seq } = ivsiSheets[i];
    const dataRow = seq + 1;

    const readCols = (cols) =>
      (cols || []).map((col) =>
        getCellText(wsBase, col, dataRow, { keepTrailingColon: true })
      );

    const rawShipper = readCols(ivsiMap.shipper);
    const rawConsignee = readCols(ivsiMap.consignee);
    const rawNotify = readCols(ivsiMap.notify);
    const rawDescription = readCols(ivsiMap.description);
    const rawMark1 = readCols(ivsiMap.mark1);

    const shipperProcessed = processPartyLines(rawShipper, "*");
    const consigneeProcessed = processPartyLines(rawConsignee, "**");
    const notifyProcessed = processPartyLines(rawNotify, "***");

    const allAddressOverflow = [
      ...shipperProcessed.overflowLines,
      ...consigneeProcessed.overflowLines,
      ...notifyProcessed.overflowLines,
    ];

    const ivsiDescriptionLines = extractDescriptionFromIvsiSheet(wsIvsi);
    const descriptionSource =
      ivsiDescriptionLines.length > 0 ? ivsiDescriptionLines : rawDescription;

    const { item1Lines, item2Lines, item3Lines, hasOverflow } =
      buildItemBoxesWithFreight(
        descriptionSource,
        allAddressOverflow,
        LINES_PER_ITEM_BOX,
        3
      );

    const bookingNo = sanitizeFileToken(
      getCellText(wsBase, ivsiMap.bookingNumber, dataRow)
    );
    const blPcs = getCellText(wsBase, ivsiMap.blCopies, dataRow);
    const innerCargo = ivsiMap.innerCargo
      ? getCellText(wsBase, ivsiMap.innerCargo, dataRow)
      : "";

    const hasInnerCargo = Boolean(innerCargo);
    const unitCode = hasInnerCargo ? "PK" : "NE";
    const unitType = hasInnerCargo ? "PACKAGES" : "UNIT";
    const noUnits = extractUnitsFromIvsiSheet(wsIvsi, blPcs);
    const totalInWords = formatUnitsInWords(noUnits, unitType);

    const localVessel = ivsiMap.localVessel
      ? getCellText(wsBase, ivsiMap.localVessel, dataRow)
      : "";
    const oceanVessel = ivsiMap.oceanVessel
      ? getCellText(wsBase, ivsiMap.oceanVessel, dataRow)
      : "";
    const explicitVoyage = ivsiMap.voyage
      ? getCellText(wsBase, ivsiMap.voyage, dataRow)
      : "";
    const { vesselName, voyageNo } = parseVesselAndVoyage(
      oceanVessel || localVessel,
      explicitVoyage
    );
    const hsCode = extractHsCode(wsBase, dataRow, descriptionSource);

    const blIssuePlace = ivsiMap.blIssue
      ? getCellText(wsBase, ivsiMap.blIssue, dataRow)
      : "";
    const blPaymentPlace = ivsiMap.blPayment
      ? getCellText(wsBase, ivsiMap.blPayment, dataRow)
      : "";

    const rawFrom = ivsiMap.from
      ? getCellText(wsBase, ivsiMap.from, dataRow)
      : "";
    const rawPol = ivsiMap.portOfLoading
      ? getCellText(wsBase, ivsiMap.portOfLoading, dataRow)
      : "";
    const rawPod = ivsiMap.portOfDischarge
      ? getCellText(wsBase, ivsiMap.portOfDischarge, dataRow)
      : "";
    const rawTranship = ivsiMap.forTranshipTo
      ? getCellText(wsBase, ivsiMap.forTranshipTo, dataRow)
      : "";
    const fdCode = ivsiMap.finalDestination
      ? getCellText(wsBase, ivsiMap.finalDestination, dataRow)
      : "";

    const porName = rawFrom || rawPol;
    const podName = rawTranship || rawPod;
    const polCode = rawPol;
    const podCode = rawPod;

    const outputBaseName =
      ivsiSheets.length > 1
        ? `${baseFileName}_${wsIvsi.name.trim()}`
        : baseFileName;

    const safeShipperNameLines = [...shipperProcessed.nameLines];
    if (safeShipperNameLines[0]) {
      safeShipperNameLines[0] = sanitizeFileToken(safeShipperNameLines[0]);
    }

    const record = {
      sourceFileName: outputBaseName,
      ivsiSheetName: wsIvsi.name,
      dataRow,
      bookingNo,
      invoiceNo: getCellText(wsBase, ivsiMap.invoiceNumber, dataRow),
      vessel: vesselName,
      vesselCode: localVessel && localVessel !== vesselName ? localVessel : "",
      voyage: voyageNo,
      hsCode,
      polCode,
      porName,
      podCode,
      podName,
      fdCode,
      blPcs,
      blIssuePlace,
      blPaymentPlace,
      innerCargo,
      noUnits,
      totalInWords,
      unitCode,
      unitType,
      weight: getCellText(wsBase, ivsiMap.weight, dataRow),
      m3: getCellText(wsBase, ivsiMap.m3, dataRow),
      lwh: getCellText(wsBase, ivsiMap.lwh, dataRow),

      shipperNameLines: safeShipperNameLines,
      shipperAddressLines: shipperProcessed.addressLines,
      consigneeNameLines: consigneeProcessed.nameLines,
      consigneeAddressLines: consigneeProcessed.addressLines,
      notifyNameLines: notifyProcessed.nameLines,
      notifyAddressLines: notifyProcessed.addressLines,
      item1Lines,
      item2Lines,
      item3Lines,
      hasOverflow,
      mark1Lines: toLinesMaxChars(rawMark1, 20),
    };

    records.push(record);
  }

  return records;
}

function buildAclRoroCellUpdates(record, carrierName = "") {
  const aclCells = [];
  const pushAcl = (coord, val, opts = {}) => {
    if (!coord) return;
    const addr = coord.split(":")[0];
    const cleaned = normalizeValue(val, opts);
    if (cleaned !== "") {
      aclCells.push({ addr, value: cleaned });
    }
  };

  const carrierCoord = resolveCarrierCoord(ACL_RORO_MAP);
  if (carrierCoord && carrierName) {
    pushAcl(carrierCoord, carrierName, { keepAsString: true });
  }

  pushAcl(ACL_RORO_MAP.topBookings.bookingNoRange, record.bookingNo, {
    keepAsString: true,
  });
  pushAcl(ACL_RORO_MAP.topBookings.blPcs, record.blPcs, {
    keepAsString: false,
  });

  pushAcl(ACL_RORO_MAP.vesselDetails.vessel, record.vessel);
  pushAcl(ACL_RORO_MAP.vesselDetails.code, record.vesselCode);
  pushAcl(ACL_RORO_MAP.vesselDetails.voy, record.voyage);

  const vd = ACL_RORO_MAP.vesselDetails || {};
  const effectivePorName = record.porName || "YOKOHAMA, JAPAN";
  const effectivePodName = record.podName || "";

  pushAcl(vd.porName, effectivePorName, { keepAsString: true });
  pushAcl(vd.polCode, record.polCode, { keepAsString: true });
  pushAcl(vd.podName, effectivePodName, { keepAsString: true });
  pushAcl(vd.podCode, record.podCode, { keepAsString: true });
  pushAcl(vd.fdCode, record.fdCode, { keepAsString: true });

  const pay = ACL_RORO_MAP.payments || {};
  const effectivePrepaidLoc =
    record.blPaymentPlace || record.blIssuePlace || "TOKYO, JAPAN";
  const effectiveBlPlace =
    record.blIssuePlace || record.blPaymentPlace || effectivePrepaidLoc;

  pushAcl(ACL_RORO_MAP.itemDetails?.item1?.noUnits, record.noUnits, {
    keepAsString: false,
  });
  pushAcl(pay.noUnits, record.noUnits, { keepAsString: false });
  pushAcl(pay.noOfUnits, record.noUnits, { keepAsString: false });
  pushAcl(pay.totalInWords, record.totalInWords, { keepAsString: true });

  pushAcl(ACL_RORO_MAP.itemDetails?.item1?.unitCode, record.unitCode, {
    keepAsString: true,
  });
  pushAcl(ACL_RORO_MAP.itemDetails?.item1?.unitType, record.unitType, {
    keepAsString: true,
  });
  pushAcl(ACL_RORO_MAP.itemDetails?.item1?.hsCode, record.hsCode, {
    keepAsString: true,
  });

  pushAcl(pay.unitCode, record.unitCode, { keepAsString: true });
  pushAcl(pay.unitType, record.unitType, { keepAsString: true });
  pushAcl(pay.hsCode, record.hsCode, { keepAsString: true });

  pushAcl(pay.prepaidLocation, effectivePrepaidLoc, { keepAsString: true });
  pushAcl(pay.blPlaceName, effectiveBlPlace, { keepAsString: true });

  pushAcl(ACL_RORO_MAP.itemDetails.item1.weight, record.weight, {
    keepAsString: false,
  });
  pushAcl(ACL_RORO_MAP.itemDetails.item1.m3, record.m3, { keepDecimals: 3 });
  pushAcl(pay.weight, record.weight, { keepAsString: false });
  pushAcl(pay.m3, record.m3, { keepDecimals: 3 });

  const pushColumnRange = (rangeStr, lines) => {
    if (!rangeStr) return;
    const [startRef, endRef] = rangeStr.split(":");
    const col = startRef.match(/[A-Z]+/)[0];
    const startRow = parseInt(startRef.match(/\d+/)[0], 10);
    const endRow = parseInt(endRef.match(/\d+/)[0], 10);
    for (let r = startRow, idx = 0; r <= endRow; r++, idx++) {
      pushAcl(`${col}${r}`, lines[idx], { keepAsString: true });
    }
  };

  pushColumnRange(ACL_RORO_MAP.parties.shipperNameRange, record.shipperNameLines);
  pushColumnRange(
    ACL_RORO_MAP.parties.shipperAddressRange,
    record.shipperAddressLines
  );
  pushColumnRange(
    ACL_RORO_MAP.parties.consigneeNameRange,
    record.consigneeNameLines
  );
  pushColumnRange(
    ACL_RORO_MAP.parties.consigneeAddressRange,
    record.consigneeAddressLines
  );
  pushColumnRange(ACL_RORO_MAP.parties.notifyNameRange, record.notifyNameLines);
  pushColumnRange(
    ACL_RORO_MAP.parties.notifyAddressRange,
    record.notifyAddressLines
  );
  pushColumnRange(ACL_RORO_MAP.soDescription.itemNo1Range, record.item1Lines);
  pushColumnRange(ACL_RORO_MAP.soDescription.itemNo2Range, record.item2Lines);
  pushColumnRange(ACL_RORO_MAP.soDescription.itemNo3Range, record.item3Lines);
  pushColumnRange(ACL_RORO_MAP.marks.mark1Range, record.mark1Lines);

  return aclCells;
}

function buildFastBatchVbScript({ templatePath, jobs }) {
  const templateExt = path.extname(templatePath) || ".xlsm";

  const jobBlocks = jobs
    .map((job, idx) => {
      const resolvedJobDir = path.resolve(job.jobTempDir);
      const jobDirWithSlash = resolvedJobDir.endsWith("\\")
        ? resolvedJobDir
        : `${resolvedJobDir}\\`;
      const safeBaseName = sanitizeFileToken(job.baseName) || `JOB_${idx + 1}`;
      const txtOutPath = path.join(resolvedJobDir, `${safeBaseName}.txt`);
      const pdfOutPath = path.join(resolvedJobDir, `${safeBaseName}.pdf`);
      const itemsPdfPath = path.join(resolvedJobDir, ITEMS_OVERFLOW_PDF_NAME);
      const excelCopyPath = path.join(
        resolvedJobDir,
        `${safeBaseName}${templateExt}`
      );

      const writeLines = job.aclCells
        .map((c) => {
          const rhs =
            typeof c.value === "number" && Number.isFinite(c.value)
              ? String(c.value)
              : vbsStr(c.value);
          return `  SetCell wsAcl, ${vbsStr(c.addr)}, ${rhs}`;
        })
        .join("\r\n");

      const overflowExportBlock = job.hasOverflow
        ? `
  WScript.Echo "STEP [" & curJob & "]: ExportItemsOverflow"
  ExportItemsOverflow wsItems, ${vbsStr(itemsPdfPath)}`
        : "";

      return `
  ' --- JOB ${idx + 1}: ${job.baseName} ---
  Err.Clear
  curJob = ${vbsStr(job.baseName)}
  WScript.Echo "STEP [" & curJob & "]: ClearInputs"
  ClearInputs wsAcl
${writeLines}
  SetMergedOrCell wsAcl, "AP2", ${vbsStr(jobDirWithSlash)}
  EnsureSafeNamingFields wsAcl, ${vbsStr(safeBaseName)}

  SnapDropdown wsAcl, "L22"
  SnapDropdown wsAcl, "L26"
  SnapDropdown wsAcl, "O80"
  SnapDropdown wsAcl, "O82"
  SnapDropdown wsAcl, "O84"
  SnapDropdownAllInRange wsAcl, "A1:AZ120"

  WScript.Echo "STEP [" & curJob & "]: Calculate #1"
  xl.Calculate

  WScript.Echo "STEP [" & curJob & "]: Run Item/Party/Mark macros"
  xl.Run wbRef & "!ShipperConsgineeNotify"
  xl.Run wbRef & "!ItemOne"
  xl.Run wbRef & "!ItemTwo"
  xl.Run wbRef & "!ItemThree"
  xl.Run wbRef & "!MarkOne"

  SnapDropdown wsAcl, "L22"
  SnapDropdown wsAcl, "L26"
  SnapDropdown wsAcl, "O80"
  SnapDropdown wsAcl, "O82"
  SnapDropdown wsAcl, "O84"
  WScript.Echo "STEP [" & curJob & "]: Calculate #2"
  xl.Calculate

  ResolveErrorCellsFast wsAcl

  Err.Clear
  WScript.Echo "STEP [" & curJob & "]: CreateTextFile"
  xl.Run wbRef & "!CreateTextFile"
  If Err.Number <> 0 Then
    WScript.Echo "WARN [" & curJob & "]: CreateTextFile fallback -> (" & Err.Number & ") " & Err.Description
    Err.Clear
    WriteOutputTextDirect wb.Worksheets("OUTPUT"), ${vbsStr(txtOutPath)}
    ExportSoPdfDirect wb.Worksheets("SO"), ${vbsStr(pdfOutPath)}
  End If
${overflowExportBlock}
  WScript.Echo "STEP [" & curJob & "]: SaveCopyAs"
  wb.SaveCopyAs ${vbsStr(excelCopyPath)}

  If Err.Number <> 0 Then
    WScript.Echo "JOB_ERROR [" & curJob & "]: (" & Err.Number & ") " & Err.Description
    SafeQuit
    WScript.Quit 1
  End If
  WScript.Echo "DONE [" & curJob & "]"
`;
    })
    .join("\r\n");

  return `Option Explicit

Dim xl, wb, wbRef, wsAcl, wsItems, curJob

Function SafeStr(ByVal v)
  SafeStr = ""
  On Error Resume Next
  If IsError(v) Or IsNull(v) Or IsEmpty(v) Then
    SafeStr = ""
    Exit Function
  End If
  SafeStr = CStr(v)
  If Err.Number <> 0 Then
    Err.Clear
    SafeStr = ""
  End If
End Function

Function IsErrToken(ByVal s)
  Dim u
  u = UCase(Trim(SafeStr(s)))
  IsErrToken = (u = "" Or InStr(u, "#VALUE!") > 0 Or InStr(u, "#N/A") > 0 Or _
    InStr(u, "#REF!") > 0 Or InStr(u, "#NAME?") > 0 Or InStr(u, "#NUM!") > 0 Or _
    InStr(u, "#DIV/0!") > 0 Or InStr(u, "#NULL!") > 0)
End Function

Function HasExcelError(ByVal v)
  Dim s
  HasExcelError = False
  On Error Resume Next
  If IsError(v) Then
    HasExcelError = True
    Exit Function
  End If
  s = UCase(Trim(SafeStr(v)))
  If InStr(s, "#N/A") > 0 Or InStr(s, "#VALUE!") > 0 Or InStr(s, "#REF!") > 0 Or _
     InStr(s, "#NAME?") > 0 Or InStr(s, "#NUM!") > 0 Or InStr(s, "#DIV/0!") > 0 Or _
     InStr(s, "#NULL!") > 0 Then
    HasExcelError = True
  End If
  Err.Clear
End Function

Sub ClearIfErrorCell(ByVal ws, ByVal addr)
  Dim rng, target
  On Error Resume Next
  If ws Is Nothing Then Exit Sub
  Set rng = ws.Range(addr)
  If rng Is Nothing Then Exit Sub
  If rng.MergeCells Then
    Set target = rng.MergeArea.Cells(1, 1)
  Else
    Set target = rng
  End If
  If Not target.HasFormula And HasExcelError(target.Value) Then
    target.Value = ""
  End If
  Err.Clear
End Sub

Sub ResolveErrorCellsFast(ByVal ws)
  Dim addrs, i
  On Error Resume Next
  If ws Is Nothing Then Exit Sub
  addrs = Array("O86", "O88", "O90", "O92", "O94", "O96", "O98", "O100", "W86", "W88", "W90", "W92", "W94", "W96", "W98", "W100")
  For i = 0 To UBound(addrs)
    ClearIfErrorCell ws, addrs(i)
  Next
  Err.Clear
End Sub

Function SanitizeToken(ByVal rawVal, ByVal fallbackVal)
  Dim s, ch, i, outStr
  s = Trim(SafeStr(rawVal))
  If IsErrToken(s) Then s = Trim(SafeStr(fallbackVal))
  outStr = ""
  For i = 1 To Len(s)
    ch = Mid(s, i, 1)
    If InStr("<>:""/\\|?*", ch) > 0 Or Asc(ch) < 32 Then
      outStr = outStr & "-"
    Else
      outStr = outStr & ch
    End If
  Next
  outStr = Trim(outStr)
  If outStr = "" Then outStr = "DOC"
  SanitizeToken = outStr
End Function

Sub SetMergedOrCell(ByVal ws, ByVal addr, ByVal cellVal)
  Dim rng, target
  On Error Resume Next
  If ws Is Nothing Then Exit Sub
  Set rng = ws.Range(addr)
  If rng Is Nothing Then Exit Sub
  If rng.MergeCells Then
    Set target = rng.MergeArea.Cells(1, 1)
  Else
    Set target = rng
  End If
  If Not target.HasFormula Then
    target.Value = cellVal
  End If
  Err.Clear
End Sub

Sub EnsureSafeNamingFields(ByVal ws, ByVal fallbackToken)
  Dim ap4, ap5, ap6
  On Error Resume Next
  If ws Is Nothing Then Exit Sub
  Set ap4 = ws.Range("AP4").MergeArea.Cells(1, 1)
  If Not ap4.HasFormula And IsErrToken(ap4.Value) Then
    ap4.Value = SanitizeToken(ws.Range("V4").MergeArea.Cells(1, 1).Value, fallbackToken)
  End If

  Set ap5 = ws.Range("AP5").MergeArea.Cells(1, 1)
  If Not ap5.HasFormula And IsErrToken(ap5.Value) Then
    ap5.Value = SanitizeToken(ws.Range("B11").MergeArea.Cells(1, 1).Value, fallbackToken)
  End If

  Set ap6 = ws.Range("AP6").MergeArea.Cells(1, 1)
  If Not ap6.HasFormula And IsErrToken(ap6.Value) Then
    ap6.Value = "NCP160-0070830"
  End If
  Err.Clear
End Sub

Sub WriteOutputTextDirect(ByVal wsOut, ByVal txtPath)
  Dim fs, stream, r
  On Error Resume Next
  If wsOut Is Nothing Then Exit Sub
  Set fs = CreateObject("Scripting.FileSystemObject")
  Set stream = fs.CreateTextFile(txtPath, True, False)
  For r = 1 To 870
    stream.WriteLine SafeStr(wsOut.Range("A" & r).Value)
  Next
  stream.Close
  Set stream = Nothing
  Set fs = Nothing
  Err.Clear
End Sub

Sub ExportSoPdfDirect(ByVal wsSo, ByVal pdfPath)
  On Error Resume Next
  If wsSo Is Nothing Then Exit Sub
  wsSo.ExportAsFixedFormat 0, pdfPath, 0, True, False, , , False
  Err.Clear
End Sub

Sub ExportItemsOverflow(ByVal wsIt, ByVal outPdfPath)
  On Error Resume Next
  Dim r, c, lastContentRow, boxSize, lastPrintRow, cellVal
  If wsIt Is Nothing Then Exit Sub
  If Trim(CStr(outPdfPath)) = "" Then Exit Sub

  boxSize = 26
  lastContentRow = 26

  For r = 2 To 200
    For c = 2 To 26
      cellVal = Trim(SafeStr(wsIt.Cells(r, c).Value))
      If cellVal <> "" And Left(cellVal, 1) <> "#" Then
        If r > lastContentRow Then
          lastContentRow = r
        End If
      End If
    Next
  Next

  If lastContentRow <= 2 Then
    lastPrintRow = 26
  Else
    lastPrintRow = ((Int((lastContentRow - 2) / boxSize) + 1) * boxSize) + 1
  End If

  wsIt.PageSetup.PrintArea = "$B$1:$AU$" & lastPrintRow
  Err.Clear
  wsIt.PageSetup.Zoom = False
  Err.Clear
  wsIt.PageSetup.FitToPagesWide = 1
  Err.Clear
  wsIt.PageSetup.FitToPagesTall = 0
  Err.Clear

  wsIt.ExportAsFixedFormat 0, outPdfPath, 0, True, False
  Err.Clear
End Sub

Sub SafeQuit()
  On Error Resume Next
  If Not xl Is Nothing Then
    xl.ScreenUpdating = True
    xl.EnableEvents = True
  End If
  If Not wb Is Nothing Then
    wb.Close False
    Set wb = Nothing
  End If
  Set wsItems = Nothing
  Set wsAcl = Nothing
  If Not xl Is Nothing Then
    xl.Quit
    Set xl = Nothing
  End If
End Sub

Sub SetCell(ByVal ws, ByVal addr, ByVal cellVal)
  Dim rng
  On Error Resume Next
  If ws Is Nothing Then Exit Sub
  Set rng = ws.Range(addr)
  If rng Is Nothing Then Exit Sub
  If rng.HasFormula Then Exit Sub
  If rng.MergeCells Then
    rng.MergeArea.Cells(1, 1).Value = cellVal
  Else
    rng.Value = cellVal
  End If
  Err.Clear
End Sub

Sub ClearRange(ByVal ws, ByVal rangeAddr)
  Dim rng, cellItem, topLeft
  On Error Resume Next
  If ws Is Nothing Then Exit Sub
  Set rng = ws.Range(rangeAddr)
  If rng Is Nothing Then Exit Sub
  For Each cellItem In rng.Cells
    If Not cellItem.HasFormula Then
      If cellItem.MergeCells Then
        Set topLeft = cellItem.MergeArea.Cells(1, 1)
        If cellItem.Address = topLeft.Address Then topLeft.Value = Empty
      Else
        cellItem.Value = Empty
      End If
    End If
  Next
  Err.Clear
End Sub

Function NormalizeMatchText(ByVal txt)
  Dim s
  On Error Resume Next
  s = UCase(Trim(SafeStr(txt)))
  s = Replace(s, vbCr, " ")
  s = Replace(s, vbLf, " ")
  Do While InStr(s, "  ") > 0
    s = Replace(s, "  ", " ")
  Loop
  Do While Right(s, 1) = "," Or Right(s, 1) = ":" Or Right(s, 1) = " "
    s = Left(s, Len(s) - 1)
  Loop
  NormalizeMatchText = s
  Err.Clear
End Function

Function MatchTextAgainstValue(ByVal rawVal, ByVal candidateVal)
  Dim target, normTarget, cand, normCand
  On Error Resume Next
  MatchTextAgainstValue = ""
  target = Trim(SafeStr(rawVal))
  cand = Trim(SafeStr(candidateVal))
  If target = "" Or cand = "" Then Exit Function

  normTarget = NormalizeMatchText(target)
  normCand = NormalizeMatchText(cand)

  If normCand = normTarget Then
    MatchTextAgainstValue = cand
  ElseIf InStr(1, normCand, normTarget, vbTextCompare) = 1 Or _
         InStr(1, normTarget, normCand, vbTextCompare) = 1 Then
    MatchTextAgainstValue = cand
  End If
  Err.Clear
End Function

Function SnapRangeCandidates(ByVal curVal, ByVal candidateRange)
  Dim cellItem, matched
  On Error Resume Next
  SnapRangeCandidates = ""
  If candidateRange Is Nothing Then Exit Function
  If candidateRange.Cells.Count > 2000 Then Exit Function

  For Each cellItem In candidateRange.Cells
    If NormalizeMatchText(cellItem.Value) = NormalizeMatchText(curVal) Then
      SnapRangeCandidates = Trim(SafeStr(cellItem.Value))
      Exit Function
    End If
  Next

  For Each cellItem In candidateRange.Cells
    matched = MatchTextAgainstValue(curVal, cellItem.Value)
    If matched <> "" Then
      SnapRangeCandidates = matched
      Exit Function
    End If
  Next
  Err.Clear
End Function

Sub SnapDropdown(ByVal ws, ByVal addr)
  Dim rng, f1, cleanFormula, parts, partItem, matched, curVal, bangPos, sheetPart, addrPart, refSheet, refRange, fallbackRange
  On Error Resume Next
  If ws Is Nothing Then Exit Sub
  Set rng = ws.Range(addr)
  If rng Is Nothing Then Exit Sub
  If rng.MergeCells Then Set rng = rng.MergeArea.Cells(1, 1)

  If rng.HasFormula Then Exit Sub

  curVal = Trim(SafeStr(rng.Value))
  If curVal = "" Then Exit Sub

  f1 = ""
  f1 = rng.Validation.Formula1

  If f1 <> "" Then
    cleanFormula = Trim(SafeStr(f1))
    If Left(cleanFormula, 1) = "=" Then
      cleanFormula = Mid(cleanFormula, 2)
      bangPos = InStrRev(cleanFormula, "!")
      If bangPos > 0 Then
        sheetPart = Replace(Left(cleanFormula, bangPos - 1), "'", "")
        addrPart = Mid(cleanFormula, bangPos + 1)
        Set refSheet = ws.Parent.Worksheets(sheetPart)
        If Not refSheet Is Nothing Then
          Set refRange = refSheet.Range(addrPart)
        End If
      Else
        Set refRange = ws.Range(cleanFormula)
      End If

      matched = SnapRangeCandidates(curVal, refRange)
      If matched <> "" Then
        rng.Value = matched
        Exit Sub
      End If
    Else
      cleanFormula = Replace(cleanFormula, """", "")
      cleanFormula = Replace(cleanFormula, ";", ",")
      parts = Split(cleanFormula, ",")
      For Each partItem In parts
        If NormalizeMatchText(partItem) = NormalizeMatchText(curVal) Then
          rng.Value = Trim(SafeStr(partItem))
          Exit Sub
        End If
      Next
      For Each partItem In parts
        matched = MatchTextAgainstValue(curVal, partItem)
        If matched <> "" Then
          rng.Value = matched
          Exit Sub
        End If
      Next
    End If
  End If

  Set fallbackRange = Nothing
  Select Case UCase(addr)
    Case "L22"
      Set fallbackRange = ws.Parent.Worksheets("JAPAN LOCODE").Range("B2:B500")
    Case "L26"
      Set fallbackRange = ws.Parent.Worksheets("COUNTRY CODE").Range("A2:A500")
    Case "O82", "O84"
      Set fallbackRange = ws.Parent.Worksheets("PAYMENT").Range("A2:A22")
  End Select

  matched = SnapRangeCandidates(curVal, fallbackRange)
  If matched <> "" Then
    rng.Value = matched
  End If
  Err.Clear
End Sub

Sub SnapDropdownAllInRange(ByVal ws, ByVal rangeAddr)
  Dim r, c, cellObj, topCell, vType
  On Error Resume Next
  If ws Is Nothing Then Exit Sub
  For r = 1 To 120
    For c = 1 To 45
      Set cellObj = ws.Cells(r, c)
      If Not cellObj.HasFormula Then
        vType = 0
        vType = cellObj.Validation.Type
        If vType <> 0 Then
          If cellObj.MergeCells Then
            Set topCell = cellObj.MergeArea.Cells(1, 1)
            If cellObj.Address = topCell.Address Then
              If Trim(SafeStr(topCell.Value)) <> "" Then
                SnapDropdown ws, topCell.Address
              End If
            End If
          Else
            If Trim(SafeStr(cellObj.Value)) <> "" Then
              SnapDropdown ws, cellObj.Address
            End If
          End If
        End If
      End If
      Err.Clear
    Next
  Next
  Err.Clear
End Sub

Sub ClearInputs(ByVal ws)
  Dim ranges, rItem
  On Error Resume Next
  If ws Is Nothing Then Exit Sub
  ranges = Array("V4", "D8", "F20", "E22", "L22", "E26", "L26", "E30", "E62:E68", "D70", "D72", "F76", "M76", "R76", "D78", "L78", "U78", "B11:B12", "B14:B18", "B36:B60", "B90:B109", "N11:N12", "N14:N18", "N36:N60", "N90:N109", "Z11:Z12", "Z14:Z18", "Z36:Z60", "Z90:Z109")
  For Each rItem In ranges
    ClearRange ws, rItem
  Next
  Err.Clear
End Sub

On Error Resume Next

WScript.Echo "STEP: Starting Excel COM"
Set xl = CreateObject("Excel.Application")
xl.Visible = False
xl.DisplayAlerts = False
xl.EnableEvents = False
xl.ScreenUpdating = False

WScript.Echo "STEP: Opening template"
Set wb = xl.Workbooks.Open(${vbsStr(templatePath)}, False, True)
If Err.Number <> 0 Or wb Is Nothing Then
  WScript.Echo "OPEN_ERROR: (" & Err.Number & ") " & Err.Description
  SafeQuit
  WScript.Quit 1
End If

wbRef = "'" & wb.Name & "'"
Set wsAcl = wb.Worksheets("ACL01")
Set wsItems = wb.Worksheets("ITEMS")

${jobBlocks}

WScript.Echo "STEP: Quitting Excel"
SafeQuit
`;
}

async function appendItemsPageToPdf(mainPdfPath, itemsPdfPath) {
  const [mainBytes, itemsBytes] = await Promise.all([
    fsp.readFile(mainPdfPath),
    fsp.readFile(itemsPdfPath),
  ]);

  const mergedDoc = await PDFDocument.load(mainBytes);
  const itemsDoc = await PDFDocument.load(itemsBytes);
  const copiedPages = await mergedDoc.copyPages(
    itemsDoc,
    itemsDoc.getPageIndices()
  );

  for (let i = 0; i < copiedPages.length; i++) {
    mergedDoc.addPage(copiedPages[i]);
  }

  const mergedBytes = await mergedDoc.save();
  await fsp.writeFile(mainPdfPath, mergedBytes);
}

async function createOutputZip(stagedFiles, zipOutPathArg) {
  const resolvedZipPath = resolveZipOutPath(zipOutPathArg);
  await fsp.mkdir(path.dirname(resolvedZipPath), { recursive: true });

  const zip = new JSZip();
  const pdfFolder = zip.folder("PDF");
  const txtFolder = zip.folder("TXT");
  const excelFolder = zip.folder("EXCEL");

  for (let i = 0; i < stagedFiles.length; i++) {
    const item = stagedFiles[i];
    const reads = [
      fsp.readFile(item.pdfSourcePath),
      fsp.readFile(item.txtSourcePath),
    ];
    if (item.excelSourcePath) {
      reads.push(fsp.readFile(item.excelSourcePath));
    }

    const [pdfBuf, txtBuf, excelBuf] = await Promise.all(reads);
    pdfFolder.file(`${item.baseName}.pdf`, pdfBuf);
    txtFolder.file(`${item.baseName}.txt`, txtBuf);

    if (excelBuf) {
      excelFolder.file(path.basename(item.excelSourcePath), excelBuf);
    }
  }

  const zipBuffer = await zip.generateAsync({
    type: "nodebuffer",
    compression: "DEFLATE",
    compressionOptions: { level: 6 },
  });

  await fsp.writeFile(resolvedZipPath, zipBuffer);
  return resolvedZipPath;
}

class AclRoroGeneratorService {
  constructor(templatePath) {
    this.templatePath = path.resolve(templatePath);
    this.queue = Promise.resolve();
  }

  processFolder({ inputFolder, zipOutPath, carrierName = "" }) {
    const resolvedZipOut = resolveZipOutPath(zipOutPath);
    const job = this.queue.then(() =>
      this._runBatch({ inputFolder, zipOutPath: resolvedZipOut, carrierName })
    );
    this.queue = job.catch(() => {});
    return job;
  }

  async _runBatch({ inputFolder, zipOutPath, carrierName = "" }) {
    const resolvedZipOut = resolveZipOutPath(zipOutPath);
    const entries = await fsp.readdir(inputFolder, { withFileTypes: true });
    const excelFiles = [];

    for (let i = 0; i < entries.length; i++) {
      const e = entries[i];
      if (
        e.isFile() &&
        !e.name.startsWith("~$") &&
        /\.(xlsx|xls|xlsm)$/i.test(e.name)
      ) {
        excelFiles.push(path.join(inputFolder, e.name));
      }
    }

    if (excelFiles.length === 0) {
      throw new Error(`No Excel files found in folder: ${inputFolder}`);
    }

    const workRoot = await fsp.mkdtemp(path.join(os.tmpdir(), "acl-roro-"));
    const vbsPath = path.join(workRoot, "acl_roro_batch.vbs");

    try {
      const cleanCarrier = sanitizeAscii(carrierName);
      const jobs = [];

      for (let i = 0; i < excelFiles.length; i++) {
        const workbookRecords = await extractRecordsFromWorkbook(excelFiles[i]);
        for (let r = 0; r < workbookRecords.length; r++) {
          const record = workbookRecords[r];
          const aclCells = buildAclRoroCellUpdates(record, cleanCarrier);
          const jobTempDir = path.join(workRoot, `job_${jobs.length}`);
          await fsp.mkdir(jobTempDir, { recursive: true });

          jobs.push({
            baseName: record.sourceFileName,
            jobTempDir,
            aclCells,
            hasOverflow: record.hasOverflow,
          });
        }
      }

      const vbsCode = buildFastBatchVbScript({
        templatePath: this.templatePath,
        jobs,
      });
      await fsp.writeFile(vbsPath, vbsCode, "utf8");

      const { stdout, stderr } = await execFileAsync(
        "cscript.exe",
        ["//NoLogo", vbsPath],
        { windowsHide: true, timeout: 120000 }
      );

      if (stdout && stdout.trim()) {
        console.log("[RORO VBS stdout]:\n" + stdout.trim());
      }
      if (stderr && stderr.trim()) {
        console.warn("[RORO VBS stderr]:\n" + stderr.trim());
      }

      const stagedFiles = [];
      for (let i = 0; i < jobs.length; i++) {
        const job = jobs[i];
        const outEntries = await fsp.readdir(job.jobTempDir);
        const txtFile = outEntries.find((f) => /\.txt$/i.test(f));
        const pdfFile = outEntries.find(
          (f) => /\.pdf$/i.test(f) && f.toLowerCase() !== ITEMS_OVERFLOW_PDF_NAME
        );
        const excelFile = outEntries.find((f) =>
          /\.(xlsx|xls|xlsm)$/i.test(f)
        );

        if (!txtFile || !pdfFile) {
          throw new Error(
            `Missing output for "${job.baseName}" (TXT: ${
              txtFile ? "OK" : "MISSING"
            }, PDF: ${pdfFile ? "OK" : "MISSING"})`
          );
        }

        const pdfSourcePath = path.join(job.jobTempDir, pdfFile);
        const itemsPdfPath = path.join(job.jobTempDir, ITEMS_OVERFLOW_PDF_NAME);

        if (job.hasOverflow) {
          try {
            await fsp.access(itemsPdfPath);
            await appendItemsPageToPdf(pdfSourcePath, itemsPdfPath);
          } catch (_) {
            // Keep main PDF if ITEMS overflow PDF was not created
          }
        }

        stagedFiles.push({
          baseName: job.baseName,
          txtSourcePath: path.join(job.jobTempDir, txtFile),
          pdfSourcePath,
          excelSourcePath: excelFile
            ? path.join(job.jobTempDir, excelFile)
            : null,
        });
      }

      await createOutputZip(stagedFiles, resolvedZipOut);

      return {
        zipPath: resolvedZipOut,
        processedCount: stagedFiles.length,
        files: stagedFiles.map((s) => s.baseName),
      };
    } catch (err) {
      const detail = [err?.stdout, err?.stderr]
        .map((s) => String(s || "").trim())
        .filter(Boolean)
        .join("\n");
      throw new Error(`${err.message}${detail ? `\n${detail}` : ""}`);
    } finally {
      await fsp.rm(workRoot, { recursive: true, force: true }).catch(() => {});
    }
  }
}

async function processAclRoroFolder({
  inputFolder,
  templatePath,
  zipOutPath,
  carrierName = "",
}) {
  const service = new AclRoroGeneratorService(templatePath);
  return service.processFolder({ inputFolder, zipOutPath, carrierName });
}

module.exports = {
  AclRoroGeneratorService,
  processAclRoroFolder,
  extractRecordsFromWorkbook,
  buildAclRoroCellUpdates,
};