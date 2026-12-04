/* ==========================================================================
   Manage Codes (RORO / CONTAINER)

   Every category is described once in CATEGORIES below: its input fields,
   which are required, and how each column is shown in the saved list.
   To add or rename an input, change it there; the form, the table columns,
   the search and the pagination all follow automatically.
   ========================================================================== */

const PAGE_SIZE = 10; // records shown per page in the saved list

/*  Field options
      key          property name stored on each record
      label        label above the input and the table column title
      placeholder  hint text inside the input
      required     must be filled before saving
      full         input spans the whole row (otherwise half a row)
      chip         show the value as a code chip in the list
      strong       show the value in bold in the list
    labelKey on a category = the field used in toasts ("Created ...: JP")  */
const CATEGORIES = {
  "COUNTRY CODE": {
    labelKey: "code",
    fields: [
      { key: "name",    label: "Country Name", placeholder: "e.g. Japan",         required: true, full: true, strong: true },
      { key: "cy",      label: "Country CY",   placeholder: "e.g. Japan CY" },
      { key: "code",    label: "Country Code", placeholder: "e.g. JP",            required: true, chip: true },
      { key: "remarks", label: "Remarks",      placeholder: "Optional notes",     full: true },
    ],
  },
  "JAPAN LOCODE": {
    labelKey: "code",
    fields: [
      { key: "name",   label: "Location Name",    placeholder: "e.g. Tokyo",       required: true, strong: true },
      { key: "cy",     label: "CY Location Name", placeholder: "e.g. Tokyo CY" },
      { key: "code",   label: "Code",             placeholder: "e.g. JPTYO",       required: true, chip: true },
      { key: "codeNo", label: "Code No.",         placeholder: "e.g. 51" },
    ],
  },
  "PAYMENT": {
    labelKey: "code",
    fields: [
      { key: "name",   label: "Location Name",    placeholder: "e.g. Tokyo",       required: true, strong: true },
      { key: "cy",     label: "CY Location Name", placeholder: "e.g. Tokyo CY" },
      { key: "code",   label: "Code",             placeholder: "e.g. JPTYO",       required: true, chip: true },
      { key: "codeNo", label: "Code No.",         placeholder: "e.g. 1" },
    ],
  },
  "CARRIER": {
    labelKey: "code",
    fields: [
      { key: "name", label: "Carrier Name", placeholder: "e.g. Ocean Network Express", required: true, strong: true },
      { key: "code", label: "Carrier Code", placeholder: "e.g. ONE",                   required: true, chip: true },
    ],
  },
  "VESSEL": {
    labelKey: "code",
    fields: [
      { key: "name", label: "Vessel Name", placeholder: "e.g. MV Sakura Express", required: true, strong: true },
      { key: "code", label: "Vessel Code", placeholder: "e.g. VSL01",             required: true, chip: true },
    ],
  },
  "FORWARDER": {
    labelKey: "name",
    fields: [
      { key: "name",    label: "Forwarder Name", placeholder: "e.g. Anshin Logistics Co.", required: true, full: true, strong: true },
      { key: "remarks", label: "Remarks",        placeholder: "Optional notes",            full: true },
    ],
  },
};

/* Sample records so the list is not empty. Replace with your real data. */
const COUNTRY_SAMPLES = [
  ["JP", "Japan"], ["PH", "Philippines"], ["US", "United States"], ["CN", "China"],
  ["KR", "South Korea"], ["SG", "Singapore"], ["TH", "Thailand"], ["VN", "Vietnam"],
  ["MY", "Malaysia"], ["ID", "Indonesia"], ["AU", "Australia"], ["DE", "Germany"],
];

const INITIAL_DATA = {
  "COUNTRY CODE": COUNTRY_SAMPLES.map(([code, name]) => ({
    name, cy: `${name} CY`, code, remarks: "ISO Country Code",
  })),
  "JAPAN LOCODE": [
    { name: "Tokyo",    cy: "Tokyo CY",    code: "JPTYO", codeNo: "51" },
    { name: "Yokohama", cy: "Yokohama CY", code: "JPYOK", codeNo: "51" },
    { name: "Osaka",    cy: "Osaka CY",    code: "JPOSA", codeNo: "51" },
  ],
  "PAYMENT": [
    { name: "Tokyo",  cy: "Tokyo CY",  code: "JPTYO", codeNo: "1" },
    { name: "Osaka",  cy: "Osaka CY",  code: "JPOSA", codeNo: "1" },
    { name: "Manila", cy: "Manila CY", code: "PHMNL", codeNo: "1" },
  ],
  "CARRIER": [
    { name: "Ocean Network Express", code: "ONE" },
    { name: "Nippon Yusen Kaisha",   code: "NYK" },
  ],
  "VESSEL": [
    { name: "MV Sakura Express", code: "VSL01" },
    { name: "MV Pacific Horizon", code: "VSL02" },
  ],
  "FORWARDER": [
    { name: "Anshin Logistics Co.",   remarks: "Primary Forwarder" },
    { name: "Kanto Freight Services", remarks: "Partner Forwarder" },
  ],
};

let store = JSON.parse(JSON.stringify(INITIAL_DATA));
let activeCategory = "COUNTRY CODE";
let currentPage = 1;

/* ---------- Elements ---------- */
const categoryTabs = document.getElementById("categoryTabs");
const formTitle = document.getElementById("formTitle");
const activeCategoryBadge = document.getElementById("activeCategoryBadge");
const navModeBadge = document.getElementById("navModeBadge");
const listTitle = document.getElementById("listTitle");
const totalBadge = document.getElementById("totalBadge");
const codeForm = document.getElementById("codeForm");
const formFields = document.getElementById("formFields");
const editIndexInput = document.getElementById("editIndex");
const submitBtn = document.getElementById("submitBtn");
const resetBtn = document.getElementById("resetBtn");
const searchInput = document.getElementById("searchInput");
const recordsHead = document.getElementById("recordsHead");
const recordsBody = document.getElementById("recordsBody");
const pagerInfo = document.getElementById("pagerInfo");
const pageIndicator = document.getElementById("pageIndicator");
const prevBtn = document.getElementById("prevBtn");
const nextBtn = document.getElementById("nextBtn");
const toastEl = document.getElementById("toast");

/* ---------- Helpers ---------- */
const fieldsOf = (category = activeCategory) => CATEGORIES[category].fields;

function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function showToast(message) {
  toastEl.textContent = message;
  toastEl.classList.add("show");
  clearTimeout(showToast._timer);
  showToast._timer = setTimeout(() => toastEl.classList.remove("show"), 2600);
}

const inputFor = (key) => document.getElementById(`f_${key}`);

/* ---------- Build the form and the table header for the active category ---------- */
function buildForm() {
  formFields.innerHTML = fieldsOf()
    .map((f) => `
      <div class="form-group ${f.full ? "full" : ""}">
        <label for="f_${f.key}">${escapeHtml(f.label)}${f.required ? ' <span class="req">*</span>' : ""}</label>
        <input type="text" id="f_${f.key}" placeholder="${escapeHtml(f.placeholder || "")}" ${f.required ? "required" : ""} />
      </div>`)
    .join("");
}

function buildTableHead() {
  recordsHead.innerHTML =
    fieldsOf().map((f) => `<th>${escapeHtml(f.label)}</th>`).join("") +
    '<th class="col-action">Action</th>';
}

/* ---------- Form state ---------- */
function resetForm() {
  editIndexInput.value = "-1";
  codeForm.reset();
  formTitle.textContent = `Create ${activeCategory}`;
  submitBtn.textContent = "Save Code";
  navModeBadge.textContent = "MODE: CREATE NEW";
  renderTable();
}

function updateCategoryUI() {
  document.querySelectorAll(".category-btn").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.category === activeCategory);
  });

  activeCategoryBadge.textContent = activeCategory;
  listTitle.textContent = `Saved ${activeCategory} List`;
  searchInput.value = "";
  currentPage = 1;

  buildForm();
  buildTableHead();
  resetForm();
}

function startEdit(index) {
  const record = store[activeCategory][index];
  if (!record) return;

  editIndexInput.value = String(index);
  fieldsOf().forEach((f) => {
    inputFor(f.key).value = record[f.key] || "";
  });

  const labelKey = CATEGORIES[activeCategory].labelKey;
  formTitle.textContent = `Update ${activeCategory}`;
  submitBtn.textContent = "Update Code";
  navModeBadge.textContent = `MODE: EDITING (${record[labelKey]})`;

  renderTable();
  document.getElementById("formCard").scrollIntoView({ behavior: "smooth", block: "center" });
  inputFor(fieldsOf()[0].key).focus();
}

/* ---------- Saved list: search, total, pagination ---------- */
function getFilteredRows() {
  const query = searchInput.value.trim().toLowerCase();
  const rows = (store[activeCategory] || []).map((item, idx) => ({ item, idx }));
  if (!query) return rows;

  const keys = fieldsOf().map((f) => f.key);
  return rows.filter(({ item }) =>
    keys.some((k) => String(item[k] ?? "").toLowerCase().includes(query))
  );
}

function renderCell(field, value) {
  const text = value ? escapeHtml(value) : "—";
  if (field.chip && value) return `<span class="code-chip">${text}</span>`;
  if (field.strong) return `<strong>${text}</strong>`;
  return text;
}

function deleteRecord(index) {
  const list = store[activeCategory];
  const record = list[index];
  if (!record) return;

  const labelKey = CATEGORIES[activeCategory].labelKey;
  const displayLabel = record[labelKey] || "this record";

  if (!confirm(`Delete ${activeCategory} "${displayLabel}"?`)) return;

  list.splice(index, 1);

  const editingIdx = Number(editIndexInput.value);
  if (editingIdx === index) {
    // Reset form if the user deleted the row currently being edited
    resetForm();
  } else if (editingIdx > index) {
    // Shift editIndex down so updating saves to the right record
    editIndexInput.value = String(editingIdx - 1);
    renderTable();
  } else {
    renderTable();
  }

  showToast(`Deleted ${activeCategory}: ${displayLabel}`);
}

function renderTable() {
  const total = (store[activeCategory] || []).length;
  const filtered = getFilteredRows();
  const searching = searchInput.value.trim() !== "";

  // Total in the list header
  const noun = total === 1 ? "code" : "codes";
  totalBadge.textContent = searching
    ? `${filtered.length} of ${total} ${noun}`
    : `Total: ${total} ${noun}`;

  // Keep the current page inside the valid range
  const pageCount = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  currentPage = Math.min(Math.max(1, currentPage), pageCount);

  const start = (currentPage - 1) * PAGE_SIZE;
  const pageRows = filtered.slice(start, start + PAGE_SIZE);
  const editingIdx = Number(editIndexInput.value);
  const columnCount = fieldsOf().length + 1;

  if (!pageRows.length) {
    recordsBody.innerHTML = `
      <tr>
        <td colspan="${columnCount}" class="empty-state">
          ${searching
            ? `No codes match <strong>${escapeHtml(searchInput.value.trim())}</strong> in ${escapeHtml(activeCategory)}.`
            : `No ${escapeHtml(activeCategory)} saved yet. Add one using the form above.`}
        </td>
      </tr>`;
  } else {
    recordsBody.innerHTML = pageRows
      .map(({ item, idx }) => `
        <tr class="${idx === editingIdx ? "editing-row" : ""}">
          ${fieldsOf().map((f) => `<td>${renderCell(f, item[f.key])}</td>`).join("")}
          <td class="col-action">
            <div class="action-group">
              <button type="button" class="btn-edit" onclick="startEdit(${idx})">Edit</button>
              <button type="button" class="btn-delete" onclick="deleteRecord(${idx})">Delete</button>
            </div>
          </td>
        </tr>`)
      .join("");
  }

  

  // Pager
  if (filtered.length) {
    pagerInfo.textContent = `Showing ${start + 1}–${start + pageRows.length} of ${filtered.length}`;
  } else {
    pagerInfo.textContent = "No records";
  }
  pageIndicator.textContent = `Page ${currentPage} of ${pageCount}`;
  prevBtn.disabled = currentPage <= 1;
  nextBtn.disabled = currentPage >= pageCount;
}

/* ---------- Events ---------- */
categoryTabs.addEventListener("click", (e) => {
  const btn = e.target.closest(".category-btn");
  if (!btn) return;
  activeCategory = btn.dataset.category;
  updateCategoryUI();
});

codeForm.addEventListener("submit", (e) => {
  e.preventDefault();

  const record = {};
  fieldsOf().forEach((f) => {
    record[f.key] = inputFor(f.key).value.trim();
  });

  const missing = fieldsOf().find((f) => f.required && !record[f.key]);
  if (missing) {
    inputFor(missing.key).focus();
    showToast(`${missing.label} is required`);
    return;
  }

  const labelKey = CATEGORIES[activeCategory].labelKey;
  const idx = Number(editIndexInput.value);
  const list = store[activeCategory];

  if (idx >= 0 && list[idx]) {
    list[idx] = record;
    showToast(`Updated ${activeCategory}: ${record[labelKey]}`);
  } else {
    list.unshift(record);
    currentPage = 1; // new record appears at the top of page 1
    showToast(`Created ${activeCategory}: ${record[labelKey]}`);
  }

  resetForm();
});

resetBtn.addEventListener("click", resetForm);

searchInput.addEventListener("input", () => {
  currentPage = 1;
  renderTable();
});

prevBtn.addEventListener("click", () => {
  currentPage -= 1;
  renderTable();
});

nextBtn.addEventListener("click", () => {
  currentPage += 1;
  renderTable();
});

// Initialize
updateCategoryUI();