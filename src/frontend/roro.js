/* ==========================================================================
   RORO: choose a carrier, drop an IVSI folder, press "Generate output".

   Reads Excel files (.xlsx, .xls, .xlsm) from the selected folder in the
   browser, sends them in one batch to the backend endpoint, and provides
   the resulting ZIP (containing PDF/ and TXT/ subfolders) for download.
   ========================================================================== */

const ENDPOINT = "/api/acl-roro/generate";
const FILES_FIELD = "files";
const ALLOWED_EXTENSIONS = [".xlsx", ".xls", ".xlsm"];
const MAX_FILE_MB = 15;
const MAX_FILES = 200;
const MAX_SCAN = 5000;

const SAMPLE_CARRIERS = [
  { code: "MAEU", name: "CY MAERSK LINE" },
  { code: "CMDU", name: "CMA CGM LINE" },
  { code: "COSU", name: "COSCO" },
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
let entries = []; // [{ file, path, ext, status: ready|working|done|error, error }]
let busy = false;
let controller = null;
let outputs = []; // [{ name, blob, url }]

dzHint.textContent = `or click to browse · ${ALLOWED_EXTENSIONS.join(", ")} files inside are processed`;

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

const selectedCarrier = () =>
  carriers.find((c) => c.code === carrierSelect.value) || null;

function getMatchedExtension(fileName) {
  const lower = String(fileName || "").toLowerCase();
  return ALLOWED_EXTENSIONS.find((ext) => lower.endsWith(ext)) || null;
}

function updateControls() {
  const ready = entries.length > 0 && !!selectedCarrier();

  generateBtn.disabled = !ready || busy;
  stopBtn.hidden = !busy;
  clearBtn.disabled = busy;
  dropzone.disabled = busy;
  carrierSelect.disabled = busy || !carriers.length;

  if (busy || ready) {
    readyHint.textContent = "";
  } else if (!selectedCarrier() && !entries.length) {
    readyHint.textContent = "Select a carrier and choose a folder with Excel files to continue.";
  } else if (!selectedCarrier()) {
    readyHint.textContent = "Select a carrier to continue.";
  } else {
    readyHint.textContent = "Choose a folder with Excel files to continue.";
  }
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

  if (!carriers.length) {
    setMessage("The carrier list could not be loaded.", "error");
  }
  updateControls();
}

carrierSelect.addEventListener("change", updateControls);

/* ---------- Folder contents list ---------- */
const STATUS = {
  ready: { label: "Ready", cls: "status-inactive" },
  working: { label: "Processing…", cls: "status-working" },
  done: { label: "Done", cls: "status-active" },
  error: { label: "Failed", cls: "status-error" },
};

function renderList() {
  fileList.innerHTML = "";

  entries.forEach((entry) => {
    const item = document.createElement("li");
    item.className = "file-item";

    const icon = document.createElement("span");
    icon.className = "file-icon";
    icon.textContent = (entry.ext || ".XLSX").replace(".", "").toUpperCase();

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

/* ---------- Reading a folder ---------- */
function loadSelection(list) {
  clearOutputs();

  if (!list.length) {
    clearFolder();
    setMessage("No files were found. Choose a folder that contains Excel files.", "error");
    return;
  }

  const first = list[0].path;
  const folderName = first.includes("/") ? first.split("/")[0] : "Selected files";

  let otherCount = 0;
  const rejected = [];
  const found = [];

  list.forEach(({ file, path }) => {
    const lower = file.name.toLowerCase();
    const matchedExt = getMatchedExtension(lower);

    if (lower.startsWith("~$") || !matchedExt) {
      otherCount += 1;
      return;
    }
    if (file.size === 0) {
      rejected.push(`${path} (empty)`);
      return;
    }
    if (file.size > MAX_FILE_MB * 1024 * 1024) {
      rejected.push(`${path} (over ${MAX_FILE_MB} MB)`);
      return;
    }
    found.push({ file, path, ext: matchedExt });
  });

  if (!found.length) {
    clearFolder();
    setMessage(`No usable Excel files (${ALLOWED_EXTENSIONS.join(", ")}) were found in "${folderName}".`, "error");
    return;
  }

  if (found.length > MAX_FILES) {
    clearFolder();
    setMessage(`"${folderName}" has ${found.length} Excel files. The limit is ${MAX_FILES} per run.`, "error");
    return;
  }

  found.sort((a, b) =>
    a.path.localeCompare(b.path, undefined, { numeric: true, sensitivity: "base" })
  );
  entries = found.map(({ file, path, ext }) => ({
    file,
    path,
    ext,
    status: "ready",
    error: "",
  }));

  const parts = [`${plural(entries.length, "Excel file")} found in "${folderName}"`];
  if (otherCount) parts.push(`${plural(otherCount, "other file")} ignored`);
  folderSummary.textContent = parts.join(" · ");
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

/* Click: browser folder picker */
dropzone.addEventListener("click", () => {
  if (busy) return;
  if (!("webkitdirectory" in folderInput)) {
    setMessage("This browser cannot select folders. Please use Chrome, Edge, or Firefox.", "error");
    return;
  }
  folderInput.click();
});

folderInput.addEventListener("change", () => {
  const list = [...folderInput.files].map((file) => ({
    file,
    path: file.webkitRelativePath || file.name,
  }));
  folderInput.value = "";
  loadSelection(list);
});

/* Drop: walk dropped folder & subfolders */
async function walkEntries(roots) {
  const list = [];

  async function walk(entry) {
    if (list.length >= MAX_SCAN) {
      throw new Error(`That folder has too many files (over ${MAX_SCAN}).`);
    }

    if (entry.isFile) {
      const file = await new Promise((resolve, reject) => entry.file(resolve, reject));
      list.push({ file, path: entry.fullPath.replace(/^\//, "") });
    } else if (entry.isDirectory) {
      const reader = entry.createReader();
      let batch;
      do {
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

  const items = [...(e.dataTransfer.items || [])];
  const roots = items
    .map((item) =>
      item.kind === "file" && item.webkitGetAsEntry ? item.webkitGetAsEntry() : null
    )
    .filter(Boolean);

  if (!roots.length) {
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

["dragover", "drop"].forEach((type) => {
  window.addEventListener(type, (e) => {
    if (!dropzone.contains(e.target)) e.preventDefault();
  });
});

clearBtn.addEventListener("click", clearFolder);

/* ---------- Sending batch to backend & handling ZIP ---------- */
function filenameFromDisposition(header) {
  if (!header) return null;
  const match = header.match(/filename\*?=(?:UTF-8'')?"?([^";\r\n]+)"?/i);
  return match ? decodeURIComponent(match[1].trim()) : null;
}

function triggerDownload(url, name) {
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  document.body.appendChild(link);
  link.click();
  link.remove();
}

async function sendBatch(fileEntries, carrier, signal) {
  const form = new FormData();
  form.append("carrier", carrier.code);
  form.append("carrierName", carrier.name);

  for (const entry of fileEntries) {
    form.append(FILES_FIELD, entry.file, entry.file.name);
    form.append("paths", entry.path);
  }

  const response = await fetch(ENDPOINT, {
    method: "POST",
    body: form,
    signal,
  });

  if (!response.ok) {
    const text = await response.text();
    let message = `Request failed (${response.status})`;
    try {
      message = JSON.parse(text).error || message;
    } catch (_) {
      if (text) message += `: ${text.slice(0, 140)}`;
    }
    throw new Error(message);
  }

  const blob = await response.blob();
  const zipName =
    filenameFromDisposition(response.headers.get("content-disposition")) ||
    `ACL_RORO_${carrier.code}_OUTPUT.zip`;

  return [{ name: zipName, blob }];
}

/* ---------- Output list ---------- */
function uniqueName(name) {
  if (!outputs.some((o) => o.name === name)) return name;
  const dot = name.lastIndexOf(".");
  const stem = dot > 0 ? name.slice(0, dot) : name;
  const ext = dot > 0 ? name.slice(dot) : "";
  let n = 2;
  while (outputs.some((o) => o.name === `${stem} (${n})${ext}`)) n += 1;
  return `${stem} (${n})${ext}`;
}

function addOutputs(list, autoDownload = true) {
  list.forEach(({ name, blob }, idx) => {
    const finalName = uniqueName(name);
    const url = URL.createObjectURL(blob);
    outputs.push({ name: finalName, blob, url });

    const item = document.createElement("li");
    item.className = "result-row";

    const label = document.createElement("span");
    label.className = "result-name";
    label.textContent = finalName;
    label.title = finalName;

    const link = document.createElement("a");
    link.href = url;
    link.download = finalName;
    link.className = "btn-edit";
    link.textContent = "Download";

    item.append(label, link);
    resultList.append(item);

    if (autoDownload) {
      setTimeout(() => triggerDownload(url, finalName), idx * 200);
    }
  });

  resultsEl.hidden = false;
  downloadAllBtn.hidden = outputs.length < 2;
}

downloadAllBtn.addEventListener("click", () => {
  outputs.forEach((o, i) => {
    setTimeout(() => triggerDownload(o.url, o.name), i * 300);
  });
});

/* ---------- Generate ---------- */
function setProgress(percent) {
  const clamped = Math.max(0, Math.min(100, Math.round(percent)));
  progressBar.style.width = `${clamped}%`;
  progressEl.setAttribute("aria-valuenow", String(clamped));
}

async function generate() {
  const carrier = selectedCarrier();
  if (busy || !entries.length || !carrier) return;

  busy = true;
  controller = new AbortController();
  clearOutputs();
  entries.forEach((e) => {
    e.status = "working";
    e.error = "";
  });
  renderList();
  progressEl.hidden = false;
  setProgress(25);
  updateControls();
  setMessage(`Sending ${plural(entries.length, "file")} for ${carrier.name}...`);

  try {
    const zipOutputs = await sendBatch(entries, carrier, controller.signal);
    setProgress(90);

    entries.forEach((e) => {
      e.status = "done";
    });
    renderList();
    addOutputs(zipOutputs, true);
    setProgress(100);

    setMessage(
      `Done. Processed ${plural(entries.length, "file")} into ${zipOutputs[0].name} (PDF/ and TXT/).`,
      "success"
    );
  } catch (err) {
    if (err.name === "AbortError") {
      entries.forEach((e) => {
        if (e.status === "working") e.status = "ready";
      });
      setMessage("Generation cancelled.");
    } else {
      console.error(err);
      entries.forEach((e) => {
        if (e.status === "working") {
          e.status = "error";
          e.error = err.message || "Failed";
        }
      });
      setMessage(err.message || "Failed to generate RORO output.", "error");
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
  if (controller) controller.abort();
});

generateBtn.addEventListener("click", generate);

/* ---------- Start-up ---------- */
updateControls();
populateCarriers();