(() => {
  'use strict';
  const get = id => document.getElementById('pbj-' + id);
  const panel = document.getElementById('daily-staffing');
  if (!panel) return;
  let dossier, home, catalog, dataset, dates, generation = 0;
  const params = new URLSearchParams(location.search);
  const iso = day => day.slice(0, 4) + '-' + day.slice(4, 6) + '-' + day.slice(6);
  const format = value => value == null ? '—' : value.toLocaleString('en-US', {maximumFractionDigits: 2});
  function element(tag, text) {
    const el = document.createElement(tag);
    el.textContent = text;
    return el;
  }
  function selectOptions(control, items) {
    control.replaceChildren(...items.map(([value, label]) => new Option(label, value)));
  }
  async function read(url, compressed = false) {
    const response = await fetch(url);
    if (!response.ok) throw new Error('HTTP ' + response.status);
    if (!compressed) return response.json();
    const buffer = await response.arrayBuffer();
    const bytes = new Uint8Array(buffer);
    if (bytes[0] !== 31 || bytes[1] !== 139) return JSON.parse(new TextDecoder().decode(buffer));
    return new Response(new Blob([buffer]).stream().pipeThrough(new DecompressionStream('gzip'))).json();
  }
  let playback = null, minimumDays, minimumRules;
  function stopPlayback() {
    clearInterval(playback);
    playback = null;
    get('play').textContent = 'Play 7 days';
    get('play-progress').hidden = true;
  }
  function togglePlayback() {
    if (playback !== null) { stopPlayback(); return; }
    if (!dataset || get('next').disabled) return;
    const start = new Date(get('day').value + 'T00:00:00Z');
    if (Number.isNaN(start.valueOf())) return;
    let step = 0;
    get('bars').closest('details').open = true;
    get('play').textContent = 'Pause playback';
    const progress = get('play-progress');
    const total = Math.min(7, Math.round((new Date(iso(dates.at(-1)) + 'T00:00:00Z') - start) / 86400000) + 1);
    progress.max = total;
    progress.value = 1;
    progress.hidden = false;
    playback = setInterval(() => {
      const day = new Date(start.valueOf() + ++step * 86400000).toISOString().slice(0, 10);
      if (!panel.open || document.hidden || day > iso(dates.at(-1))) {
        stopPlayback();
        return;
      }
      get('day').value = day;
      progress.value = step + 1;
      render();
      if (step === 6 || get('next').disabled) stopPlayback();
    }, 1000);
  }
  function reset(message) {
    stopPlayback();
    dataset = null;
    minimumDays = minimumRules = null;
    get('minimum-trend').replaceChildren();
    get('status').textContent = message;
    get('controls').hidden = true;
  }
  async function openHome() {
    const token = ++generation;
    reset(home ? 'Loading reported staffing…' : 'Select a facility to see its staffing.');
    if (!home || !panel.open) return;
    try {
      catalog ??= await read('/data/ct_daily_staffing/index.json');
      if (token !== generation) return;
      const archive = get('archive');
      if (!archive.options.length) {
        const historical = Object.entries(catalog.historical_homes || {}).sort((a,b) => a[1].localeCompare(b[1]));
        selectOptions(archive, [['', 'Use selected facility'], ...historical.map(([ccn,name]) => [ccn, name + ' (' + ccn + ')'])]);
        get('archive-label').hidden = historical.length === 0;
        if (catalog.historical_homes?.[params.get('pbj_home')]) archive.value = params.get('pbj_home');
      }
      home = archive.value ? {ccn: archive.value, name: catalog.historical_homes[archive.value]} : dossier;
      get('home').textContent = home.name + ' · CCN ' + home.ccn;
      if (get('support').open) annual();
      const quarters = catalog.facilities[home.ccn] || [];
      if (!quarters.length) { reset('No daily PBJ reports for this facility.'); return; }
      selectOptions(get('quarter'), quarters.slice().reverse().map(q => [q, q]));
      selectOptions(get('role'), [['', 'All positions'], ...catalog.roles.map(r => [r.id, r.label])]);
      let day;
      if ((params.get('pbj_home') || params.get('ccn')) === home.ccn) {
        day = params.get('day');
        if (day && /^\d{4}-\d{2}-\d{2}$/.test(day)) {
          const q = day.slice(0,4) + 'Q' + Math.ceil(Number(day.slice(5,7)) / 3);
          if (quarters.includes(q)) get('quarter').value = q;
        }
        if (catalog.roles.some(r => String(r.id) === params.get('role'))) get('role').value = params.get('role');
      }
      await loadQuarter(day);
    } catch { if (token === generation) reset('Staffing could not load. Close and reopen this section to retry.'); }
  }
  async function loadQuarter(day) {
    const token = ++generation;
    const q = get('quarter').value;
    reset('Loading ' + q + '…');
    try {
      const data = await read('/data/ct_daily_staffing/' + q + '/' + home.ccn + '.json.gz', true);
      if (token !== generation) return;
      dataset = data;
      dates = Object.keys(data).sort();
      loadMinimums(q, home.ccn, token);
      get('day').min = iso(dates[0]);
      get('day').max = iso(dates.at(-1));
      get('day').value = day && day >= get('day').min && day <= get('day').max ? day : get('day').max;
      const sources = get('sources');
      sources.replaceChildren('CMS Payroll-Based Journal sources: ');
      const quarter = catalog.quarters[q];
      for (const [kind, label] of [['nurse','Nursing hours'],['other','Other positions'],['detail','Employee detail']]) {
        if (!quarter.sources[kind]) continue;
        const link = element('a', label);
        link.href = quarter.sources[kind];
        sources.append(link, '  ');
      }
      get('controls').hidden = false;
      render();
    } catch { if (token === generation) reset('This quarter could not load. Close and reopen the section to retry.'); }
  }
  function render() {
    if (!dataset) return;
    const day = get('day').value.replaceAll('-', '');
    const record = dataset[day];
    const role = get('role').value;
    const rows = get('rows');
    rows.replaceChildren();
    get('status').textContent = record ? '' : 'No report for this date.';
    get('prev').disabled = !dates.some(d => d < day);
    get('next').disabled = !dates.some(d => d > day);
    get('play').disabled = playback === null && get('next').disabled;
    get('census').textContent = record ? 'Resident census: ' + format(record[0]) + ' · Distinct workers across all roles: ' + format(record[1]) : '';
    const link = new URL(location.href);
    link.search = new URLSearchParams({ccn: home.ccn, day: get('day').value});
    if (get('archive').value) { link.searchParams.set('ccn', dossier.ccn); link.searchParams.set('pbj_home',home.ccn); }
    if (role) link.searchParams.set('role', role);
    link.hash = 'daily-staffing';
    get('link').href = link.href;
    let group = -1;
    catalog.roles.forEach((r, index) => {
      if (!record || (role && String(r.id) !== role)) return;
      if (group !== r.group) {
        group = r.group;
        const heading = element('th', catalog.groups[group]);
        heading.colSpan = 6;
        const tr = rows.insertRow();
        tr.className = 'pbj-group';
        tr.append(heading);
      }
      const [total, emp, ctr, workers, excluded] = record[2][index];
      const tr = rows.insertRow();
      const name = element('th', r.label + (excluded ? ' (CMS excluded)' : ''));
      name.scope = 'row';
      tr.append(name);
      [workers, total, emp, ctr, total != null && record[0] > 0 ? total * 60 / record[0] : null]
        .forEach(value => tr.append(element('td', format(value))));
    });
    drawTrend(role);
    drawMinimumTrend(day);
  }
  async function loadMinimums(quarter, ccn, token) {
    try {
      const [rules, comparison] = await Promise.all([
        read('/data/ct_staffing_minimum_rules.json'),
        read('/data/ct_daily_minimums/' + quarter + '.json.gz', true)
      ]);
      if (token !== generation) return;
      minimumDays = comparison.facilities[ccn]?.days;
      minimumRules = rules.periods;
      drawMinimumTrend(get('day').value.replaceAll('-', ''));
    } catch {
      // Older quarters may lack comparable minimums data.
    }
  }
  function drawMinimumTrend(day) {
    const target = get('minimum-trend');
    if (!minimumDays?.length) return;
    const periods = minimumRules.filter(p => p.from <= iso(dates.at(-1)) && p.to >= iso(dates[0]) && Number.isFinite(p.total));
    if (!periods.length) return;
    const max = Math.max(...periods.map(p => p.total), ...minimumDays.map(d => d[2] ?? 0));
    const values = new Map(minimumDays.map(d => [d[0], d[2]]));
    const selected = values.get(day);
    const rule = periods.find(p => p.from <= iso(day) && p.to >= iso(day));
    const summary = element('div', '');
    summary.className = 'pbj-day-summary';
    const date = new Date(iso(day) + 'T00:00:00Z').toLocaleDateString('en-US', {
      weekday:'long', month:'long', day:'numeric', year:'numeric', timeZone:'UTC'
    });
    summary.append(element('strong', date));
    const measures = element('dl', '');
    for (const [name,value] of [
      ['Reported all-nursing hours per resident day', selected],
      ['Connecticut daily comparison', rule?.total]
    ]) measures.append(element('dt', name), element('dd', value == null ? 'Unavailable' : format(value)));
    summary.append(measures);
    const legend = element('p', 'Teal bars: reported hours · Rust line: daily comparison · Gold outline: selected day');
    legend.className = 'pbj-chart-key';
    const chart = element('div', '');
    chart.className = 'pbj-minimum-chart';
    chart.setAttribute('aria-hidden', 'true');
    dates.forEach(date => {
      const column = element('span', '');
      if (date === day) column.className = 'pbj-current-day';
      const value = values.get(date);
      if (value != null) {
        const bar = element('i', '');
        bar.style.height = (value / max * 100) + '%';
        column.append(bar);
      }
      const period = periods.find(p => p.from <= iso(date) && p.to >= iso(date));
      if (period) {
        const line = element('b', '');
        line.style.bottom = (period.total / max * 100) + '%';
        column.append(line);
      }
      chart.append(column);
    });
    const link = element('a', 'Daily minimums methodology and limitations');
    link.href = '/staffing/tools/nursing-home-daily-minimums.html';
    target.replaceChildren(summary, legend, chart, link);
  }
  function drawTrend(role) {
    const index = catalog.roles.findIndex(r => String(r.id) === role);
    const values = dates.map(d => {
      const hours = dataset[d][2].map(r => r[0]);
      if (index >= 0) return hours[index];
      return hours.every(n => n != null) ? hours.reduce((a,b) => a+b, 0) : null;
    });
    const max = Math.max(1, ...values.filter(v => v != null));
    get('trend-label').textContent = (index < 0 ? 'All positions combined' : catalog.roles[index].label) +
      ' · Daily hours from ' + iso(dates[0]) + ' to ' + iso(dates.at(-1)) + '. Gaps indicate unavailable totals.';
    get('bars').replaceChildren(...values.map((v,i) => {
      const bar = element('span', '');
      bar.style.height = v == null ? '0' : Math.max(1, v * 100 / max) + '%';
      bar.classList.toggle('pbj-current-day', iso(dates[i]) === get('day').value);
      bar.title = iso(dates[i]) + ': ' + format(v) + ' hours';
      return bar;
    }));
  }
  function download() {
    if (!dataset) return;
    const csv = [['CCN','Date','Census','Distinct workers (facility)','Job code','Position','Hours','Employee hours','Contract hours','Distinct workers (role)','Minutes per resident','CMS excluded']];
    for (const d of dates) {
      const [census, workers, fields] = dataset[d];
      catalog.roles.forEach((r,i) => {
        const [hours,employee,contract,count,excluded] = fields[i];
        csv.push([home.ccn,iso(d),census,workers,r.id,r.label,hours,employee,contract,count,
          census && hours != null ? (60*hours/census).toFixed(2) : '', excluded ? 'yes' : 'no']);
      });
    }
    const content = csv.map(row => row.map(v => '"' + String(v ?? '').replaceAll('"','""') + '"').join(',')).join('\r\n');
    const a = element('a','');
    a.href = URL.createObjectURL(new Blob([content],{type:'text/csv;charset=utf-8'}));
    a.download = home.ccn + '-' + get('quarter').value + '-daily-staffing.csv';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }
  async function annual() {
    const selected = home;
    const out = get('annual');
    out.replaceChildren();
    if (!selected || !get('support').open) return;
    try {
      const data = await read('/data/cost_reports/' + selected.ccn + '.json');
      if (home !== selected) return;
      const years = data.cost_years.slice().sort((a,b) => b.cost_year - a.cost_year);
      if (!years.length) throw Error();
      const label = element('label','Cost-report year ');
      const picker = document.createElement('select');
      selectOptions(picker, years.map(r => [r.cost_year,r.cost_year]));
      label.append(picker);
      const detail = element('p','');
      const source = element('a','Open facility cost report');
      function show() {
        const y = years.find(r => String(r.cost_year) === picker.value);
        const support = y.support_services || {};
        detail.textContent = 'Annual costs per resident day (' + y.period_start + ' to ' + y.period_end + '): ' +
          ['dietary','housekeeping','laundry'].map(k => k + ' ' + (support[k]?.per_resident_day != null ?
            '$' + format(support[k].per_resident_day) : 'unavailable')).join(' · ') + '. These reports measure spending. Daily headcounts for these services are unavailable here.';
        source.href = '/staffing/tools/nursing-home-cost-reports.html?ccn=' + selected.ccn + '&year=' + picker.value;
      }
      picker.addEventListener('change', show);
      show();
      out.replaceChildren(label,detail,source);
    } catch { if (home === selected) out.textContent = 'Annual cost-report detail is unavailable for this facility.'; }
  }
  get('archive').addEventListener('change',openHome);
  get('support').addEventListener('toggle', annual);
  get('quarter').addEventListener('change', () => loadQuarter());
  get('role').addEventListener('change', render);
  get('play').addEventListener('click', togglePlayback);
  get('day').addEventListener('change', () => { stopPlayback(); render(); });
  document.addEventListener('visibilitychange', () => { if (document.hidden) stopPlayback(); });
  for (const [id, forward] of [['prev',false],['next',true]]) {
    get(id).addEventListener('click', () => {
      stopPlayback();
      const current = get('day').value.replaceAll('-','');
      const next = forward ? dates.find(d => d > current) : dates.findLast(d => d < current);
      if (next) { get('day').value = iso(next); render(); }
    });
  }
  get('export').addEventListener('click',download);
  panel.addEventListener('toggle',openHome);
  function openAnchor() { if (location.hash === '#daily-staffing') panel.open = true; }
  window.addEventListener('hashchange',openAnchor);
  document.querySelectorAll('a[href="#daily-staffing"]').forEach(a => a.addEventListener('click',() => { panel.open = true; }));
  openAnchor();
  window.DanBeemDailyStaffing = {selectFacility(facility) {
    dossier = home = facility;
    window.DanBeemFacilityTimeline?.selectFacility(facility);
    get('archive').value = '';
    get('home').textContent = facility ? facility.name + ' · CCN ' + facility.ccn : '';
    openHome();
    if (!home) get('annual').replaceChildren();
  }};
})();
