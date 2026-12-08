const fs = require("fs");
const fsp = require("fs/promises");
const os = require("os");
const path = require("path");
const { execFile } = require("child_process");
const { promisify } = require("util");
const ExcelJS = require("exceljs");
const archiverModule = require("archiver");

const ivsiMap = require("../services/ivsiMap");
const { ACL_RORO_MAP } = require("../services/aclRoroMap");

const execFileAsync = promisify(execFile);
const MAX_LINE_CHARS = 35;

function createZipArchive(format = "zip", options = { zlib: { level: 6 } }) {
  if (typeof archiverModule === "function") return archiverModule(format, options);
  if (archiverModule && typeof archiverModule.create === "function") {
    return archiverModule.create(format, options);
  }
  if (archiverModule && typeof archiverModule.default === "function") {
    return archiverModule.default(format, options);
  }
  throw new Error("Unable to initialize 'archiver'. Check `npm install archiver`.");
}

function sanitizeAscii(value) {
  if (value === null || value === undefined) return "";
  const raw =
    typeof value === "object" && value.richText
      ? value.richText.map((p) => p.text).join("")
      : typeof value === "object" && value.result !== undefined
      ? String(value.result)
      : String(value);

  return raw
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\u00A0/g, " ")
    .replace(/[“”]/g, '"')
    .replace(/[‘’]/g, "'")
    .replace(/[–—]/g, "-")
    .replace(/[^\x20-\x7E]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toUpperCase();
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

function toLinesMaxChars(input, maxLines, maxLen = MAX_LINE_CHARS) {
  const lines = Array.from({ length: maxLines }, () => "");
  const sourceList = Array.isArray(input) ? input : [input];

  const tokens = [];
  for (const item of sourceList) {
    const clean = sanitizeAscii(item);
    if (!clean) continue;
    for (const word of clean.split(" ")) {
      if (word.length <= maxLen) {
        tokens.push(word);
      } else {
        for (let i = 0; i < word.length; i += maxLen) {
          tokens.push(word.slice(i, i + maxLen));
        }
      }
    }
  }

  let lineIdx = 0;
  for (const token of tokens) {
    if (lineIdx >= maxLines) break;
    const current = lines[lineIdx];
    if (!current) {
      lines[lineIdx] = token;
    } else if (current.length + 1 + token.length <= maxLen) {
      lines[lineIdx] = `${current} ${token}`;
    } else {
      lineIdx++;
      if (lineIdx < maxLines) lines[lineIdx] = token;
    }
  }

  return lines;
}

function pad35Lines(lines, expectedCount) {
  let out = "";
  for (let i = 0; i < expectedCount; i++) {
    const line = String(lines[i] || "").slice(0, MAX_LINE_CHARS);
    out += line.padEnd(MAX_LINE_CHARS, " ");
  }
  return out;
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

/**
 * Extracts data from the BASE sheet of an IVSI workbook using ivsiMap.js.
 */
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

  const readCols = (cols) =>
    (cols || []).map((col) => getCellText(ws, col, dataRow));

  const rawShipper = readCols(ivsiMap.shipper);
  const rawConsignee = readCols(ivsiMap.consignee);
  const rawNotify = readCols(ivsiMap.notify);
  const rawDescription = readCols(ivsiMap.description);
  const rawMark1 = readCols(ivsiMap.mark1);

  return {
    sourceFileName: path.parse(filePath).name,
    bookingNo: getCellText(ws, ivsiMap.bookingNumber, dataRow),
    invoiceNo: getCellText(ws, ivsiMap.invoiceNumber, dataRow),
    vessel:
      getCellText(ws, ivsiMap.oceanVessel, dataRow) ||
      getCellText(ws, ivsiMap.localVessel, dataRow),
    polCode: getCellText(ws, ivsiMap.portOfLoading, dataRow),
    porName: getCellText(ws, ivsiMap.from, dataRow),
    podCode: getCellText(ws, ivsiMap.portOfDischarge, dataRow),
    podName: getCellText(ws, ivsiMap.forTranshipTo, dataRow),
    fdCode: getCellText(ws, ivsiMap.finalDestination, dataRow),
    blPcs: getCellText(ws, ivsiMap.blCopies, dataRow),
    weight: getCellText(ws, ivsiMap.weight, dataRow),
    m3: getCellText(ws, ivsiMap.m3, dataRow),
    lwh: getCellText(ws, ivsiMap.lwh, dataRow),

    shipperNameLines: toLinesMaxChars(rawShipper.slice(0, 2), 2),
    shipperAddressLines: toLinesMaxChars(rawShipper.slice(2), 5),
    consigneeNameLines: toLinesMaxChars(rawConsignee.slice(0, 2), 2),
    consigneeAddressLines: toLinesMaxChars(rawConsignee.slice(2), 5),
    notifyNameLines: toLinesMaxChars(rawNotify.slice(0, 2), 2),
    notifyAddressLines: toLinesMaxChars(rawNotify.slice(2), 5),
    item1Lines: toLinesMaxChars(rawDescription, 25),
    mark1Lines: toLinesMaxChars(rawMark1, 20),
  };
}

/**
 * Builds both ACL01 cell writes and the exact concatenated OUTPUT cells
 * that ShipperConsgineeNotify / ItemOne / ItemTwo / ItemThree / MarkOne created.
 */
function buildAclRoroCellUpdates(record) {
  const aclCells = [];
  const pushAcl = (coord, val, opts = {}) => {
    if (!coord) return;
    const addr = coord.split(":")[0]; // top-left cell if merged range
    const cleaned = normalizeValue(val, opts);
    if (cleaned !== "") {
      aclCells.push({ addr, value: cleaned });
    }
  };

  // Top Bookings
  pushAcl(ACL_RORO_MAP.topBookings.bookingNoRange, record.bookingNo, { keepAsString: true });
  pushAcl(ACL_RORO_MAP.topBookings.blPcs, record.blPcs, { keepAsString: false });

  // Vessel Details
  pushAcl(ACL_RORO_MAP.vesselDetails.vessel, record.vessel);
  pushAcl(ACL_RORO_MAP.vesselDetails.polCode, record.polCode);
  pushAcl(ACL_RORO_MAP.vesselDetails.porName, record.porName);
  pushAcl(ACL_RORO_MAP.vesselDetails.podCode, record.podCode);
  pushAcl(ACL_RORO_MAP.vesselDetails.podName, record.podName);
  pushAcl(ACL_RORO_MAP.vesselDetails.fdCode, record.fdCode);

  // Item 1 Details & Payments
  pushAcl(ACL_RORO_MAP.itemDetails.item1.weight, record.weight, { keepAsString: false });
  pushAcl(ACL_RORO_MAP.itemDetails.item1.m3, record.m3, { keepDecimals: 3 });
  pushAcl(ACL_RORO_MAP.payments.weight, record.weight, { keepAsString: false });
  pushAcl(ACL_RORO_MAP.payments.m3, record.m3, { keepDecimals: 3 });

  const pushColumnRange = (rangeStr, lines) => {
    const [startRef, endRef] = rangeStr.split(":");
    const col = startRef.match(/[A-Z]+/)[0];
    const startRow = parseInt(startRef.match(/\d+/)[0], 10);
    const endRow = parseInt(endRef.match(/\d+/)[0], 10);
    for (let r = startRow, idx = 0; r <= endRow; r++, idx++) {
      pushAcl(`${col}${r}`, lines[idx], { keepAsString: true });
    }
  };

  pushColumnRange(ACL_RORO_MAP.parties.shipperNameRange, record.shipperNameLines);
  pushColumnRange(ACL_RORO_MAP.parties.shipperAddressRange, record.shipperAddressLines);
  pushColumnRange(ACL_RORO_MAP.parties.consigneeNameRange, record.consigneeNameLines);
  pushColumnRange(ACL_RORO_MAP.parties.consigneeAddressRange, record.consigneeAddressLines);
  pushColumnRange(ACL_RORO_MAP.parties.notifyNameRange, record.notifyNameLines);
  pushColumnRange(ACL_RORO_MAP.parties.notifyAddressRange, record.notifyAddressLines);
  pushColumnRange(ACL_RORO_MAP.soDescription.itemNo1Range, record.item1Lines);
  pushColumnRange(ACL_RORO_MAP.marks.mark1Range, record.mark1Lines);

  // Direct replacements for VBA ShipperConsgineeNotify / ItemOne..Three / MarkOne
  const outputCells = [
    { addr: "A25", value: pad35Lines(record.shipperNameLines, 2) },
    { addr: "A26", value: pad35Lines(record.shipperAddressLines, 5) },
    { addr: "A28", value: pad35Lines(record.consigneeNameLines, 2) },
    { addr: "A29", value: pad35Lines(record.consigneeAddressLines, 5) },
    { addr: "A31", value: pad35Lines(record.notifyNameLines, 2) },
    { addr: "A32", value: pad35Lines(record.notifyAddressLines, 5) },
    { addr: "A44", value: pad35Lines(record.item1Lines, 25) },
    { addr: "A104", value: pad35Lines([], 25) },
    { addr: "A157", value: pad35Lines([], 25) },
    { addr: "A749", value: pad35Lines(record.mark1Lines, 20) },
  ];

  return { aclCells, outputCells };
}

/**
 * Generates a single VBScript (matching CONTAINER's pdfGenerator.js approach)
 * that opens the template ONCE, processes every job in the batch, exports
 * OUTPUT!A1:A870 to .txt and SO to .pdf, and quits cleanly.
 */
function buildBatchVbScript({ templatePath, jobs }) {
  const jobBlocks = jobs
    .map((job, idx) => {
      const aclLines = job.aclCells
        .map((c) => {
          const rhs = typeof c.value === "number" ? String(c.value) : vbsStr(c.value);
          return `SetCellSafe wsAcl, ${vbsStr(c.addr)}, ${rhs}`;
        })
        .join("\r\n");

      const outLines = job.outputCells
        .map((c) => `wsOut.Range(${vbsStr(c.addr)}).Value = ${vbsStr(c.value)}`)
        .join("\r\n");

      return `
' --- JOB ${idx + 1}: ${job.baseName} ---
ClearInputRanges wsAcl
${aclLines}
${outLines}

xl.CalculateFull

' Export OUTPUT!A1:A870 to TXT (matching CreateTextFile macro)
Set stream = fso.CreateTextFile(${vbsStr(job.txtPath)}, True, False)
For rowIdx = 1 To 870
  stream.WriteLine CStr(wsOut.Range("A" & rowIdx).Value & "")
Next
stream.Close
Set stream = Nothing

' Export SO sheet to PDF (0 = xlTypePDF)
wsSO.ExportAsFixedFormat 0, ${vbsStr(job.pdfPath)}, 0, True, False, , , False
`;
    })
    .join("\r\n");

  return `Option Explicit

Dim xl, wb, wsAcl, wsOut, wsSO, fso, stream, rowIdx

Sub SetCellSafe(ws, addr, val)
  Dim rng
  Set rng = ws.Range(addr)
  If rng.MergeCells Then
    rng.MergeArea.Cells(1, 1).Value = val
  Else
    rng.Value = val
  End If
End Sub

Sub ClearRangeSafe(ws, rangeAddr)
  Dim rng, c, topLeft
  Set rng = ws.Range(rangeAddr)
  For Each c In rng.Cells
    If c.MergeCells Then
      Set topLeft = c.MergeArea.Cells(1, 1)
      If c.Address = topLeft.Address Then topLeft.Value = Empty
    Else
      c.Value = Empty
    End If
  Next
End Sub

Sub ClearInputRanges(ws)
  Dim ranges, r
  ranges = Array( _
    "V4", "D8", "F20", "E22", "L22", "E26", "L26", "E30", _
    "E62:E68", "D70", "D72", "F76", "M76", "R76", "D78", "L78", "U78", _
    "B11:B12", "B14:B18", "B36:B60", "B90:B109", _
    "N11:N12", "N14:N18", "N36:N60", "N90:N109", _
    "Z11:Z12", "Z14:Z18", "Z36:Z60", "Z90:Z109" _
  )
  For Each r In ranges
    ClearRangeSafe ws, r
  Next
End Sub

Set fso = CreateObject("Scripting.FileSystemObject")
Set xl = CreateObject("Excel.Application")
xl.Visible = False
xl.DisplayAlerts = False
xl.EnableEvents = False

On Error Resume Next
xl.ScreenUpdating = False
On Error GoTo 0

Set wb = xl.Workbooks.Open(${vbsStr(templatePath)}, False, True)
Set wsAcl = wb.Worksheets("ACL01")
Set wsOut = wb.Worksheets("OUTPUT")
Set wsSO = wb.Worksheets("SO")

${jobBlocks}

wb.Close False
xl.Quit

Set wsSO = Nothing
Set wsOut = Nothing
Set wsAcl = Nothing
Set wb = Nothing
Set xl = Nothing
Set fso = Nothing
`;
}

async function createOutputZip(stagedFiles, zipOutPath) {
  await fsp.mkdir(path.dirname(zipOutPath), { recursive: true });

  return new Promise((resolve, reject) => {
    const output = fs.createWriteStream(zipOutPath);
    const archive = createZipArchive("zip", { zlib: { level: 6 } });

    output.on("close", () => resolve(zipOutPath));
    output.on("error", (err) => reject(err));
    archive.on("error", (err) => reject(err));

    archive.pipe(output);

    for (const item of stagedFiles) {
      archive.file(item.pdfSourcePath, { name: `PDF/${item.baseName}.pdf` });
      archive.file(item.txtSourcePath, { name: `TXT/${item.baseName}.txt` });
    }

    archive.finalize();
  });
}

class AclRoroGeneratorService {
  constructor(templatePath) {
    this.templatePath = path.resolve(templatePath);
    this.queue = Promise.resolve();
  }

  processFolder({ inputFolder, zipOutPath }) {
    const job = this.queue.then(() =>
      this._runBatch({ inputFolder, zipOutPath })
    );
    this.queue = job.catch(() => {});
    return job;
  }

  async _runBatch({ inputFolder, zipOutPath }) {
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
      const jobs = [];
      for (let i = 0; i < excelFiles.length; i++) {
        const record = await extractFromBaseSheet(excelFiles[i]);
        const { aclCells, outputCells } = buildAclRoroCellUpdates(record);
        const safeBase = record.sourceFileName.replace(/[<>:"/\\|?*]+/g, "_");

        jobs.push({
          baseName: record.sourceFileName,
          txtPath: path.join(workRoot, `${i}_${safeBase}.txt`),
          pdfPath: path.join(workRoot, `${i}_${safeBase}.pdf`),
          aclCells,
          outputCells,
        });
      }

      const vbsCode = buildBatchVbScript({
        templatePath: this.templatePath,
        jobs,
      });
      await fsp.writeFile(vbsPath, vbsCode, "utf8");

      await execFileAsync(
        "cscript.exe",
        ["//NoLogo", vbsPath],
        { windowsHide: true, timeout: 120000 }
      );

      const stagedFiles = jobs.map((job) => {
        if (!fs.existsSync(job.txtPath) || !fs.existsSync(job.pdfPath)) {
          throw new Error(`Missing TXT or PDF output for "${job.baseName}"`);
        }
        return {
          baseName: job.baseName,
          txtSourcePath: job.txtPath,
          pdfSourcePath: job.pdfPath,
        };
      });

      await createOutputZip(stagedFiles, path.resolve(zipOutPath));

      return {
        zipPath: path.resolve(zipOutPath),
        processedCount: stagedFiles.length,
        files: stagedFiles.map((s) => s.baseName),
      };
    } finally {
      await fsp.rm(workRoot, { recursive: true, force: true }).catch(() => {});
    }
  }
}

// Backward-compatible helper function matching your existing server.js call
async function processAclRoroFolder({ inputFolder, templatePath, zipOutPath }) {
  const service = new AclRoroGeneratorService(templatePath);
  return service.processFolder({ inputFolder, zipOutPath });
}

module.exports = {
  AclRoroGeneratorService,
  processAclRoroFolder,
  extractFromBaseSheet,
  buildAclRoroCellUpdates,
};