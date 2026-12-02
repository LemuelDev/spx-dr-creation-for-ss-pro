// drTxtGenerator.js — Targets OUTPUT sheet (A1:A1384), exports 1,500 lines without trimming trailing blanks
const fs = require('fs');
const XLSX = require('xlsx');
const { ACL01_MAP } = require('./acl01Map');

const TOTAL_ROWS = 1500;

const UNIT_TYPE_TO_COUNT_CELL = {
  E68: 'E64',     // Bottom of Item 1
  R76: 'F76',     // Payment
  E124: 'E120',   // Container 1
  P124: 'P120',   // Container 2
  AA124: 'AA120', // Container 3
  AL124: 'AL120', // Container 4
  AW124: 'AW120', // Container 5
  BH124: 'BH120', // Container 6
  BS124: 'BS120', // Container 7
  CD124: 'CD120', // Container 8
  CO124: 'CO120', // Container 9
  CZ124: 'CZ120', // Container 10
  DK124: 'DK120', // Container 11
  DV124: 'DV120', // Container 12
  EG124: 'EG120', // Container 13
  ER124: 'ER120', // Container 14
};

// Suppress container weight/M3 unit labels when their paired weight/M3 value is empty or 0
const CONTAINER_UNIT_TO_MEASURE_CELL = {
  H126: 'D126',   H128: 'D128',   // Container 1
  S126: 'O126',   S128: 'O128',   // Container 2
  AD126: 'Z126',  AD128: 'Z128',  // Container 3
  AO126: 'AK126', AO128: 'AK128', // Container 4
  AZ126: 'AV126', AZ128: 'AV128', // Container 5
  BK126: 'BG126', BK128: 'BG128', // Container 6
  BV126: 'BR126', BV128: 'BR128', // Container 7
  CG126: 'CC126', CG128: 'CC128', // Container 8
  CR126: 'CN126', CR128: 'CN128', // Container 9
  DC126: 'CY126', DC128: 'CY128', // Container 10
  DN126: 'DJ126', DN128: 'DJ128', // Container 11
  DX126: 'DU126', DX128: 'DU128', // Container 12
  EH126: 'EF126', EH128: 'EF128', // Container 13
  ES126: 'EQ126', ES128: 'EQ128', // Container 14
};

function findOutputSheet(wb) {
  return wb.Sheets['OUTPUT'] || wb.Sheets['OUTPUT v1'] || wb.Sheets['Sheet1'];
}

function isEmptyOrZero(val) {
  if (val === undefined || val === null) return true;
  const s = String(val).trim();
  if (s === '' || s === '0') return true;
  const n = Number(s);
  return Number.isFinite(n) && n === 0;
}

function normalizeUnitLabel(val, unitsVal) {
  const s = String(val ?? '').trim();
  const n = Number(unitsVal);
  if (/^UNITS?$/i.test(s)) {
    return n === 1 ? 'UNIT' : 'UNITS';
  }
  return s;
}

function normalizeInputValue(val, { keepDecimals = null } = {}) {
  if (val === undefined || val === null) return '';
  if (typeof val === 'number') {
    if (!Number.isFinite(val)) return '';
    return keepDecimals != null ? val.toFixed(keepDecimals) : val;
  }

  const str = String(val).replace(/^'+/, '');
  if (!str) return '';

  if (/^[+-]?(\d+\.?\d*|\.\d+)$/.test(str.trim())) {
    const num = Number(str.trim());
    if (Number.isFinite(num)) {
      return keepDecimals != null ? num.toFixed(keepDecimals) : num;
    }
  }

  return str.replace(/[a-z]/g, (ch) => ch.toUpperCase());
}

function sanitizeAsciiInput(val, removedLog = null, fieldTag = '', opts = {}) {
  const normalized = normalizeInputValue(val, opts);
  if (typeof normalized === 'number') return normalized;

  let cleaned = '';
  for (let i = 0; i < normalized.length; i++) {
    const ch = normalized[i];
    const code = ch.charCodeAt(0);
    const isAllowedControl = code === 9 || code === 10 || code === 13;
    const isPrintableAscii = code >= 32 && code <= 126;

    if (isPrintableAscii || isAllowedControl) {
      cleaned += ch;
    } else if (Array.isArray(removedLog)) {
      removedLog.push({
        field: fieldTag,
        char: ch,
        code,
        reason: code > 127 ? 'NON_ASCII_GT_127' : 'CONTROL_CHAR',
      });
    }
  }
  return cleaned;
}

function padRightVBA(val, width) {
  const s = String(val ?? '');
  if (s.length >= width) return s.slice(0, width);
  return s + ' '.repeat(width - s.length);
}

function padTrimmedFixedVBA(val, maxLen) {
  const trimmed = String(val ?? '').trim().slice(0, maxLen);
  if (trimmed.length >= maxLen) return trimmed;
  return trimmed + ' '.repeat(maxLen - trimmed.length);
}

function joinLinesFixedVBA(lines, count, width) {
  let out = '';
  for (let i = 0; i < count; i++) {
    const v = Array.isArray(lines) ? lines[i] : '';
    out += padRightVBA(v, width);
  }
  return out;
}

function hasAnyNonEmpty(arr) {
  return Array.isArray(arr) && arr.some((v) => String(v ?? '').trim() !== '');
}

function writeCell(ws, addr, rawVal, { clearWhenEmpty = true, removedLog = null, fieldTag = '', keepDecimals = null } = {}) {
  if (!addr) return '';
  const val = sanitizeAsciiInput(rawVal, removedLog, fieldTag, { keepDecimals });

  if (val === undefined || val === null || val === '') {
    if (clearWhenEmpty) delete ws[addr];
    return '';
  }

  if (typeof val === 'number' && Number.isFinite(val)) {
    ws[addr] = { t: 'n', v: val };
  } else {
    ws[addr] = { t: 's', v: String(val) };
  }
  return val;
}

function getCellVal(ws, addr) {
  const cell = ws?.[addr];
  if (!cell || cell.v === undefined || cell.v === null) return '';
  return cell.v;
}

function resolveAclCell(aclWs, refAddr) {
  const upper = refAddr.toUpperCase();
  const rawVal = getCellVal(aclWs, upper);

  const measureCell = CONTAINER_UNIT_TO_MEASURE_CELL[upper];
  if (measureCell && isEmptyOrZero(getCellVal(aclWs, measureCell))) {
    return '';
  }

  const countCell = UNIT_TYPE_TO_COUNT_CELL[upper];
  if (countCell) {
    const countVal = getCellVal(aclWs, countCell);
    return normalizeUnitLabel(rawVal, countVal);
  }
  return rawVal;
}

function evalOutputFormula(formula, aclWs) {
  if (!formula) return '';
  const f = formula.startsWith('=') ? formula.trim() : `=${formula.trim()}`;

  const direct = f.match(/^=(?:\[\d+\])?'?ACL01'?!([A-Z]+\d+)$/i);
  if (direct) {
    return String(resolveAclCell(aclWs, direct[1]));
  }

  const ifZero = f.match(
    /^=IF\(\s*(?:\[\d+\])?'?ACL01'?!([A-Z]+\d+)\s*=\s*0\s*,\s*""\s*,\s*(?:\[\d+\])?'?ACL01'?!([A-Z]+\d+)\s*\)$/i
  );
  if (ifZero) {
    const checkVal = getCellVal(aclWs, ifZero[1].toUpperCase());
    if (isEmptyOrZero(checkVal)) return '';
    return String(resolveAclCell(aclWs, ifZero[2]));
  }

  const say = f.match(/^="SAY\s*:\s*"\s*&\s*(?:\[\d+\])?'?ACL01'?!([A-Z]+\d+)$/i);
  if (say) {
    const v = String(resolveAclCell(aclWs, say[1]));
    return v ? `SAY : ${v}` : '';
  }

  return '';
}

class DockReceiptTxtService {
  constructor(xlsmPath) {
    this.templateBuffer = fs.readFileSync(xlsmPath);

    const baseWb = XLSX.read(this.templateBuffer, { type: 'buffer', cellFormula: true });
    const outSheet = findOutputSheet(baseWb);
    if (!outSheet) throw new Error('OUTPUT sheet not found in template');

    this.outputRows = Array.from({ length: TOTAL_ROWS }, (_, idx) => {
      const cell = outSheet[`A${idx + 1}`];
      if (!cell) return { type: 'empty', val: '' };
      if (cell.f) return { type: 'formula', val: cell.f };
      return { type: 'static', val: cell.v != null ? String(cell.v) : '' };
    });
  }

  generateTxt(payload = {}, options = {}) {
    const clearWhenEmpty = options.clearWhenEmpty !== false;
    const eol = options.eol ?? '\r\n';
    const removedLog = Array.isArray(options.removedCharsLog) ? options.removedCharsLog : [];
    const writeOpts = { clearWhenEmpty, removedLog };

    const wb = XLSX.read(this.templateBuffer, { type: 'buffer', cellFormula: true });
    const aclWs = wb.Sheets['ACL01'];
    if (!aclWs) throw new Error('ACL01 sheet not found');

    // Keep all 1,500 rows (rows 1385..1500 remain blank lines)
    const lines = this.outputRows.map((rowDef) => (rowDef.type === 'static' ? rowDef.val : ''));

    // 1. Top booking
    const topBooking = payload.topBooking || {};
    for (const [key, addr] of Object.entries(ACL01_MAP.topBooking)) {
      writeCell(aclWs, addr, topBooking[key], { ...writeOpts, fieldTag: `topBooking.${key}` });
    }
    if (topBooking.regNo !== undefined && topBooking.regNo !== null && String(topBooking.regNo).trim() !== '') {
      lines[1] = String(getCellVal(aclWs, 'D2'));
    }

    // 2. Parties (Shipper, Consignee, Notify 1, Notify 2)
    const parties = payload.parties || {};
    for (const [key, spec] of Object.entries(ACL01_MAP.parties)) {
      const arr = Array.isArray(parties[key]) ? parties[key] : [];
      const count = spec.endRow - spec.startRow + 1;
      const written = [];
      for (let i = 0; i < count; i++) {
        const addr = `${spec.col}${spec.startRow + i}`;
        writeCell(aclWs, addr, arr[i], { ...writeOpts, fieldTag: `parties.${key}[${i}]` });
        written.push(getCellVal(aclWs, addr));
      }
      if (spec.outputRow && hasAnyNonEmpty(arr)) {
        lines[spec.outputRow - 1] = joinLinesFixedVBA(written, count, spec.lineWidth);
      }
    }

    // 3. Vessel & Routing
    const vesselAndRouting = payload.vesselAndRouting || {};
    for (const [key, addr] of Object.entries(ACL01_MAP.vesselAndRouting)) {
      writeCell(aclWs, addr, vesselAndRouting[key], { ...writeOpts, fieldTag: `vesselAndRouting.${key}` });
    }

    // 4. SO Description Items 1..10
    const items = Array.isArray(payload.items) ? payload.items : [];
    ACL01_MAP.soDescriptionItems.forEach((spec, idx) => {
      const rawItem = items[idx];
      const arr = Array.isArray(rawItem) ? rawItem : rawItem?.lines || [];
      const count = spec.endRow - spec.startRow + 1;
      const written = [];
      for (let i = 0; i < count; i++) {
        const addr = `${spec.col}${spec.startRow + i}`;
        writeCell(aclWs, addr, arr[i], { ...writeOpts, fieldTag: `items[${idx}][${i}]` });
        written.push(getCellVal(aclWs, addr));
      }
      if (spec.outputRow && hasAnyNonEmpty(arr)) {
        lines[spec.outputRow - 1] = joinLinesFixedVBA(written, count, spec.lineWidth);
      }
    });

    // 5. Bottom of Item 1 & Payment
    const bottomOfItem1 = payload.bottomOfItem1 || {};
    for (const [key, addr] of Object.entries(ACL01_MAP.bottomOfItem1)) {
      const rawVal = key === 'unitType'
        ? normalizeUnitLabel(bottomOfItem1[key], bottomOfItem1.noUnits)
        : bottomOfItem1[key];
      writeCell(aclWs, addr, rawVal, {
        ...writeOpts,
        fieldTag: `bottomOfItem1.${key}`,
        keepDecimals: key === 'm3' ? 3 : null,
      });
    }

    const payment = payload.payment || {};
    for (const [key, addr] of Object.entries(ACL01_MAP.payment)) {
      const rawVal = key === 'unitType'
        ? normalizeUnitLabel(payment[key], payment.noUnits)
        : payment[key];
      writeCell(aclWs, addr, rawVal, {
        ...writeOpts,
        fieldTag: `payment.${key}`,
        keepDecimals: key === 'm3' ? 3 : null,
      });
    }

    // 6. Marks 1..3
    const marks = Array.isArray(payload.marks) ? payload.marks : [];
    const mark1Spec = ACL01_MAP.marks[0];
    if (mark1Spec) {
      const rawM1 = marks[0];
      const arrM1 = Array.isArray(rawM1) ? rawM1 : rawM1?.lines || [];
      const countM1 = mark1Spec.endRow - mark1Spec.startRow + 1;
      const writtenM1 = [];
      for (let i = 0; i < countM1; i++) {
        const addr = `${mark1Spec.col}${mark1Spec.startRow + i}`;
        writeCell(aclWs, addr, arrM1[i], { ...writeOpts, fieldTag: `marks[0][${i}]` });
        writtenM1.push(getCellVal(aclWs, addr));
      }
      if (mark1Spec.outputRow && hasAnyNonEmpty(arrM1)) {
        lines[mark1Spec.outputRow - 1] = joinLinesFixedVBA(writtenM1, countM1, mark1Spec.lineWidth);
      }
    }
    ACL01_MAP.marks.slice(1).forEach((spec, idx) => {
      const rawMark = marks[idx + 1];
      const arr = Array.isArray(rawMark) ? rawMark : rawMark?.lines || [];
      const count = spec.endRow - spec.startRow + 1;
      for (let i = 0; i < count; i++) {
        writeCell(aclWs, `${spec.col}${spec.startRow + i}`, arr[i], {
          ...writeOpts,
          fieldTag: `marks[${idx + 1}][${i}]`,
        });
      }
    });

    // 7. Contacts & Remarks
    const contacts = payload.contactsAndRemarks || {};
    writeCell(aclWs, ACL01_MAP.contactsAndRemarks.faxNo1, contacts.faxNo1, {
      ...writeOpts,
      fieldTag: 'contactsAndRemarks.faxNo1',
    });
    writeCell(aclWs, ACL01_MAP.contactsAndRemarks.faxNo2, contacts.faxNo2, {
      ...writeOpts,
      fieldTag: 'contactsAndRemarks.faxNo2',
    });
    writeCell(aclWs, ACL01_MAP.contactsAndRemarks.faxNo3, contacts.faxNo3, {
      ...writeOpts,
      fieldTag: 'contactsAndRemarks.faxNo3',
    });

    const mailSpec = ACL01_MAP.contactsAndRemarks.shipperMailAddress;
    const mailArr = Array.isArray(contacts.shipperMailAddress) ? contacts.shipperMailAddress : [];
    const mailCount = mailSpec.endRow - mailSpec.startRow + 1;
    if (hasAnyNonEmpty(mailArr)) {
      for (let i = 0; i < mailCount; i++) {
        const addr = `${mailSpec.col}${mailSpec.startRow + i}`;
        writeCell(aclWs, addr, mailArr[i], {
          ...writeOpts,
          fieldTag: `contactsAndRemarks.shipperMailAddress[${i}]`,
        });
        lines[mailSpec.outputRows[i] - 1] = padRightVBA(getCellVal(aclWs, addr), mailSpec.lineWidth);
      }
    }

    const remSpec = ACL01_MAP.contactsAndRemarks.remarks;
    const remArr = Array.isArray(contacts.remarks) ? contacts.remarks : [];
    const remCount = remSpec.endRow - remSpec.startRow + 1;
    const writtenRem = [];
    for (let i = 0; i < remCount; i++) {
      const addr = `${remSpec.col}${remSpec.startRow + i}`;
      writeCell(aclWs, addr, remArr[i], {
        ...writeOpts,
        fieldTag: `contactsAndRemarks.remarks[${i}]`,
      });
      writtenRem.push(getCellVal(aclWs, addr));
    }
    if (hasAnyNonEmpty(remArr)) {
      lines[remSpec.outputRow - 1] = joinLinesFixedVBA(writtenRem, remCount, remSpec.lineWidth);
    }

    // 8. Containers 1..14
    const containerList = Array.isArray(payload.containers) ? payload.containers : [];
    const containerFieldKeys = [
      'containerNo',
      'sealNo',
      'size',
      'type',
      'noUnits',
      'unitCode',
      'cargoTypeCode',
      'unitType',
      'weight',
      'm3',
      'tareWeight',
    ];
    ACL01_MAP.containers.forEach((spec, idx) => {
      const cEntry = containerList[idx] || {};
      const hasContainerInput = Object.values(cEntry).some((v) => String(v ?? '').trim() !== '');

      for (const fKey of containerFieldKeys) {
        const rawCellVal = fKey === 'unitType'
          ? normalizeUnitLabel(cEntry[fKey], cEntry.noUnits)
          : cEntry[fKey];
        writeCell(aclWs, spec[fKey], rawCellVal, {
          ...writeOpts,
          fieldTag: `containers[${idx}].${fKey}`,
          keepDecimals: fKey === 'm3' ? 3 : null,
        });
      }

      if (hasContainerInput) {
        const cVal = String(getCellVal(aclWs, spec.containerNo) ?? '').trim();
        const sVal = String(getCellVal(aclWs, spec.sealNo) ?? '').trim();
        lines[spec.outContainerRow - 1] = cVal ? padTrimmedFixedVBA(cVal, 12) : padRightVBA('', 12);
        lines[spec.outSealRow - 1] = sVal ? padTrimmedFixedVBA(sVal, 15) : padRightVBA('', 15);
      }
    });

    // 9. Evaluate all OUTPUT formula rows against ACL01 (all 1,500 lines preserved)
    for (let i = 0; i < TOTAL_ROWS; i++) {
      if (this.outputRows[i].type === 'formula') {
        lines[i] = evalOutputFormula(this.outputRows[i].val, aclWs);
      }
    }

    if (removedLog.length > 0) {
      console.warn(`Removed ${removedLog.length} disallowed/non-ASCII char(s) during ACL01 write:`, removedLog);
    }

    return lines.join(eol);
  }
}

module.exports = {
  DockReceiptTxtService,
  normalizeInputValue,
  sanitizeAsciiInput,
  normalizeUnitLabel,
};