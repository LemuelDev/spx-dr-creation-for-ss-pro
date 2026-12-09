(() => {
  const $ = (sel, root = document) => root.querySelector(sel);

  const carrierInput = $("#carrierName");
  const carrierListEl = $("#carrierOptions");
  const dropZone = $("#dropZone");
  const folderInput = $("#folderInput");
  const bPickFolder = $("#bPickFolder");
  const bClear = $("#bClear");
  const bRun = $("#bRun");
  const fileListEl = $("#fileList");
  const queueCountEl = $("#queueCount");
  const errBox = $("#roroError");
  const okBox = $("#roroSuccess");
  const summaryText = $("#roroSummaryText");
  const downloadLink = $("#bDownloadZip");

  let selectedFiles = [];
  let activeObjectUrl = null;
  let busy = false;

  const EXCEL_RE = /\.(xlsx|xls|xlsm)$/i;

  // Populate optional carrier suggestions from data.js if available
  if (carrierListEl && window.D && Array.isArray(window.D.car)) {
    carrierListEl.innerHTML = window.D.car
      .map((c) => {
        const label = typeof c === "string" ? c : c.name || c.label || "";
        return label ? `<option value="${label.replace(/"/g, "&quot;")}"></option>` : "";
      })
      .join("");
  }

  function showToast(msg) {
    const t = $("#toast");
    if (!t) return;
    t.textContent = msg;
    t.classList.add("show");
    clearTimeout(showToast._timer);
    showToast._timer = setTimeout(() => t.classList.remove("show"), 2600);
  }

  function clearMessages() {
    errBox.hidden = true;
    errBox.textContent = "";
    okBox.hidden = true;
    summaryText.textContent = "";
    if (activeObjectUrl) {
      URL.revokeObjectURL(activeObjectUrl);
      activeObjectUrl = null;
    }
    downloadLink.removeAttribute("href");
  }

  function showError(msg) {
    okBox.hidden = true;
    errBox.hidden = false;
    errBox.textContent = msg;
  }

  function isValidExcelFile(file) {
    if (!file || !file.name) return false;
    if (file.name.startsWith("~$")) return false;
    return EXCEL_RE.test(file.name);
  }

  function renderQueue(statusMap = {}) {
    queueCountEl.textContent = `${selectedFiles.length} Excel file${selectedFiles.length === 1 ? "" : "s"} found in folder`;
    fileListEl.innerHTML = "";

    for (const item of selectedFiles) {
      const state = statusMap[item.id] || { cls: "queued", label: "Queued" };
      const li = document.createElement("li");
      li.className = "roro-file-item";

      const nameSpan = document.createElement("span");
      nameSpan.textContent = item.relPath;

      const badge = document.createElement("span");
      badge.className = `roro-badge ${state.cls}`;
      badge.textContent = state.label;

      li.append(nameSpan, badge);
      fileListEl.append(li);
    }
  }

  function setFiles(fileList) {
    clearMessages();
    const seen = new Set();
    const next = [];

    for (const f of fileList) {
      if (!isValidExcelFile(f)) continue;
      const rel = f.webkitRelativePath || f.name;
      const key = `${rel}::${f.size}::${f.lastModified}`;
      if (seen.has(key)) continue;
      seen.add(key);
      next.push({
        id: `${next.length}_${rel}`,
        file: f,
        relPath: rel,
      });
    }

    selectedFiles = next;
    renderQueue();
    if (selectedFiles.length > 0) {
      showToast(`Loaded ${selectedFiles.length} Excel file(s) from folder`);
    }
  }

  async function collectDroppedFoldersOnly(dataTransfer) {
    const files = [];
    const items = [...(dataTransfer.items || [])];
    const entries = items
      .map((it) => (typeof it.webkitGetAsEntry === "function" ? it.webkitGetAsEntry() : null))
      .filter(Boolean);

    const folders = entries.filter((entry) => entry.isDirectory);
    if (folders.length === 0) {
      throw new Error("Please drop a folder (individual files are not accepted).");
    }

    async function walkDirectory(dirEntry, prefix) {
      const reader = dirEntry.createReader();
      let batch;
      do {
        batch = await new Promise((resolve, reject) => reader.readEntries(resolve, reject));
        for (const child of batch) {
          if (child.isFile) {
            const file = await new Promise((resolve, reject) => child.file(resolve, reject));
            Object.defineProperty(file, "webkitRelativePath", {
              value: `${prefix}/${file.name}`,
              configurable: true,
            });
            files.push(file);
          } else if (child.isDirectory) {
            await walkDirectory(child, `${prefix}/${child.name}`);
          }
        }
      } while (batch.length > 0);
    }

    for (const folder of folders) {
      await walkDirectory(folder, folder.name);
    }
    return files;
  }

  bPickFolder.addEventListener("click", (e) => {
    e.stopPropagation();
    if (!busy) folderInput.click();
  });

  dropZone.addEventListener("click", () => {
    if (!busy) folderInput.click();
  });

  dropZone.addEventListener("keydown", (e) => {
    if ((e.key === "Enter" || e.key === " ") && !busy) {
      e.preventDefault();
      folderInput.click();
    }
  });

  folderInput.addEventListener("change", (e) => setFiles(e.target.files || []));

  ["dragenter", "dragover"].forEach((evt) => {
    dropZone.addEventListener(evt, (e) => {
      e.preventDefault();
      if (!busy) dropZone.classList.add("drag-over");
    });
  });

  ["dragleave", "drop"].forEach((evt) => {
    dropZone.addEventListener(evt, (e) => {
      e.preventDefault();
      dropZone.classList.remove("drag-over");
    });
  });

  dropZone.addEventListener("drop", async (e) => {
    if (busy) return;
    try {
      const dropped = await collectDroppedFoldersOnly(e.dataTransfer);
      setFiles(dropped);
    } catch (err) {
      showError(err.message);
    }
  });

  bClear.addEventListener("click", () => {
    if (busy) return;
    selectedFiles = [];
    folderInput.value = "";
    carrierInput.value = "";
    clearMessages();
    renderQueue();
    showToast("Cleared");
  });

  bRun.addEventListener("click", async () => {
    if (busy) return;
    clearMessages();

    const carrierName = (carrierInput.value || "").trim();
    if (!carrierName) {
      showError("Please select or enter a carrier name before generating output.");
      carrierInput.focus();
      return;
    }

    if (selectedFiles.length === 0) {
      showError("Please select or drop a folder containing .xlsx, .xls, or .xlsm files first.");
      return;
    }

    busy = true;
    bRun.disabled = true;
    bRun.textContent = "Processing...";

    const statusMap = {};
    for (const item of selectedFiles) {
      statusMap[item.id] = { cls: "queued", label: "Processing..." };
    }
    renderQueue(statusMap);

    try {
      const formData = new FormData();
      formData.append("carrierName", carrierName);
      for (const item of selectedFiles) {
        formData.append("files", item.file, item.file.name);
      }

      const res = await fetch("/api/acl-roro/generate", {
        method: "POST",
        body: formData,
      });

      if (!res.ok) {
        const rawBody = await res.text();
        let errText = `Server error (${res.status})`;
        try {
          const parsed = JSON.parse(rawBody);
          errText = parsed.error || errText;
        } catch {
          if (rawBody.trim()) errText = rawBody.trim();
        }
        throw new Error(errText);
      }

      const blob = await res.blob();
      const disposition = res.headers.get("content-disposition") || "";
      const match = disposition.match(/filename="?([^";]+)"?/i);
      const outName = match ? match[1] : "ACL_RORO_OUTPUT.zip";

      activeObjectUrl = URL.createObjectURL(blob);
      downloadLink.href = activeObjectUrl;
      downloadLink.download = outName;

      for (const item of selectedFiles) {
        statusMap[item.id] = { cls: "ok", label: "TXT + PDF Ready" };
      }
      renderQueue(statusMap);

      summaryText.textContent = `Generated ${outName} (${carrierName}) for ${selectedFiles.length} file(s).`;
      okBox.hidden = false;
      showToast("RORO batch completed");
    } catch (err) {
      for (const item of selectedFiles) {
        statusMap[item.id] = { cls: "err", label: "Failed" };
      }
      renderQueue(statusMap);
      showError(err.message || String(err));
      showToast("RORO batch failed");
    } finally {
      busy = false;
      bRun.disabled = false;
      bRun.textContent = "Generate output";
    }
  });
})();