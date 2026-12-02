const outputMap = require("./output_map.json");

const TOTAL_LINES = 1500;
const ITEM_ROWS = [51, 104, 157, 210, 263, 316, 369, 422, 475, 528];
const CONTAINER_ROWS = [
    886, 923, 960, 997,
    1034, 1071, 1108, 1145,
    1182, 1219, 1256, 1293,
    1330, 1367
];

function padRight(value, width) {
    return String(value ?? "").slice(0, width).padEnd(width, " ");
}

function packBlock(text, lineCount, width) {
    const lines = String(text ?? "").split(/\r?\n/);
    let out = "";
    for (let i = 0; i < lineCount; i++) {
        out += padRight(lines[i] ?? "", width);
    }
    return out;
}

function evalFormula(formula, cells = {}) {
    // =IF('ACL01'!CELL = 0, "", 'ACL01'!CELL)
    const ifZero = formula.match(
        /^=IF\('ACL01'!([A-Z]+\d+)\s*=\s*0,\s*""\s*,\s*'ACL01'!\1\)$/i
    );
    if (ifZero) {
        const val = cells[ifZero[1].toUpperCase()];
        if (val === undefined || val === null || val === "" || Number(val) === 0) {
            return "";
        }
        return String(val);
    }

    // ='ACL01'!CELL
    const direct = formula.match(/^='ACL01'!([A-Z]+\d+)$/i);
    if (direct) {
        const val = cells[direct[1].toUpperCase()];
        return val === undefined || val === null ? "" : String(val);
    }

    // ="SAY : " & 'ACL01'!O80
    const sayExpr = formula.match(/^="SAY\s*:\s*"\s*&\s*'ACL01'!([A-Z]+\d+)$/i);
    if (sayExpr) {
        const val = cells[sayExpr[1].toUpperCase()];
        return val ? `SAY : ${val}` : "";
    }

    return "";
}

function generateDRText(dr = {}) {
    const output = Array(TOTAL_LINES).fill("");
    const cells = dr.acl01 || {};

    // 1. Seed base lines from output_map.json (static rows + ACL01 formulas)
    for (const [rowStr, rawVal] of Object.entries(outputMap)) {
        const rowNum = Number(rowStr);
        if (rowNum < 1 || rowNum > TOTAL_LINES) continue;

        if (typeof rawVal === "string" && rawVal.startsWith("=")) {
            output[rowNum - 1] = evalFormula(rawVal, cells);
        } else if (rawVal !== null && rawVal !== undefined) {
            output[rowNum - 1] = String(rawVal);
        }
    }

    // 2. Parties (Shipper, Consignee, Notify 1; Notify 2 slot A33/A34 ready for later)
    const sh = dr.shipper || {};
    const co = dr.consignee || {};
    const nt = dr.notify || {};

    output[23] = padRight(sh.name1, 35) + padRight(sh.name2, 35); // A24
    output[24] =
        padRight(sh.address1, 35) +
        padRight(sh.address2, 35) +
        padRight(sh.address3, 35) +
        padRight(sh.address4, 35) +
        padRight(sh.address5, 35); // A25

    output[26] = padRight(co.name1, 35) + padRight(co.name2, 35); // A27
    output[27] =
        padRight(co.address1, 35) +
        padRight(co.address2, 35) +
        padRight(co.address3, 35) +
        padRight(co.address4, 35) +
        padRight(co.address5, 35); // A28

    output[29] = padRight(nt.name1, 35) + padRight(nt.name2, 35); // A30
    output[30] =
        padRight(nt.address1, 35) +
        padRight(nt.address2, 35) +
        padRight(nt.address3, 35) +
        padRight(nt.address4, 35) +
        padRight(nt.address5, 35); // A31

    // Later: Notify 2 -> output[32] (A33) & output[33] (A34)

    // 3. Items 1..10 (25 lines x 35 chars each)
    (dr.items || []).slice(0, ITEM_ROWS.length).forEach((item, idx) => {
        output[ITEM_ROWS[idx] - 1] = packBlock(item?.desc, 25, 35);
    });

    // 4. Emails (A606..A608 -> output[605..607], 70 chars each)
    const emailLines = String(dr.contact?.email ?? "").split(/\r?\n/);
    output[605] = padRight(emailLines[0] ?? "", 70);
    output[606] = padRight(emailLines[1] ?? "", 70);
    output[607] = padRight(emailLines[2] ?? "", 70);

    // 5. Remarks (A616 -> output[615], 10 lines x 35 chars)
    output[615] = packBlock(dr.remarks, 10, 35);

    // 6. Marks (A868 -> output[867], 20 lines x 35 chars)
    if (dr.marks?.length) {
        output[867] = packBlock(dr.marks[0]?.mk ?? "", 20, 35);
    }

    // 7. Containers 1..14 (Container No = 12 chars, Seal No = 15 chars)
    (dr.containers || []).slice(0, CONTAINER_ROWS.length).forEach((container, idx) => {
        const row = CONTAINER_ROWS[idx];
        output[row - 1] = padRight(String(container?.no ?? "").trim(), 12);
        output[row] = padRight(String(container?.seal ?? "").trim(), 15);
    });

    return output.join("\r\n") + "\r\n";
}

module.exports = generateDRText;















// const fixedWidth = require("./fixedWidth");
// const outputMap = require("./output_map.json");

// function ifNotZero(val) {
//     if (val === undefined || val === null || val === "" || Number(val) === 0) {
//         return "";
//     }
//     return String(val);
// }

// function packLines(text, lineCount, width) {
//     const lines = String(text || "").split("\n");
//     let result = "";
//     for (let i = 0; i < lineCount; i++) {
//         result += fixedWidth(lines[i] || "", width);
//     }
//     return result;
// }

// function generateDRText(dr = {}) {
//     const output = Array(1500).fill("");

//     // 1. Seed static template rows from output_map.json (1-based row -> 0-based index)
//     for (const [rowStr, rawVal] of Object.entries(outputMap)) {
//         const rowNum = Number(rowStr);
//         if (rowNum >= 1 && rowNum <= 1500 && typeof rawVal === "string" && !rawVal.startsWith("=")) {
//             output[rowNum - 1] = rawVal;
//         } else if (rowNum >= 1 && rowNum <= 1500 && typeof rawVal === "number") {
//             output[rowNum - 1] = String(rawVal);
//         }
//     }

//     /*
//     ==================================
//     HEADER / BOOKING / VESSEL / ROUTING
//     (Map additional ACL01 cells here as needed)
//     ==================================
//     */
//     if (dr.bookingNo) {
//         output[3] = fixedWidth(dr.bookingNo, output[3]?.length || 35); // Row 4 ('ACL01'!V4)
//     }
//     if (dr.vessel) {
//         output[34] = dr.vessel; // Row 35 ('ACL01'!P20)
//     }
//     if (dr.voyage) {
//         output[35] = dr.voyage; // Row 36 ('ACL01'!U20)
//     }

//     /*
//     ==================================
//     PARTIES
//     ==================================
//     */
//     const shipper = dr.shipper || {};
//     output[23] =
//         fixedWidth(shipper.name1, 35) +
//         fixedWidth(shipper.name2, 35); // A24

//     output[24] =
//         fixedWidth(shipper.address1, 35) +
//         fixedWidth(shipper.address2, 35) +
//         fixedWidth(shipper.address3, 35) +
//         fixedWidth(shipper.address4, 35) +
//         fixedWidth(shipper.address5, 35); // A25

//     const consignee = dr.consignee || {};
//     output[26] =
//         fixedWidth(consignee.name1, 35) +
//         fixedWidth(consignee.name2, 35); // A27

//     output[27] =
//         fixedWidth(consignee.address1, 35) +
//         fixedWidth(consignee.address2, 35) +
//         fixedWidth(consignee.address3, 35) +
//         fixedWidth(consignee.address4, 35) +
//         fixedWidth(consignee.address5, 35); // A28

//     const notify = dr.notify || {};
//     output[29] =
//         fixedWidth(notify.name1, 35) +
//         fixedWidth(notify.name2, 35); // A30

//     output[30] =
//         fixedWidth(notify.address1, 35) +
//         fixedWidth(notify.address2, 35) +
//         fixedWidth(notify.address3, 35) +
//         fixedWidth(notify.address4, 35) +
//         fixedWidth(notify.address5, 35); // A31

//     // TODO (later): Enable Notify 2 on A33 (index 32) and A34 (index 33)

//     /*
//     ==================================
//     ITEMS (Rows 51, 104, 157, ...)
//     ==================================
//     */
//     const outputRows = [51, 104, 157, 210, 263, 316, 369, 422, 475, 528];
//     (dr.items || []).forEach((item, index) => {
//         if (index >= outputRows.length) return;
//         output[outputRows[index] - 1] = packLines(item.desc, 25, 35);
//     });

//     /*
//     ==================================
//     EMAILS (Rows 606..608 -> indices 605..607)
//     ==================================
//     */
//     const emailLines = String(dr.contact?.email || "").split("\n");
//     output[605] = fixedWidth(emailLines[0] || "", 70);
//     output[606] = fixedWidth(emailLines[1] || "", 70);
//     output[607] = fixedWidth(emailLines[2] || "", 70);

//     /*
//     ==================================
//     REMARKS (Row 616 -> index 615)
//     ==================================
//     */
//     output[615] = packLines(dr.remarks, 10, 35);

//     /*
//     ==================================
//     MARKS (Row 868 -> index 867)
//     ==================================
//     */
//     if (dr.marks?.length) {
//         output[867] = packLines(dr.marks[0].mk, 20, 35);
//     }

//     /*
//     ==================================
//     CONTAINERS (14 slots)
//     ==================================
//     */
//     const containerRows = [
//         886, 923, 960, 997,
//         1034, 1071, 1108, 1145,
//         1182, 1219, 1256, 1293,
//         1330, 1367
//     ];

//     (dr.containers || []).forEach((container, index) => {
//         if (index >= containerRows.length) return;
//         const row = containerRows[index];
//         output[row - 1] = fixedWidth(container.no, 12);
//         output[row] = fixedWidth(container.seal, 15);
//     });

//     return output.join("\r\n");
// }

// module.exports = generateDRText;















