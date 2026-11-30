(() => {
  "use strict";

  const missing = "__unknown__";
  const total = "__total__";
  const pageSize = 25;
  const columnPageSize = 12;
  const count = new Intl.NumberFormat("en-US");
  const nameOrder = new Intl.Collator("en-US", { numeric: true, sensitivity: "base" });
  const types = { health: "Health", fire_safety: "Fire safety" };
  const triggers = {
    complaint: "Complaint survey",
    standard: "Standard survey",
    neither: "Neither indicator",
    unknown: "Unknown"
  };
  const severity = {
    A: "Minimal potential harm · isolated",
    B: "Minimal potential harm · pattern",
    C: "Minimal potential harm · widespread",
    D: "More than minimal potential harm · isolated",
    E: "More than minimal potential harm · pattern",
    F: "More than minimal potential harm · widespread",
    G: "Actual harm · isolated",
    H: "Actual harm · pattern",
    I: "Actual harm · widespread",
    J: "Immediate jeopardy · isolated",
    K: "Immediate jeopardy · pattern",
    L: "Immediate jeopardy · widespread"
  };
  const sourceNames = {
    health: "CMS health deficiency citations",
    fire_safety: "CMS fire safety citations",
    staffing: "CMS payroll-based staffing",
    financials: "Connecticut nursing home cost reports",
    ownership: "CMS ownership and affiliations",
    management: "Connecticut management companies",
    roster: "Connecticut facility roster",
    ownership_changes: "CMS skilled nursing facility ownership changes",
    case_mix: "CMS expected staffing",
    cmi: "Connecticut DSS facility case-mix index, 2025 Q1"
  };
  const dimensions = {
    tag: { name: "Deficiency tag", get: citation => citation.tag },
    year: { name: "Survey year", get: citation => citation.date?.slice(0, 4) },
    severity: { name: "Scope and severity", get: citation => citation.severity },
    type: { name: "Inspection type", get: citation => citation.type },
    municipality: { name: "Mapped municipality", get: citation => locations[citation.ccn]?.municipality },
    town: { name: "Postal town", get: citation => facility(citation).city },
    owner: { name: "Direct owner", get: citation => citation.owners || citation.owner },
    manager: { name: "Management company", get: citation => citation.manager },
    spending: { name: "Spending (expenses per resident day)", get: citation => citation.spending_band },
    margin: { name: "Cost report operating margin", get: citation => citation.financial_band },
    staffing: { name: "Staffing (total nurse hours vs. statewide median)", get: citation => citation.staffing_band },
    cmi: { name: "Case-mix index (CT DSS, 2025 Q1)", get: citation => citation.cmi_band },
    case_mix: { name: "CMS expected staffing", get: citation => citation.case_mix_band },
    none: { name: "No breakdown", get: () => total }
  };
  const filterKeys = ["tag", "year", "severity", "type", "trigger"];
  const axes = ["rows", "columns"];
  const defaults = { rows: "tag", columns: "year", metric: "citations" };
  const byId = name => document.getElementById("pivot-" + name);
  const filterValues = new Map();
  const availableKeys = new Map();
  let data;
  let state;
  let model;
  let detailRecords = [];
  let rowPage = 0;
  let columnPage = 0;
  let recordPage = 0;

  let locations = {};
  const townPaths = new Map();
  function openMunicipality(town) {
    if (!town) return;
    state.rows = "municipality";
    state.columns = "none";
    clearSelection();
    state.selection = {row: town, column: total};
    render();
    byId("details-title").focus();
  }
  async function loadMap() {
    const urls = ["/data/ct_municipalities_169.geojson", "/data/nursing_home_deficiency_map_ct.json"];
    const [boundaries, lookup] = await Promise.all(urls.map(async url => {
      const response = await fetch(url);
      if (!response.ok) throw new Error("Map source unavailable");
      return response.json();
    }));
    locations = lookup.facilities;
    const points = boundaries.features.flatMap(feature => feature.geometry.coordinates.flat());
    const west = Math.min(...points.map(point => point[0]));
    const north = Math.max(...points.map(point => point[1]));
    const east = Math.max(...points.map(point => point[0]));
    const south = Math.min(...points.map(point => point[1]));
    const aspect = Math.cos((north + south) * Math.PI / 360);
    const scale = Math.min(748 / ((east - west) * aspect), 388 / (north - south));
    const x = lon => (6 + (lon - west) * aspect * scale).toFixed(2);
    const y = lat => (6 + (north - lat) * scale).toFixed(2);
    for (const feature of boundaries.features) {
      const town = feature.properties.name;
      const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
      path.setAttribute("d", feature.geometry.coordinates.map(ring =>
        ring.map(([lon, lat], index) => (index ? "L" : "M") + x(lon) + "," + y(lat)).join("") + "Z").join(""));
      const title = document.createElementNS(path.namespaceURI, "title");
      path.append(title);
      path.addEventListener("pointerenter", () => { byId("map-readout").textContent = title.textContent; });
      path.addEventListener("click", () => { if (path.dataset.count !== "0") openMunicipality(town); });
      townPaths.set(town, path);
      byId("map").append(path);
    }
    byId("map-town").addEventListener("change", event => openMunicipality(event.target.value));
  }
  function renderMap() {
    const grouped = new Map();
    let unmapped = 0;
    for (const citation of model.records) {
      const town = locations[citation.ccn]?.municipality;
      if (townPaths.has(town)) addRecord(grouped, town, citation);
      else unmapped++;
    }
    const metric = state.metric === "facilities" ? "distinct cited facilities" : "citations";
    byId("map-legend").textContent = "Count of " + metric + " in the current view. Darker green indicates a higher count.";
    const colors = ["#eff2ee", "#c3ddd1", "#8dc2ad", "#549d84", "#216b58", "#104938"];
    for (const [town, path] of townPaths) {
      const amount = measurement(grouped.get(town) || []);
      path.dataset.count = String(amount);
      path.style.fill = colors[amount === 0 ? 0 : amount === 1 ? 1 : amount < 6 ? 2 : amount < 16 ? 3 : amount < 51 ? 4 : 5];
      path.firstChild.textContent = town + " · " + amount + " " + metric;
    }
    const names = [...grouped.keys()].sort(nameOrder.compare);
    populateSelect(byId("map-town"), [["", "Choose a municipality"], ...names.map(name => [name, name + " (" + measurement(grouped.get(name)) + ")"])]);
    if (state.rows === "municipality" && grouped.has(state.selection?.row)) byId("map-town").value = state.selection.row;
    byId("map-readout").textContent = "Map scale: 0 · 1 · 2–5 · 6–15 · 16–50 · 51+. Select a shaded town to open its records.";
    byId("map-coverage").textContent = (model.records.length - unmapped).toLocaleString() + " of " + model.records.length.toLocaleString() +
      " matching citation records have a mapped municipality. Unmapped records remain in the pivot.";
  }

  function facility(citation) {
    return data.facilities[citation.ccn] || {};
  }

  function groups(key, citation) {
    const value = dimensions[key].get(citation);
    if (Array.isArray(value) && value.length) return value;
    return [String(value || missing)];
  }

  function inGroup(key, value, citation) {
    return groups(key, citation).includes(value);
  }

  function label(key, value, description = false) {
    if (value === total) return "Total";
    if (value === missing) return "Unknown";
    if (key === "type") return types[value] || value;
    if (key === "trigger") return triggers[value] || value;
    if (description && key === "severity" && severity[value]) return value + " · " + severity[value];
    if (description && key === "tag" && data.tags[value]) return value + " · " + data.tags[value];
    return value;
  }

  function make(tag, content, className) {
    const element = document.createElement(tag);
    if (content !== undefined) element.textContent = content;
    if (className) element.className = className;
    return element;
  }

  function sortGroups(key, values) {
    return [...values].sort((first, second) => {
      if (first === missing || second === missing) return Number(first === missing) - Number(second === missing);
      return key === "year" ? nameOrder.compare(second, first) : nameOrder.compare(label(key, first), label(key, second));
    });
  }

  function populateSelect(select, choices) {
    select.replaceChildren(...choices.map(([value, text]) => {
      const node = make("option", text);
      node.value = value;
      return node;
    }));
  }

  function prepareControls() {
    const choices = Object.entries(dimensions).map(([key, dimension]) => [key, dimension.name]);
    for (const [key] of choices) {
      availableKeys.set(key, new Set(data.citations.flatMap(citation => groups(key, citation))));
    }
    for (const axis of axes) populateSelect(byId(axis), choices);
    for (const key of filterKeys) {
      const values = key === "trigger" ? Object.keys(triggers) : sortGroups(key, availableKeys.get(key));
      filterValues.set(key, new Set(values));
      populateSelect(byId(key), [["", "All"], ...values.map(value => [value, label(key, value, true)])]);
    }
  }

  function readLocation() {
    const params = new URLSearchParams(location.search);
    const snapshot = { ...defaults, slices: new Map(), selection: null };
    for (const axis of axes) {
      const choice = params.get(axis);
      if (Object.hasOwn(dimensions, choice)) snapshot[axis] = choice;
    }
    if (params.get("metric") === "facilities") snapshot.metric = "facilities";
    for (const key of filterKeys) {
      const value = params.get(key);
      snapshot[key] = filterValues.get(key).has(value) ? value : "";
    }
    for (const slice of params.getAll("group")) {
      const separator = slice.indexOf(":");
      const key = slice.slice(0, separator);
      if (separator < 0) continue;
      const value = slice.slice(separator + 1);
      if (key !== "none" && availableKeys.get(key)?.has(value)) snapshot.slices.set(key, value);
    }
    const row = params.get("selectedRow");
    const column = params.get("selectedColumn");
    if (row && column) snapshot.selection = { row, column };
    return snapshot;
  }

  function viewUrl() {
    const url = new URL(location.href);
    const params = new URLSearchParams();
    for (const key of [...filterKeys, ...axes, "metric"]) {
      if (state[key] && state[key] !== defaults[key]) params.set(key, state[key]);
    }
    for (const [key, value] of state.slices) params.append("group", key + ":" + value);
    if (state.selection) {
      params.set("selectedRow", state.selection.row);
      params.set("selectedColumn", state.selection.column);
    }
    url.search = params;
    url.hash = "";
    return url;
  }

  function fromTrigger(citation, trigger) {
    switch (trigger) {
      case "complaint": return citation.complaint === true;
      case "standard": return citation.standard === true;
      case "neither": return citation.complaint === false && citation.standard === false;
      case "unknown":
        return citation.complaint !== true && citation.standard !== true
          && (citation.complaint == null || citation.standard == null);
      default: return true;
    }
  }

  function matching(citation) {
    for (const key of filterKeys) {
      const value = state[key];
      if (!value) continue;
      if (key === "trigger" ? !fromTrigger(citation, value) : !inGroup(key, value, citation)) return false;
    }
    return [...state.slices].every(([key, value]) => inGroup(key, value, citation));
  }

  function addRecord(table, key, citation) {
    if (!table.has(key)) table.set(key, []);
    table.get(key).push(citation);
  }

  function buildModel() {
    const records = data.citations.filter(matching);
    const rows = new Map();
    const columns = new Map();
    const cells = new Map();
    for (const citation of records) {
      const rowGroups = groups(state.rows, citation);
      const columnGroups = groups(state.columns, citation);
      for (const column of columnGroups) addRecord(columns, column, citation);
      for (const row of rowGroups) {
        addRecord(rows, row, citation);
        if (!cells.has(row)) cells.set(row, new Map());
        for (const column of columnGroups) {
          if (state.rows === state.columns && row !== column) continue;
          addRecord(cells.get(row), column, citation);
        }
      }
    }
    return {
      records, rows, columns, cells,
      rowKeys: sortGroups(state.rows, rows.keys()),
      columnKeys: sortGroups(state.columns, columns.keys())
    };
  }

  function getRecords(row, column) {
    if (row === total && column === total) return model.records;
    if (row === total) return model.columns.get(column) || [];
    if (column === total) return model.rows.get(row) || [];
    return model.cells.get(row)?.get(column) || [];
  }

  function distinct(records) {
    return new Set(records.map(citation => citation.ccn)).size;
  }

  function measurement(records) {
    return state.metric === "facilities" ? distinct(records) : records.length;
  }

  function axisTitle(axis) {
    return state[axis] === "none" ? "All citations" : dimensions[state[axis]].name;
  }

  function describeSelection(row, column) {
    const groups = [];
    if (row !== total) groups.push(axisTitle("rows") + ": " + label(state.rows, row));
    if (column !== total) groups.push(axisTitle("columns") + ": " + label(state.columns, column));
    return groups.join(" · ") || "All matching citations";
  }

  function heading(text, scope) {
    const cell = make("th", text);
    cell.scope = scope;
    return cell;
  }

  function tableBody(table, labels) {
    table.replaceChildren();
    const header = table.createTHead().insertRow();
    header.append(...labels.map(text => heading(text, "col")));
    return table.createTBody();
  }

  function totalsAxis(keys) {
    return keys.includes(total) ? keys : [...keys, total];
  }

  function dataCell(row, column) {
    const td = make("td");
    const records = getRecords(row, column);
    const value = count.format(measurement(records));
    if (!records.length) {
      td.append(make("span", value, "deficiency-blank"));
      return td;
    }
    const button = make("button", value, "deficiency-button");
    const metric = state.metric === "facilities" ? "distinct cited facilities" : "citations";
    button.type = "button";
    button.dataset.row = row;
    button.dataset.column = column;
    button.setAttribute("aria-label", value + " " + metric + ", " + describeSelection(row, column));
    button.setAttribute("aria-pressed", String(state.selection?.row === row && state.selection?.column === column));
    td.append(button);
    return td;
  }

  function renderPivot() {
    const empty = model.records.length === 0;
    byId("table-wrap").hidden = empty;
    byId("export").disabled = empty;
    const citationCount = count.format(model.records.length);
    const facilityCount = count.format(distinct(model.records));
    byId("summary").textContent = empty
      ? "No citations match these filters."
      : citationCount + " " + (model.records.length === 1 ? "citation" : "citations") + " across "
        + facilityCount + " " + (facilityCount === "1" ? "facility" : "facilities") + ".";
    const rows = model.rowKeys.slice(rowPage * pageSize, (rowPage + 1) * pageSize);
    const columns = model.columnKeys.slice(columnPage * columnPageSize, (columnPage + 1) * columnPageSize);
    if (!empty) {
      const table = byId("table");
      const displayColumns = totalsAxis(columns);
      const labels = displayColumns.map(value => label(state.columns, value));
      const body = tableBody(table, [axisTitle("rows") + " / " + axisTitle("columns"), ...labels]);
      displayColumns.forEach((value, index) => {
        table.tHead.rows[0].cells[index + 1].title = label(state.columns, value, true);
      });
      for (const row of totalsAxis(rows)) {
        const line = body.insertRow();
        const title = heading(label(state.rows, row), "row");
        title.title = label(state.rows, row, true);
        line.append(title, ...displayColumns.map(column => dataCell(row, column)));
      }
    }
    updatePagination("", rowPage, model.rowKeys.length, pageSize, "rows");
    updatePagination("column-", columnPage, model.columnKeys.length, columnPageSize, "columns");
  }

  function updatePagination(prefix, page, length, size, unit) {
    const start = page * size;
    const end = Math.min(start + size, length);
    byId(prefix + "pages").hidden = length <= size;
    byId(prefix + "back").disabled = page === 0;
    byId(prefix + "next").disabled = end >= length;
    byId(prefix + "page-label").textContent = (start + 1) + "–" + end + " of " + length + " " + unit;
  }

  function link(url, text) {
    const anchor = make("a", text);
    anchor.href = url;
    return anchor;
  }

  function recordFields(citation) {
    const home = facility(citation);
    const surveyBasis = [
      citation.complaint === true ? "Complaint" : "",
      citation.standard === true ? "Standard" : ""
    ].filter(Boolean).join(" and ") || (fromTrigger(citation, "neither") ? "Neither indicator" : "Unknown");
    return [
      home.name || citation.ccn, citation.ccn, home.city, citation.date, citation.tag, data.tags[citation.tag],
      citation.category, citation.severity, label("type", citation.type), surveyBasis, citation.correction_date,
      citation.owners?.join("; ") || citation.owner, citation.manager, citation.staffing_band, citation.staffing_period,
      citation.financial_band, citation.financial_period, citation.case_mix_band, citation.case_mix_period,
      citation.cmi_band, citation.cmi_period, citation.total_cmi,
      citation.spending_band, citation.spending_period, citation.expenses_per_resident_day, citation.record_id
    ];
  }

  function renderDetails() {
    const selection = state.selection;
    byId("details").hidden = !selection;
    detailRecords = selection ? getRecords(selection.row, selection.column).slice().sort((first, second) =>
      String(second.date).localeCompare(String(first.date)) || nameOrder.compare(first.ccn, second.ccn)
    ) : [];
    if (!selection) return;
    byId("details-title").textContent = describeSelection(selection.row, selection.column);
    byId("detail-summary").textContent = count.format(detailRecords.length) + " citation records across "
      + count.format(distinct(detailRecords)) + " facilities. The list is ordered by survey date, most recent first.";
    const scoped = (selection.row !== total && state.slices.get(state.rows) !== selection.row)
      || (selection.column !== total && state.slices.get(state.columns) !== selection.column);
    byId("apply-cell").disabled = !scoped;
    const body = tableBody(byId("records"), ["Facility", "Survey date", "Tag and deficiency", "Scope and severity",
      "Inspection type", "Survey basis", "Evidence and context"]);
    const records = detailRecords.slice(recordPage * pageSize, (recordPage + 1) * pageSize);
    for (const citation of records) {
      const line = body.insertRow();
      const [name, ccn, town, date, tag, description, category, level, type, basis,
        correction, owner, manager, staffing, staffingPeriod, finance, financePeriod,
        caseMix, caseMixPeriod, cmi, cmiPeriod, cmiValue, spending, spendingPeriod, spendingValue, recordId] = recordFields(citation);
      const homeLink = link("/staffing/tools/nursing-home-inspections.html?ccn=" + encodeURIComponent(ccn), name);
      const homeCell = line.insertCell();
      homeCell.append(homeLink, make("small", [ccn, town].filter(Boolean).join(" · ")));
      line.insertCell().textContent = date || "Unknown";
      const tagCell = line.insertCell();
      tagCell.append(make("strong", tag || "Unknown"));
      if (description) tagCell.append(make("small", description));
      line.insertCell().textContent = label("severity", level || missing);
      line.insertCell().textContent = type;
      line.insertCell().textContent = basis;
      const context = make("details");
      const details = [
        ["Category", category], ["Correction date", correction], ["Direct owners", owner],
        ["Management company", manager], ["Staffing", [staffing, staffingPeriod].filter(Boolean).join(" · ")],
        ["Cost report margin", [finance, financePeriod].filter(Boolean).join(" · ")],
        ["CMS expected staffing", [caseMix, caseMixPeriod].filter(Boolean).join(" · ")],
        ["Case-mix index", [cmiValue, cmi, cmiPeriod].filter(Boolean).join(" · ")],
        ["Expenses per resident day", [spendingValue == null ? "" : new Intl.NumberFormat("en-US", {
          style: "currency", currency: "USD"
        }).format(spendingValue), spending, spendingPeriod].filter(Boolean).join(" · ")],
        ["Record ID", recordId]
      ];
      context.append(make("summary", "Record context"));
      const list = make("dl");
      for (const [key, value] of details) {
        list.append(make("dt", key), make("dd", value || "Unknown"));
      }
      context.append(list, link("/api/v1/facilities/" + encodeURIComponent(ccn) + "/inspections.json", "Facility citation data"));
      line.insertCell().append(context);
    }
    updatePagination("record-", recordPage, detailRecords.length, pageSize, "records");
  }

  function updateControls() {
    for (const key of [...filterKeys, ...axes, "metric"]) byId(key).value = state[key];
    const chips = byId("slices");
    chips.hidden = !state.slices.size;
    chips.replaceChildren();
    for (const [key, value] of state.slices) {
      const button = make("button", dimensions[key].name + ": " + label(key, value) + " ×", "deficiency-button");
      button.type = "button";
      button.setAttribute("aria-label", "Remove filter " + dimensions[key].name + ": " + label(key, value));
      button.addEventListener("click", () => {
        state.slices.delete(key);
        clearSelection();
        render();
        byId("rows").focus();
      });
      chips.append(button);
    }
  }

  function render(sync = true) {
    model = buildModel();
    const selection = state.selection;
    if (selection && !getRecords(selection.row, selection.column).length) state.selection = null;
    updateControls();
    renderPivot();
    renderMap();
    renderDetails();
    const url = viewUrl();
    if (sync && url.href !== location.href) history.replaceState(null, "", url);
    byId("share-url").value = url.href;
    byId("print-context").textContent = "Printed view includes the displayed pages of the pivot and citation records. Reopen the complete view at " + url.href;
    byId("feedback").textContent = "";
  }

  function clearSelection() {
    state.selection = null;
    rowPage = 0;
    columnPage = 0;
    recordPage = 0;
  }

  function restoreLocation() {
    state = readLocation();
    rowPage = 0;
    columnPage = 0;
    recordPage = 0;
    if (state.selection) {
      const initial = buildModel();
      rowPage = Math.max(0, Math.floor(initial.rowKeys.indexOf(state.selection.row) / pageSize));
      columnPage = Math.max(0, Math.floor(initial.columnKeys.indexOf(state.selection.column) / columnPageSize));
    }
    render(false);
  }

  function bindPages(prefix, action, update) {
    for (const [direction, increment] of [["back", -1], ["next", 1]]) {
      byId(prefix + direction).addEventListener("click", event => {
        action(increment);
        update();
        if (event.currentTarget.disabled) byId(prefix + (direction === "next" ? "back" : "next")).focus();
      });
    }
  }

  function csvField(value) {
    let field = String(value ?? "");
    if (/^[\s]*[=+\-@]|^[\t\r\n]/.test(field)) field = "'" + field;
    return '"' + field.replaceAll('"', '""') + '"';
  }

  function download(rows, filename) {
    const payload = rows.map(row => row.map(csvField).join(",")).join("\r\n") + "\r\n";
    const url = URL.createObjectURL(new Blob(["\ufeff", payload], { type: "text/csv;charset=utf-8" }));
    const anchor = link(url, filename);
    anchor.download = filename;
    document.body.append(anchor);
    anchor.click();
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    byId("feedback").textContent = "CSV downloaded.";
  }

  function exportPivot() {
    const columns = totalsAxis(model.columnKeys);
    const rows = totalsAxis(model.rowKeys);
    const metric = state.metric === "facilities" ? "Distinct cited facilities" : "Citations";
    const header = [metric + " by " + axisTitle("rows") + " / " + axisTitle("columns"),
      ...columns.map(value => label(state.columns, value))];
    const values = rows.map(row => [label(state.rows, row), ...columns.map(column => measurement(getRecords(row, column)))]);
    download([header, ...values], "connecticut-deficiency-pivot.csv");
  }

  function exportRecords() {
    const headers = ["Facility", "CCN", "Town", "Survey date", "Tag", "Description", "Category", "Scope and severity",
      "Inspection type", "Survey basis", "Correction date", "Direct owners", "Management company",
      "Staffing band", "Staffing quarter", "Cost report margin", "Financial period", "Expected staffing band",
      "Expected staffing quarter", "Case-mix band", "Case-mix quarter", "Case-mix index", "Spending band",
      "Spending period", "Expenses per resident day", "Record ID"];
    download([headers, ...detailRecords.map(recordFields)], "connecticut-deficiency-records.csv");
  }

  async function copyView() {
    try {
      await navigator.clipboard.writeText(viewUrl().href);
      byId("feedback").textContent = "View link copied.";
    } catch {
      byId("share").hidden = false;
      byId("share-url").focus();
      byId("share-url").select();
      byId("feedback").textContent = "Copy the selected view link.";
    }
  }

  function selectCell(button) {
    state.selection = { row: button.dataset.row, column: button.dataset.column };
    recordPage = 0;
    render();
    byId("details-title").focus();
    byId("details").scrollIntoView({ block: "start" });
  }

  function closeDetails() {
    const previous = state.selection;
    state.selection = null;
    render();
    const buttons = [...byId("table").querySelectorAll("button[data-row]")];
    const cell = buttons.find(button => button.dataset.row === previous?.row && button.dataset.column === previous?.column);
    (cell || byId("table-wrap")).focus();
  }

  function bindControls() {
    for (const key of [...filterKeys, ...axes, "metric"]) {
      byId(key).addEventListener("change", event => {
        state[key] = event.currentTarget.value;
        clearSelection();
        render();
      });
    }
    byId("reset").addEventListener("click", () => {
      for (const key of filterKeys) state[key] = "";
      Object.assign(state, defaults);
      state.slices.clear();
      clearSelection();
      render();
    });
    byId("table").addEventListener("click", event => {
      const button = event.target.closest("button[data-row]");
      if (button) selectCell(button);
    });
    byId("apply-cell").addEventListener("click", () => {
      const { row, column } = state.selection;
      if (row !== total) state.slices.set(state.rows, row);
      if (column !== total) state.slices.set(state.columns, column);
      clearSelection();
      render();
      byId("rows").focus();
    });
    byId("close").addEventListener("click", closeDetails);
    byId("copy").addEventListener("click", copyView);
    byId("print").addEventListener("click", () => window.print());
    byId("export").addEventListener("click", exportPivot);
    byId("export-records").addEventListener("click", exportRecords);
    bindPages("", increment => { rowPage += increment; }, renderPivot);
    bindPages("column-", increment => { columnPage += increment; }, renderPivot);
    bindPages("record-", increment => { recordPage += increment; }, renderDetails);
    window.addEventListener("popstate", restoreLocation);
  }

  function displaySources() {
    const coverage = Object.entries(data.coverage || {}).map(([type, dates]) => {
      const through = dates.as_of ? " (source snapshot " + dates.as_of + ")" : "";
      return types[type] + " citations: " + dates.first_date + " through " + dates.last_date + through;
    });
    byId("coverage").textContent = coverage.join(" · ");
    const methods = byId("methods");
    for (const [key, description] of Object.entries(data.definitions || {})) {
      const names = { city: "Town", owner: "Direct ownership", owners: "Direct owners", manager: "Management company",
        financial_band: "Cost report operating margin", staffing_band: "Staffing", case_mix_band: "CMS expected staffing",
        cmi_band: "Case-mix index", spending_band: "Expenses per resident day" };
      const detail = make("p");
      detail.append(make("strong", (names[key] || key) + ". "), document.createTextNode(description));
      methods.append(detail);
    }
    for (const [key, url] of Object.entries(data.sources || {})) {
      if (typeof url !== "string" || !url) continue;
      const item = make("li");
      item.append(link(url, sourceNames[key] || key));
      byId("sources").append(item);
    }
  }

  async function init() {
    try {
      const response = await fetch("/data/nursing_home_deficiency_pivot_ct.json");
      if (!response.ok) throw new Error("Citation dataset returned HTTP " + response.status);
      data = await response.json();
      await loadMap();
      prepareControls();
      bindControls();
      displaySources();
      restoreLocation();
      byId("workspace").hidden = false;
      byId("load").hidden = true;
    } catch (error) {
      console.error("Deficiency Explorer could not load", error);
      byId("load").textContent = "The citation dataset could not be loaded. Reload the page to try again.";
    }
  }

  init();
})();
