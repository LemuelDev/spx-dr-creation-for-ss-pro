const express = require("express");
const path = require("path");
const { DockReceiptTxtService } = require("./src/generators/drTxtGenerator");
const { mapFrontendToDR } = require("./src/services/mapFrontendToDR");
const { PdfGeneratorService } = require("./src/services/pdfGenerator");
const app = express();

app.use(express.json());

/*
|--------------------------------------------------------------------------
| Serve Frontend Files
|--------------------------------------------------------------------------
*/

app.use(
    express.static(
        path.join(__dirname, "src", "frontend")
    )
);

/*
|--------------------------------------------------------------------------
| Load index.html
|--------------------------------------------------------------------------
*/

app.get("/", (req, res) => {

    res.sendFile(
        path.join(
            __dirname,
            "src",
            "frontend",
            "index.html"
        )
    );

});

/*
|--------------------------------------------------------------------------
| Generate DR Endpoint
|--------------------------------------------------------------------------
*/




// Loaded once into memory at server startup

const templatePath =
  process.env.DR_TEMPLATE_PATH ||
  path.join(__dirname, 'src', 'templates', 'SPX DR.xlsm');

const drService = new DockReceiptTxtService(templatePath);
const pdfGenerator = new PdfGeneratorService(templatePath);

// app.post("/generate-dr", (req, res) => {
//   try {
//     const drPayload = mapFrontendToDR(req.body);
//     const txt = drService.generateTxt(drPayload, { clearWhenEmpty: true });

//     const bookingTag = (req.body?.s?.booking || Date.now()).toString().replace(/[^\w.-]/g, "_");
//     res.setHeader("Content-Type", "text/plain; charset=iso-8859-1");
//     res.setHeader(
//       "Content-Disposition",
//       `attachment; filename="DR_${bookingTag}.txt"`
//     );
//     return res.send(Buffer.from(txt, "latin1"));
//   } catch (e) {
//     console.error(e);
//     return res.status(500).json({ error: e.message });
//   }
// });

app.post("/generate-dr", async (req, res) => {
  try {
    const rawPayload = mapFrontendToDR(req.body);

    // Enforce containerNo rule on backend as well (ignore any container missing containerNo)
    const drPayload = {
      ...rawPayload,
      containers: Array.isArray(rawPayload.containers)
        ? rawPayload.containers.filter(
            (c) => c && typeof c === "object" && String(c.containerNo ?? "").trim() !== ""
          )
        : [],
    };

    const bookingTag = (req.body?.s?.booking || Date.now())
      .toString()
      .replace(/[^\w.-]/g, "_");

    // 1. Generate 1,500-line TXT in memory
    const txt = drService.generateTxt(drPayload, { clearWhenEmpty: true });

    // 2. Generate PDF via serialized warm Excel COM queue
    const pdfBuffer = await pdfGenerator.generatePdfBuffer(drPayload);

    return res.status(200).json({
      bookingTag,
      txtFileName: `DR_${bookingTag}.txt`,
      txtContent: txt,
      pdfFileName: `DR_${bookingTag}.pdf`,
      pdfBase64: pdfBuffer.toString("base64"),
    });
  } catch (err) {
    console.error("POST /generate-dr failed:", err);
    return res.status(500).json({ error: err.message || "Failed to generate DR files" });
  }
});



const PORT = 3000;

app.listen(PORT, () => {

    console.log(`Server running at  http://localhost:${PORT}`);

});