// /* ==========================================================================
//    NACCS Smart Dock Receipt - application logic
//    Requires data.js (defines the lookup lists in the constant D).

//    Sections
//      1. Settings and small helpers
//      2. Field builders (HTML for inputs)
//      3. Page layout
//      4. Section navigation
//      5. Repeaters (items, marks, containers)
//      6. Line counters
//      7. Autocomplete
//      8. Automatic calculations
//      9. Form state (collect / apply)
//     10. Drafts and autosave
//     11. Modal and toast
//     12. Validation
//     13. Output (Process)
//     14. Start-up
//    ========================================================================== */


// /* ==========================================================================
//    1. Settings and small helpers
//    ========================================================================== */

// // Maximum characters per line in the multi-line boxes (adjust to the real limit).
// const LINE = 35;

// const $  = (selector, root = document) => root.querySelector(selector);
// const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];

// // Default values used when the form is cleared or a field is missing in a draft.
// // Unit type -> unit code. A container unit type of PACKAGES uses code PK (edit if your code differs).
// const UNIT_CODES = { UNITS: 'NE', PACKAGES: 'PK' };

// const DEFAULTS = {
//   reg: '8',
//   cyNotify: '0', n1: '0', n2: '0', n3: '0',
//   blPcs: '1', fag: '1', delX: '51', fwd: 'SPX(U)',
// };

// // Number -> "TWO (2) CONTAINERS ONLY"
// function words(n) {
//   const ones = ('ZERO ONE TWO THREE FOUR FIVE SIX SEVEN EIGHT NINE TEN ELEVEN TWELVE ' +
//     'THIRTEEN FOURTEEN FIFTEEN SIXTEEN SEVENTEEN EIGHTEEN NINETEEN').split(' ');
//   const tens = '_ _ TWENTY THIRTY FORTY FIFTY SIXTY SEVENTY EIGHTY NINETY'.split(' ');
//   if (!n) return '';
//   const text = n < 20 ? ones[n] : tens[Math.floor(n / 10)] + (n % 10 ? '-' + ones[n % 10] : '');
//   return `${text} (${n}) CONTAINER${n > 1 ? 'S' : ''} ONLY`;
// }

// // "PARAMARIBO, SURINAME" -> "PARAMARIBO CY"
// const cyName = (name) => name.split(',')[0] + ' CY';

// // Static (non-repeater) field lookup and setter.
// const stat = (key) => $(`[data-f="${key}"]:not([data-r])`);
// function set(key, value) {
//   const el = stat(key);
//   if (el) {
//     el.value = value;
//     el.classList.remove('bad');
//   }
// }


// /* ==========================================================================
//    2. Field builders
//    Every field has data-f="key". Fields inside repeater cards also have
//    data-r so they are not mixed up with the static fields.
//    ========================================================================== */

// // Text input. Options: v value, p placeholder, l maxlength, ro disabled (auto-filled),
// // ac autocomplete source, r repeater field, c extra css class,
// // u unit label shown inside the field once it has a value (e.g. "KGM").
// function F(key, label, o = {}) {
//   return `
//     <label class="f ${o.c || ''} ${o.u ? 'has-u' : ''}">
//       <span>${label}</span>
//       <div class="ib">
//         <input data-f="${key}" ${o.r ? 'data-r=1' : ''}
//           ${o.ac ? `class="ac" data-ac="${o.ac}"` : ''} ${o.ro ? 'disabled' : ''}
//           value="${o.v || ''}" placeholder="${o.p || ''}"
//           ${o.l ? `maxlength="${o.l}"` : ''} autocomplete="off">
//         ${o.u ? `<em class="u">${o.u}</em>` : ''}
//       </div>
//     </label>`;
// }

// // Multi-line box with a live counter. lim = "maxLines,maxCharsPerLine".
// function T(key, label, lim, o = {}) {
//   return `
//     <label class="f ${o.c || ''}">
//       <span>${label}</span>
//       <textarea data-f="${key}" ${o.r ? 'data-r=1' : ''} data-lim="${lim}"
//         rows="${o.rows || 3}" spellcheck="false"></textarea>
//       <span class="cnt"></span>
//     </label>`;
// }

// // Dropdown.
// function S(key, label, options, selected, isRepeater, disabled) {
//   const opts = options.map((o) => `<option ${o == selected ? 'selected' : ''}>${o}</option>`).join('');
//   return `
//     <label class="f">
//       <span>${label}</span>
//       <select data-f="${key}" ${isRepeater ? 'data-r=1' : ''} ${disabled ? 'disabled' : ''}>${opts}</select>
//     </label>`;
// }


// /* ==========================================================================
//    3. Page layout
//    ========================================================================== */

// const SECTIONS = [
//   ['s1', 'Booking'], ['s2', 'Parties'], ['s3', 'Routing'], ['s4', 'Cargo'],
//   ['s5', 'Payments'], ['s6', 'Containers'], ['s7', 'Contact'],
// ];

// function section(id, number, title, hint, body) {
//   return `
//     <section class="card" id="${id}">
//       <div class="hd"><span class="n">${number}</span><h2>${title}</h2><p>${hint || ''}</p></div>
//       ${body}
//     </section>`;
// }

// // Shipper / consignee / notify: name box + address box.
// const party = (key, label) => `
//   <div>
//     ${T(key + 'N', label + ' name', '2,' + LINE, { rows: 2 })}
//     ${T(key + 'A', label + ' address', '5,' + LINE, { rows: 5 })}
//   </div>`;

// // A routing row: name (searchable) + code (+ optional extra field).
// const port = (key, label, source, extra) => `
//   <div class="g">
//     ${F(key + 'N', label + ' name', { ac: source, p: 'Type to search...' })}
//     ${F(key + 'C', label + ' code', { l: 5 })}
//     ${extra || ''}
//   </div>`;

// $('#main').innerHTML = [

//   // 1. Booking
//   section('s1', 1, 'Booking', 'Carrier auto-fills its code and notify parties', `
//     <div class="g">
//       ${F('reg', 'Reg no.', { v: '8', ro: 1 })}
//       ${F('carrier', 'Carrier', { ac: 'car', p: 'Search carrier...' })}
//       ${F('carrierCode', 'Code', { l: 4 })}
//       ${F('booking', 'Booking no.')}
//       ${F('page', 'Page')}
//       ${F('poff', 'P.Off')}
//     </div>
//     <div class="sub">Notify &amp; forwarder</div>
//     <div class="g">
//       ${F('cyNotify', 'CY/CFS notify', { v: '0' })}
//       ${F('n1', 'Notify 1', { v: '0' })}
//       ${F('n2', 'Notify 2', { v: '0' })}
//       ${F('n3', 'Notify 3', { v: '0' })}
//       ${S('fwd', 'Forwarder', ['', ...D.fwd], 'SPX(U)')}
//     </div>
//     <div class="sub">B/L</div>
//     <div class="g">
//       ${F('blPcs', 'BL pcs', { v: '1' })}
//       ${F('waybill', 'Waybill')}
//       ${F('fag', 'Freight as arrange', { v: '1' })}
//       ${F('attach', 'Attach')}
//     </div>`),

//   // 2. Parties
//   section('s2', 2, 'Parties', 'Max 2 lines for names, 5 for addresses (up to 2 notify parties)', `
//     <div class="g g3">
//       ${party('sh', 'Shipper')}
//       ${party('co', 'Consignee')}
//       ${party('nt', 'Notify')}
//     </div>
//     <div id="extraNotify" style="margin-top:12px"></div>
//     <div style="margin-top:10px">
//       <button type="button" class="add" id="addNotify2">+ Add notify 2</button>
//     </div>`),

    

//   // 3. Vessel and routing
//   section('s3', 3, 'Vessel & routing', 'Pick a location and codes fill themselves', `
//     <div class="g">
//       ${F('vessel', 'Vessel', { ac: 'ves', p: 'Search vessel...' })}
//       ${F('vesselCode', 'Vessel code')}
//       ${F('voy', 'Voyage')}
//     </div>
//     <div class="sub">Port of receipt</div>
//     ${port('por', 'POR', 'por', F('porX', 'CY/CFS code', { l: 2 }))}
//     <div class="sub">Port of loading</div>
//     ${port('pol', 'POL', 'pol')}
//     <div class="sub">Port of discharge</div>
//     ${port('pod', 'POD', 'pod')}
//     <div class="sub">Port of delivery</div>
//     ${port('del', 'POD', 'del', F('delX', 'CY/CFS code', { l: 2, v: '51' }))}
//     <div class="sub">Final destination</div>
//     ${port('fd', 'FD', 'fd')}`),

//   // 4. SO description (repeater)
//   section('s4', 4, 'SO description', 'Weight, M3, unit code and unit type fill in from the Containers section', `
//     <div class="rep" id="items"></div>
//     <button class="add" id="addItem">+ Add item</button>`),

//   // 5. Payments and marks
//   section('s5', 5, 'Payments & marks', 'Totals fill in from the Containers section; HS code is typed by hand', `
//     <div class="g">
//       ${F('tUnits', 'No. units')}
//       ${F('tWeight', 'Weight (KGM)', { ro: 1 })}
//       ${F('tM3', 'M3 (MTQ)', { ro: 1 })}
//       ${F('pUc', 'Unit code', { ro: 1 })}
//       ${F('pUt', 'Unit type', { ro: 1 })}
//       ${F('tHs', 'HS code')}
//       ${F('cQty', 'Container qty')}
//       ${F('cWords', 'Total in words', { c: 'wide' })}
//     </div>
//     <div class="sub">Prepaid &amp; B/L issue</div>
//     <div class="g">
//       ${F('preL', 'Prepaid location', { ac: 'pre' })}
//       ${F('preC', 'Prepaid code', { l: 5 })}
//       ${F('payC', 'Payment code', { l: 1 })}
//       ${F('blL', 'B/L place name', { ac: 'pre' })}
//       ${F('blC', 'B/L issue code', { l: 5 })}
//     </div>
//     <div class="sub">Marks</div>
//     <div class="rep" id="marks"></div>
//     <div style="height:10px"></div>
//     <button class="add" id="addMark">+ Add mark</button>`),

//   // 6. Containers (repeater driven by a number)
//   section('s6', 6, 'Containers', 'Enter how many, and one card per container appears', `
//     <div class="ccount">
//       <label class="f">
//         <span>How many containers?</span>
//         <input type="number" id="ccount" min="0" max="60" value="0" style="text-transform:none">
//       </label>
//       <button id="cm">-</button>
//       <button id="cp">+</button>
//       <span class="chip">Cards are created or removed to match this number.</span>
//     </div>
//     <div class="rep" id="cons"></div>`),

//   // 7. Contact and remarks
//   section('s7', 7, 'Contact & remarks', '', `
//     <div class="g">
//       ${F('fax1', 'Fax no. 1')}
//       ${F('fax2', 'Fax no. 2')}
//       ${F('fax3', 'Fax no. 3')}
//     </div>
//     <div class="g g3" style="margin-top:12px">
//       ${T('mail', "Shipper's mail address", '3,60', { rows: 2 })}
//       ${T('rem', 'Remarks', '10,60', { rows: 4 })}
//     </div>`),

// ].join('');

// const MAX_NOTIFY_PARTIES = 2; // Primary Notify + Notify 2 max

// function hasNotify2Block() {
//   return !!$('#notify2Box');
// }

// function syncNotify2Button() {
//   const btn = $('#addNotify2');
//   if (!btn) return;
//   const atLimit = $$('[id^="notify2Box"], [data-f="nt2N"]').length > 0 && hasNotify2Block();
//   btn.style.display = atLimit || MAX_NOTIFY_PARTIES < 2 ? 'none' : '';
// }

// function addNotify2(values = {}) {
//   if (hasNotify2Block()) return $('#notify2Box');

//   const wrap = $('#extraNotify');
//   const box = document.createElement('div');
//   box.id = 'notify2Box';
//   box.className = 'rc';
//   box.innerHTML = `
//     <div class="rh">
//       <b>Notify 2</b>
//       <em>Optional second notify party</em>
//       <button type="button" class="x" id="rmNotify2" title="Remove Notify 2">&#10005;</button>
//     </div>
//     <div class="rb">
//       <div class="g g2">
//         ${T('nt2N', 'Notify 2 name', '2,' + LINE, { rows: 2 })}
//         ${T('nt2A', 'Notify 2 address', '5,' + LINE, { rows: 5 })}
//       </div>
//     </div>`;

//   wrap.append(box);

//   if (values.nt2N != null) set('nt2N', values.nt2N);
//   if (values.nt2A != null) set('nt2A', values.nt2A);

//   $$('textarea', box).forEach((ta) => {
//     enforceLineLimits(ta);
//     updateCounter(ta);
//   });

//   syncNotify2Button();
//   return box;
// }

// function removeNotify2() {
//   const box = $('#notify2Box');
//   if (box) box.remove();
//   syncNotify2Button();
//   saveSoon();
// }

// $('#addNotify2').onclick = () => {
//   addNotify2();
//   const firstInput = $('[data-f="nt2N"]');
//   if (firstInput) firstInput.focus();
//   saveSoon();
// };

// document.addEventListener('click', (e) => {
//   if (e.target.id === 'rmNotify2') {
//     e.stopPropagation();
//     removeNotify2();
//   }
// });


// /* ==========================================================================
//    4. Section navigation (top bar links highlight while scrolling)
//    ========================================================================== */

// $('#nav').innerHTML = SECTIONS.map(([id, name]) => `<a href="#${id}">${name}</a>`).join('');

// // Highlight one link in the top bar.
// function setActiveLink(id) {
//   $$('#nav a').forEach((a) => a.classList.toggle('on', a.hash === '#' + id));
// }

// // While scrolling: the active section is the last one whose top has passed
// // the top bar. At the very bottom of the page the last section is active,
// // because short final sections can never scroll up to the top.
// function updateActiveLink() {
//   const barHeight = $('header').offsetHeight + 24;
//   const atBottom = window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 4;
//   let activeId = SECTIONS[0][0];

//   if (atBottom) {
//     activeId = SECTIONS[SECTIONS.length - 1][0];
//   } else {
//     SECTIONS.forEach(([id]) => {
//       if ($('#' + id).getBoundingClientRect().top <= barHeight) activeId = id;
//     });
//   }
//   setActiveLink(activeId);
// }

// // Clicking a link: highlight it right away and scroll to the section.
// // The highlight stays on the clicked link until the user scrolls by hand
// // (mouse wheel, touch or keyboard). This matters for the last sections,
// // which cannot always scroll to the top of the screen.
// let navLock = false;
// $$('#nav a').forEach((link) => {
//   link.addEventListener('click', (e) => {
//     e.preventDefault();
//     const id = link.hash.slice(1);
//     navLock = true;
//     setActiveLink(id);
//     $('#' + id).scrollIntoView({ behavior: 'smooth', block: 'start' });
//   });
// });

// ['wheel', 'touchmove', 'keydown'].forEach((type) => {
//   addEventListener(type, () => { navLock = false; }, { passive: true });
// });

// addEventListener('scroll', () => { if (!navLock) updateActiveLink(); }, { passive: true });
// addEventListener('resize', updateActiveLink);
// updateActiveLink();


// /* ==========================================================================
//    5. Repeaters
//    Each kind returns the HTML for one card. Add or change fields here.
//    ========================================================================== */

// const KIND = {

//   // SO description item
//   items: () => `
//      ${T('desc', 'Description of goods', '25,' + LINE, { r: 1, rows: 8, c: 'wide' })}
//     <div class="g wide">
//       ${F('hs', 'HS code', { r: 1 })}
//       ${F('units', 'No. units', { r: 1 })}
//       ${F('uc', 'Unit code', { r: 1, ro: 1 })}
//       ${F('ut', 'Unit type', { r: 1, ro: 1 })}
//       ${F('wt', 'Weight KGM', { r: 1, ro: 1 })}
//       ${F('m3', 'M3 MTQ', { r: 1, ro: 1 })}
//     </div>`,

//   // Mark box
//   marks: () => T('mk', 'Marks & numbers', '20,' + LINE, { r: 1, rows: 6 }),

//   // Container
//   cons: () => `
//     <div class="g wide">
//       ${F('no', 'Container no.', { r: 1, p: 'ABCU1234567', l: 11 })}
//       ${F('seal', 'Seal no.', { r: 1 })}
//       ${S('size', 'Size', ['45', '42', '22', '20'], '45', 1)}
//       ${S('type', 'Type', ['GP'], 'GP', 1, true)}
//       ${F('units', 'No. units', { r: 1 })}
//       ${S('ut', 'Unit type', Object.keys(UNIT_CODES), 'UNITS', 1)}
//       ${F('uc', 'Unit code', { r: 1, v: 'NE', l: 2 })}
//       ${F('ctc', 'Cargo type code', { r: 1, v: '4', l: 1 })}
//       ${F('wt', 'Weight', { r: 1, u: 'KGM' })}
//       ${F('m3', 'M3', { r: 1, u: 'MTQ' })}
//       ${F('tare', 'Tare weight', { r: 1, u: 'KGM' })}
//     </div>
//     <span class="chip wide">Size: 40'HC = 45 | 40' = 42 | 20'SD = 22 | Unit type PACKAGES changes the unit code to PK</span>`,
// };

// const KIND_NAME = { items: 'Item', marks: 'Mark', cons: 'Container' };

// // Add one card to a repeater. `values` (optional) pre-fills its fields.
// function addCard(kind, values) {
//   const box = $('#' + kind);
//   const card = document.createElement('div');
//   card.className = 'rc';
//   card.dataset.k = kind;
//   card.innerHTML = `
//     <div class="rh"><b></b><em></em><button class="x" title="Remove">&#10005;</button></div>
//     <div class="rb">${KIND[kind]()}</div>`;
//   box.append(card);

//   if (values) {
//     for (const key in values) {
//       const el = $(`[data-f="${key}"]`, card);
//       if (el) el.value = values[key];
//     }
//   }
//   $$('textarea', card).forEach(updateCounter);
//   updateCardSummary(card);
//   refreshUnits(card);
//   return card;
// }

// // Show the unit label (KGM, MTQ) next to a field only while it has a value.
// function refreshUnits(root = document) {
//   const labels = root.classList && root.classList.contains('has-u') ? [root] : $$('.f.has-u', root);
//   labels.forEach((label) => {
//     label.classList.toggle('filled', !!$('input', label).value.trim());
//   });
// }

// // Small grey preview text in the card header (first line of the description / mark / container no.).
// function updateCardSummary(card) {
//   const source = $('[data-f="desc"],[data-f="mk"],[data-f="no"]', card);
//   $('em', card).textContent = source ? (source.value.split('\n')[0] || '') : '';
// }

// // Re-number card titles and hide the remove button when only one item/mark is left.
// function renumber(kind) {
//   const box = $('#' + kind);
//   [...box.children].forEach((card, i) => {
//     $('b', card).textContent = `${KIND_NAME[kind]} ${i + 1}`;
//     const canRemove = box.children.length > 1 || kind === 'cons';
//     $('.x', card).style.visibility = canRemove ? 'visible' : 'hidden';
//   });
//   if (kind === 'cons') $('#ccount').value = box.children.length;
// }

// // Make a repeater contain exactly n cards.
// function setCount(kind, n) {
//   const box = $('#' + kind);
//   while (box.children.length < n) addCard(kind);
//   while (box.children.length > n) box.lastChild.remove();
//   renumber(kind);
//   calc(kind === 'cons');
// }

// $('#addItem').onclick = () => { addCard('items'); renumber('items'); calc(); };
// $('#addMark').onclick = () => { addCard('marks'); renumber('marks'); };

// // Container count controls
// $('#ccount').onchange = (e) => setCount('cons', Math.max(0, Math.min(60, +e.target.value || 0)));
// $('#cp').onclick = () => setCount('cons', Math.min(60, $('#cons').children.length + 1));
// $('#cm').onclick = () => setCount('cons', Math.max(0, $('#cons').children.length - 1));

// // Remove a card (x button) or collapse / expand it (click on the header).
// document.addEventListener('click', (e) => {
//   const card = e.target.closest('.rc');
//   if (!card) return;
//   const kind = card.dataset.k;

//   if (e.target.classList.contains('x')) {
//     e.stopPropagation();
//     const box = card.parentNode;
//     if (kind !== 'cons' && box.children.length < 2) return; // keep at least one
//     card.remove();
//     renumber(kind);
//     calc(kind === 'cons');
//     saveSoon();
//   } else if (e.target.closest('.rh')) {
//     card.classList.toggle('shut');
//   }
// });


// /* ==========================================================================
//    6. Line counters (limit = "maxLines,maxCharsPerLine")
//    ========================================================================== */


// function enforceLineLimits(textarea) {

//   const [maxLines, maxChars] =
//     textarea.dataset.lim.split(',').map(Number);

//   let text = textarea.value.replace(/\r/g, '');

//   let result = [];
//   let lines = text.split('\n');

//   lines.forEach(line => {

//     while (line.length > maxChars) {

//       result.push(
//         line.substring(0, maxChars)
//       );

//       line =
//         line.substring(maxChars);

//     }

//     result.push(line);

//   });

//   result = result.slice(0, maxLines);

//   textarea.value =
//     result.join('\n');

// }



// function updateCounter(textarea) {
//   const [maxLines, maxChars] = textarea.dataset.lim.split(',').map(Number);
//   const lines = textarea.value.split('\n');
//   const lineCount = textarea.value ? lines.length : 0;
//   const longest = Math.max(0, ...lines.map((l) => l.length));
//   const counter = textarea.nextElementSibling;
//   const over = lineCount > maxLines || longest > maxChars;

//   counter.textContent = `${lineCount}/${maxLines} lines | longest ${longest}/${maxChars}`;
//   counter.classList.toggle('over', over);
//   textarea.classList.toggle('bad', over);
// }


// /* ==========================================================================
//    7. Autocomplete
//    SRC   : which list a field searches and how rows are displayed
//    FILL  : what happens to the other fields when a row is chosen
//    ========================================================================== */

// const SRC = {
//   car: { list: D.car,  text: (i) => i[0], hint: (i) => i[1] },
//   por: { list: D.jp,   text: (i) => i[1], hint: (i) => i[2] + ' | ' + i[3] },
//   pol: { list: D.jp,   text: (i) => i[0], hint: (i) => i[2] },
//   pod: { list: D.port, text: (i) => i[0], hint: (i) => i[1] },
//   del: { list: D.port, text: (i) => i[0], hint: (i) => i[1] },
//   fd:  { list: D.port, text: (i) => i[0], hint: (i) => i[1] },
//   ves: { list: D.ves,  text: (i) => i[0], hint: (i) => i[1] },
//   pre: { list: D.pay,  text: (i) => i[0], hint: (i) => i[2] },
// };

// const FILL = {
//   // carrier: [name, code, cy/cfs notify, notify1, notify2, notify3]
//   car(i) {
//     set('carrier', i[0]);
//     set('carrierCode', i[1]);
//     set('cyNotify', i[2] || '0');
//     set('n1', i[3] || '0');
//     set('n2', i[4] || '0');
//     set('n3', i[5] || '0');
//   },
//   // Japan location: [name, cy name, code, cy/cfs code]
//   por(i) { set('porN', i[1]); set('porC', i[2]); set('porX', i[3]); },
//   pol(i) { set('polN', i[0]); set('polC', i[2]); },
//   // port: [name, code]. Choosing the POD also fills the delivery port if it is empty.
//   pod(i) {
//     set('podN', i[0]);
//     set('podC', i[1]);
//     if (!stat('delN').value) {
//       set('delN', cyName(i[0]));
//       set('delC', i[1]);
//       set('delX', '51');
//     }
//   },
//   del(i) { set('delN', cyName(i[0])); set('delC', i[1]); set('delX', '51'); },
//   fd(i)  { set('fdN', i[0]); set('fdC', i[1]); },
//   // vessel: [name, code]
//   ves(i) { set('vessel', i[0]); set('vesselCode', i[1]); },
//   // payment location: [name, cy name, code, payment code]
//   // Used by both "Prepaid" and "B/L issue"; the active input decides which pair is filled.
//   pre(i) {
//     const prepaid = stat('preL') === activeInput;
//     const [nameKey, codeKey] = prepaid ? ['preL', 'preC'] : ['blL', 'blC'];
//     set(nameKey, i[0]);
//     set(codeKey, i[2]);
//     if (prepaid) set('payC', i[3]);
//   },
// };

// const dropdown = $('#acd');
// let activeInput = null;   // input that currently shows the dropdown
// let hits = [];            // rows currently listed
// let highlighted = -1;     // keyboard-selected row

// function showDropdown(input) {
//   activeInput = input;
//   const src = SRC[input.dataset.ac];
//   const query = input.value.trim().toUpperCase();
//   const startsWith = (row) => src.text(row).toUpperCase().startsWith(query);

//   hits = src.list
//     .filter((row) => !query || src.text(row).toUpperCase().includes(query))
//     .sort((a, b) => startsWith(b) - startsWith(a))   // names starting with the query come first
//     .slice(0, 40);
//   highlighted = -1;

//   if (!hits.length) { dropdown.style.display = 'none'; return; }

//   dropdown.innerHTML = '';
//   hits.forEach((row, k) => {
//     const item = document.createElement('div');
//     item.innerHTML = '<span></span><small></small>';
//     item.firstChild.textContent = src.text(row);
//     item.lastChild.textContent = src.hint(row);
//     item.onmousedown = (e) => { e.preventDefault(); choose(k); };
//     dropdown.append(item);
//   });

//   const box = input.getBoundingClientRect();
//   Object.assign(dropdown.style, {
//     display: 'block',
//     left: box.left + 'px',
//     top: box.bottom + 4 + 'px',
//     width: Math.max(box.width, 300) + 'px',
//   });
// }

// function choose(k) {
//   FILL[activeInput.dataset.ac](hits[k]);
//   dropdown.style.display = 'none';
//   activeInput.dispatchEvent(new Event('input', { bubbles: true }));
//   calc();
//   saveSoon();
// }

// document.addEventListener('focusin', (e) => {
//   if (e.target.classList.contains('ac')) showDropdown(e.target);
// });

// document.addEventListener('focusout', (e) => {
//   if (e.target.classList.contains('ac')) setTimeout(() => { dropdown.style.display = 'none'; }, 120);
// });

// // Keyboard: arrows move, Enter picks, Escape closes.
// document.addEventListener('keydown', (e) => {
//   if (dropdown.style.display !== 'block') return;

//   if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
//     e.preventDefault();
//     const step = e.key === 'ArrowDown' ? 1 : -1;
//     highlighted = (highlighted + step + hits.length) % hits.length;
//     [...dropdown.children].forEach((row, k) => {
//       row.classList.toggle('hl', k === highlighted);
//       if (k === highlighted) row.scrollIntoView({ block: 'nearest' });
//     });
//   } else if (e.key === 'Enter' && highlighted >= 0) {
//     e.preventDefault();
//     choose(highlighted);
//   } else if (e.key === 'Escape') {
//     dropdown.style.display = 'none';
//   }
// });

// addEventListener('scroll', () => { dropdown.style.display = 'none'; }, { passive: true });

// // One listener for every typed character in the form.
// document.addEventListener('input', (e) => {
//   const el = e.target;
//   if (el.classList.contains('ac')) showDropdown(el);
//   if (el.dataset.lim) {

//   enforceLineLimits(el);

//   updateCounter(el);

// }
//   el.classList.remove('bad');
//   const card = el.closest('.rc');
//   if (card) updateCardSummary(card);
//   refreshUnits(el.closest('.f') || document);

//   // Choosing a container unit type sets its unit code (UNITS -> NE, PACKAGES -> PK).
//   if (el.dataset.f === 'ut' && card && card.dataset.k === 'cons') {
//     $('[data-f="uc"]', card).value = UNIT_CODES[el.value] || '';
//   }
//   calc(!!el.closest('#cons'));
//   saveSoon();
// });


// /* ==========================================================================
//    8. Automatic calculations
//    When container data changes (units, weight, M3, unit type, unit code, or the
//    number of containers) the totals are copied into:
//      - SO description, Item 1
//      - Payments
//    Weight, M3, unit code and unit type are disabled there: they are only filled
//    from the containers. No. units stays editable and is refreshed the same way.
//    HS codes are never filled automatically.

//    Package rule: if at least one container has unit type PACKAGE / PACKAGES,
//    the unit type and unit code of Item 1 and Payments become PACKAGES.
//    ========================================================================== */

// // syncFromContainers = true only when the container data changed.

// // Helper: returns only container cards (or row objects) that have a non-empty container no.
// function getActiveContainerCards() {
//   return $$('#cons .rc').filter((card) => {
//     const noInput = $('[data-f="no"]', card);
//     return !!(noInput && noInput.value.trim() !== '');
//   });
// }

// function getIncompleteContainerCards() {
//   const userFields = ['seal', 'units', 'wt', 'm3', 'tare'];
//   return $$('#cons .rc')
//     .map((card, idx) => {
//       const noVal = ($('[data-f="no"]', card)?.value || '').trim();
//       const hasUserData = userFields.some((k) => {
//         const v = ($('[data-f="' + k + '"]', card)?.value || '').trim();
//         return v !== '';
//       });
//       return !noVal && hasUserData ? { index: idx, card } : null;
//     })
//     .filter(Boolean);
// }

// function calc(syncFromContainers = false) {
//   if (!syncFromContainers) return;

//   const formatUnitType = (ut, unitsVal) => {
//     const n = parseFloat(unitsVal);
//     if (/^UNITS?$/i.test(String(ut || '').trim())) {
//       return n === 1 ? 'UNIT' : 'UNITS';
//     }
//     return ut || '';
//   };

//   const items = $$('#items .rc');
//   const containers = getActiveContainerCards();

//   const text = (card, key) => $(`[data-f="${key}"]`, card).value.trim();
//   const sum = (key) => containers.reduce((acc, card) => acc + (parseFloat(text(card, key)) || 0), 0);
//   const first = (key) => {
//     const card = containers.find((c) => text(c, key));
//     return card ? text(card, key) : '';
//   };
//   const round = (n) => (n ? +n.toFixed(3) : '');
//   const round3Str = (n) => (n ? n.toFixed(3) : '');

//   // Package rule
//   const packageCard = containers.find((c) => /PACKAGE/i.test(text(c, 'ut')));

//   const totalUnitsNum = sum('units');
//   const resolvedUt = packageCard ? 'PACKAGES' : first('ut');

//   const total = {
//     units: round(totalUnitsNum),
//     wt: round(sum('wt')),
//     m3: round3Str(sum('m3')),
//     ut: formatUnitType(resolvedUt, totalUnitsNum),
//     uc: packageCard ? (text(packageCard, 'uc') || UNIT_CODES.PACKAGES) : first('uc'),
//   };

//   // SO description, Item 1
//   if (items[0]) {
//     ['wt', 'm3', 'uc', 'ut'].forEach((key) => {
//       $(`[data-f="${key}"]`, items[0]).value = total[key];
//     });
//     if (total.units !== '') $('[data-f="units"]', items[0]).value = total.units;
//   }

//   // Payments
//   set('tWeight', total.wt);
//   set('tM3', total.m3);
//   set('pUc', total.uc);
//   set('pUt', total.ut);
//   if (total.units !== '') set('tUnits', total.units);
//   set('cQty', containers.length || '');
//   set('cWords', words(containers.length));
// }


// /* ==========================================================================
//    9. Form state
//    collect() -> plain object { s: {static fields}, items: [], marks: [], cons: [] }
//    apply(obj) -> fills the form from such an object (null = empty form)
//    ========================================================================== */

// function collect() {
//   const data = { s: {}, items: [], marks: [], cons: [] };

//   $$('[data-f]:not([data-r])').forEach((el) => { data.s[el.dataset.f] = el.value; });

//   ['items', 'marks', 'cons'].forEach((kind) => {
//     $$(`#${kind} .rc`).forEach((card) => {
//       const row = {};
//       $$('[data-f]', card).forEach((el) => { row[el.dataset.f] = el.value; });
//       data[kind].push(row);
//     });
//   });
//   return data;
// }

// function apply(data) {
//   data = data || { s: {}, items: [{}], marks: [{}], cons: [] };

//   $$('[data-f]:not([data-r])').forEach((el) => {
//     const saved = data.s && data.s[el.dataset.f];
//     el.value = el.dataset.f === 'reg' ? '8' : (saved != null ? saved : (DEFAULTS[el.dataset.f] ?? ''));
//     el.classList.remove('bad');
//   });

//   const savedNt2N = data.s && data.s.nt2N ? data.s.nt2N : '';
//   const savedNt2A = data.s && data.s.nt2A ? data.s.nt2A : '';

//   if (savedNt2N || savedNt2A) {
//     addNotify2({ nt2N: savedNt2N, nt2A: savedNt2A });
//   } else {
//     const existingBox = $('#notify2Box');
//     if (existingBox) existingBox.remove();
//     syncNotify2Button();
//   }

//   ['items', 'marks', 'cons'].forEach((kind) => {
//     $('#' + kind).innerHTML = '';
//     const rows = data[kind] && data[kind].length ? data[kind] : (kind === 'cons' ? [] : [{}]);
//     rows.forEach((row) => addCard(kind, row));
//     renumber(kind);
//   });

//   $$('#main textarea').forEach(updateCounter);
//   refreshUnits();
//   calc(true);
// }


// /* ==========================================================================
//    10. Drafts and autosave
//    Everything is stored in the browser's localStorage (no server, no database).
//      dr_cur  : the form as you left it (restored on the next visit)
//      dr_list : saved draft history (newest first, max 50)
//    ========================================================================== */

// const store = {
//   get(key) {
//     try { return JSON.parse(localStorage.getItem(key)); } catch (e) { return null; }
//   },
//   set(key, value) {
//     try { localStorage.setItem(key, JSON.stringify(value)); return true; } catch (e) { return false; }
//   },
// };

// // Autosave half a second after the last change.
// let saveTimer;
// function saveSoon() {
//   clearTimeout(saveTimer);
//   saveTimer = setTimeout(() => {
//     if (store.set('dr_cur', collect())) {
//       const time = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
//       $('#saved').textContent = 'Autosaved ' + time;
//     }
//   }, 500);
// }

// function showDrafts() {
//   const list = store.get('dr_list') || [];
//   const wrap = document.createElement('div');

//   if (!list.length) {
//     wrap.innerHTML = '<p class="chip">No drafts yet. Click "Save current as draft" to keep a copy you can reopen later.</p>';
//   }

//   list.forEach((draft, index) => {
//     const s = draft.data.s;
//     const row = document.createElement('div');
//     row.className = 'dr';
//     row.innerHTML = '<div><b></b><small></small></div>';
//     row.querySelector('b').textContent =
//       [s.carrierCode, s.vessel, s.voy, s.booking].filter(Boolean).join(' | ') || 'Untitled draft';
//     row.querySelector('small').textContent =
//       new Date(draft.ts).toLocaleString() + ' | ' + draft.data.cons.length + ' container(s)';

//     const load = document.createElement('button');
//     load.textContent = 'Load';
//     load.onclick = () => { apply(draft.data); saveSoon(); closeModal(); toast('Draft loaded'); };

//     const remove = document.createElement('button');
//     remove.textContent = 'Delete';
//     remove.className = 'dng';
//     remove.onclick = () => { list.splice(index, 1); store.set('dr_list', list); showDrafts(); };

//     row.append(load, remove);
//     wrap.append(row);
//   });

//   openModal('Draft history', wrap, [
//     ['Save current as draft', () => {
//       list.unshift({ ts: Date.now(), data: collect() });
//       store.set('dr_list', list.slice(0, 50));
//       showDrafts();
//       toast('Draft saved');
//     }, 'pri'],
//     ['Close', closeModal],
//   ]);
// }

// $('#bDr').onclick = showDrafts;

// $('#bClr').onclick = () => {
//   const text = document.createElement('p');
//   text.textContent = 'This empties the whole form. Your saved drafts are not touched.';
//   openModal('Clear all data?', text, [
//     ['Cancel', closeModal],
//     ['Clear form', () => { apply(); saveSoon(); closeModal(); toast('Form cleared'); }, 'pri'],
//   ]);
// };


// /* ==========================================================================
//    11. Modal and toast
//    ========================================================================== */

// // buttons: [[label, handler, optionalCssClass], ...]
// function openModal(title, bodyNode, buttons) {
//   $('#mt').textContent = title;
//   $('#mb').innerHTML = '';
//   $('#mb').append(bodyNode);

//   const footer = $('#mf');
//   footer.innerHTML = '';
//   buttons.forEach(([label, handler, cls]) => {
//     const btn = document.createElement('button');
//     btn.textContent = label;
//     if (cls) btn.className = cls;
//     btn.onclick = handler;
//     footer.append(btn);
//   });
//   $('#ov').classList.add('show');
// }

// const closeModal = () => $('#ov').classList.remove('show');
// $('#ov').onmousedown = (e) => { if (e.target.id === 'ov') closeModal(); };

// function toast(message) {
//   const el = $('#toast');
//   el.textContent = message;
//   el.classList.add('show');
//   setTimeout(() => el.classList.remove('show'), 2200);
// }


// /* ==========================================================================
//    12. Validation
//    An issue is { e: 1 (error) | 0 (warning), m: message, el: field to jump to }
//    ========================================================================== */

// // Required fields. Each entry: [field key, label].
// const REQUIRED_STATIC = [
//   ['carrier', 'Carrier'], ['carrierCode', 'Carrier code'], ['booking', 'Booking no.'],
//   ['shN', 'Shipper name'], ['coN', 'Consignee name'], ['ntN', 'Notify name'],
//   ['vessel', 'Vessel'], ['vesselCode', 'Vessel code'], ['voy', 'Voyage'],
//   ['porC', 'POR code'], ['polC', 'POL code'], ['podC', 'POD code'],
//   ['porX', 'POR CY/CFS code'], ['delX', 'Delivery CY/CFS code'],
//   ['tUnits', 'Payments: No. units'], ['tWeight', 'Payments: Weight'], ['tM3', 'Payments: M3'],
//   ['pUc', 'Payments: Unit code'], ['pUt', 'Payments: Unit type'],
//   ['cQty', 'Container qty'], ['preC', 'Prepaid code'], ['blC', 'B/L issue code'], ['payC', 'Payment code'],
// ];

// // Required in every container card. Each entry: [field key, label].
// const REQUIRED_CONTAINER = [
//   ['no', 'Container no.'], ['seal', 'Seal no.'], ['size', 'Size'], ['type', 'Type'],
//   ['units', 'No. units'], ['uc', 'Unit code'], ['ctc', 'Cargo type code'],
//   ['ut', 'Unit type'], ['wt', 'Weight'], ['m3', 'M3'],
// ];

// function check() {
//   const data = collect();
//   const issues = [];
//   const addError = (message, el) => issues.push({ e: 1, m: message, el });
//   const addWarning = (message, el) => issues.push({ e: 0, m: message, el });
//   const empty = (el) => !el.value.trim();

//   // Header, routing and payment fields
//   REQUIRED_STATIC.forEach(([key, label]) => {
//     if (!data.s[key].trim()) addError(label + ' is required', stat(key));
//   });

//   // Port codes must be 5 characters when filled
//   ['por', 'pol', 'pod', 'del', 'fd'].forEach((key) => {
//     const code = data.s[key + 'C'];
//     if (code && code.length !== 5) addError(key.toUpperCase() + ' code must be 5 characters', stat(key + 'C'));
//   });

//   // Text boxes over their line / character limit
//   $$('textarea').forEach((t) => {
//     if (t.classList.contains('bad')) addError('Line or character limit exceeded', t);
//   });

//   // SO description: every item needs a description and units.
//   // Item 1 also needs the values that come from the containers.
//   $$('#items .rc').forEach((card, i) => {
//     const fields = [['desc', 'description'], ['units', 'No. units']];
//     if (i === 0) fields.push(['uc', 'unit code'], ['ut', 'unit type'], ['wt', 'weight'], ['m3', 'M3']);
//     fields.forEach(([key, label]) => {
//       const el = $(`[data-f="${key}"]`, card);
//       if (empty(el)) addError(`Item ${i + 1}: ${label} is required`, el);
//     });
//   });

//   // Marks: every mark box needs content
//   $$('#marks .rc').forEach((card, i) => {
//     const el = $('[data-f="mk"]', card);
//     if (empty(el)) addError(`Mark ${i + 1}: is required`, el);
//   });

//   // Containers
//   const cards = $$('#cons .rc');
//   if (!cards.length) addError('Enter at least one container', $('#ccount'));

//   const seen = {};
//   cards.forEach((card, i) => {
//     REQUIRED_CONTAINER.forEach(([key, label]) => {
//       const el = $(`[data-f="${key}"]`, card);
//       if (empty(el)) addError(`Container ${i + 1}: ${label} is required`, el);
//     });
//   });

//   issues.forEach((x) => { if (x.e && x.el) x.el.classList.add('bad'); });

//   // Re-apply line/character limits to any textarea (e.g., from drafts or paste)
//   $$('#main textarea[data-lim]').forEach((ta) => {
//     enforceLineLimits(ta);
//     updateCounter(ta);
//   });

//   $$('#main textarea[data-lim]').forEach((ta) => {
//     if (ta.classList.contains('bad')) {
//       const label = ta.closest('.f')?.querySelector('span')?.textContent || ta.dataset.f;
//       addError(`${label}: line or character limit exceeded`, ta);
//     }
//   });

//   // ... rest of your existing REQUIRED_STATIC and container checks,
//   // WITHOUT the ABCU1234567 format warning ...

  
//   return issues;
// }

// // proceed = true adds a "Generate anyway" button (used by Process).
// function showIssues(issues, proceed) {
//   const wrap = document.createElement('div');
//   if (!issues.length) wrap.innerHTML = '<p>Everything looks good.</p>';

//   issues.forEach((issue) => {
//     const row = document.createElement('div');
//     row.className = 'iss';
//     row.innerHTML = `<b class="${issue.e ? '' : 'w'}">${issue.e ? 'Error' : 'Warning'}</b><span></span>`;
//     row.lastChild.textContent = issue.m;
//     row.onclick = () => {
//       closeModal();
//       issue.el.scrollIntoView({ block: 'center' });
//       if (issue.el.focus) issue.el.focus();
//     };
//     wrap.append(row);
//   });

//   const errors = issues.filter((x) => x.e).length;
//   const warnings = issues.length - errors;
//   const buttons = [['Close', closeModal]];
//   if (proceed) buttons.unshift(['Generate anyway', () => { closeModal(); showOutput(); }, 'pri']);

//   openModal(issues.length ? `${errors} error(s), ${warnings} warning(s)` : 'Validation passed', wrap, buttons);
// }

// $('#bVal').onclick = () => showIssues(check());
// // Process: if any required input is empty (or invalid) the user is notified and
// // nothing is generated. Warnings alone do not block.
// $('#bPro').onclick = async () => {
//   const issues = check();

//   if (issues.some((x) => x.e)) {
//     showIssues(issues);
//     return;
//   }

//   try {
//     await sendToBackend();
//     toast('TXT generated successfully');
//   } catch (err) {
//     console.error(err);
//     toast(err.message || 'Failed to generate TXT');
//   }
// };

// function getFilenameFromDisposition(headerValue) {
//   if (!headerValue) return null;
//   const match = headerValue.match(/filename\*?=(?:UTF-8''|")?([^";\r\n]+)/i);
//   return match ? decodeURIComponent(match[1].replace(/"/g, '').trim()) : null;
// }

// // async function sendToBackend() {
// //   const data = collect();

// //   const response = await fetch('/generate-dr', {
// //     method: 'POST',
// //     headers: {
// //       'Content-Type': 'application/json',
// //     },
// //     body: JSON.stringify(data),
// //   });

// //   const contentType = (response.headers.get('content-type') || '').toLowerCase();

// //   if (!response.ok || contentType.includes('application/json')) {
// //     const errText = await response.text();
// //     let message = `Request failed (${response.status})`;
// //     try {
// //       const parsed = JSON.parse(errText);
// //       if (parsed && parsed.error) message = parsed.error;
// //     } catch {
// //       if (errText) message = `${message}: ${errText}`;
// //     }
// //     throw new Error(message);
// //   }

// //   // Read raw bytes so latin1 / iso-8859-1 bytes from the server stay intact
// //   const rawBuffer = await response.arrayBuffer();
// //   const filename =
// //     getFilenameFromDisposition(response.headers.get('content-disposition')) ||
// //     `DR_${Date.now()}.txt`;

// //   const blob = new Blob([rawBuffer], { type: 'text/plain;charset=iso-8859-1' });
// //   const url = URL.createObjectURL(blob);
// //   const a = document.createElement('a');
// //   a.href = url;
// //   a.download = filename;
// //   document.body.appendChild(a);
// //   a.click();
// //   a.remove();
// //   setTimeout(() => URL.revokeObjectURL(url), 1000);
// // }
// function triggerFileDownload(blob, filename) {
//   const url = URL.createObjectURL(blob);
//   const link = document.createElement('a');
//   link.href = url;
//   link.download = filename;
//   document.body.appendChild(link);
//   link.click();
//   link.remove();
//   setTimeout(() => URL.revokeObjectURL(url), 1000);
// }

// function base64ToPdfBlob(base64Str) {
//   const cleanBase64 = String(base64Str).replace(/\s+/g, '');
//   const binary = atob(cleanBase64);
//   const bytes = new Uint8Array(binary.length);
//   for (let i = 0; i < binary.length; i++) {
//     bytes[i] = binary.charCodeAt(i);
//   }
//   return new Blob([bytes], { type: 'application/pdf' });
// }

// // async function sendToBackend() {
// //   // 1. Warn if user typed details in a container card without a Container no.
// //   const incomplete = getIncompleteContainerCards();
// //   if (incomplete.length > 0) {
// //     const rowLabels = incomplete.map((item) => `Container #${item.index + 1}`).join(', ');
// //     if (typeof toast === 'function') {
// //       toast(`Skipped ${rowLabels} (missing Container no.)`);
// //     }
// //   }

// //   // 2. Collect form data and disregard any container missing `no` (all fields dropped)
// //   const rawData = collect();
// //   const data = {
// //     ...rawData,
// //     cons: (rawData.cons || []).filter((c) => c && String(c.no ?? '').trim() !== ''),
// //   };

// //   // 3. Send payload to backend
// //   const response = await fetch('/generate-dr', {
// //     method: 'POST',
// //     headers: {
// //       'Content-Type': 'application/json',
// //     },
// //     body: JSON.stringify(data),
// //   });

// //   const contentType = (response.headers.get('content-type') || '').toLowerCase();

// //   if (!response.ok) {
// //     const errText = await response.text();
// //     let message = `Request failed (${response.status})`;
// //     try {
// //       const parsed = JSON.parse(errText);
// //       if (parsed && parsed.error) message = parsed.error;
// //     } catch {
// //       if (errText) message = `${message}: ${errText}`;
// //     }
// //     throw new Error(message);
// //   }

// //   // 4. Handle dual-file JSON response ({ txtFileName, txtContent, pdfFileName, pdfBase64 })
// //   if (contentType.includes('application/json')) {
// //     const result = await response.json();
// //     if (result && result.error) {
// //       throw new Error(result.error);
// //     }

// //     const fallbackTag = (data.s?.booking || Date.now()).toString().replace(/[^\w.-]/g, '_');

// //     if (typeof result.txtContent === 'string') {
// //       const txtBlob = new Blob([result.txtContent], {
// //         type: 'text/plain;charset=iso-8859-1',
// //       });
// //       triggerFileDownload(txtBlob, result.txtFileName || `DR_${fallbackTag}.txt`);
// //     }

// //     if (result.pdfBase64) {
// //       const pdfBlob = base64ToPdfBlob(result.pdfBase64);
// //       setTimeout(() => {
// //         triggerFileDownload(pdfBlob, result.pdfFileName || `DR_${fallbackTag}.pdf`);
// //       }, 250);
// //     }

// //     if (typeof toast === 'function') {
// //       toast('DR text and PDF files downloaded');
// //     }
// //     return result;
// //   }

// //   // 5. Fallback if /generate-dr ever returns a single direct file attachment
// //   const blob = await response.blob();
// //   const disposition = response.headers.get('content-disposition') || '';
// //   const match = disposition.match(/filename="?([^"]+)"?/i);
// //   const fallbackTag = (data.s?.booking || Date.now()).toString().replace(/[^\w.-]/g, '_');
// //   const filename =
// //     (match && match[1]) ||
// //     `DR_${fallbackTag}.${contentType.includes('pdf') ? 'pdf' : 'txt'}`;
// //   triggerFileDownload(blob, filename);
// // }

// async function sendToBackend() {
//   // Find the Process button (supports ID, data attribute, or matching button text)
//   const processBtn =
//     document.getElementById("processBtn") ||
//     document.querySelector("[data-action='process']") ||
//     Array.from(document.querySelectorAll("button")).find(
//       (el) => el.textContent && el.textContent.trim().toLowerCase() === "process"
//     );

//   const originalText = processBtn ? processBtn.textContent : "";
//   const wasDisabled = processBtn ? processBtn.disabled : false;

//   if (processBtn) {
//     processBtn.disabled = true;
//     processBtn.textContent = "Processing...";
//   }

//   try {
//     // 1. Warn if user typed details in a container card without a Container no.
//     const incomplete = getIncompleteContainerCards();
//     if (incomplete.length > 0) {
//       const rowLabels = incomplete.map((item) => `Container #${item.index + 1}`).join(", ");
//       if (typeof toast === "function") {
//         toast(`Skipped ${rowLabels} (missing Container no.)`);
//       }
//     }

//     // 2. Collect form data and disregard any container missing `no` (all fields dropped)
//     const rawData = collect();
//     const data = {
//       ...rawData,
//       cons: (rawData.cons || []).filter((c) => c && String(c.no ?? "").trim() !== ""),
//     };

//     // 3. Send payload to backend
//     const response = await fetch("/generate-dr", {
//       method: "POST",
//       headers: {
//         "Content-Type": "application/json",
//       },
//       body: JSON.stringify(data),
//     });

//     const contentType = (response.headers.get("content-type") || "").toLowerCase();

//     if (!response.ok) {
//       const errText = await response.text();
//       let message = `Request failed (${response.status})`;
//       try {
//         const parsed = JSON.parse(errText);
//         if (parsed && parsed.error) message = parsed.error;
//       } catch {
//         if (errText) message = `${message}: ${errText}`;
//       }
//       throw new Error(message);
//     }

//     // 4. Handle dual-file JSON response ({ txtFileName, txtContent, pdfFileName, pdfBase64 })
//     if (contentType.includes("application/json")) {
//       const result = await response.json();
//       if (result && result.error) {
//         throw new Error(result.error);
//       }

//       const fallbackTag = (data.s?.booking || Date.now()).toString().replace(/[^\w.-]/g, "_");

//       if (typeof result.txtContent === "string") {
//         const txtBlob = new Blob([result.txtContent], {
//           type: "text/plain;charset=iso-8859-1",
//         });
//         triggerFileDownload(txtBlob, result.txtFileName || `DR_${fallbackTag}.txt`);
//       }

//       if (result.pdfBase64) {
//         const pdfBlob = base64ToPdfBlob(result.pdfBase64);
//         setTimeout(() => {
//           triggerFileDownload(pdfBlob, result.pdfFileName || `DR_${fallbackTag}.pdf`);
//         }, 250);
//       }

//       if (typeof toast === "function") {
//         toast("DR text and PDF files downloaded");
//       }
//       return result;
//     }

//     // 5. Fallback if /generate-dr ever returns a single direct file attachment
//     const blob = await response.blob();
//     const disposition = response.headers.get("content-disposition") || "";
//     const match = disposition.match(/filename="?([^"]+)"?/i);
//     const fallbackTag = (data.s?.booking || Date.now()).toString().replace(/[^\w.-]/g, "_");
//     const filename =
//       (match && match[1]) ||
//       `DR_${fallbackTag}.${contentType.includes("pdf") ? "pdf" : "txt"}`;
//     triggerFileDownload(blob, filename);
//   } finally {
//     if (processBtn) {
//       processBtn.disabled = wasDisabled;
//       processBtn.textContent = originalText || "Process";
//     }
//   }
// }

// function check() {
//   // Re-apply line/character limits to any textarea (e.g., from drafts or paste)
//   $$('#main textarea[data-lim]').forEach((ta) => {
//     enforceLineLimits(ta);
//     updateCounter(ta);
//   });

//   const data = collect();
//   const issues = [];
//   const addError = (message, el) => issues.push({ e: 1, m: message, el });
//   const addWarning = (message, el) => issues.push({ e: 0, m: message, el });

//   $$('#main textarea[data-lim]').forEach((ta) => {
//     if (ta.classList.contains('bad')) {
//       const label = ta.closest('.f')?.querySelector('span')?.textContent || ta.dataset.f;
//       addError(`${label}: line or character limit exceeded`, ta);
//     }
//   });

//   // ... rest of your existing REQUIRED_STATIC and container checks,
//   // WITHOUT the ABCU1234567 format warning ...

//   return issues;
// }

// /* ==========================================================================
//    13. Output (Process)
//    buildText() creates a PLACEHOLDER layout (KEY   value). Replace it with the
//    exact NACCS record format when it is known.
//    ========================================================================== */
//    /* ==========================================================================
// 13. Output (Process)
//    ========================================================================== */

// function downloadBlob(blob, filename) {
//   const url = URL.createObjectURL(blob);
//   const a = document.createElement('a');
//   a.href = url;
//   a.download = filename;
//   document.body.appendChild(a);
//   a.click();
//   a.remove();
//   setTimeout(() => URL.revokeObjectURL(url), 1000);
// }

// async function handleGenerateDrFiles(endpoint = '/generate-dr-files') {
//   const incomplete = getIncompleteContainerCards();
//   if (incomplete.length > 0) {
//     const nums = incomplete.map((x) => `#${x.index + 1}`).join(', ');
//     if (typeof toast === 'function') {
//       toast(`Container ${nums} excluded (missing Container no.)`);
//     }
//   }

//   const rawPayload = collect();
//   const payload = {
//     ...rawPayload,
//     cons: (rawPayload.cons || []).filter((c) => String(c.no ?? '').trim() !== ''),
//   };

//   const res = await fetch(endpoint, {
//     method: 'POST',
//     headers: { 'Content-Type': 'application/json' },
//     body: JSON.stringify(payload),
//   });

//   if (!res.ok) {
//     const err = await res.json().catch(() => ({}));
//     throw new Error(err.error || `Request failed (${res.status})`);
//   }

//   const data = await res.json();

//   if (data.txtContent != null) {
//     const txtBlob = new Blob([data.txtContent], {
//       type: 'text/plain;charset=iso-8859-1',
//     });
//     downloadBlob(txtBlob, data.txtFileName || `DR_${data.bookingTag || Date.now()}.txt`);
//   }

//   if (data.pdfBase64) {
//     const pdfBytes = Uint8Array.from(atob(data.pdfBase64), (ch) => ch.charCodeAt(0));
//     const pdfBlob = new Blob([pdfBytes], { type: 'application/pdf' });
//     setTimeout(() => {
//       downloadBlob(pdfBlob, data.pdfFileName || `DR_${data.bookingTag || Date.now()}.pdf`);
//     }, 250);
//   }
// }

// function buildText(asciiOnly) {
//   const data = collect();
//   const s = data.s;
//   const lines = [];
//   const add = (key, value) => lines.push(key.padEnd(14) + (value || '').replace(/\n/g, ' / '));

//   lines.push('*** SMART DOCK RECEIPT (placeholder layout) ***');

//   // Booking
//   ['reg', 'carrier', 'carrierCode', 'booking', 'page', 'poff', 'cyNotify', 'n1', 'n2', 'n3',
//    'fwd', 'blPcs', 'waybill', 'fag', 'attach'].forEach((k) => add(k.toUpperCase(), s[k]));

//   // Parties
//   [['SHIPPER', 'sh'], ['CONSIGNEE', 'co'], ['NOTIFY', 'nt']].forEach(([label, k]) => {
//     add(label + ' NAME', s[k + 'N']);
//     add(label + ' ADDR', s[k + 'A']);
//   });

//   // Vessel and routing
//   add('VESSEL', s.vessel);
//   add('VESSEL CODE', s.vesselCode);
//   add('VOYAGE', s.voy);
//   [['POR', 'por'], ['POL', 'pol'], ['POD', 'pod'], ['DELIVERY', 'del'], ['FD', 'fd']].forEach(([label, k]) => {
//     add(label + ' CODE', s[k + 'C']);
//     add(label + ' NAME', s[k + 'N']);
//   });
//   add('POR CY/CFS', s.porX);
//   add('DEL CY/CFS', s.delX);

//   // Items
//   data.items.forEach((row, i) => {
//     lines.push('--- ITEM ' + (i + 1));
//     ['desc', 'hs', 'units', 'uc', 'ut', 'wt', 'm3'].forEach((k) => add(k.toUpperCase(), row[k]));
//   });

//   // Payments and marks
//   lines.push('--- PAYMENTS');
//   ['tUnits', 'tWeight', 'tM3', 'pUc', 'pUt', 'tHs', 'cQty', 'cWords', 'preL', 'preC', 'payC', 'blL', 'blC']
//     .forEach((k) => add(k.toUpperCase(), s[k]));
//   data.marks.forEach((row, i) => add('MARK ' + (i + 1), row.mk));

//   // Containers
//   data.cons.forEach((row, i) => {
//     lines.push('--- CONTAINER ' + (i + 1));
//     ['no', 'seal', 'size', 'type', 'units', 'uc', 'ctc', 'ut', 'wt', 'm3', 'tare']
//       .forEach((k) => add(k.toUpperCase(), row[k]));
//   });

//   // Contact and remarks
//   lines.push('---');
//   ['fax1', 'fax2', 'fax3', 'mail', 'rem'].forEach((k) => add(k.toUpperCase(), s[k]));

//   const text = lines.join('\n');
//   // ASCII mode: uppercase and remove every non-ASCII character
//   return asciiOnly ? text.toUpperCase().replace(/[^\x20-\x7E\n]/g, '') : text;
// }

// // Save the text as a .txt file (works in a normal browser).
// function downloadText(text) {
//   const s = collect().s;
//   const name = (s.booking || s.reg || 'DRAFT').replace(/\W/g, '');
//   const filename = `DR_${name}_${new Date().toISOString().slice(0, 10)}.txt`;

//   const link = document.createElement('a');
//   link.href = URL.createObjectURL(new Blob([text], { type: 'text/plain' }));
//   link.download = filename;
//   document.body.append(link);
//   link.click();
//   link.remove();
//   setTimeout(() => URL.revokeObjectURL(link.href), 1000);
// }

// function showOutput() {
//   let asciiOnly = true;
//   const wrap = document.createElement('div');
//   const pre = document.createElement('pre');

//   const option = document.createElement('label');
//   option.className = 'chip';
//   option.style.cssText = 'display:flex;gap:6px;align-items:center;margin-bottom:10px;color:var(--ink-secondary)';
//   option.innerHTML = '<input type="checkbox" checked style="width:auto"> ASCII mode (uppercase, remove non-ASCII characters)';

//   const refresh = () => { pre.textContent = buildText(asciiOnly); };
//   option.firstChild.onchange = (e) => { asciiOnly = e.target.checked; refresh(); };
//   refresh();
//   wrap.append(option, pre);

//   openModal('Output preview', wrap, [
//     ['Copy', () => {
//       navigator.clipboard.writeText(pre.textContent)
//         .then(() => toast('Copied'), () => toast('Copy blocked, select the text manually'));
//     }],
//     ['Save as text', () => downloadText(pre.textContent), 'pri'],
//     ['Close', closeModal],
//   ]);
// }


// /* ==========================================================================
//    14. Start-up: restore the last session, or start with an empty form
//    ========================================================================== */

// const last = store.get('dr_cur');
// apply(last || null);
// if (last) toast('Restored your last session');

