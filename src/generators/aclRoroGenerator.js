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

function sanitizeAscii(value) {
  if (value === null || value === undefined) return "";
  const raw =
    typeof value === "object" && value.richText
      ? value.richText.map((p) => p.text).join("")
      : typeof value === "object" && value.result !== undefined
      ? String(value.result)
      : String(value);

  const cleaned = raw
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\u00A0/g, " ")
    .replace(/[“”]/g, '"')
    .replace(/[‘’]/g, "'")
    .replace(/[–—]/g, "-")
    .replace(/[^\x20-\x7E]/g, " ")
    .replace(/\s+/g, " ")
    .replace(/[\s,:]+$/g, "")
    .trim()
    .toUpperCase();

  if (!cleaned || /^#+$/.test(cleaned) || cleaned === "#N/A") {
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
  const str = sanitizeAscii(String(val).replace(/^'+/, ""));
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
  if (!digitsOnly) return "";
  return digitsOnly.slice(0, 6);
}

function wrapSingleLineMaxChars(text, maxLen = MAX_LINE_CHARS) {
  const clean = sanitizeAscii(text);
  if (!clean) return [""];
  if (clean.length <= maxLen) return [clean];

  const wrapped = [];
  let current = "";

  for (const word of clean.split(" ")) {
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
      current = `${current} ${word}`;
    } else {
      wrapped.push(current);
      current = word;
    }
  }

  if (current) {
    wrapped.push(current);
  }

  return wrapped.length > 0 ? wrapped : [""];
}

function toLinesMaxChars(input, maxLines, maxLen = MAX_LINE_CHARS) {
  const lines = Array.from({ length: maxLines }, () => "");
  const sourceList = Array.isArray(input) ? input : [input];

  let outIdx = 0;
  for (const item of sourceList) {
    if (outIdx >= maxLines) break;
    const chunks = wrapSingleLineMaxChars(item, maxLen);
    for (const chunk of chunks) {
      if (outIdx >= maxLines) break;
      lines[outIdx] = chunk;
      outIdx++;
    }
  }

  return lines;
}

function vbsStr(val) {
  if (val === null || val === undefined) return '""';
  const s = String(val).replace(/"/g, '""').replace(/\r?\n/g, " ");
  return `"${s}"`;
}

function getCellText(worksheet, colLetter, rowNumber) {
  const cell = worksheet.getCell(`${colLetter}${rowNumber}`);
  return sanitizeAscii(cell.value);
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

function countChassisUnits(worksheet, fallbackBlPcs = "") {
  let count = 0;
  const maxRow = worksheet.rowCount || 2;

  for (let r = 2; r <= maxRow; r++) {
    const val = getCellText(worksheet, "D", r);
    if (!val) continue;
    if (/^(CHASSIS\s*NO\.?|CHASSIS)$/i.test(val)) continue;
    count++;
  }

  if (count > 0) return String(count);
  const fallback = String(fallbackBlPcs || "").trim();
  return fallback || "1";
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

function extractHsCode(ws, dataRow, descriptionLines) {
  if (ivsiMap.hsCode) {
    const direct = getCellText(ws, ivsiMap.hsCode, dataRow);
    const formattedDirect = toSixDigitHsCode(direct);
    if (formattedDirect) return formattedDirect;
  }

  const joinedDesc = (descriptionLines || []).join(" ");
  const match = joinedDesc.match(/\bH\.?\s*S\.?\s*CODE\s*[:\-]?\s*([0-9.\-]+)/i);
  return match ? toSixDigitHsCode(match[1]) : "";
}

function extractDescriptionFromIvsi(wb) {
  const wsIvsi =
    wb.getWorksheet("IVSI") ||
    wb.worksheets.find((s) => s.name.toUpperCase() === "IVSI");

  if (!wsIvsi) return [];

  let startRow = 1;
  let endRow = wsIvsi.rowCount || 1;

  for (let r = 1; r <= (wsIvsi.rowCount || 1); r++) {
    const colC = getCellText(wsIvsi, "C", r);
    const colD = getCellText(wsIvsi, "D", r);
    const colE = getCellText(wsIvsi, "E", r);

    if (colD === "DESCRIPTION" || colE === "DESCRIPTION") {
      startRow = r + 1;
      continue;
    }

    if (
      startRow > 1 &&
      (colC.startsWith("TOTAL") ||
        colD.startsWith("TOTAL") ||
        colD.startsWith("MARK:") ||
        colC.startsWith("MARK:"))
    ) {
      endRow = r - 1;
      break;
    }
  }

  const lines = [];
  for (let r = startRow; r <= endRow; r++) {
    const label = getCellText(wsIvsi, "D", r);
    const val = getCellText(wsIvsi, "E", r);

    if (!label && !val) continue;

    if (label && val) {
      lines.push(`${label} ${val}`.replace(/\s+/g, " ").trim());
    } else {
      lines.push(label || val);
    }
  }

  return lines;
}

async function extractFromBaseSheet(filePath) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(filePath);

  const ws =
    wb.getWorksheet(ivsiMap.sheet) ||
    wb.worksheets.find(
      (s) => s.name.toUpperCase() === String(ivsiMap.sheet).toUpperCase()
    );

  if (!ws) {
    throw new Error(`Sheet "${ivsiMap.sheet}" not found in ${path.basename(filePath)}`);
  }

  let dataRow = 2;
  const checkCols = [
    ivsiMap.invoiceNumber,
    ivsiMap.bookingNumber,
    ...(ivsiMap.shipper || []),
  ];
  const hasRow2 = checkCols.some((col) => col && getCellText(ws, col, 2) !== "");
  if (!hasRow2) {
    for (let r = 3; r <= Math.min(ws.rowCount, 20); r++) {
      if (checkCols.some((col) => col && getCellText(ws, col, r) !== "")) {
        dataRow = r;
        break;
      }
    }
  }

  const readCols = (cols) => (cols || []).map((col) => getCellText(ws, col, dataRow));

  const rawShipper = readCols(ivsiMap.shipper);
  const rawConsignee = readCols(ivsiMap.consignee);
  const rawNotify = readCols(ivsiMap.notify);
  const rawDescription = readCols(ivsiMap.description);
  const rawMark1 = readCols(ivsiMap.mark1);

  const ivsiDescription = extractDescriptionFromIvsi(wb);
  const descriptionSource =
    ivsiDescription.length > 0 ? ivsiDescription : rawDescription;

  const bookingNo = getCellText(ws, ivsiMap.bookingNumber, dataRow);
  const blPcs = getCellText(ws, ivsiMap.blCopies, dataRow);
  const innerCargo = ivsiMap.innerCargo
    ? getCellText(ws, ivsiMap.innerCargo, dataRow)
    : "";

  const hasInnerCargo = Boolean(innerCargo);
  const unitCode = hasInnerCargo ? "PK" : "NE";
  const unitType = hasInnerCargo ? "PACKAGES" : "UNIT";
  const noUnits = countChassisUnits(ws, blPcs);
  const totalInWords = formatUnitsInWords(noUnits, unitType);

  const localVessel = ivsiMap.localVessel
    ? getCellText(ws, ivsiMap.localVessel, dataRow)
    : "";
  const oceanVessel = ivsiMap.oceanVessel
    ? getCellText(ws, ivsiMap.oceanVessel, dataRow)
    : "";
  const explicitVoyage = ivsiMap.voyage
    ? getCellText(ws, ivsiMap.voyage, dataRow)
    : "";
  const { vesselName, voyageNo } = parseVesselAndVoyage(
    oceanVessel || localVessel,
    explicitVoyage
  );
  const hsCode = extractHsCode(ws, dataRow, descriptionSource);

  const blIssuePlace = ivsiMap.blIssue
    ? getCellText(ws, ivsiMap.blIssue, dataRow)
    : "";
  const blPaymentPlace = ivsiMap.blPayment
    ? getCellText(ws, ivsiMap.blPayment, dataRow)
    : "";

  const record = {
    sourceFileName: path.parse(filePath).name,
    dataRow,
    bookingNo,
    invoiceNo: getCellText(ws, ivsiMap.invoiceNumber, dataRow),
    vessel: vesselName,
    vesselCode: localVessel && localVessel !== vesselName ? localVessel : "",
    voyage: voyageNo,
    hsCode,
    polCode: getCellText(ws, ivsiMap.portOfLoading, dataRow),
    porName: getCellText(ws, ivsiMap.from, dataRow),
    podCode: getCellText(ws, ivsiMap.portOfDischarge, dataRow),
    podName: getCellText(ws, ivsiMap.forTranshipTo, dataRow),
    fdCode: getCellText(ws, ivsiMap.finalDestination, dataRow),
    blPcs,
    blIssuePlace,
    blPaymentPlace,
    innerCargo,
    noUnits,
    totalInWords,
    unitCode,
    unitType,
    weight: getCellText(ws, ivsiMap.weight, dataRow),
    m3: getCellText(ws, ivsiMap.m3, dataRow),
    lwh: getCellText(ws, ivsiMap.lwh, dataRow),

    shipperNameLines: toLinesMaxChars(rawShipper.slice(0, 1), 2),
    shipperAddressLines: toLinesMaxChars(rawShipper.slice(1), 5),
    consigneeNameLines: toLinesMaxChars(rawConsignee.slice(0, 1), 2),
    consigneeAddressLines: toLinesMaxChars(rawConsignee.slice(1), 5),
    notifyNameLines: toLinesMaxChars(rawNotify.slice(0, 1), 2),
    notifyAddressLines: toLinesMaxChars(rawNotify.slice(1), 5),
    item1Lines: toLinesMaxChars(descriptionSource, 25),
    mark1Lines: toLinesMaxChars(rawMark1, 20),
  };

  console.log(`[RORO Extracted ${record.sourceFileName} @ row ${dataRow}]:`, {
    bookingNo: record.bookingNo,
    vessel: record.vessel,
    vesselCode: record.vesselCode,
    voyage: record.voyage,
    polCode: record.polCode,
    porName: record.porName,
    podCode: record.podCode,
    podName: record.podName,
    blPaymentPlace: record.blPaymentPlace,
    blIssuePlace: record.blIssuePlace,
    hsCode: record.hsCode,
    noUnits: record.noUnits,
    totalInWords: record.totalInWords,
    unitCode: record.unitCode,
    unitType: record.unitType,
  });

  return record;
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

  for (const item of stagedFiles) {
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
    const excelFiles = entries
      .filter(
        (e) =>
          e.isFile() &&
          !e.name.startsWith("~$") &&
          /\.(xlsx|xls|xlsm)$/i.test(e.name)
      )
      .map((e) => path.join(inputFolder, e.name));

    if (excelFiles.length === 0) {
      throw new Error(`No Excel files found in folder: ${inputFolder}`);
    }

    const workRoot = await fsp.mkdtemp(path.join(os.tmpdir(), "acl-roro-"));
    const vbsPath = path.join(workRoot, "acl_roro_batch.vbs");

    try {
      const cleanCarrier = sanitizeAscii(carrierName);
      const jobs = [];

      for (let i = 0; i < excelFiles.length; i++) {
        const record = await extractFromBaseSheet(excelFiles[i]);
        const aclCells = buildAclRoroCellUpdates(record, cleanCarrier);
        const jobTempDir = path.join(workRoot, `job_${i}`);
        await fsp.mkdir(jobTempDir, { recursive: true });

        jobs.push({
          baseName: record.sourceFileName,
          jobTempDir,
          aclCells,
        });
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
      for (const job of jobs) {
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
  extractFromBaseSheet,
  buildAclRoroCellUpdates,
};