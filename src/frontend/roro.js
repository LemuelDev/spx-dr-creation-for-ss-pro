/* ==========================================================================
   RORO: choose a carrier, drop an IVSI folder, press "Generate output".

   The folder is read in the browser: every .xlsm file inside it (sub-folders
   included) is listed, then the files are sent ONE BY ONE to the backend,
   which opens each file and creates its output. A file that fails does not
   stop the others.

   Settings (change these to match your backend)
     ENDPOINT    where each file is sent (POST, multipart/form-data)
     FILE_FIELD  name of the file field in that request
                 (the request also carries: carrier, carrierName, path)
     EXTENSION   the files that are used
     MAX_FILE_MB largest file accepted
     MAX_FILES   most files accepted in one folder
     MAX_SCAN    most entries read from a dropped folder

   The server may answer each request with either
     - JSON  { txtFileName, txtContent, pdfFileName, pdfBase64 }   (same as the container page)
     - JSON  { error: "message" }
     - a single file (any type) as a normal download
   ========================================================================== */

const ENDPOINT = "/generate-roro";
const FILE_FIELD = "file";
const EXTENSION = ".xlsm";
const MAX_FILE_MB = 10;
const MAX_FILES = 200;
const MAX_SCAN = 5000;

/* ---------- Carriers ----------
   SAMPLE list for now. Replace loadCarriers() with a call to your database
   (for example: const res = await fetch("/api/carriers"); return res.json();)
   as long as it returns [{ code, name }, ...]. */
const SAMPLE_CARRIERS = [
  { code: "NYK", name: "Nippon Yusen Kaisha" },
  { code: "MOL", name: "Mitsui O.S.K. Lines" },
  { code: "KLN", name: "Kawasaki Kisen Kaisha (K Line)" },
  { code: "WWL", name: "Wallenius Wilhelmsen" },
  { code: "HAL", name: "Hoegh Autoliners" },
  { code: "EUK", name: "EUKOR Car Carriers" },
];

async function loadCarriers() {
  return SAMPLE_CARRIERS;
}

/* ---------- Elements ---------- */
const carrierSelect = document.getElementById("carrierSelect");
const folderInput = document.getElementById("folderInput");
const dropzone = document.getElementById("dropzone");
const dzHint = document.getElementById("dzHint");
const folderPanel = document.getElementById("folderPanel");
const folderSummary = document.getElementById("folderSummary");
const fileList = document.getElementById("fileList");
const clearBtn = document.getElementById("clearBtn");
const progressEl = document.getElementById("progress");
const progressBar = document.getElementById("progressBar");
const messageEl = document.getElementById("message");
const readyHint = document.getElementById("readyHint");
const generateBtn = document.getElementById("generateBtn");
const stopBtn = document.getElementById("stopBtn");
const resultsEl = document.getElementById("results");
const resultList = document.getElementById("resultList");
const downloadAllBtn = document.getElementById("downloadAllBtn");

/* ---------- State ---------- */
let carriers = [];
let entries = [];            // [{ file, path, status: ready|working|done|error, error }]
let busy = false;
let stopRequested = false;
let controller = null;       // lets "Stop" cancel the request that is running
let outputs = [];            // [{ name, blob, url }]

dzHint.textContent = `or click to browse \u00b7 every ${EXTENSION} file inside is processed`;

/* ---------- Helpers ---------- */
function setMessage(text, type = "") {
  messageEl.textContent = text;
  messageEl.className = "form-message" + (type ? ` is-${type}` : "");
}

function formatSize(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

const selectedCarrier = () => carriers.find((c) => c.code === carrierSelect.value) || null;

function updateControls() {
  const ready = entries.length > 0 && !!selectedCarrier();

  generateBtn.disabled = !ready || busy;
  stopBtn.hidden = !busy;
  clearBtn.disabled = busy;
  dropzone.disabled = busy;
  carrierSelect.disabled = busy || !carriers.length;

  if (busy || ready) readyHint.textContent = "";
  else if (!selectedCarrier() && !entries.length) readyHint.textContent = `Select a carrier and choose a folder with ${EXTENSION} files to continue.`;
  else if (!selectedCarrier()) readyHint.textContent = "Select a carrier to continue.";
  else readyHint.textContent = `Choose a folder with ${EXTENSION} files to continue.`;
}

/* ---------- Carrier drop-down ---------- */
async function populateCarriers() {
  try {
    carriers = await loadCarriers();
  } catch (err) {
    console.error(err);
    carriers = [];
  }

  carrierSelect.innerHTML = "";
  const placeholder = document.createElement("option");
  placeholder.value = "";
  placeholder.textContent = carriers.length ? "Select carrier" : "No carriers available";
  carrierSelect.append(placeholder);

  carriers.forEach((c) => {
    const option = document.createElement("option");
    option.value = c.code;
    option.textContent = c.name;
    carrierSelect.append(option);
  });

  if (!carriers.length) setMessage("The carrier list could not be loaded.", "error");
  updateControls();
}

carrierSelect.addEventListener("change", updateControls);

/* ---------- Folder contents list ---------- */
const STATUS = {
  ready:   { label: "Ready",       cls: "status-inactive" },
  working: { label: "Processing…", cls: "status-working" },
  done:    { label: "Done",        cls: "status-active" },
  error:   { label: "Failed",      cls: "status-error" },
};

function renderList() {
  fileList.innerHTML = "";

  entries.forEach((entry) => {
    const item = document.createElement("li");
    item.className = "file-item";

    const icon = document.createElement("span");
    icon.className = "file-icon";
    icon.textContent = "XLSM";

    const meta = document.createElement("div");
    meta.className = "file-meta";
    const name = document.createElement("span");
    name.className = "file-name";
    name.textContent = entry.path;
    name.title = entry.path;
    const size = document.createElement("span");
    size.className = "file-size";
    size.textContent = entry.status === "error" ? entry.error : formatSize(entry.file.size);
    meta.append(name, size);

    const pill = document.createElement("span");
    pill.className = `status-pill ${STATUS[entry.status].cls}`;
    pill.textContent = STATUS[entry.status].label;

    item.append(icon, meta, pill);
    fileList.append(item);
  });
}

function clearOutputs() {
  outputs.forEach((o) => URL.revokeObjectURL(o.url));
  outputs = [];
  resultList.innerHTML = "";
  resultsEl.hidden = true;
  downloadAllBtn.hidden = true;
}

function clearFolder() {
  entries = [];
  folderPanel.hidden = true;
  folderSummary.textContent = "";
  fileList.innerHTML = "";
  clearOutputs();
  setMessage("");
  updateControls();
}

/* ---------- Reading a folder ----------
   list = [{ file, path }] where path looks like "Folder/Sub/name.xlsm" */
function loadSelection(list) {
  clearOutputs();

  if (!list.length) {
    clearFolder();
    setMessage("No files were found. Choose a folder that contains files.", "error");
    return;
  }

  const first = list[0].path;
  const folderName = first.includes("/") ? first.split("/")[0] : "Selected files";

  let otherCount = 0;
  const rejected = [];
  const found = [];

  list.forEach(({ file, path }) => {
    const lower = file.name.toLowerCase();
    // Excel's "~$name.xlsm" lock files and every non-.xlsm file are ignored
    if (lower.startsWith("~$") || !lower.endsWith(EXTENSION)) { otherCount += 1; return; }
    if (file.size === 0) { rejected.push(`${path} (empty)`); return; }
    if (file.size > MAX_FILE_MB * 1024 * 1024) { rejected.push(`${path} (over ${MAX_FILE_MB} MB)`); return; }
    found.push({ file, path });
  });

  if (!found.length) {
    clearFolder();
    setMessage(`No usable ${EXTENSION} files were found in "${folderName}".`, "error");
    return;
  }
  if (found.length > MAX_FILES) {
    clearFolder();
    setMessage(`"${folderName}" has ${found.length} ${EXTENSION} files. The limit is ${MAX_FILES} per run.`, "error");
    return;
  }

  found.sort((a, b) => a.path.localeCompare(b.path, undefined, { numeric: true, sensitivity: "base" }));
  entries = found.map(({ file, path }) => ({ file, path, status: "ready", error: "" }));

  const parts = [`${plural(entries.length, EXTENSION + " file")} found in "${folderName}"`];
  if (otherCount) parts.push(`${plural(otherCount, "other file")} ignored`);
  folderSummary.textContent = parts.join(" \u00b7 ");
  folderPanel.hidden = false;
  renderList();

  if (rejected.length) {
    const shown = rejected.slice(0, 3).join(", ");
    const more = rejected.length > 3 ? ` and ${rejected.length - 3} more` : "";
    setMessage(`Skipped: ${shown}${more}.`);
  } else {
    setMessage("");
  }
  updateControls();
}

/* Click: the browser's folder picker (gives every file with its relative path) */
dropzone.addEventListener("click", () => {
  if (busy) return;
  if (!("webkitdirectory" in folderInput)) {
    setMessage("This browser cannot select folders. Please use Chrome, Edge or Firefox.", "error");
    return;
  }
  folderInput.click();
});

folderInput.addEventListener("change", () => {
  const list = [...folderInput.files].map((file) => ({ file, path: file.webkitRelativePath || file.name }));
  folderInput.value = "";      // lets the same folder be chosen again later
  loadSelection(list);
});

/* Drop: walk the dropped folder (and its sub-folders) */
async function walkEntries(roots) {
  const list = [];

  async function walk(entry) {
    if (list.length >= MAX_SCAN) throw new Error(`That folder has too many files (over ${MAX_SCAN}).`);

    if (entry.isFile) {
      const file = await new Promise((resolve, reject) => entry.file(resolve, reject));
      list.push({ file, path: entry.fullPath.replace(/^\//, "") });
    } else if (entry.isDirectory) {
      const reader = entry.createReader();
      let batch;
      do {                     // readEntries returns a limited batch each time
        batch = await new Promise((resolve, reject) => reader.readEntries(resolve, reject));
        for (const child of batch) await walk(child);
      } while (batch.length);
    }
  }

  for (const root of roots) await walk(root);
  return list;
}

["dragenter", "dragover"].forEach((type) => {
  dropzone.addEventListener(type, (e) => {
    e.preventDefault();
    if (!busy) dropzone.classList.add("dragover");
  });
});

dropzone.addEventListener("dragleave", (e) => {
  if (!dropzone.contains(e.relatedTarget)) dropzone.classList.remove("dragover");
});

dropzone.addEventListener("drop", async (e) => {
  e.preventDefault();
  dropzone.classList.remove("dragover");
  if (busy) return;

  // The dropped items must be read now: they are gone after the first await
  const items = [...(e.dataTransfer.items || [])];
  const roots = items
    .map((item) => (item.kind === "file" && item.webkitGetAsEntry ? item.webkitGetAsEntry() : null))
    .filter(Boolean);

  if (!roots.length) {         // no folder support: use the plain file list
    loadSelection([...(e.dataTransfer.files || [])].map((file) => ({ file, path: file.name })));
    return;
  }

  setMessage("Reading the folder...");
  try {
    loadSelection(await walkEntries(roots));
  } catch (err) {
    console.error(err);
    clearFolder();
    setMessage(err.message || "The folder could not be read.", "error");
  }
});

// A file dropped outside the drop area should not make the browser open it
["dragover", "drop"].forEach((type) => {
  window.addEventListener(type, (e) => {
    if (!dropzone.contains(e.target)) e.preventDefault();
  });
});

clearBtn.addEventListener("click", clearFolder);

/* ---------- Sending each file to the backend ---------- */
function base64ToBlob(base64, type) {
  const binary = atob(String(base64).replace(/\s+/g, ""));
  const bytes = Uint8Array.from(binary, (ch) => ch.charCodeAt(0));
  return new Blob([bytes], { type });
}

function filenameFromDisposition(header) {
  if (!header) return null;
  const match = header.match(/filename\*?=(?:UTF-8'')?"?([^";\r\n]+)"?/i);
  return match ? decodeURIComponent(match[1].trim()) : null;
}

// Turn one server response into a list of { name, blob }
async function readOutputs(response, baseName) {
  const type = (response.headers.get("content-type") || "").toLowerCase();

  if (type.includes("application/json")) {
    const result = await response.json();
    if (result.error) throw new Error(result.error);

    const list = [];
    if (typeof result.txtContent === "string") {
      list.push({
        name: result.txtFileName || `${baseName}.txt`,
        blob: new Blob([result.txtContent], { type: "text/plain" }),
      });
    }
    if (result.pdfBase64) {
      list.push({
        name: result.pdfFileName || `${baseName}.pdf`,
        blob: base64ToBlob(result.pdfBase64, "application/pdf"),
      });
    }
    if (!list.length) throw new Error("The server did not return any files.");
    return list;
  }

  const blob = await response.blob();
  const name = filenameFromDisposition(response.headers.get("content-disposition")) || `${baseName}-output`;
  return [{ name, blob }];
}

async function processFile(entry, carrier, signal) {
  const form = new FormData();
  form.append(FILE_FIELD, entry.file, entry.file.name);
  form.append("carrier", carrier.code);
  form.append("carrierName", carrier.name);
  form.append("path", entry.path);

  const response = await fetch(ENDPOINT, { method: "POST", body: form, signal });

  if (!response.ok) {
    const text = await response.text();
    let message = `Request failed (${response.status})`;
    try { message = JSON.parse(text).error || message; } catch (e) { if (text) message += `: ${text.slice(0, 120)}`; }
    throw new Error(message);
  }
  return readOutputs(response, entry.file.name.replace(/\.[^.]+$/, ""));
}

/* ---------- Output list ---------- */
// Two files may come back with the same name: "DR.txt", "DR (2).txt"
function uniqueName(name) {
  if (!outputs.some((o) => o.name === name)) return name;
  const dot = name.lastIndexOf(".");
  const stem = dot > 0 ? name.slice(0, dot) : name;
  const ext = dot > 0 ? name.slice(dot) : "";
  let n = 2;
  while (outputs.some((o) => o.name === `${stem} (${n})${ext}`)) n += 1;
  return `${stem} (${n})${ext}`;
}

function downloadLink(url, name) {
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  return link;
}

function addOutputs(list) {
  list.forEach(({ name, blob }) => {
    const finalName = uniqueName(name);
    const url = URL.createObjectURL(blob);
    outputs.push({ name: finalName, blob, url });

    const item = document.createElement("li");
    item.className = "result-row";

    const label = document.createElement("span");
    label.className = "result-name";
    label.textContent = finalName;
    label.title = finalName;

    const link = downloadLink(url, finalName);
    link.className = "btn-edit";
    link.textContent = "Download";

    item.append(label, link);
    resultList.append(item);
  });
  resultsEl.hidden = false;
  downloadAllBtn.hidden = outputs.length < 2;
}

downloadAllBtn.addEventListener("click", () => {
  // Spaced out so the browser does not block the extra downloads
  outputs.forEach((o, i) => {
    setTimeout(() => {
      const link = downloadLink(o.url, o.name);
      document.body.appendChild(link);
      link.click();
      link.remove();
    }, i * 300);
  });
});

/* ---------- Generate (loops over every file) ---------- */
function setProgress(done, total) {
  const percent = total ? Math.round((done / total) * 100) : 0;
  progressBar.style.width = `${percent}%`;
  progressEl.setAttribute("aria-valuenow", String(percent));
}

async function generate() {
  const carrier = selectedCarrier();
  if (busy || !entries.length || !carrier) return;

  busy = true;
  stopRequested = false;
  controller = new AbortController();
  clearOutputs();
  entries.forEach((e) => { e.status = "ready"; e.error = ""; });
  renderList();
  progressEl.hidden = false;
  setProgress(0, entries.length);
  updateControls();

  let succeeded = 0;
  let failed = 0;

  try {
    for (let i = 0; i < entries.length; i += 1) {
      if (stopRequested) break;

      const entry = entries[i];
      entry.status = "working";
      renderList();
      setMessage(`Processing ${i + 1} of ${entries.length}: ${entry.path}`);

      try {
        addOutputs(await processFile(entry, carrier, controller.signal));
        entry.status = "done";
        succeeded += 1;
      } catch (err) {
        if (err.name === "AbortError") { entry.status = "ready"; break; }
        console.error(err);
        entry.status = "error";
        entry.error = err.message || "Failed";
        failed += 1;
      }
      renderList();
      setProgress(succeeded + failed, entries.length);
    }

    const handled = succeeded + failed;
    if (stopRequested) {
      setMessage(`Stopped after ${handled} of ${entries.length}. ${plural(succeeded, "file")} processed, ${failed} failed.`);
    } else if (failed === 0) {
      setMessage(`Done. ${plural(succeeded, "file")} processed, ${plural(outputs.length, "output")} ready below.`, "success");
    } else {
      setMessage(`${succeeded} processed, ${failed} failed. The failed files are marked in the list.`, "error");
    }
  } finally {
    busy = false;
    controller = null;
    progressEl.hidden = true;
    renderList();
    updateControls();
  }
}

stopBtn.addEventListener("click", () => {
  stopRequested = true;
  if (controller) controller.abort();
});

generateBtn.addEventListener("click", generate);

/* ---------- Start-up ---------- */
updateControls();
populateCarriers();