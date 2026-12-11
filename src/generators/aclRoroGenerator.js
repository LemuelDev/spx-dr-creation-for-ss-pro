const fsp = require("fs/promises");
const os = require("os");
const path = require("path");
const { execFile } = require("child_process");
const { promisify } = require("util");
const ExcelJS = require("exceljs");
const JSZip = require("jszip");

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
]);

function unwrapExcelCellValue(value) {
  if (value === null || value === undefined) return "";
  if (typeof value !== "object") return String(value);

  if (Array.isArray(value.richText)) {
    let out = "";
    for (let i = 0; i < value.richText.length; i++) {
      const part = value.richText[i];
      out += unwrapExcelCellValue(part && part.text !== undefined ? part.text : part);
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
  if (!Number.isFinite(n) || n <= 0) return "";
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

/**
 * Distributes description lines + address overflow across up to 3 item boxes
 * (25 lines each). Places FREIGHT on the last line (index 24) of every active box.
 */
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
  const bodySlotsPerBox = freightLine
    ? Math.max(0, linesPerBox - 1)
    : linesPerBox;
  const freightText = freightLine
    ? wrapSingleLineMaxChars(freightLine, MAX_LINE_CHARS)[0] ||
      freightLine.slice(0, MAX_LINE_CHARS)
    : "";

  const boxes = [];
  let cursor = 0;

  for (let b = 0; b < maxBoxes; b++) {
    // Always fill box 0; fill later boxes only when body lines remain
    if (b > 0 && cursor >= wrappedBody.length) {
      boxes.push(new Array(linesPerBox).fill(""));
      continue;
    }

    const box = new Array(linesPerBox).fill("");
    for (let s = 0; s < bodySlotsPerBox && cursor < wrappedBody.length; s++, cursor++) {
      box[s] = wrappedBody[cursor];
    }

    if (freightText) {
      box[linesPerBox - 1] = freightText;
    }

    boxes.push(box);
  }

  return {
    item1Lines: boxes[0],
    item2Lines: boxes[1],
    item3Lines: boxes[2],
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

    const { item1Lines, item2Lines, item3Lines } = buildItemBoxesWithFreight(
      descriptionSource,
      allAddressOverflow,
      LINES_PER_ITEM_BOX,
      3
    );

    const bookingNo = getCellText(wsBase, ivsiMap.bookingNumber, dataRow);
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

    const outputBaseName =
      ivsiSheets.length > 1
        ? `${baseFileName}_${wsIvsi.name.trim()}`
        : baseFileName;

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
      polCode: getCellText(wsBase, ivsiMap.portOfLoading, dataRow),
      porName: getCellText(wsBase, ivsiMap.from, dataRow),
      podCode: getCellText(wsBase, ivsiMap.portOfDischarge, dataRow),
      podName: getCellText(wsBase, ivsiMap.forTranshipTo, dataRow),
      fdCode: getCellText(wsBase, ivsiMap.finalDestination, dataRow),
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

      shipperNameLines: shipperProcessed.nameLines,
      shipperAddressLines: shipperProcessed.addressLines,
      consigneeNameLines: consigneeProcessed.nameLines,
      consigneeAddressLines: consigneeProcessed.addressLines,
      notifyNameLines: notifyProcessed.nameLines,
      notifyAddressLines: notifyProcessed.addressLines,
      item1Lines,
      item2Lines,
      item3Lines,
      mark1Lines: toLinesMaxChars(rawMark1, 20),
    };

    console.log(
      `[RORO Description ${record.sourceFileName} (${wsIvsi.name} -> BASE row ${dataRow})]:`,
      {
        noUnits: record.noUnits,
        totalInWords: record.totalInWords,
        addressOverflowCount: allAddressOverflow.length,
        item1Lines: record.item1Lines,
        hasItem2: record.item2Lines.some(Boolean),
        hasItem3: record.item3Lines.some(Boolean),
      }
    );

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

  pushAcl(ACL_RORO_MAP.vesselDetails.porName, record.porName);
  pushAcl(ACL_RORO_MAP.vesselDetails.podName, record.podName);
  pushAcl(ACL_RORO_MAP.vesselDetails.fdCode, record.fdCode);

  pushAcl(ACL_RORO_MAP.itemDetails?.item1?.noUnits, record.noUnits, {
    keepAsString: false,
  });
  pushAcl(ACL_RORO_MAP.payments?.noOfUnits, record.noUnits, {
    keepAsString: false,
  });
  pushAcl(ACL_RORO_MAP.payments?.totalInWords, record.totalInWords, {
    keepAsString: true,
  });

  pushAcl(ACL_RORO_MAP.itemDetails?.item1?.unitCode, record.unitCode, {
    keepAsString: true,
  });
  pushAcl(ACL_RORO_MAP.itemDetails?.item1?.unitType, record.unitType, {
    keepAsString: true,
  });
  pushAcl(ACL_RORO_MAP.itemDetails?.item1?.hsCode, record.hsCode, {
    keepAsString: true,
  });

  pushAcl(ACL_RORO_MAP.payments?.noUnits, record.noUnits, {
    keepAsString: false,
  });
  pushAcl(ACL_RORO_MAP.payments?.unitCode, record.unitCode, {
    keepAsString: true,
  });
  pushAcl(ACL_RORO_MAP.payments?.unitType, record.unitType, {
    keepAsString: true,
  });
  pushAcl(ACL_RORO_MAP.payments?.hsCode, record.hsCode, {
    keepAsString: true,
  });

  pushAcl(ACL_RORO_MAP.payments?.prepaidLocation, record.blPaymentPlace, {
    keepAsString: true,
  });
  pushAcl(ACL_RORO_MAP.payments?.blPlaceName, record.blIssuePlace, {
    keepAsString: true,
  });

  pushAcl(ACL_RORO_MAP.itemDetails.item1.weight, record.weight, {
    keepAsString: false,
  });
  pushAcl(ACL_RORO_MAP.itemDetails.item1.m3, record.m3, { keepDecimals: 3 });
  pushAcl(ACL_RORO_MAP.payments.weight, record.weight, {
    keepAsString: false,
  });
  pushAcl(ACL_RORO_MAP.payments.m3, record.m3, { keepDecimals: 3 });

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

function buildMinimalBatchVbScript({ templatePath, jobs }) {
  const jobBlocks = jobs
    .map((job, idx) => {
      const writeLines = job.aclCells
        .map((c) => {
          const rhs =
            typeof c.value === "number" && Number.isFinite(c.value)
              ? String(c.value)
              : vbsStr(c.value);
          return `  SetCell wsAcl, ${vbsStr(c.addr)}, ${rhs}`;
        })
        .join("\r\n");

      return `
  ' --- JOB ${idx + 1}: ${job.baseName} ---
  curJob = ${vbsStr(job.baseName)}
  ClearInputs wsAcl
${writeLines}
  SetCell wsAcl, "AP2", ${vbsStr(job.jobTempDir)}

  SnapDropdown wsAcl, "L22"
  SnapDropdown wsAcl, "L26"
  SnapDropdown wsAcl, "O82"
  SnapDropdown wsAcl, "O84"

  wsAcl.Activate
  xl.CalculateFull

  xl.Run wbRef & "!ShipperConsgineeNotify"
  xl.Run wbRef & "!ItemOne"
  xl.Run wbRef & "!ItemTwo"
  xl.Run wbRef & "!ItemThree"
  xl.Run wbRef & "!MarkOne"

  SnapDropdown wsAcl, "O82"
  SnapDropdown wsAcl, "O84"
  xl.CalculateFull
  xl.Run wbRef & "!CreateTextFile"

  If Err.Number <> 0 Then
    WScript.Echo "JOB_ERROR [" & curJob & "]: (" & Err.Number & ") " & Err.Description
    SafeQuit
    WScript.Quit 1
  End If
`;
    })
    .join("\r\n");

  return `Option Explicit

Dim xl, wb, wbRef, wsAcl, curJob

Sub SafeQuit()
  On Error Resume Next
  If Not wb Is Nothing Then
    wb.Close False
    Set wb = Nothing
  End If
  Set wsAcl = Nothing
  If Not xl Is Nothing Then
    xl.Quit
    Set xl = Nothing
  End If
End Sub

Sub SetCell(ByVal ws, ByVal addr, ByVal cellVal)
  Dim rng
  Set rng = ws.Range(addr)
  If rng.HasFormula Then Exit Sub
  If rng.MergeCells Then
    rng.MergeArea.Cells(1, 1).Value = cellVal
  Else
    rng.Value = cellVal
  End If
End Sub

Sub ClearRange(ByVal ws, ByVal rangeAddr)
  Dim rng, cellItem, topLeft
  Set rng = ws.Range(rangeAddr)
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
End Sub

Function NormalizeMatchText(ByVal txt)
  Dim s
  s = UCase(Trim(CStr(txt)))
  s = Replace(s, vbCr, " ")
  s = Replace(s, vbLf, " ")
  Do While InStr(s, "  ") > 0
    s = Replace(s, "  ", " ")
  Loop
  Do While Right(s, 1) = "," Or Right(s, 1) = ":" Or Right(s, 1) = " "
    s = Left(s, Len(s) - 1)
  Loop
  NormalizeMatchText = s
End Function

Function MatchTextAgainstValue(ByVal rawVal, ByVal candidateVal)
  Dim target, normTarget, cand, normCand
  MatchTextAgainstValue = ""
  target = Trim(CStr(rawVal))
  cand = Trim(CStr(candidateVal))
  If target = "" Or cand = "" Then Exit Function

  normTarget = NormalizeMatchText(target)
  normCand = NormalizeMatchText(cand)

  If normCand = normTarget Then
    MatchTextAgainstValue = cand
  ElseIf InStr(1, normCand, normTarget, vbTextCompare) = 1 Or _
         InStr(1, normTarget, normCand, vbTextCompare) = 1 Then
    MatchTextAgainstValue = cand
  End If
End Function

Function SnapRangeCandidates(ByVal curVal, ByVal candidateRange)
  Dim cellItem, matched
  SnapRangeCandidates = ""
  If candidateRange Is Nothing Then Exit Function
  If candidateRange.Cells.Count > 2000 Then Exit Function

  For Each cellItem In candidateRange.Cells
    If NormalizeMatchText(cellItem.Value) = NormalizeMatchText(curVal) Then
      SnapRangeCandidates = Trim(CStr(cellItem.Value))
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
End Function

Sub SnapDropdown(ByVal ws, ByVal addr)
  Dim rng, f1, cleanFormula, parts, partItem, matched, curVal, bangPos, sheetPart, addrPart, refSheet, refRange, fallbackRange
  Set rng = ws.Range(addr)
  If rng.MergeCells Then Set rng = rng.MergeArea.Cells(1, 1)

  If rng.HasFormula Then Exit Sub

  curVal = Trim(CStr(rng.Value))
  If curVal = "" Then Exit Sub

  On Error Resume Next
  f1 = ""
  f1 = rng.Validation.Formula1

  If f1 <> "" Then
    cleanFormula = Trim(f1)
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
          rng.Value = Trim(CStr(partItem))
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
End Sub

Sub ClearInputs(ByVal ws)
  Dim ranges, rItem
  ranges = Array("V4", "D8", "F20", "E22", "L22", "E26", "L26", "E30", "E62:E68", "D70", "D72", "F76", "M76", "R76", "D78", "L78", "U78", "B11:B12", "B14:B18", "B36:B60", "B90:B109", "N11:N12", "N14:N18", "N36:N60", "N90:N109", "Z11:Z12", "Z14:Z18", "Z36:Z60", "Z90:Z109")
  For Each rItem In ranges
    ClearRange ws, rItem
  Next
End Sub

On Error Resume Next

Set xl = CreateObject("Excel.Application")
xl.Visible = False
xl.DisplayAlerts = False
xl.EnableEvents = False

Set wb = xl.Workbooks.Open(${vbsStr(templatePath)}, False, True)
If Err.Number <> 0 Then
  WScript.Echo "OPEN_ERROR: (" & Err.Number & ") " & Err.Description
  SafeQuit
  WScript.Quit 1
End If

wbRef = "'" & wb.Name & "'"
Set wsAcl = wb.Worksheets("ACL01")

${jobBlocks}

SafeQuit
`;
}

async function createOutputZip(stagedFiles, zipOutPathArg) {
  const resolvedZipPath = resolveZipOutPath(zipOutPathArg);
  await fsp.mkdir(path.dirname(resolvedZipPath), { recursive: true });

  const zip = new JSZip();
  const pdfFolder = zip.folder("PDF");
  const txtFolder = zip.folder("TXT");

  for (let i = 0; i < stagedFiles.length; i++) {
    const item = stagedFiles[i];
    const [pdfBuf, txtBuf] = await Promise.all([
      fsp.readFile(item.pdfSourcePath),
      fsp.readFile(item.txtSourcePath),
    ]);
    pdfFolder.file(`${item.baseName}.pdf`, pdfBuf);
    txtFolder.file(`${item.baseName}.txt`, txtBuf);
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
          });
        }
      }

      const vbsCode = buildMinimalBatchVbScript({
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
        const pdfFile = outEntries.find((f) => /\.pdf$/i.test(f));

        if (!txtFile || !pdfFile) {
          throw new Error(
            `Missing output for "${job.baseName}" (TXT: ${
              txtFile ? "OK" : "MISSING"
            }, PDF: ${pdfFile ? "OK" : "MISSING"})`
          );
        }

        stagedFiles.push({
          baseName: job.baseName,
          txtSourcePath: path.join(job.jobTempDir, txtFile),
          pdfSourcePath: path.join(job.jobTempDir, pdfFile),
        });
      }

      await createOutputZip(stagedFiles, resolvedZipOut);

      return {
        zipPath: resolvedZipOut,
        processedCount: stagedFiles.length,
        files: stagedFiles.map((s) => s.baseName),
      };
    } catch (err) {
      const detail = err?.stdout ? `\n${err.stdout.trim()}` : "";
      throw new Error(`${err.message}${detail}`);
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