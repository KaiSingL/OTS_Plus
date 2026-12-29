// content.js for AzOTS Plus Chrome Extension
// Enhances HKOTS time sheet and claim forms at http://192.168.1.148:8081/hkots/*
// Injects custom UI elements, auto-fill logic, and shortcuts via vanilla JS/CSS
// Includes debug logs for troubleshooting; test in chrome://extensions/ dev mode

const AZOTS_DEBUG = false;
const _debugLog = (...args) => { if (AZOTS_DEBUG) console.log(...args); };
const _debugWarn = (...args) => { if (AZOTS_DEBUG) console.warn(...args); };
const _debugError = (...args) => { if (AZOTS_DEBUG) console.error(...args); };

// Constants
const DEFAULT_SETTINGS = {
    presets: [],
    claimTravelPresets: [],
    claimMealPresets: [],
    userId: '',
    snapAutoStartTime: false,
    timeFieldsEditable: 'system',
    pickerRangeStart: '09:00',
    pickerRangeEnd: '19:00',
    pickerStepMinutes: 30
};

// Picker time grid defaults and limits, shared with the options page.
const PICKER_STEP_CHOICES = [15, 30, 60];
const PICKER_MAX_SLOTS = 96;

const PAGE_PATHS = {
    CREATE_CLAIM: '/hkots/create_claim_record.jsp',
    LOG_USER: '/hkots/ots002_log_user.jsp',
    PRINT_CLAIM: '/hkots/print_claim_record.jsp',
    VIEW_USER: '/hkots/ots002b_view_user.jsp'
};

const FIELD_SELECTORS = {
    CLAIM_DATE: 'input[name="CLAIM_DATE"]',
    CLAIM_TYPE: 'select[name="CLAIM_TYPE"]',
    TRAVEL_TYPE: 'select[name="TRAVEL_TYPE"]',
    LOC_FR: 'select[name="LOC_FR"], select[name="LOC_ID"]',
    LOC_TO: 'select[name="LOC_TO"]',
    LOC_DESC_FR: 'input[name="LOC_DESC_FR"], input[name="LOC_DESC"]',
    LOC_DESC_TO: 'input[name="LOC_DESC_TO"]',
    PROJ_ID: 'select[name="PROJ_ID"]',
    JOB_ID: 'select[name="JOB_ID"]',
    AMT: 'input[name="AMT"]',
    START_TIME: 'input[name="START_TIME"]',
    END_TIME: 'input[name="END_TIME"]',
    DATE_FROM: 'input[name="DATE_FROM"]',
    DATE_TO: 'input[name="DATE_TO"]'
};

const STORAGE_KEY_LAST_CLAIM_DATE = 'azotsLastClaimDate';

// Favicon injection (applies to every /hkots/* page)
const FAVICON_PATH = 'icons/ots_icon.png';

function injectFavicon() {
    const existingIcons = document.querySelectorAll('link[rel~="icon"]');
    existingIcons.forEach(link => link.remove());

    const link = document.createElement('link');
    link.rel = 'icon';
    link.type = 'image/png';
    link.href = chrome.runtime.getURL(FAVICON_PATH);
    (document.head || document.documentElement).appendChild(link);
    _debugLog('[AzOTS Plus Debug] Favicon injected:', link.href);
}

// DOM Helpers (migrated from stylesheet IIFE)

function addClass(element, className) {
  if (!element) return;
  if (element.classList) {
    element.classList.add(className);
  } else if ((" " + element.className + " ").indexOf(" " + className + " ") === -1) {
    element.className = (element.className ? element.className + " " : "") + className;
  }
}

function hasClass(element, className) {
  if (!element) return false;
  return (" " + element.className + " ").indexOf(" " + className + " ") !== -1;
}

function closestTable(element) {
  while (element && element.nodeType === 1) {
    if (element.tagName.toLowerCase() === "table") return element;
    element = element.parentNode;
  }
  return null;
}

function closestRow(element) {
  while (element && element.nodeType === 1) {
    if (element.tagName.toLowerCase() === "tr") return element;
    element = element.parentNode;
  }
  return null;
}

function removeNode(element) {
  if (element && element.parentNode) element.parentNode.removeChild(element);
}

function markNearbyBreaks(table) {
  if (!table) return;
  var node = table.previousSibling;
  while (node) {
    if (node.nodeType === 3 && !node.nodeValue.replace(/\s/g, "")) {
      node = node.previousSibling;
      continue;
    }
    if (node.nodeType === 1 && node.tagName.toLowerCase() === "br") {
      addClass(node, "azots-legacy-break");
      node = node.previousSibling;
      continue;
    }
    break;
  }
}

function wrapResultsTable(table) {
  if (!table || !table.parentNode) return;
  if (hasClass(table.parentNode, "azots-results-scroll")) return;

  var wrapper = document.createElement("div");
  wrapper.className = "azots-results-scroll";
  table.parentNode.insertBefore(wrapper, table);
  wrapper.appendChild(table);
}

function rowHasMeaningfulContent(row) {
  if (!row) return false;
  if (row.querySelector(".trHeader, input")) return true;
  if (hasClass(row, "trOdd") || hasClass(row, "trEven")) return true;
  var text = row.textContent || row.innerText || "";
  return text.replace(/\u00a0/g, "").replace(/\s/g, "") !== "";
}

function styleResultTable(table) {
  if (!table) return;

  addClass(table, "azots-results-table");

  if (table.querySelector('input[name="ENTRY_CODE"]')) {
    addClass(table, "azots-has-checkboxes");
  }

  var headers = table.querySelectorAll("td.trHeader");
  if (headers.length) addClass(closestRow(headers[0]), "azots-results-header-row");

  var rows = table.querySelectorAll("tr.trOdd, tr.trEven");
  for (var r = 0; r < rows.length; r++) {
    addClass(rows[r], "azots-results-data-row");
    if (r % 2 === 1) addClass(rows[r], "azots-results-data-row-even");
  }

  var allRows = table.getElementsByTagName("tr");
  for (var x = allRows.length - 1; x >= 0; x--) {
    if (!rowHasMeaningfulContent(allRows[x])) removeNode(allRows[x]);
  }

  markNearbyBreaks(table);
  wrapResultsTable(table);
}

function prepareResultsTables() {
  var checks = document.querySelectorAll('input[name="ENTRY_CODE"]');
  var seen = [];

  for (var i = 0; i < checks.length; i++) {
    var table = closestTable(checks[i]);
    if (!table || seen.indexOf(table) !== -1) continue;
    seen.push(table);
    styleResultTable(table);
  }

  // Fallback for pages without ENTRY_CODE (e.g. view_user):
  // find tables whose first row has 3+ direct td.trHeader cells
  // AND the table has trOdd/trEven data rows.
  // Only checks the first row's DIRECT cells (not descendants) to avoid
  // matching layout wrapper tables.
  if (!seen.length) {
    var allTables = document.querySelectorAll("table");
    for (var t = 0; t < allTables.length; t++) {
      if (seen.indexOf(allTables[t]) !== -1) continue;
      if (allTables[t].querySelectorAll("tr.trOdd, tr.trEven").length === 0) continue;
      var firstRow = allTables[t].rows[0];
      if (!firstRow) continue;
      var headerCount = 0;
      for (var c = 0; c < firstRow.cells.length; c++) {
        if (hasClass(firstRow.cells[c], "trHeader")) headerCount++;
      }
      if (headerCount >= 3) {
        seen.push(allTables[t]);
        styleResultTable(allTables[t]);
      }
    }
  }
}

function preparePage() {
  addClass(document.documentElement, "azots-modern-page");
  addClass(document.body, "azots-modern-body");

  // Outer wrapper — centering fix
  var wrapper = document.querySelector('table[width="760"], table[width="780"]');
  addClass(wrapper, "azots-page-wrapper");

  // User header
  var title = document.querySelector("td.lblTitle");
  addClass(closestTable(title), "azots-user-header");

  // Navigation
  var menu = document.querySelector('a[href*="index.jsp"]');
  addClass(closestTable(menu), "azots-navigation");

  // Date card
  var clock = document.querySelector('input[name="TIMENOW"]');
  addClass(closestTable(clock), "azots-date-card");

  // Date long-text cleanup
  var dateCell = document.querySelector("td.lblLongDate");
  if (dateCell) {
    var dateBreaks = dateCell.getElementsByTagName("br");
    while (dateBreaks.length) removeNode(dateBreaks[0]);
  }

  // Clock decoration
  var clockImage = document.querySelector('img[src*="clockRight"]');
  if (clockImage) {
    var clockCell = clockImage.parentNode;
    removeNode(clockImage);
    addClass(clockCell, "azots-clock-decoration");
  }

  // Date card picker — native date picker on lblLongDate click
  addDateCardPicker();

  // Editor card — handles both preset container IDs
  var presets = document.getElementById("preset-container") || document.getElementById("azots-plus-container");
  if (presets) addClass(presets, "azots-plus-container");
  addClass(closestTable(presets), "azots-editor-card");

  // Form table — match any known form selector
  var formField = document.querySelector(
    'select[name="LOC_ID"], select[name="LOC_FR"], ' +
    'input[name="CLAIM_DATE"], input[name="DATE_FROM"]'
  );
  var formTable = closestTable(formField);
  addClass(formTable, "azots-entry-form");

  // Description inputs — remove trailing <br> siblings
  var descNames = ["LOC_DESC", "LOC_DESC_FR", "LOC_DESC_TO", "PROJ_DESC", "JOB_DESC", "TRAVEL_DESC", "CLAIM_DESC"];
  for (var d = 0; d < descNames.length; d++) {
    var input = document.querySelector('input[name="' + descNames[d] + '"]');
    if (!input || !input.parentNode) continue;
    var children = input.parentNode.childNodes;
    for (var c = children.length - 1; c >= 0; c--) {
      if (children[c].nodeType === 1 && children[c].tagName.toLowerCase() === "br") {
        removeNode(children[c]);
      }
    }
  }

  // Action rows
  var submit = document.querySelector('input[name="SUBMIT"]');
  addClass(closestRow(submit), "azots-action-row");

  // Login page detection
  if (document.querySelector('input[name="SCREEN_NAME"]')) {
    addClass(document.body, "azots-login-page");
    if (!document.getElementById('azots-remove-white')) {
      var svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svg.setAttribute('id', 'azots-svg-filter');
      svg.style.cssText = 'position:absolute;width:0;height:0;overflow:hidden';
      var filter = document.createElementNS('http://www.w3.org/2000/svg', 'filter');
      filter.setAttribute('id', 'azots-remove-white');
      var matrix = document.createElementNS('http://www.w3.org/2000/svg', 'feColorMatrix');
      matrix.setAttribute('type', 'matrix');
      matrix.setAttribute('values', '1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  -1 -1 -1 3 0');
      filter.appendChild(matrix);
      svg.appendChild(filter);
      document.body.appendChild(svg);
    }
  }

  prepareResultsTables();
}

function schedulePrepare() {
  if (window._azotsScheduled) return;
  window._azotsScheduled = true;
  var fn = function () {
    window._azotsScheduled = false;
    preparePage();
  };
  if (window.requestAnimationFrame) {
    window.requestAnimationFrame(fn);
  } else {
    setTimeout(fn, 0);
  }
}

// Helper Functions for Setting Form Fields
function setClaimDate(inputDate) {
    _debugLog(`[AzOTS Plus Debug] Attempting to set CLAIM_DATE with input: ${inputDate}`);
    const dateObj = new Date(inputDate.replace(/-/g, '/'));
    if (isNaN(dateObj.getTime())) {
        _debugError('[AzOTS Plus Debug] Invalid date provided for CLAIM_DATE');
        return;
    }
    const month = String(dateObj.getMonth() + 1).padStart(2, '0');
    const day = String(dateObj.getDate()).padStart(2, '0');
    const year = dateObj.getFullYear();
    const hours = String(dateObj.getHours()).padStart(2, '0');
    const minutes = String(dateObj.getMinutes()).padStart(2, '0');
    const formattedDate = `${month}/${day}/${year} ${hours}:${minutes}`;

    const inputField = document.querySelector(FIELD_SELECTORS.CLAIM_DATE);
    if (inputField) {
        inputField.value = formattedDate;
        inputField.dispatchEvent(new Event('change', { bubbles: true }));
        _debugLog(`[AzOTS Plus Debug] Set CLAIM_DATE to: ${formattedDate}`);
    } else {
        _debugError('[AzOTS Plus Debug] Input field with name "CLAIM_DATE" not found');
    }
}

function setClaimType(claimType) {
    _debugLog(`[AzOTS Plus Debug] Attempting to set CLAIM_TYPE to: ${claimType}`);
    const select = document.querySelector(FIELD_SELECTORS.CLAIM_TYPE);
    if (select) {
        const option = select.querySelector(`option[value="${claimType}"]`);
        if (option) {
            select.value = claimType;
            select.dispatchEvent(new Event('change', { bubbles: true }));
            _debugLog(`[AzOTS Plus Debug] Set CLAIM_TYPE to: ${claimType}`);
        } else {
            _debugError(`[AzOTS Plus Debug] Option with value "${claimType}" not found`);
        }
    } else {
        _debugError('[AzOTS Plus Debug] Select element with name "CLAIM_TYPE" not found');
    }
}

function setVehicleType(travelTypeText) {
    _debugLog(`[AzOTS Plus Debug] Attempting to set TRAVEL_TYPE to text: ${travelTypeText}`);
    const select = document.querySelector(FIELD_SELECTORS.TRAVEL_TYPE);
    if (!select) {
        _debugError('[AzOTS Plus Debug] Select element with name "TRAVEL_TYPE" not found');
        return;
    }

    const option = Array.from(select.options).find(opt => opt.text.trim() === travelTypeText.trim());
    if (option) {
        select.value = option.value;
        select.dispatchEvent(new Event('change', { bubbles: true }));
        _debugLog(`[AzOTS Plus Debug] Set TRAVEL_TYPE to: ${travelTypeText}`);
    } else {
        _debugError(`[AzOTS Plus Debug] Option with text "${travelTypeText}" not found in TRAVEL_TYPE dropdown`);
    }
}

function setLocationFrom(locationCode) {
    _debugLog(`[AzOTS Plus Debug] Attempting to set location from: ${locationCode}`);
    const select = document.querySelector(FIELD_SELECTORS.LOC_FR);
    if (!select) {
        _debugError('[AzOTS Plus Debug] Select element with name "LOC_FR" or "LOC_ID" not found');
        return;
    }

    let option = Array.from(select.options).find(opt => opt.text.trim() === locationCode.trim());
    if (option) {
        select.value = option.value;
        select.dispatchEvent(new Event('change', { bubbles: true }));
        _debugLog(`[AzOTS Plus Debug] Set location from to: ${locationCode}`);
    } else {
        option = Array.from(select.options).find(opt => opt.text.trim() === 'OTH');
        if (option) {
            select.value = option.value;
            select.dispatchEvent(new Event('change', { bubbles: true }));
            _debugLog('[AzOTS Plus Debug] Set location from to OTH');
        } else {
            _debugError('[AzOTS Plus Debug] Option "OTH" not found in location dropdown');
        }

        const input = document.querySelector(FIELD_SELECTORS.LOC_DESC_FR);
        if (input) {
            input.value = locationCode;
            input.dispatchEvent(new Event('change', { bubbles: true }));
            _debugLog(`[AzOTS Plus Debug] Set LOC_DESC_FR/LOC_DESC to: ${locationCode}`);
        } else {
            _debugError('[AzOTS Plus Debug] Input field with name "LOC_DESC_FR" or "LOC_DESC" not found');
        }
    }
}

function setLocationTo(locationText) {
    _debugLog(`[AzOTS Plus Debug] Attempting to set location to: ${locationText}`);
    const select = document.querySelector(FIELD_SELECTORS.LOC_TO);
    if (!select) {
        _debugError('[AzOTS Plus Debug] Select element with name "LOC_TO" not found');
        return;
    }

    let option = Array.from(select.options).find(opt => opt.text.trim() === locationText.trim());
    if (option) {
        select.value = option.value;
        select.dispatchEvent(new Event('change', { bubbles: true }));
        _debugLog(`[AzOTS Plus Debug] Set location to: ${locationText}`);
    } else {
        option = Array.from(select.options).find(opt => opt.text.trim() === 'OTH');
        if (option) {
            select.value = option.value;
            select.dispatchEvent(new Event('change', { bubbles: true }));
            _debugLog('[AzOTS Plus Debug] Set location to OTH');
        } else {
            _debugError('[AzOTS Plus Debug] Option "OTH" not found in LOC_TO dropdown');
        }

        const input = document.querySelector(FIELD_SELECTORS.LOC_DESC_TO);
        if (input) {
            input.value = locationText;
            input.dispatchEvent(new Event('change', { bubbles: true }));
            _debugLog(`[AzOTS Plus Debug] Set LOC_DESC_TO to: ${locationText}`);
        } else {
            _debugError('[AzOTS Plus Debug] Input field with name "LOC_DESC_TO" not found');
        }
    }
}

function setLocation(locFrom, locTo) {
    setLocationFrom(locFrom);
    setLocationTo(locTo);
}

function setProjId(projectName) {
    _debugLog(`[AzOTS Plus Debug] Attempting to set PROJ_ID to: ${projectName}`);
    const select = document.querySelector(FIELD_SELECTORS.PROJ_ID);
    if (!select) {
        _debugError('[AzOTS Plus Debug] Select element with name "PROJ_ID" not found');
        return;
    }

    const option = Array.from(select.options).find(opt => opt.text.trim() === projectName.trim());
    if (option) {
        select.value = option.value;
        select.dispatchEvent(new Event('change', { bubbles: true }));
        _debugLog(`[AzOTS Plus Debug] Set PROJ_ID to: ${projectName}`);
    } else {
        _debugError(`[AzOTS Plus Debug] Option with text "${projectName}" not found in PROJ_ID select`);
    }
}

function setJobId(jobType) {
    _debugLog(`[AzOTS Plus Debug] Attempting to set JOB_ID to: ${jobType}`);
    const select = document.querySelector(FIELD_SELECTORS.JOB_ID);
    if (!select) {
        _debugError('[AzOTS Plus Debug] Select element with name "JOB_ID" not found');
        return;
    }

    const option = Array.from(select.options).find(opt => opt.text.trim() === jobType.trim());
    if (option) {
        select.value = option.value;
        select.dispatchEvent(new Event('change', { bubbles: true }));
        _debugLog(`[AzOTS Plus Debug] Set JOB_ID to: ${jobType}`);
    } else {
        _debugWarn(`[AzOTS Plus Debug] Option with text "${jobType}" not found in JOB_ID select; leaving unchanged`);
    }
}

function setStartTime(timeStr) {
    _debugLog(`[AzOTS Plus Debug] Attempting to set START_TIME to: ${timeStr}`);
    const input = document.querySelector(FIELD_SELECTORS.START_TIME);
    if (!input) {
        _debugError('[AzOTS Plus Debug] Input field with name "START_TIME" not found');
        return;
    }
    let datePart;
    if (input.value && input.value.includes(' ')) {
        datePart = input.value.split(' ')[0];
    } else {
        const now = new Date();
        datePart = `${String(now.getMonth() + 1).padStart(2, '0')}/${String(now.getDate()).padStart(2, '0')}/${now.getFullYear()}`;
    }
    input.value = `${datePart} ${timeStr}`;
    input.dispatchEvent(new Event('change', { bubbles: true }));
    _debugLog(`[AzOTS Plus Debug] Set START_TIME to: ${input.value}`);
}

function setAmt(money) {
    _debugLog(`[AzOTS Plus Debug] Attempting to set AMT to: ${money}`);
    const input = document.querySelector(FIELD_SELECTORS.AMT);
    if (input) {
        input.value = money;
        input.dispatchEvent(new Event('change', { bubbles: true }));
        _debugLog(`[AzOTS Plus Debug] Set AMT to: ${money}`);
    } else {
        _debugError('[AzOTS Plus Debug] Input field with name "AMT" not found');
    }
}

// Update functions for claims
function updateTravelClaim(dateStr, preset) {
    _debugLog(`[AzOTS Plus Debug] Updating travel claim for date: ${dateStr}, preset:`, preset);
    setClaimDate(dateStr + ' 09:00');
    setClaimType('TRAV');
    setVehicleType(preset.vehicle || 'Taxi'); // Fallback to common default; adjust based on presets
    setLocation(preset.fromLocation || 'OFC', preset.toLocation || 'OFC');
    setProjId(preset.projectName || 'NA');
    setJobId(preset.job || 'NA');
    setAmt(preset.fee || '0.00')
}

function updateMealClaim(dateStr, fee, preset) {
    _debugLog(`[AzOTS Plus Debug] Updating meal claim for date: ${dateStr}, fee: ${fee}, preset:`, preset);
    setClaimDate(dateStr + ' 13:00');
    setClaimType('MEAL');
    setVehicleType('N/A'); // Placeholder; adjust to actual non-vehicle option text if needed
    setLocation('OFC', 'OFC'); // Default for meal claims
    setProjId(preset.projectName || 'NA');
    setJobId(preset.purpose || 'Lunch');
    setAmt(fee);
}

// Picker time grid helpers
function parseTimeToMinutes(value) {
    const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(typeof value === 'string' ? value : '');
    return match ? parseInt(match[1], 10) * 60 + parseInt(match[2], 10) : null;
}

function formatMinutes(total) {
    return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
}

// Slots from start to end stepping by stepMinutes; null when the range or step
// is unusable (non-ascending, fewer than 2 slots, or too many).
function buildPickerTimeOptions(start, end, stepMinutes) {
    const startMinutes = parseTimeToMinutes(start);
    const endMinutes = parseTimeToMinutes(end);
    if (startMinutes === null || endMinutes === null || endMinutes <= startMinutes) return null;
    if (!PICKER_STEP_CHOICES.includes(stepMinutes)) return null;
    const options = [];
    for (let m = startMinutes; m <= endMinutes; m += stepMinutes) {
        options.push(formatMinutes(m));
    }
    if (options.length < 2 || options.length > PICKER_MAX_SLOTS) return null;
    return options;
}

// Invalid or missing stored values fall back to the 09:00-19:00 / 30-minute grid.
function normalizePickerSettings(settings) {
    const start = settings.pickerRangeStart;
    const end = settings.pickerRangeEnd;
    const stepMinutes = Number(settings.pickerStepMinutes);
    if (buildPickerTimeOptions(start, end, stepMinutes)) {
        return { start, end, stepMinutes };
    }
    return {
        start: DEFAULT_SETTINGS.pickerRangeStart,
        end: DEFAULT_SETTINGS.pickerRangeEnd,
        stepMinutes: DEFAULT_SETTINGS.pickerStepMinutes
    };
}

// Settings Retrieval
async function retrieveSettingsFromChromeStorage() {
    _debugLog('[AzOTS Plus Debug] Retrieving settings from chrome.storage.sync');
    try {
        const data = await chrome.storage.sync.get('azotsSettings');
        _debugLog('[AzOTS Plus Debug] Raw data from chrome.storage.sync:', data);

        if (!data || !data.azotsSettings) {
            _debugLog('[AzOTS Plus Debug] No settings found in chrome.storage.sync, using default values');
            return { ...DEFAULT_SETTINGS };
        }

        const settings = data.azotsSettings;
        _debugLog('[AzOTS Plus Debug] Parsed settings object:', settings);

        if (typeof settings !== 'object' || settings === null) {
            _debugWarn('[AzOTS Plus Debug] Invalid settings object, returning default values');
            return { ...DEFAULT_SETTINGS };
        }

        // Ensure arrays are initialized
        settings.presets = Array.isArray(settings.presets) ? settings.presets : [];
        settings.claimTravelPresets = Array.isArray(settings.claimTravelPresets) ? settings.claimTravelPresets : [];
        settings.claimMealPresets = Array.isArray(settings.claimMealPresets) ? settings.claimMealPresets : [];
        settings.userId = settings.userId || '';
        settings.snapAutoStartTime = settings.snapAutoStartTime === true;
        settings.timeFieldsEditable = settings.timeFieldsEditable === 'always' ? 'always' : 'system';
        const picker = normalizePickerSettings(settings);
        settings.pickerRangeStart = picker.start;
        settings.pickerRangeEnd = picker.end;
        settings.pickerStepMinutes = picker.stepMinutes;
        _debugLog('[AzOTS Plus Debug] Validated settings:', settings);
        return settings;
    } catch (error) {
        _debugError('[AzOTS Plus Debug] Error retrieving settings from chrome.storage.sync:', error);
        return { ...DEFAULT_SETTINGS };
    }
}

// UI Update Functions
function updatePresetButtons(presets, containerId = 'preset-container') {
    _debugLog(`[AzOTS Plus Debug] Updating preset buttons for container: ${containerId}, presets:`, presets);
    const container = document.querySelector(`#${containerId}`);
    if (!container) {
        _debugWarn(`[AzOTS Plus Debug] Preset container #${containerId} not found for update`);
        return;
    }
    container.innerHTML = '';

    // Add default "OFC" button
    const defaultPreset = { location: 'OFC', project: 'NA', purpose: 'NA' };
    _debugLog('[AzOTS Plus Debug] Creating default OFC button:', defaultPreset);
    const defaultButton = createPresetButton(defaultPreset, 'OFC');
    container.appendChild(defaultButton);

    // Add user-defined presets
    if (Array.isArray(presets) && presets.length > 0) {
        presets.forEach((preset, index) => {
            _debugLog(`[AzOTS Plus Debug] Creating button for preset ${index + 1}:`, preset);
            const buttonText = `${preset.project || 'NA'} ${preset.location || 'N/A'} ${preset.purpose || 'N/A'}`;
            const button = createPresetButton(preset, buttonText);
            container.appendChild(button);
        });
        _debugLog(`[AzOTS Plus Debug] Preset buttons updated successfully with ${presets.length} items`);
    } else {
        _debugLog('[AzOTS Plus Debug] No user-defined presets to display');
    }
}

function createPresetButton(preset, buttonText) {
    const button = document.createElement('button');
    button.type = 'button';
    button.innerText = buttonText;
    button.className = 'azots-plus-button';
    button.title = `Apply preset: ${JSON.stringify(preset)}`; // Tooltip for debug
    button.addEventListener('click', (event) => {
        event.preventDefault();
        event.stopPropagation();
        setLocationFrom(preset.location || 'OFC');
        setProjId(preset.project || 'NA');
        setJobId(preset.purpose || 'NA');
        if (preset.startTime) setStartTime(preset.startTime);
        _debugLog('[AzOTS Plus Debug] Preset applied via button click:', preset);
    });
    return button;
}

function updateTravelPresetButtons(presets, containerId) {
    _debugLog(`[AzOTS Plus Debug] Updating travel preset buttons for container: ${containerId}, presets:`, presets);
    const container = document.querySelector(`#${containerId}`);
    if (!container) {
        _debugWarn(`[AzOTS Plus Debug] Travel preset container #${containerId} not found`);
        return;
    }
    container.innerHTML = '';
    if (!Array.isArray(presets) || presets.length === 0) {
        _debugLog('[AzOTS Plus Debug] No travel presets available');
        return;
    }
    presets.forEach((preset, index) => {
        _debugLog(`[AzOTS Plus Debug] Creating travel button for preset ${index + 1}:`, preset);
        const button = document.createElement('button');
        button.type = 'button';
        button.innerText = preset.name || `Travel ${index + 1}`;
        button.className = 'azots-plus-button';
        button.title = `Apply travel: ${JSON.stringify(preset)}`;
        button.addEventListener('click', (event) => {
            event.preventDefault();
            event.stopPropagation();
            const dateInput = document.getElementById('claim-date');
            if (!dateInput || !dateInput.value) {
                alert('Please select a date first.');
                _debugWarn('[AzOTS Plus Debug] Date not selected for travel preset');
                return;
            }
            updateTravelClaim(dateInput.value, preset);
            _debugLog('[AzOTS Plus Debug] Travel preset applied:', preset);
        });
        container.appendChild(button);
    });
    _debugLog(`[AzOTS Plus Debug] Travel preset buttons updated with ${presets.length} items`);
}

function updateMealPresetButtons(presets, containerId) {
    _debugLog(`[AzOTS Plus Debug] Updating meal preset buttons for container: ${containerId}, presets:`, presets);
    const container = document.querySelector(`#${containerId}`);
    if (!container) {
        _debugWarn(`[AzOTS Plus Debug] Meal preset container #${containerId} not found`);
        return;
    }
    container.innerHTML = '';
    if (!Array.isArray(presets) || presets.length === 0) {
        _debugLog('[AzOTS Plus Debug] No meal presets available');
        return;
    }
    presets.forEach((preset, index) => {
        _debugLog(`[AzOTS Plus Debug] Creating meal button for preset ${index + 1}:`, preset);
        const button = document.createElement('button');
        button.type = 'button';
        button.innerText = preset.name || `Meal ${index + 1}`;
        button.className = 'azots-plus-button';
        button.title = `Apply meal: ${JSON.stringify(preset)}`;
        button.addEventListener('click', (event) => {
            event.preventDefault();
            event.stopPropagation();
            const dateInput = document.getElementById('claim-date');
            const feeInput = document.getElementById('meal-fee');
            if (!dateInput?.value || !feeInput?.value) {
                alert('Please select a date and enter a meal fee.');
                _debugWarn('[AzOTS Plus Debug] Date or fee missing for meal preset');
                return;
            }
            updateMealClaim(dateInput.value, feeInput.value, preset);
            _debugLog('[AzOTS Plus Debug] Meal preset applied:', preset);
        });
        container.appendChild(button);
    });
    _debugLog(`[AzOTS Plus Debug] Meal preset buttons updated with ${presets.length} items`);
}

function enableDisabledClaimControls() {
    const deleteBtn = document.querySelector('input[name="DELETE"]');
    if (deleteBtn) {
        deleteBtn.removeAttribute('disabled');
        _debugLog('[AzOTS Plus Debug] Enabled DELETE button');
    }

    document.querySelectorAll('input[name="ENTRY_CODE"]').forEach((cb, i) => {
        cb.removeAttribute('disabled');
        _debugLog(`[AzOTS Plus Debug] Enabled ENTRY_CODE checkbox #${i + 1}`);
    });
}

// Page-Specific Initialization
async function initCreateClaimPage(config) {
    _debugLog('[AzOTS Plus Debug] Detected create_claim_record.jsp, initializing UI');
    const container = createCustomContainer();

    // Date picker
    const dateInput = createLabeledInput('date', 'claim-date', 'Date: ', { marginRight: '8px' });

    // Restore last used date if field is empty
    try {
        const data = await chrome.storage.sync.get(STORAGE_KEY_LAST_CLAIM_DATE);
        if (data[STORAGE_KEY_LAST_CLAIM_DATE] && !dateInput.input.value) {
            dateInput.input.value = data[STORAGE_KEY_LAST_CLAIM_DATE];
            _debugLog(`[AzOTS Plus Debug] Restored last claim date: ${dateInput.input.value}`);
        }
    } catch (error) {
        _debugError('[AzOTS Plus Debug] Error restoring last claim date:', error);
    }

    // Persist date on change
    dateInput.input.addEventListener('change', () => {
        const val = dateInput.input.value;
        chrome.storage.sync.set({ [STORAGE_KEY_LAST_CLAIM_DATE]: val })
            .then(() => _debugLog(`[AzOTS Plus Debug] Saved last claim date: ${val}`))
            .catch(err => _debugError('[AzOTS Plus Debug] Error saving last claim date:', err));
    });

    // Claim Travel label and container
    const travelLabel = document.createElement('label');
    travelLabel.innerText = 'Travel Preset: ';
    travelLabel.className = 'azots-plus-label';
    const travelContainer = document.createElement('div');
    travelContainer.id = 'travel-preset-container';
    travelContainer.className = 'azots-plus-button-container';

    // Meal fee input (default from settings if available, else 200)
    const defaultFee = config.defaultMealFee || '200';
    const mealFeeInput = createLabeledInput('number', 'meal-fee', 'Meal Fee: $', {
        value: defaultFee,
        step: '0.01',
        min: '0',
        marginRight: '8px'
    });

    // Claim Meal container
    const mealLabel = document.createElement('label');
    mealLabel.innerText = 'Meal Preset: ';
    mealLabel.className = 'azots-plus-label';
    const mealContainer = document.createElement('div');
    mealContainer.id = 'meal-preset-container';
    mealContainer.className = 'azots-plus-button-container';

    // Date row
    const dateRow = document.createElement('div');
    dateRow.style.cssText = 'width:100%; display:flex; align-items:center; gap:5px;';
    dateRow.appendChild(dateInput.label);
    dateRow.appendChild(dateInput.input);
    container.appendChild(dateRow);

    // Travel row
    const travelRow = document.createElement('div');
    travelRow.style.cssText = 'width:100%; display:flex; align-items:center; gap:5px;';
    travelRow.appendChild(travelLabel);
    travelRow.appendChild(travelContainer);
    container.appendChild(travelRow);

    // Meal preset row
    const mealRow = document.createElement('div');
    mealRow.style.cssText = 'width:100%; display:flex; align-items:center; gap:5px;';
    mealRow.appendChild(mealLabel);
    mealRow.appendChild(mealContainer);
    container.appendChild(mealRow);

    // Meal fee row
    const mealFeeRow = document.createElement('div');
    mealFeeRow.style.cssText = 'width:100%; display:flex; align-items:center; gap:5px;';
    mealFeeRow.appendChild(mealFeeInput.label);
    mealFeeRow.appendChild(mealFeeInput.input);
    container.appendChild(mealFeeRow);

    // Position container before form table (like log user page)
    insertContainerBeforeFormTable(container);
    _debugLog('[AzOTS Plus Debug] Custom UI container added to create_claim_record.jsp');

    // Update preset buttons after DOM insertion
    updateTravelPresetButtons(config.claimTravelPresets || [], 'travel-preset-container');
    updateMealPresetButtons(config.claimMealPresets || [], 'meal-preset-container');

    enableDisabledClaimControls();
}

function todayYmd() {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

// The record date the page is showing, from the hidden DATE form field
// ("MMDDYYYY") that the date-card picker also rewrites. Falls back to today when
// absent or invalid.
function getPageDateYmd() {
    const dateField = document.querySelector('input[name="DATE"]');
    const raw = dateField ? dateField.value.trim() : '';
    const match = /^(\d{2})(\d{2})(\d{4})$/.exec(raw);
    if (match) {
        const month = parseInt(match[1], 10);
        const day = parseInt(match[2], 10);
        const year = parseInt(match[3], 10);
        const parsed = new Date(year, month - 1, day);
        if (parsed.getFullYear() === year && parsed.getMonth() === month - 1 && parsed.getDate() === day) {
            return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
        }
    }
    return todayYmd();
}

// Flag START_TIME / END_TIME in red whenever their date is not the page's record
// date (e.g. the load-time stamp still carrying today's date on another day's record).
function highlightOffPageDateTimes() {
    [FIELD_SELECTORS.START_TIME, FIELD_SELECTORS.END_TIME].forEach(selector => {
        const field = document.querySelector(selector);
        if (!field) return;

        function applyHighlight() {
            const parsed = parsePickerFieldDateTime(field.value);
            if (!parsed) {
                field.style.removeProperty('color');
                field.style.removeProperty('background-color');
                return;
            }

            if (parsed.date !== getPageDateYmd()) {
                field.style.setProperty('color', '#b33a3a', 'important');
                field.style.setProperty('background-color', '#fff0f0', 'important');
            } else {
                field.style.removeProperty('color');
                field.style.removeProperty('background-color');
            }
        }

        applyHighlight();
        field.addEventListener('change', applyHighlight);
        field.addEventListener('input', applyHighlight);

        const observer = new MutationObserver(() => applyHighlight());
        observer.observe(field, { attributes: true, attributeFilter: ['value'] });
    });

    _debugLog('[AzOTS Plus Debug] Off-page-date time field highlight initialized');
}

// The JSP locks the time fields through setReadOnly(), which runs from
// validateLoc() (LOC_ID 6 / OFC) and whenever the record's state changes. That
// only stops typing - the picker's JS writes still go through - so the fields
// look frozen. Clear it and keep it cleared; setReadOnly() assigns the .readOnly
// property, which reflects to the attribute, so an observer sees it.
function keepTimeFieldsEditable() {
    [FIELD_SELECTORS.START_TIME, FIELD_SELECTORS.END_TIME].forEach(selector => {
        const field = document.querySelector(selector);
        if (!field) return;

        const unlock = () => {
            if (!field.hasAttribute('readonly')) return;
            field.removeAttribute('readonly');
            _debugLog(`[AzOTS Plus Debug] Cleared readonly on ${field.name}`);
        };

        unlock();
        new MutationObserver(unlock).observe(field, { attributes: true, attributeFilter: ['readonly'] });
    });
}

// Before a session is open the page itself stamps START_TIME with the exact
// current time (setTimeIN() -> registerTime("1") reading LONGTIME). Snap that
// load-time stamp down onto the picker grid once, so the field and the picker
// agree from the first paint and the submitted start time is the floored slot.
// Only values matching the page's own stamp are touched, so manual edits are left
// alone. Returns true once there is nothing left to watch for.
function snapAutoStampedStartTime() {
    const state = document.querySelector('input[name="STATE"]');
    const longTime = document.querySelector('input[name="LONGTIME"]');
    const field = document.querySelector(FIELD_SELECTORS.START_TIME);
    if (!state || state.value !== '0' || !longTime || !field) return false;

    const stamp = parsePickerFieldDateTime(longTime.value);
    const current = parsePickerFieldDateTime(field.value);
    if (!stamp || !stamp.time || !current || !current.time) return false;
    if (stamp.date !== current.date || stamp.time !== current.time) return false;

    const hour = parseInt(stamp.time.slice(0, 2), 10);
    const minute = parseInt(stamp.time.slice(3), 10);
    const snapped = floorToPickerTime(new Date(2000, 0, 1, hour, minute));
    if (snapped === current.time) return true; // already on the grid

    const [year, month, day] = current.date.split('-');
    field.value = `${month}/${day}/${year} ${snapped}`;
    field.dispatchEvent(new Event('change', { bubbles: true }));
    _debugLog(`[AzOTS Plus Debug] Snapped auto-stamped START_TIME ${current.date} ${current.time} -> ${snapped}`);
    return true;
}

// Either script can initialise first, so re-check on the picker sync cadence for
// a short window instead of guessing at load order.
function watchAutoStampedStartTime() {
    if (snapAutoStampedStartTime()) return;
    const deadline = Date.now() + 15000;
    const timer = setInterval(() => {
        const state = document.querySelector('input[name="STATE"]');
        if ((state && state.value !== '0') || Date.now() > deadline || snapAutoStampedStartTime()) {
            clearInterval(timer);
        }
    }, PICKER_SYNC_INTERVAL_MS);
}

function initLogUserPage(config) {
    _debugLog('[AzOTS Plus Debug] Detected ots002_log_user.jsp, initializing UI');
    _debugLog('[AzOTS Plus Debug] Config.presets on initial load:', config.presets);

    // Apply the user's picker range/step before building the pickers
    applyPickerConfig(config);

    // Add integrated datetime pickers for START_TIME and END_TIME (keeps original visible, adds 📅 button)
    addIntegratedPicker(FIELD_SELECTORS.START_TIME, 'START_TIME');
    addIntegratedPicker(FIELD_SELECTORS.END_TIME, 'END_TIME');

    const container = createCustomContainer();
    container.id = 'preset-container';

    insertContainerBeforeFormTable(container);
    updatePresetButtons(config.presets || [], 'preset-container');

    // Set table width to 100% for better layout
    const formTable = document.querySelector('table[width="550"]');
    if (formTable) {
        formTable.setAttribute('width', '100%');
        formTable.style.width = '100%';
        _debugLog('[AzOTS Plus Debug] Set form table width to 100%');
    }

    // Let the time fields be typed into (the JSP marks them readonly) only when
    // the user opted in; by default the page's readonly behaviour is kept
    if (config.timeFieldsEditable === 'always') {
        keepTimeFieldsEditable();
    }

    // Replace the page's load-time current-time stamp with the floored slot
    // only when the user opted in
    if (config.snapAutoStartTime) {
        watchAutoStampedStartTime();
    }

    // Highlight START_TIME / END_TIME if their date is not the page's date
    highlightOffPageDateTimes();

    enableDisabledClaimControls();

    injectClaimNavButton(config.userId);

    _debugLog('[AzOTS Plus Debug] Log user page initialization complete');
}

// (injectLogUserStyles removed — styles now come from styles.css)

// Date Card Picker — native date picker button next to lblLongDate
function addDateCardPicker() {
    var lblLongDate = document.querySelector('td.lblLongDate');
    if (!lblLongDate) return;
    if (lblLongDate.querySelector('.azots-date-card-picker-btn')) return;

    var dateInput = document.createElement('input');
    dateInput.type = 'date';
    dateInput.className = 'azots-date-card-hidden-date';
    dateInput.value = getPageDateYmd();

    var btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'azots-date-card-picker-btn';
    btn.title = 'Pick a date';
    btn.innerHTML = '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M8 2v4"/><path d="M16 2v4"/><rect width="18" height="18" x="3" y="4" rx="2"/><path d="M3 10h18"/><path d="M8 14h.01"/><path d="M12 14h.01"/><path d="M16 14h.01"/><path d="M8 18h.01"/><path d="M12 18h.01"/><path d="M16 18h.01"/></svg>';

    var wrap = document.createElement('div');
    wrap.className = 'azots-date-card-picker-wrap';
    wrap.appendChild(btn);
    wrap.appendChild(dateInput);
    lblLongDate.appendChild(wrap);

    btn.addEventListener('click', function (e) {
        e.preventDefault();
        e.stopPropagation();
        dateInput.showPicker();
    });

    dateInput.addEventListener('change', function () {
        if (!dateInput.value) return;
        var parts = dateInput.value.split('-');
        var dateParam = parts[1] + parts[2] + parts[0]; // MMDDYYYY

        var path = window.location.pathname;
        if (path.includes(PAGE_PATHS.LOG_USER)) {
            var params = new URLSearchParams(window.location.search);
            params.set('DATE', dateParam);
            window.location.href = window.location.pathname + '?' + params.toString();
        } else if (path.includes(PAGE_PATHS.VIEW_USER)) {
            window.location.href = PAGE_PATHS.VIEW_USER + '?DATE=' + dateParam;
        }
    });

    _debugLog('[AzOTS Plus Debug] Date card picker button added to lblLongDate');
}

// Integrated Picker Functions (for START_TIME and END_TIME)

// Time grid shared by the dropdown, stored-value parsing and the "closest slot
// not later than now" default. Built from the user's range/step settings,
// starting from the 09:00-19:00 / 30-minute default until a page applies config.
const pickerGrid = {
    options: buildPickerTimeOptions(
        DEFAULT_SETTINGS.pickerRangeStart,
        DEFAULT_SETTINGS.pickerRangeEnd,
        DEFAULT_SETTINGS.pickerStepMinutes
    ),
    startMinutes: parseTimeToMinutes(DEFAULT_SETTINGS.pickerRangeStart),
    stepMinutes: DEFAULT_SETTINGS.pickerStepMinutes
};

function applyPickerConfig(config) {
    const picker = normalizePickerSettings(config);
    pickerGrid.options = buildPickerTimeOptions(picker.start, picker.end, picker.stepMinutes);
    pickerGrid.startMinutes = parseTimeToMinutes(picker.start);
    pickerGrid.stepMinutes = picker.stepMinutes;
    _debugLog(`[AzOTS Plus Debug] Picker grid ${picker.start}-${picker.end} every ${picker.stepMinutes} min (${pickerGrid.options.length} slots)`);
}
// How often the popup re-reads the field to catch programmatic writes that fire
// no event and touch no attribute (IS.BOI().setValue() on the HKOTS form).
const PICKER_SYNC_INTERVAL_MS = 500;

// Largest picker slot that is not after `date`, clamped to the picker grid.
// With 09:00-19:00 / 30 min: 10:47 -> 10:30, exactly 10:30 -> 10:30,
// 08:59 -> 09:00, 19:40 -> 19:00.
function floorToPickerTime(date) {
    const minutes = date.getHours() * 60 + date.getMinutes();
    const index = Math.floor((minutes - pickerGrid.startMinutes) / pickerGrid.stepMinutes);
    const clamped = Math.min(Math.max(index, 0), pickerGrid.options.length - 1);
    return pickerGrid.options[clamped];
}

// Parse "MM/DD/YYYY HH:mm" - or the page's hidden LONGTIME form
// "MM/dd/yyyy hh:mm AM" - into exact picker parts { date: 'YYYY-MM-DD',
// time: 'HH:mm' }. time is '' when absent or invalid; null when the date is unusable.
function parsePickerFieldDateTime(value) {
    const match = /^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s+(\d{1,2}):(\d{2})(?::\d{2})?(?:\s*([AaPp][Mm]))?)?/.exec((value || '').trim());
    if (!match) return null;

    const month = parseInt(match[1], 10);
    const day = parseInt(match[2], 10);
    const year = parseInt(match[3], 10);
    const parsed = new Date(year, month - 1, day);
    if (parsed.getFullYear() !== year || parsed.getMonth() !== month - 1 || parsed.getDate() !== day) {
        return null; // Reject impossible dates like 02/31/2026
    }

    const result = {
        date: `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`,
        time: ''
    };
    if (match[4] !== undefined) {
        let hour = parseInt(match[4], 10);
        const minute = parseInt(match[5], 10);
        const meridiem = match[6] ? match[6].toLowerCase() : null;
        if (meridiem) {
            if (hour < 1 || hour > 12) hour = -1;
            else if (meridiem === 'am') hour = hour === 12 ? 0 : hour;
            else hour = hour === 12 ? 12 : hour + 12;
        }
        if (hour >= 0 && hour <= 23 && minute >= 0 && minute <= 59) {
            result.time = `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
        }
    }
    return result;
}

// Same as parsePickerFieldDateTime, with the time snapped down onto the grid.
function parsePickerFieldValue(value) {
    const parsed = parsePickerFieldDateTime(value);
    if (!parsed || !parsed.time) return parsed;
    const hour = parseInt(parsed.time.slice(0, 2), 10);
    const minute = parseInt(parsed.time.slice(3), 10);
    return { date: parsed.date, time: floorToPickerTime(new Date(2000, 0, 1, hour, minute)) };
}

// True when the field still holds the JSP's load-time START_TIME stamp: the
// record has no open session (STATE=0) and the value matches the hidden
// LONGTIME stamp (or its floored picker slot). That stamp carries today's date
// even when the page is showing another day's record.
function isLoadTimeStartStamp(field) {
    if (!field || field.name !== 'START_TIME') return false;
    const state = document.querySelector('input[name="STATE"]');
    const longTime = document.querySelector('input[name="LONGTIME"]');
    if (!state || state.value !== '0' || !longTime) return false;

    const stamp = parsePickerFieldDateTime(longTime.value);
    const current = parsePickerFieldDateTime(field.value);
    if (!stamp || !stamp.time || !current || !current.time) return false;
    if (stamp.date !== current.date) return false;

    const hour = parseInt(stamp.time.slice(0, 2), 10);
    const minute = parseInt(stamp.time.slice(3), 10);
    const floored = floorToPickerTime(new Date(2000, 0, 1, hour, minute));
    return current.time === stamp.time || current.time === floored;
}

// Mirror the original field's value into the popup inputs. Off-grid times snap
// down to the previous slot; an empty or unparseable field falls back to the
// page's record date + the closest slot not later than now. The JSP's load-time
// stamp shows the page date in the picker too, leaving the field untouched until
// the user picks a date/time. The field itself is only ever written by the
// popup's own change handlers, never here.
function seedPickerFromField(dateInput, timeSelect, field, targetName) {
    const existing = parsePickerFieldValue(field ? field.value : '');
    if (existing) {
        let date = existing.date;
        if (isLoadTimeStartStamp(field)) {
            const pageDate = getPageDateYmd();
            if (pageDate !== date) date = pageDate;
        }
        if (dateInput.value !== date) dateInput.value = date;
        const time = existing.time || floorToPickerTime(new Date());
        if (timeSelect.value !== time) timeSelect.value = time;
        _debugLog(`[AzOTS Plus Debug] ${targetName} picker seeded from field '${field ? field.value : ''}' -> ${dateInput.value} ${timeSelect.value}`);
        return;
    }

    const pageDate = getPageDateYmd();
    const time = floorToPickerTime(new Date());
    if (dateInput.value !== pageDate) dateInput.value = pageDate;
    if (timeSelect.value !== time) timeSelect.value = time;
    _debugLog(`[AzOTS Plus Debug] ${targetName} picker defaulted to ${pageDate} ${time}`);
}

function addIntegratedPicker(selector, targetName) {
    _debugLog(`[AzOTS Plus Debug] Adding auto-sync integrated picker (static grey 📅) for ${targetName}`);
    const field = document.querySelector(selector);
    if (!field) {
        _debugWarn(`[AzOTS Plus Debug] ${targetName} input field not found`);
        return;
    }

    // Do not hide or replace original field - keep it visible for manual entry
    // Button is tiny and square via CSS - no dynamic sizing

    // Create container for button (insert after field for inline positioning)
    const container = document.createElement('div');
    container.className = 'azots-integrated-picker';

    // Main button with static SVG calendar icon (tiny square via CSS)
    const pickerButton = document.createElement('button');
    pickerButton.type = 'button';
    pickerButton.className = 'azots-picker-button';
    pickerButton.innerHTML = '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M8 2v4"/><path d="M16 2v4"/><rect width="18" height="18" x="3" y="4" rx="2"/><path d="M3 10h18"/><path d="M8 14h.01"/><path d="M12 14h.01"/><path d="M16 14h.01"/><path d="M8 18h.01"/><path d="M12 18h.01"/><path d="M16 18h.01"/></svg>';
    pickerButton.title = 'Click to open date and time picker';
    container.appendChild(pickerButton);

    // Popup overlay
    const popup = document.createElement('div');
    popup.className = 'azots-picker-popup';

    // Date and time row
    const pickerRow = document.createElement('div');
    pickerRow.className = 'azots-picker-row';

    // Date input
    const dateInput = document.createElement('input');
    dateInput.type = 'date';
    dateInput.className = 'azots-date-part';
    dateInput.title = 'Select date (YYYY-MM-DD)';
    pickerRow.appendChild(dateInput);

    // Time dropdown
    const timeSelect = document.createElement('select');
    timeSelect.className = 'azots-time-part';
    timeSelect.title = `Select time (${pickerGrid.options[0]} to ${pickerGrid.options[pickerGrid.options.length - 1]}, ${pickerGrid.stepMinutes}-min steps)`;

    // Default option
    const defaultOption = document.createElement('option');
    defaultOption.value = '';
    defaultOption.text = 'Select Time';
    defaultOption.disabled = true;
    defaultOption.selected = true;
    timeSelect.appendChild(defaultOption);

    // Time options from the configured range and step
    pickerGrid.options.forEach(time => {
        const option = document.createElement('option');
        option.value = time;
        option.text = time;
        timeSelect.appendChild(option);
    });
    pickerRow.appendChild(timeSelect);

    popup.appendChild(pickerRow);
    container.appendChild(popup);

    // Insert container after original field
    field.parentNode.insertBefore(container, field.nextSibling);

    // Event listeners for toggle
    pickerButton.addEventListener('click', (e) => {
        e.stopPropagation();
        togglePopup(popup, field, targetName);
    });

    // Auto-sync on change (updates original field)
    const autoSync = () => {
        syncToOriginal(dateInput, timeSelect, field, targetName);
    };
    dateInput.addEventListener('change', autoSync);
    timeSelect.addEventListener('change', autoSync);

    // Close on outside click
    document.addEventListener('click', (e) => {
        if (!container.contains(e.target)) {
            popup.classList.remove('show');
        }
    });

    // Seed the popup from the field, then keep the two in step afterwards.
    seedPickerFromField(dateInput, timeSelect, field, targetName);

    // The page writes START_TIME/END_TIME through IS.BOI().setValue(), which sets
    // the .value property only - no input/change event, no attribute change - so
    // poll for it. Never re-seed while the popup is open: the user may have
    // picked a date but not a time yet, and syncing would discard that choice.
    let lastSeenValue = field.value;
    const syncFromField = () => {
        if (popup.classList.contains('show')) return;
        if (field.value === lastSeenValue) return;
        lastSeenValue = field.value;
        seedPickerFromField(dateInput, timeSelect, field, targetName);
    };
    field.addEventListener('input', syncFromField);
    field.addEventListener('change', syncFromField);
    setInterval(syncFromField, PICKER_SYNC_INTERVAL_MS);

    _debugLog(`[AzOTS Plus Debug] Static grey 📅 integrated picker added for ${targetName} (original field preserved)`);
}

function togglePopup(popup, field, targetName) {
    const isVisible = popup.classList.contains('show');
    popup.classList.toggle('show', !isVisible);
    if (!isVisible) {
        const dateInput = popup.querySelector('input[type="date"]');
        const timeSelect = popup.querySelector('select.azots-time-part');
        dateInput.focus(); // Accessibility: Focus on date input when opening

        // Seed from the field's current value so opening the picker never
        // rewrites an existing date/time the user has not touched.
        seedPickerFromField(dateInput, timeSelect, field, targetName);
    }
    _debugLog(`[AzOTS Plus Debug] Popup toggled: ${!isVisible ? 'opened' : 'closed'}`);
}

function syncToOriginal(dateInput, timeSelect, originalField, targetName) {
    const dateVal = dateInput.value;
    const timeVal = timeSelect.value;
    _debugLog(`[AzOTS Plus Debug] Auto-sync attempt for ${targetName} - Date: ${dateVal}, Time: ${timeVal}`);

    if (dateVal && timeVal) {
        const dateObj = new Date(dateVal);
        if (isNaN(dateObj.getTime())) {
            _debugWarn(`[AzOTS Plus Debug] Invalid date object from input for ${targetName}`);
            return;
        }
        const month = String(dateObj.getMonth() + 1).padStart(2, '0');
        const day = String(dateObj.getDate()).padStart(2, '0');
        const year = dateObj.getFullYear();
        const formatted = `${month}/${day}/${year} ${timeVal}`;
        
        originalField.value = formatted;
        originalField.dispatchEvent(new Event('change', { bubbles: true }));
        _debugLog(`[AzOTS Plus Debug] Auto-synced to ${targetName}: ${formatted}`);
    } else {
        originalField.value = '';
        originalField.dispatchEvent(new Event('change', { bubbles: true }));
        _debugLog(`[AzOTS Plus Debug] Auto-cleared ${targetName} (partial selection)`);
    }
}

function initPrintClaimPage() {
    _debugLog('[AzOTS Plus Debug] Detected print_claim_record.jsp, initializing date fields');
    addDatePicker(FIELD_SELECTORS.DATE_FROM, 'DATE_FROM');
    addDatePicker(FIELD_SELECTORS.DATE_TO, 'DATE_TO');

    // Attach listeners
    attachPickerListeners('newDateField', formatDate);
}

function initViewUserPage() {
    _debugLog('[AzOTS Plus Debug] Detected ots002b_view_user.jsp');
}

function addDatePicker(selector, targetName) {
    _debugLog(`[AzOTS Plus Debug] Adding date picker for ${targetName}`);
    const field = document.querySelector(selector);
    if (field) {
        // Hide original
        field.style.display = 'none';

        const dateInput = document.createElement('input');
        dateInput.type = 'date';
        dateInput.className = 'newDateField';
        dateInput.dataset.target = targetName;
        if (field.value) {
            // Convert MM/DD/YYYY to YYYY-MM-DD
            const parts = field.value.split('/');
            if (parts.length === 3) {
                dateInput.value = `${parts[2]}-${parts[0].padStart(2, '0')}-${parts[1].padStart(2, '0')}`;
            }
        }
        field.parentNode.insertBefore(dateInput, field.nextSibling);

        // Initial sync
        dateInput.addEventListener('change', () => {
            if (dateInput.value) {
                const dateObj = new Date(dateInput.value);
                field.value = formatDate(dateObj);
                field.dispatchEvent(new Event('change', { bubbles: true }));
                _debugLog(`[AzOTS Plus Debug] Updated ${targetName} to: ${field.value}`);
            }
        });
        _debugLog(`[AzOTS Plus Debug] Date picker added for ${targetName}`);
    } else {
        _debugWarn(`[AzOTS Plus Debug] ${targetName} input field not found`);
    }
}

function insertContainerBeforeFormTable(container) {
    const formTable = document.querySelector('table[width="550"]');
    if (formTable) {
        formTable.parentElement.insertBefore(container, formTable);
        _debugLog('[AzOTS Plus Debug] Container inserted before form table');
    } else {
        document.body.insertBefore(container, document.body.firstChild);
        _debugLog('[AzOTS Plus Debug] Container appended to body top');
        // Retry after delay for dynamic content
        setTimeout(() => {
            const retryTable = document.querySelector('table[width="550"]');
            if (retryTable && container.parentElement === document.body) {
                container.remove();
                retryTable.parentElement.insertBefore(container, retryTable);
                _debugLog('[AzOTS Plus Debug] Container moved before form table after retry');
            }
        }, 1000);
    }
}

// Event Listeners for Pickers (updated for split in log user)
function attachPickerListeners(className, formatFn) {
    _debugLog(`[AzOTS Plus Debug] Attaching listeners for class: ${className}`);
    document.querySelectorAll(`.${className}`).forEach((picker, index) => {
        if (picker.classList.contains('azots-date-part') || picker.classList.contains('azots-time-part')) {
            // Handled in addSplitDateTimePicker
            return;
        }
        picker.addEventListener('change', (e) => {
            let value = e.target.value;
            _debugLog(`[AzOTS Plus Debug] Picker change for ${className} #${index + 1}: ${value}`);
            if (value) {
                let date = new Date(value);
                if (isNaN(date.getTime())) {
                    _debugWarn('[AzOTS Plus Debug] Invalid date from picker');
                    return;
                }
                
                const targetFieldName = e.target.dataset.target;
                const targetField = document.querySelector(`input[name="${targetFieldName}"]`);
                if (targetField) {
                    targetField.value = formatFn(date);
                    targetField.dispatchEvent(new Event('change', { bubbles: true }));
                    _debugLog(`[AzOTS Plus Debug] Updated ${targetFieldName} to: ${targetField.value}`);
                } else {
                    _debugError(`[AzOTS Plus Debug] Target field ${targetFieldName} not found`);
                }
            } else {
                const targetFieldName = e.target.dataset.target;
                const targetField = document.querySelector(`input[name="${targetFieldName}"]`);
                if (targetField) {
                    targetField.value = '';
                    targetField.dispatchEvent(new Event('change', { bubbles: true }));
                    _debugLog(`[AzOTS Plus Debug] Cleared ${targetFieldName}`);
                }
            }
        });
    });
    _debugLog(`[AzOTS Plus Debug] Listeners attached for ${document.querySelectorAll(`.${className}`).length} pickers`);
}

// Updated snap function for compatibility (not used directly now with split)
function snapAndUpdateDateTime(date) {
    const stepMinutes = 30; // Or 5 for finer
    let minutes = date.getMinutes();
    minutes = Math.round(minutes / (stepMinutes * 60)) * (stepMinutes * 60) / 60; // Snap minutes
    date.setMinutes(minutes);
    return formatDateTime(date);
}

// Utility Functions for DOM Creation
function createCustomContainer() {
    const container = document.createElement('div');
    container.id = 'azots-plus-container';
    container.className = 'azots-plus-container';
    return container;
}

function createLabeledInput(type, id, labelText, attrs = {}) {
    const label = document.createElement('label');
    label.innerText = labelText;
    label.htmlFor = id;
    label.className = 'azots-plus-label';

    const input = document.createElement('input');
    input.type = type;
    input.id = id;
    if (attrs.style) {
        Object.assign(input.style, attrs.style);
        delete attrs.style;
    }
    Object.assign(input, attrs);

    return { label, input };
}

// Formatting Functions
function formatDateTime(date) {
    return `${(date.getMonth() + 1).toString().padStart(2, '0')}/` +
           `${date.getDate().toString().padStart(2, '0')}/` +
           `${date.getFullYear()} ` +
           `${date.getHours().toString().padStart(2, '0')}:` +
           `${date.getMinutes().toString().padStart(2, '0')}`;
}

function formatDate(date) {
    return `${(date.getMonth() + 1).toString().padStart(2, '0')}/` +
           `${date.getDate().toString().padStart(2, '0')}/` +
           `${date.getFullYear()}`;
}

function injectLogUserNavButton(userId) {
    if (!userId) return;
    if (window.location.pathname.includes(PAGE_PATHS.LOG_USER)) return;

    var menuLink = document.querySelector('a[href*="index.jsp"]');
    var navTable = closestTable(menuLink);
    if (!navTable) return;
    if (navTable.querySelector('a[href*="ots002_log_user.jsp"]')) return;

    var row = navTable.querySelector('tr');
    if (!row) return;

    var logoutLink = row.querySelector('a[href*="doLogout"]');
    var refTd = logoutLink ? logoutLink.parentNode : null;

    var now = new Date();
    var mm = String(now.getMonth() + 1).padStart(2, '0');
    var dd = String(now.getDate()).padStart(2, '0');
    var yyyy = now.getFullYear();

    var newTd = document.createElement('td');
    newTd.className = 'lblNotSelected';
    var newLink = document.createElement('a');
    newLink.href = 'ots002_log_user.jsp?USER_ID=' + userId + '&DATE=' + mm + dd + yyyy;
    newLink.className = 'lblLink';
    newLink.textContent = 'Log User';
    newTd.appendChild(newLink);

    if (refTd) {
        row.insertBefore(newTd, refTd);
    } else {
        row.appendChild(newTd);
    }
    _debugLog('[AzOTS Plus Debug] Log User nav button injected with userId:', userId);
}

function injectClaimNavButton(userId) {
    if (!userId) return;
    var menuLink = document.querySelector('a[href*="index.jsp"]');
    var navTable = closestTable(menuLink);
    if (!navTable) return;
    if (navTable.querySelector('a[href*="create_claim_record.jsp"]')) return;

    var row = navTable.querySelector('tr');
    if (!row) return;

    var logoutLink = row.querySelector('a[href*="doLogout"]');
    var refTd = logoutLink ? logoutLink.parentNode : null;

    var newTd = document.createElement('td');
    newTd.className = 'lblNotSelected';
    var newLink = document.createElement('a');
    newLink.href = 'create_claim_record.jsp?USER_ID=' + userId;
    newLink.className = 'lblLink';
    newLink.textContent = 'Claim Record';
    newTd.appendChild(newLink);

    if (refTd) {
        row.insertBefore(newTd, refTd);
    } else {
        row.appendChild(newTd);
    }
    _debugLog('[AzOTS Plus Debug] Claim Record nav button injected with userId:', userId);
}

function injectIndexPageLogUserButton(userId) {
    if (!userId) return;
    var claimLink = document.querySelector('p.lblLinkMenu a[href*="openClaimForm"]');
    if (!claimLink) return;
    var claimP = claimLink.parentNode;
    if (claimP.parentNode.querySelector('a[href*="ots002_log_user.jsp"]')) return;

    var now = new Date();
    var mm = String(now.getMonth() + 1).padStart(2, '0');
    var dd = String(now.getDate()).padStart(2, '0');
    var yyyy = now.getFullYear();

    var newP = document.createElement('p');
    newP.align = 'center';
    newP.className = 'lblLinkMenu';
    var newLink = document.createElement('a');
    newLink.href = 'ots002_log_user.jsp?USER_ID=' + userId + '&DATE=' + mm + dd + yyyy;
    newLink.className = 'lblLink';
    newLink.textContent = 'Log User';
    newP.appendChild(newLink);

    claimP.parentNode.insertBefore(newP, claimP.nextSibling);
    _debugLog('[AzOTS Plus Debug] Log User index button injected with userId:', userId);
}

// Main Initialization
_debugLog('[AzOTS Plus Debug] Content script loaded on HKOTS page:', window.location.href);

(async function() {
    // Inject favicon on every page (site has none)
    injectFavicon();

    // Apply base styling immediately
    preparePage();

    let config = { ...DEFAULT_SETTINGS };

    try {
        config = await retrieveSettingsFromChromeStorage();
        _debugLog('[AzOTS Plus Debug] Settings loaded successfully:', config);
    } catch (error) {
        _debugError('[AzOTS Plus Debug] Failed to load settings:', error);
    }

    const path = window.location.pathname;
    _debugLog(`[AzOTS Plus Debug] Current path: ${path}`);

    if (path.includes(PAGE_PATHS.CREATE_CLAIM)) {
        await initCreateClaimPage(config);
    } else if (path.includes(PAGE_PATHS.LOG_USER)) {
        initLogUserPage(config);
    } else if (path.includes(PAGE_PATHS.VIEW_USER)) {
        initViewUserPage();
    } else if (path.includes(PAGE_PATHS.PRINT_CLAIM)) {
        initPrintClaimPage();
    } else {
        _debugLog('[AzOTS Plus Debug] No matching page for enhancements');
        injectIndexPageLogUserButton(config.userId);
    }

    // Inject Log User nav button (if userId is configured)
    injectLogUserNavButton(config.userId);

    // Re-apply on events for dynamically rendered content
    if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", preparePage);
    }
    window.addEventListener("load", preparePage);
    setTimeout(preparePage, 100);
    setTimeout(preparePage, 500);
    setTimeout(preparePage, 1500);

    // MutationObserver for dynamic DOM changes
    if (window.MutationObserver) {
        var observer = new MutationObserver(function (mutations) {
            for (var i = 0; i < mutations.length; i++) {
                if (mutations[i].addedNodes && mutations[i].addedNodes.length) {
                    schedulePrepare();
                    break;
                }
            }
        });
        observer.observe(document.body, {
            childList: true,
            subtree: true
        });
    }
})();