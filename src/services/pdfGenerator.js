// src/services/pdfGenerator.js
const fs = require("fs");
const os = require("os");
const path = require("path");
const { execFile } = require("child_process");
const { promisify } = require("util");
const { ACL01_MAP } = require("../generators/acl01Map");

const execFileAsync = promisify(execFile);

const SO_CHECK_CELLS = [
  "Q112", "AB112", "AM112", "AX112", "BI112",
  "BT112", "CE112", "CP112", "DA112", "DL112",
  "DW112", "EH112", "ES112",
];

const SO_PRINT_ROWS = [
  114, 128, 142, 156, 170,
  184, 198, 212, 226, 240,
  254, 268, 282,
];

function filterValidContainers(containers = []) {
  if (!Array.isArray(containers)) return [];
  return containers.filter(
    (c) => c && typeof c === "object" && String(c.containerNo ?? c.no ?? "").trim() !== ""
  );
}

function normalizeValue(val, { keepDecimals = null, keepAsString = false } = {}) {
  if (val === undefined || val === null) return "";
  if (typeof val === "number") {
    if (!Number.isFinite(val)) return "";
    return keepDecimals != null ? Number(val.toFixed(keepDecimals)) : val;
  }
  const str = String(val).replace(/^'+/, "").trim();
  if (!str) return "";
  if (!keepAsString && /^[+-]?(\d+\.?\d*|\.\d+)$/.test(str)) {
    const num = Number(str);
    if (Number.isFinite(num)) {
      return keepDecimals != null ? Number(num.toFixed(keepDecimals)) : num;
    }
  }
  return str.toUpperCase();
}

function 
buildCellUpdates(payload = {}) {
  const updates = [];
  const pushCell = (addr, val, opts = {}) => {
  if (!addr) return;
  const effectiveOpts = {
    keepAsString: opts.keepDecimals ? false : (opts.keepAsString ?? true),
    ...opts,
  };
  const cleaned = normalizeValue(val, effectiveOpts);
  updates.push({ addr, value: cleaned === "" ? null : cleaned });
};

  // 1. Top booking
  const rawTop = payload.topBooking || payload.s || {};
  const topBooking = {
    ...rawTop,
    regNo: String(rawTop.regNo ?? "8").trim() || "8",
  };

  const STRING_ONLY_TOP_KEYS = new Set([
  "regNo",
  "bookingNo",
  "faxNo1",
  "faxNo2",
  "faxNo3",
]);
  for (const [key, addr] of Object.entries(ACL01_MAP.topBooking || {})) {
    if (key === "spx") continue;
    pushCell(addr, topBooking[key], { keepAsString: STRING_ONLY_TOP_KEYS.has(key) });
  }

  // 2. Parties
  const parties = payload.parties || {};
  for (const [key, spec] of Object.entries(ACL01_MAP.parties || {})) {
    const arr = Array.isArray(parties[key]) ? parties[key] : [];
    const count = spec.endRow - spec.startRow + 1;
    for (let i = 0; i < count; i++) {
      pushCell(`${spec.col}${spec.startRow + i}`, arr[i]);
    }
  }

  // 3. Vessel & Routing
  const vesselAndRouting = payload.vesselAndRouting || {};
  for (const [key, addr] of Object.entries(ACL01_MAP.vesselAndRouting || {})) {
    pushCell(addr, vesselAndRouting[key]);
  }

  // 4. SO Description Items 1..10
  const items = Array.isArray(payload.items) ? payload.items : [];
  (ACL01_MAP.soDescriptionItems || []).forEach((spec, idx) => {
    const rawItem = items[idx];
    const arr = Array.isArray(rawItem) ? rawItem : rawItem?.lines || [];
    const count = spec.endRow - spec.startRow + 1;
    for (let i = 0; i < count; i++) {
      pushCell(`${spec.col}${spec.startRow + i}`, arr[i]);
    }
  });

  // 5. Bottom of Item 1 & Payment
  const bottomOfItem1 = payload.bottomOfItem1 || {};
  for (const [key, addr] of Object.entries(ACL01_MAP.bottomOfItem1 || {})) {
    pushCell(addr, bottomOfItem1[key], { keepDecimals: key === "m3" ? 3 : null });
  }

  const payment = payload.payment || {};
  for (const [key, addr] of Object.entries(ACL01_MAP.payment || {})) {
    pushCell(addr, payment[key], { keepDecimals: key === "m3" ? 3 : null });
  }

  // 6. Marks 1..3
  const marks = Array.isArray(payload.marks) ? payload.marks : [];
  (ACL01_MAP.marks || []).forEach((spec, idx) => {
    const rawMark = marks[idx];
    const arr = Array.isArray(rawMark) ? rawMark : rawMark?.lines || [];
    const count = spec.endRow - spec.startRow + 1;
    for (let i = 0; i < count; i++) {
      pushCell(`${spec.col}${spec.startRow + i}`, arr[i]);
    }
  });

  // 7. Contacts & Remarks
  const contacts = payload.contactsAndRemarks || {};
  pushCell(ACL01_MAP.contactsAndRemarks?.faxNo1, contacts.faxNo1, { keepAsString: true });
  pushCell(ACL01_MAP.contactsAndRemarks?.faxNo2, contacts.faxNo2, { keepAsString: true });
  pushCell(ACL01_MAP.contactsAndRemarks?.faxNo3, contacts.faxNo3, { keepAsString: true });

  const mailSpec = ACL01_MAP.contactsAndRemarks?.shipperMailAddress;
  if (mailSpec) {
    const mailArr = Array.isArray(contacts.shipperMailAddress) ? contacts.shipperMailAddress : [];
    const count = mailSpec.endRow - mailSpec.startRow + 1;
    for (let i = 0; i < count; i++) {
      pushCell(`${mailSpec.col}${mailSpec.startRow + i}`, mailArr[i]);
    }
  }

  const remSpec = ACL01_MAP.contactsAndRemarks?.remarks;
  if (remSpec) {
    const remArr = Array.isArray(contacts.remarks) ? contacts.remarks : [];
    const count = remSpec.endRow - remSpec.startRow + 1;
    for (let i = 0; i < count; i++) {
      pushCell(`${remSpec.col}${remSpec.startRow + i}`, remArr[i]);
    }
  }

  // 8. Containers 1..14 — ignore any container without a non-empty containerNo
  const validContainers = filterValidContainers(payload.containers);
  const containerFieldKeys = [
    "containerNo", "sealNo", "size", "type", "noUnits",
    "unitCode", "cargoTypeCode", "unitType", "weight", "m3", "tareWeight",
  ];
  (ACL01_MAP.containers || []).forEach((spec, idx) => {
    const cEntry = validContainers[idx] || {};
    for (const fKey of containerFieldKeys) {
      if (spec[fKey]) {
        pushCell(spec[fKey], cEntry[fKey], { keepDecimals: fKey === "m3" ? 3 : null });
      }
    }
  });

  return updates;
}


function vbsStr(val) {
  if (val === null || val === undefined) return '""';
  const s = String(val).replace(/"/g, '""').replace(/\r?\n/g, " ");
  return `"${s}"`;
}

function buildVbScript({ templatePath, pdfPath, spxNo, cells }) {
  const cellLines = cells
    .filter((c) => c.value !== null && c.value !== undefined && c.value !== "")
    .map((c) => {
      const rhs = typeof c.value === "number" ? String(c.value) : vbsStr(c.value);
      return `  wsAcl.Range(${vbsStr(c.addr)}).Value = ${rhs}`;
    })
    .join("\r\n");

  const checkArrStr = SO_CHECK_CELLS.map(vbsStr).join(", ");
  const rowArrStr = SO_PRINT_ROWS.join(", ");
  const cleanSpx = String(spxNo || "SPX-00-00").trim().toUpperCase() || "SPX-00-00";
  // Excel header codes: font + size + slate-blue RGB (#4B72B0)
  const leftHeaderVal = `&"Arial,Regular"&10&K4B72B0${cleanSpx}`;

  return `Option Explicit

Dim xl, wb, wsAcl, wsSO, wsItems, wsPage2
Dim lastPrintRow, chkRow, valStr
Dim lastRow, g, chkCells, printRows, chkVal

Set xl = CreateObject("Excel.Application")
xl.Visible = False
xl.DisplayAlerts = False
xl.EnableEvents = False

On Error Resume Next
xl.ScreenUpdating = False
On Error GoTo 0

Set wb = xl.Workbooks.Open(${vbsStr(templatePath)}, False, True)
Set wsAcl = wb.Worksheets("ACL01")
Set wsSO = wb.Worksheets("SO")
Set wsItems = wb.Worksheets("ITEMS")
Set wsPage2 = wb.Worksheets("2nd page")

${cellLines}

xl.CalculateFull


' Replace template filename in the PDF top-left header with SPX no.
wsSO.PageSetup.LeftHeader = ${vbsStr(leftHeaderVal)}

' 1. ITEMS sheet PrintArea ($B$1:$AU$<lastPrintRow>)
lastPrintRow = 26
For chkRow = 2 To 236 Step 26
  valStr = Trim(CStr(wsItems.Range("B" & chkRow).Value & ""))
  If valStr <> "" Then
    lastPrintRow = chkRow + 24
  End If
Next
wsItems.PageSetup.PrintArea = "$B$1:$AU$" & lastPrintRow

' 2. SO sheet PrintArea ($C$1:$AZ$<lastRow>)
lastRow = 100
chkCells = Array(${checkArrStr})
printRows = Array(${rowArrStr})
For g = 0 To UBound(chkCells)
  chkVal = Trim(CStr(wsAcl.Range(chkCells(g)).Value & ""))
  If chkVal <> "" Then
    lastRow = printRows(g)
  End If
Next
wsSO.PageSetup.PrintArea = "$C$1:$AZ$" & lastRow

' 3. Select SO + 2nd page always; include ITEMS only when additional item blocks exist
If lastPrintRow <= 26 Then
  wb.Sheets(Array("SO", "2nd page")).Select
Else
  wb.Sheets(Array("SO", "ITEMS", "2nd page")).Select
End If

' 4. Export PDF (0 = xlTypePDF)
xl.ActiveSheet.ExportAsFixedFormat 0, ${vbsStr(pdfPath)}

wb.Close False
xl.Quit

Set wsPage2 = Nothing
Set wsItems = Nothing
Set wsSO = Nothing
Set wsAcl = Nothing
Set wb = Nothing
Set xl = Nothing
`;
}

class PdfGeneratorService {
  constructor(templatePath) {
    this.templatePath = path.resolve(templatePath);
    this.queue = Promise.resolve();
  }

  generatePdfBuffer(payload = {}) {
    const job = this.queue.then(() => this._runVbScriptExport(payload));
    this.queue = job.catch(() => {});
    return job;
  }

  async _runVbScriptExport(payload) {
    const id = `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const vbsPath = path.join(os.tmpdir(), `dr_export_${id}.vbs`);
    const pdfPath = path.join(os.tmpdir(), `dr_pdf_${id}.pdf`);

    const top = payload.topBooking || payload.s || {};
    const spxNo = String(top.spx ?? "").trim() || "SPX-00-00";

    const vbsCode = buildVbScript({
      templatePath: this.templatePath,
      pdfPath,
      spxNo,
      cells: buildCellUpdates(payload),
    });

    try {
      fs.writeFileSync(vbsPath, vbsCode, "utf8");

      await execFileAsync(
        "cscript.exe",
        ["//NoLogo", vbsPath],
        { windowsHide: true, timeout: 60000 }
      );

      if (!fs.existsSync(pdfPath)) {
        throw new Error("Excel exported without generating the PDF file.");
      }

      return fs.readFileSync(pdfPath);
    } finally {
      [vbsPath, pdfPath].forEach((file) => {
        if (fs.existsSync(file)) {
          try { fs.unlinkSync(file); } catch (_) {}
        }
      });
    }
  }
}

module.exports = {
  PdfGeneratorService,
  filterValidContainers,
  buildCellUpdates,
  buildVbScript,
};