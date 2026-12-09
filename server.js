const express = require("express");
const multer = require("multer");
const fsp = require("fs/promises");
const path = require("path");
const os = require("os");

const { DockReceiptTxtService } = require("./src/generators/drTxtGenerator");
const { mapFrontendToDR } = require("./src/services/mapFrontendToDR");
const { PdfGeneratorService } = require("./src/services/pdfGenerator");
const { processAclRoroFolder } = require("./src/generators/aclRoroGenerator");

const app = express();
const upload = multer({ storage: multer.memoryStorage() });

app.use(express.json());
app.use(express.urlencoded({ extended: true }));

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
  path.join(__dirname, "src", "templates", "SPX DR.xlsm");

const roroPath =
  process.env.RORO_TEMPLATE ||
  path.join(__dirname, "src", "templates", "ACL_RORO_TEMPLATE.xlsm");

const drService = new DockReceiptTxtService(templatePath);
const pdfGenerator = new PdfGeneratorService(templatePath);

app.post("/generate-dr", async (req, res) => {
  try {
    const rawSpx = String(req.body?.s?.spx ?? "").trim();
    const rawPayload = mapFrontendToDR(req.body);
    console.log("[Backend /generate-dr] req.body.s?.spx:", req.body?.s?.spx);

    // Enforce containerNo rule on backend as well (ignore any container missing containerNo)
    const drPayload = {
      ...rawPayload,
      spx: rawSpx || rawPayload?.topBooking?.spx || rawPayload?.s?.spx || "",
      s: {
        ...(rawPayload?.s || {}),
        ...(req.body?.s || {}),
        spx: rawSpx || rawPayload?.s?.spx || "",
      },
      topBooking: {
        ...(rawPayload?.topBooking || {}),
        spx: rawSpx || rawPayload?.topBooking?.spx || "",
      },
      containers: Array.isArray(rawPayload.containers)
        ? rawPayload.containers.filter(
            (c) => c && typeof c === "object" && String(c.containerNo ?? "").trim() !== ""
          )
        : [],
    };

    const bookingTag = (req.body?.s?.booking || Date.now())
      .toString()
      .replace(/[^\w.-]/g, "_");

    const spxRaw = String(req.body?.s?.spx || drPayload?.topBooking?.spx || "SPX-00-00")
      .trim()
      .toUpperCase();
    const spxFileTag = (spxRaw || "SPX-00-00").replace(/[^\w.-]/g, "_");

    // 1. Generate 1,500-line TXT in memory
    const txt = drService.generateTxt(drPayload, { clearWhenEmpty: true });

    // 2. Generate PDF via serialized warm Excel COM queue
    const pdfBuffer = await pdfGenerator.generatePdfBuffer(drPayload);

    return res.status(200).json({
      spx: spxRaw,
      bookingTag,
      txtFileName: `${spxFileTag}.txt`,
      txtContent: txt,
      pdfFileName: `${spxFileTag}.pdf`,
      pdfBase64: pdfBuffer.toString("base64"),
    });
  } catch (err) {
    console.error("POST /generate-dr failed:", err);
    return res.status(500).json({ error: err.message || "Failed to generate DR files" });
  }
});

/*
|--------------------------------------------------------------------------
| Generate ACL RORO Endpoint
|--------------------------------------------------------------------------
*/

async function handleAclRoroGenerate(req, res) {
  const body = req.body || {};
  const uploadedFiles = (req.files || []).filter(
    (f) => f && f.originalname && !f.originalname.startsWith("~$")
  );
  const carrierName = String(
    body.carrierName ?? body.carrier ?? ""
  ).trim();

  let tempUploadDir = null;
  let zipOutPath = null;

  try {
    if (!carrierName) {
      return res.status(400).json({
        error: "Carrier name is required.",
      });
    }

    let targetInputFolder = null;

    if (uploadedFiles.length > 0) {
      tempUploadDir = await fsp.mkdtemp(path.join(os.tmpdir(), "acl-roro-in-"));
      const rawPaths = Array.isArray(body.paths)
        ? body.paths
        : body.paths
        ? [body.paths]
        : [];

      for (let i = 0; i < uploadedFiles.length; i++) {
        const file = uploadedFiles[i];
        const relPath = rawPaths[i] || file.originalname;
        const safeName = path.basename(relPath).replace(/[<>:"/\\|?*]+/g, "_");
        await fsp.writeFile(
          path.join(tempUploadDir, `${i}_${safeName}`),
          file.buffer
        );
      }

      targetInputFolder = tempUploadDir;
    } else if (typeof body.inputFolder === "string" && body.inputFolder.trim()) {
      targetInputFolder = path.resolve(body.inputFolder.trim());
      const stat = await fsp.stat(targetInputFolder);
      if (!stat.isDirectory()) {
        return res.status(400).json({
          error: "Provided inputFolder is not a directory.",
        });
      }
    } else {
      return res.status(400).json({
        error: "Please upload Excel files or provide a valid inputFolder path.",
      });
    }

    zipOutPath = path.join(os.tmpdir(), `acl_roro_output_${Date.now()}.zip`);

    const result = await processAclRoroFolder({
      inputFolder: targetInputFolder,
      templatePath: roroPath,
      zipOutPath,
      carrierName,
    });

    res.download(result.zipPath, "ACL_RORO_OUTPUT.zip", async (err) => {
      await fsp.unlink(result.zipPath).catch(() => {});
      if (tempUploadDir) {
        await fsp.rm(tempUploadDir, { recursive: true, force: true }).catch(() => {});
      }
      if (err && !res.headersSent) {
        console.error("Download error:", err);
      }
    });
  } catch (err) {
    if (zipOutPath) await fsp.unlink(zipOutPath).catch(() => {});
    if (tempUploadDir) {
      await fsp.rm(tempUploadDir, { recursive: true, force: true }).catch(() => {});
    }
    console.error("ACL RORO generation failed:", err);
    return res.status(500).json({
      error: err.message || "Failed to generate ACL RORO output.",
    });
  }
}

app.post("/api/acl-roro/generate", upload.array("files"), handleAclRoroGenerate);
app.post("/api/roro/process", upload.array("files"), handleAclRoroGenerate);

app.get("/health", (req, res) => {
  res.json({ status: "ok" });
});

const PORT = process.env.PORT || 3000;

app.listen(PORT, () => {
  console.log(`Server running at  http://localhost:${PORT}`);
});