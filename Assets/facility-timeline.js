(() => {
  'use strict';
  const panel = document.getElementById('facility-timeline');
  if (!panel) return;
  const find = id => document.getElementById('ft-' + id);
  const dayMs = 86400000;
  const date = time => new Date(time).toISOString().slice(0, 10);
  const time = day => Date.parse(day + 'T00:00:00Z');
  const fmt = value => Number.isFinite(value) ? value.toFixed(2) : '—';
  let facility, catalog, days, inspections, ownership, rules, version = 0;
  let surveyDates = new Map();
  const make = (tag, text) => Object.assign(document.createElement(tag), {textContent: text});
  function link(label, href) {
    return Object.assign(make('a', label), {href});
  }
  async function read(url, optional = false) {
    const response = await fetch(url);
    if (optional && response.status === 404) return null;
    if (!response.ok) throw new Error(String(response.status));
    if (!url.endsWith('.gz')) return response.json();
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (bytes[0] !== 31 || bytes[1] !== 139) return JSON.parse(new TextDecoder().decode(bytes));
    return new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).json();
  }
  const dated = value => /^\d{4}-\d\d-\d\d$/.test(value ?? '') && Number.isFinite(time(value));
  const inRange = (value, start, end) => dated(value) && value >= start && value <= end;
  async function load() {
    const token = ++version;
    const ccn = facility?.ccn;
    find('visual').hidden = true;
    find('year-label').hidden = true;
    find('status').textContent = ccn ? 'Loading facility timeline…' : 'Select a facility to see its timeline.';
    if (!panel.open || !ccn) return;
    try {
      catalog ??= await read('/data/ct_daily_staffing/index.json');
      if (token !== version) return;
      const base = '/api/v1/facilities/' + encodeURIComponent(ccn);
      const [inspectionData, ownerData, ruleData] = await Promise.all([
        read(base + '/inspections.json', true), read(base + '/ownership.json', true),
        read('/data/ct_staffing_minimum_rules.json')
      ]);
      if (token !== version) return;
      inspections = inspectionData;
      ownership = ownerData;
      rules = ruleData.periods;
      const years = new Set((catalog.facilities[ccn] || []).map(quarter => quarter.slice(0, 4)));
      for (const record of [...(inspections?.health_citations || []), ...(ownership?.administrators_of_record || []), ...(ownership?.changes_of_ownership || [])]) {
        for (const day of [record.survey_date, record.start, record.end, record.effective_date]) {
          if (dated(day)) years.add(day.slice(0, 4));
        }
      }
      find('year').replaceChildren(...[...years].sort().reverse().map(year => new Option(year, year)));
      if (!years.size) {
        find('status').textContent = 'No dated records are available for this facility.';
        return;
      }
      const requested = new URLSearchParams(location.search).get('day')?.slice(0, 4);
      if (years.has(requested)) find('year').value = requested;
      find('year-label').hidden = false;
      await loadYear();
    } catch {
      if (token === version) find('status').textContent = 'Timeline sources could not load. Reopen this section to retry.';
    }
  }
  async function loadYear() {
    const token = ++version;
    const year = find('year').value;
    const ccn = facility.ccn;
    const start = year + '-01-01', end = year + '-12-31';
    find('visual').hidden = true;
    find('status').textContent = 'Loading ' + year + ' staffing reports…';
    try {
      const quarters = (catalog.facilities[ccn] || []).filter(quarter => quarter.startsWith(year));
      const batches = await Promise.all(quarters.map(async quarter => {
        const [staff, screen] = await Promise.all([
          read('/data/ct_daily_staffing/' + quarter + '/' + ccn + '.json.gz'),
          read('/data/ct_daily_minimums/' + quarter + '.json.gz', true)
        ]);
        const rows = new Map((screen?.facilities[ccn]?.days || []).map(row => [String(row[0]), row]));
        return Object.entries(staff).map(([key, record]) => {
          const day = key.slice(0, 4) + '-' + key.slice(4, 6) + '-' + key.slice(6);
          const rule = rules.find(period => inRange(day, period.from, period.to));
          const row = rows.get(key);
          const nursing = record[2].slice(0, 8);
          const usable = record[0] > 0 && nursing.length === 8 &&
            nursing.every(entry => Number.isFinite(entry[0]) && !entry[4]);
          const reported = usable ? nursing.reduce((sum, entry) => sum + entry[0], 0) / record[0] : null;
          return [day, {record, rule, hprd: row ? row[2] : reported, flags: row?.at(-1)}];
        });
      }));
      if (token !== version) return;
      days = new Map(batches.flat());
      surveyDates = new Map();
      for (const citation of inspections?.health_citations || []) {
        if (!inRange(citation.survey_date, start, end)) continue;
        if (!surveyDates.has(citation.survey_date)) surveyDates.set(citation.survey_date, []);
        surveyDates.get(citation.survey_date).push(citation);
      }
      const scrub = find('scrub');
      scrub.max = String((time(end) - time(start)) / dayMs);
      scrub.value = String((time([...days.keys()].sort().at(-1) || start) - time(start)) / dayMs);
      draw(start, end);
      renderOverview(start, end);
      find('status').textContent = facility.name + ' · CCN ' + ccn;
      find('visual').hidden = false;
      detail();
    } catch {
      if (token === version) find('status').textContent = 'Staffing data for this year could not load. Try another year or reopen the timeline.';
    }
  }
  function evaluated(row) {
    return Number.isFinite(row.hprd) && Number.isFinite(row.flags) && !(row.flags & (512 | 1024));
  }
  function renderOverview(start, end) {
    const usable = [...days.values()].filter(row => Number.isFinite(row.hprd) && !(row.flags & 1024));
    const screened = usable.filter(row => evaluated(row) && Number.isFinite(row.rule?.total));
    const below = screened.filter(row => row.flags & 1).length;
    const latest = [...surveyDates.keys()].sort().at(-1);
    const snapshot = find('snapshot');
    snapshot.replaceChildren();
    for (const [label, value] of [
      ['Average daily nursing hours per resident', usable.length ? fmt(usable.reduce((sum, row) => sum + row.hprd, 0) / usable.length) : 'Unavailable'],
      ['Days below CT comparison', screened.length ? below + ' of ' + screened.length + ' evaluated' : 'No days evaluated'],
      ['Latest health survey with citations', latest || 'None shown']
    ]) {
      const card = make('div', '');
      card.append(make('strong', value), make('span', label));
      snapshot.append(card);
    }
    const available = [...days.keys()].sort();
    find('coverage').textContent = available.length
      ? 'PBJ reports shown from ' + available[0] + ' to ' + available.at(-1) + ' (' + available.length + ' days with records). Blank dates have no report in this view.'
      : 'No PBJ staffing reports are available for this year.';
    renderEvents(start, end);
  }
  function renderEvents(start, end) {
    const events = [];
    for (const [day, items] of surveyDates) {
      const severity = [...new Set(items.map(row => row.scope_severity).filter(value => /^[A-L]$/.test(value)))].sort();
      const range = severity.length > 1 ? severity[0] + '–' + severity.at(-1) : severity[0];
      events.push(['survey', day, 'Health survey', items.length + ' ' +
        (items.length === 1 ? 'deficiency' : 'deficiencies') + (range ? ' · Severity ' + range : '')]);
    }
    for (const row of ownership?.administrators_of_record || []) {
      if (inRange(row.start, start, end)) events.push(['admin', row.start, 'Administrator recorded start', row.name]);
      if (inRange(row.end, start, end)) events.push(['admin', row.end, 'Administrator recorded end', row.name]);
    }
    for (const row of ownership?.changes_of_ownership || []) {
      if (inRange(row.effective_date, start, end)) events.push(['owner', row.effective_date, 'Ownership change', row.buyer_dba || row.buyer || row.type]);
    }
    const filter = find('event-filter').value;
    const list = find('event-list');
    list.replaceChildren();
    for (const [kind, day, title, description] of events.sort((a, b) => b[1].localeCompare(a[1]))) {
      if (filter !== 'all' && kind !== filter) continue;
      const entry = make('li', '');
      const button = make('button', '');
      button.type = 'button';
      button.dataset.date = day;
      button.append(make('span', day), make('strong', title), make('span', description));
      button.addEventListener('click', () => {
        selectDate(day, start);
        find('detail').focus();
      });
      entry.append(button);
      list.append(entry);
    }
    if (!list.childElementCount) list.append(make('li', 'No matching events in this year.'));
    markSelectedEvent();
  }
  function selectDate(day, start) {
    find('scrub').value = String((time(day) - time(start)) / dayMs);
    detail();
  }
  function markSelectedEvent() {
    for (const button of find('event-list').querySelectorAll('button')) {
      if (button.dataset.date === find('selected').textContent) button.setAttribute('aria-current', 'date');
      else button.removeAttribute('aria-current');
    }
  }
  function draw(start, end) {
    const x = day => (time(day) - time(start)) / (time(end) - time(start)) * 100;
    const plot = find('plot');
    plot.replaceChildren();
    const max = Math.max(5, ...[...days.values()].map(row => row.hprd ?? 0));
    for (const [day, row] of days) {
      if (!Number.isFinite(row.hprd)) continue;
      const bar = make('i', '');
      const evaluated = !(row.flags & (512 | 1024));
      bar.style.cssText = 'left:' + x(day) + '%;height:' + row.hprd / max * 100 + '%';
      if (evaluated && (row.flags & 1)) bar.className = 'ft-gap';
      plot.append(bar);
    }
    for (const rule of rules.filter(rule => rule.from <= end && rule.to >= start)) {
      const line = make('i', '');
      line.className = 'ft-rule';
      const left = x(rule.from < start ? start : rule.from);
      const right = x(rule.to > end ? end : rule.to);
      line.style.cssText = 'left:' + left + '%;width:' + (right - left) + '%;bottom:' + rule.total / max * 100 + '%';
      plot.append(line);
    }
    for (const [id, records] of [
      ['surveys', [...surveyDates].map(([day, items]) => [day, items.length + ' health citations'])],
      ['admins', (ownership?.administrators_of_record || []).flatMap(row => [
        [row.start, row.name + ' · recorded start', row.end || (row.current ? end : null)],
        [row.end, row.name + ' · recorded end']
      ])],
      ['owners', (ownership?.changes_of_ownership || []).map(row => [row.effective_date, (row.buyer_dba || row.buyer || row.type) + ' · effective date'])]
    ]) {
      const lane = find(id);
      lane.replaceChildren();
      let count = 0;
      for (const [day, label, until] of records) {
        if (dated(day) && dated(until) && day < end && until > start) {
          const span = make('span', '');
          span.className = 'ft-period';
          span.style.left = x(day < start ? start : day) + '%';
          span.style.width = (x(until > end ? end : until) - x(day < start ? start : day)) + '%';
          lane.append(span);
          count++;
        }
        if (!inRange(day, start, end)) continue;
        const mark = make('button', '●');
        mark.type = 'button';
        mark.style.left = x(day) + '%';
        mark.title = day + ' · ' + label;
        mark.setAttribute('aria-label', mark.title);
        mark.addEventListener('click', () => selectDate(day, start));
        lane.append(mark);
        count++;
      }
      if (!count) lane.append(make('span', 'No records shown'));
    }
  }
  function staffingTable(start, end) {
    const table = make('table', '');
    const head = table.createTHead().insertRow();
    for (const label of ['Nursing role', 'Reported hours', 'Days with usable hours']) {
      const th = make('th', label);
      th.scope = 'col';
      head.append(th);
    }
    const records = [...days].filter(([day]) => inRange(day, start, end)).map(([, item]) => item.record);
    const body = table.createTBody();
    catalog.roles.filter(role => role.group === 0).forEach((role, index) => {
      const hours = records.map(record => record[2][index]).filter(entry => Number.isFinite(entry?.[0]) && !entry[4]);
      const row = body.insertRow();
      const name = make('th', role.label);
      name.scope = 'row';
      row.append(name, make('td', hours.length ? fmt(hours.reduce((sum, entry) => sum + entry[0], 0)) : '—'),
        make('td', String(hours.length)));
    });
    return table;
  }
  function detail() {
    const year = find('year').value;
    const selected = date(time(year + '-01-01') + Number(find('scrub').value) * dayMs);
    find('scrub').setAttribute('aria-valuetext', selected);
    find('selected').textContent = selected;
    markSelectedEvent();
    find('visual').style.setProperty('--ft-cursor', Number(find('scrub').value) /
      Number(find('scrub').max) * 100 + '%');
    const result = find('detail');
    const item = days.get(selected);
    const compared = Number.isFinite(item?.hprd) && Number.isFinite(item.flags) && !(item.flags & (512 | 1024)) && Number.isFinite(item.rule?.total);
    result.replaceChildren(make('h3', selected), make('p', item ?
      'Resident census ' + (item.record[0] ?? 'unavailable') + ' · All nursing ' + fmt(item.hprd) + ' hours per resident day' +
      (compared ? ' · CT comparison ' + fmt(item.rule.total) + ' · Difference ' + fmt(item.hprd - item.rule.total) : ' · No daily comparison') :
      'No PBJ staffing record for this date.'));
    if (item?.rule) result.append(make('p', item.rule.caveat ?? item.rule.label));
    const admins = (ownership?.administrators_of_record || []).filter(row =>
      row.start === selected || row.end === selected ||
      (dated(row.start) && row.start < selected && (row.end ? selected < row.end : row.current)));
    for (const row of admins) result.append(make('p', 'Administrator of record: ' + row.name +
      ' · ' + row.start + ' to ' + (row.end || (row.current ? 'open in source' : 'end unknown'))));
    for (const row of ownership?.changes_of_ownership || []) {
      if (row.effective_date === selected) result.append(make('p', row.type + ': ' +
        (row.seller_dba || row.seller || 'Seller unavailable') + ' → ' + (row.buyer_dba || row.buyer || 'Buyer unavailable')));
    }
    const citations = surveyDates.get(selected);
    if (citations) {
      result.append(make('h4', 'Health survey deficiencies'));
      const list = make('ul', '');
      for (const row of citations) {
        const citation = make('li', row.tag + ' · Scope/severity ' +
          (row.scope_severity || 'unavailable') + ' · ' + row.description + ' ');
        citation.append(link('Explore ' + row.tag + ' statewide',
          '/staffing/tools/deficiency-explorer.html?tag=' + encodeURIComponent(row.tag)));
        list.append(citation);
      }
      result.append(list);
    }
    let start = selected, end = selected;
    if (citations) {
      start = [year + '-01-01', date(time(selected) - 30 * dayMs)].sort().at(-1);
      end = [year + '-12-31', date(time(selected) + 30 * dayMs)].sort()[0];
      result.append(make('h4', 'Nursing hours within 30 days of the survey'),
        make('p', start + ' to ' + end + ' · Limited to the selected year and available PBJ records.'));
    }
    if (item || citations) {
      const breakdown = make('details', '');
      breakdown.append(make('summary', 'See staffing by role'), staffingTable(start, end));
      result.append(breakdown);
    }
    const sources = make('p', '');
    const ccn = encodeURIComponent(facility.ccn);
    if (inspections) sources.append(link('CMS inspection records', '/api/v1/facilities/' + ccn + '/inspections.json'), ' · ');
    if (ownership) sources.append(link('Administrator and ownership records', '/api/v1/facilities/' + ccn + '/ownership.json'), ' · ');
    for (const source of item?.rule?.sources || []) sources.append(link(source.label, source.url), ' · ');
    sources.append(link('Daily staffing and comparison methods', '/staffing/tools/nursing-home-daily-minimums.html?ccn=' + ccn));
    result.append(sources);
  }
  find('year').addEventListener('change', loadYear);
  find('event-filter').addEventListener('change', () => {
    const year = find('year').value;
    renderEvents(year + '-01-01', year + '-12-31');
  });
  find('scrub').addEventListener('input', detail);
  panel.addEventListener('toggle', load);
  function openAnchor() { if (location.hash === '#facility-timeline') panel.open = true; }
  window.addEventListener('hashchange', openAnchor);
  document.querySelector('a[href="#facility-timeline"]')?.addEventListener('click', () => { panel.open = true; });
  openAnchor();
  window.DanBeemFacilityTimeline = {selectFacility(home) { facility = home; load(); }};
})();
