/* AI Money & Influence (danbeem.xyz/ai-influence/). Standalone research tool.
   One versioned dataset (/ai-influence/data/ai_influence.json) drives every view, search, filter and download.
   Views and records have shareable hash URLs: #/money?funder=ent-x, #/record/mon-001. No network graph, no totals
   that mix unlike things; unknown amounts stay unknown. Vocabularies come from the dataset, not this file. */
(() => {
  'use strict';
  const DATA_URL = '/ai-influence/data/ai_influence.json';
  const app = document.getElementById('app');
  let D = null, byId = new Map();

  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
  const name = id => byId.get(id)?.name || id;
  const link = id => byId.has(id) ? `<a href="#/record/${encodeURIComponent(id)}">${esc(name(id))}</a>` : esc(id);
  const fmtDate = d => d ? esc(d) : '<span class="muted">not stated</span>';
  const money = r => r.amount == null ? `<span class="muted">${esc(r.amount_note || 'amount not disclosed')}</span>`
    : `${esc(new Intl.NumberFormat('en-US', {style: 'currency', currency: r.currency || 'USD', maximumFractionDigits: 0}).format(r.amount))}${r.amount_note ? ` <span class="muted">(${esc(r.amount_note)})</span>` : ''}`;
  const pill = (t, cls = '') => `<span class="pill ${cls}">${esc(t)}</span>`;
  const vlabel = (vocab, v) => (D.vocab[vocab] && D.vocab[vocab][v]) || v;

  /* ---------- citations: every record shows where it came from, what it supports and what it doesn't ---------- */
  function cites(r) {
    const c = (r.citations || []).map(c => {
      const src = c.source_id && byId.get(c.source_id);
      return `<li><a href="${esc(c.url)}" rel="noopener" target="_blank">${esc(c.title || src?.name || c.url)}</a>${c.pinpoint ? ` <span class="muted">· ${esc(c.pinpoint)}</span>` : ''}
        <span class="muted"> · document date ${fmtDate(c.document_date)}</span></li>`;
    }).join('');
    return `<div class="evidence">
      <p class="small"><strong>Verified</strong> ${fmtDate(r.verified_date)} · ${pill(vlabel('verification', r.verification), 'v-' + r.verification)}</p>
      ${r.supports ? `<p class="small"><strong>Supports:</strong> ${esc(r.supports)}</p>` : ''}
      ${r.does_not_support ? `<p class="small"><strong>Does not establish:</strong> ${esc(r.does_not_support)}</p>` : ''}
      ${r.superseded_by ? `<p class="small warn">Superseded by ${link(r.superseded_by)}</p>` : ''}
      ${(r.corrections || []).map(x => `<p class="small warn">Correction ${esc(x.date)}: ${esc(x.note)}</p>`).join('')}
      <ul class="cites">${c}</ul></div>`;
  }

  /* ---------- filters ---------- */
  const params = () => new URLSearchParams((location.hash.split('?')[1]) || '');
  function setParam(k, v) {
    const [path] = location.hash.slice(1).split('?');
    const p = params(); v ? p.set(k, v) : p.delete(k);
    const q = p.toString();
    history.replaceState(null, '', '#' + (path || '/') + (q ? '?' + q : ''));
    render(false);
  }
  const words = s => (s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').match(/[a-z0-9$.]+/g) || [];
  function hay(r) {
    const ents = ['payer', 'recipient', 'recommending_org', 'intermediary', 'entity', 'filer', 'client', 'registrant', 'evaluator', 'subject']
      .map(k => r[k]).concat(r.actors || [], r.entities || [], r.funders || []).filter(Boolean).map(name);
    return words([r.id, r.title, r.summary, r.purpose, r.issue, r.covers, r.name, r.jurisdiction, r.position, r.flow_type, ...(r.issues || []), ...ents].join(' '));
  }
  function matches(r, f) {
    const q = words(f.get('q'));
    if (q.length) { const h = hay(r); if (!q.every(t => h.some(w => w.startsWith(t)))) return false; }
    const ent = f.get('entity');
    if (ent && !JSON.stringify(r).includes(`"${ent}"`)) return false;
    for (const key of ['jurisdiction', 'verification', 'flow_type', 'status', 'position', 'kind', 'harm_type', 'issue', 'type']) {
      const want = f.get(key); if (!want) continue;
      const have = r[key] ?? (key === 'issue' ? (r.issues || []) : null);
      if (Array.isArray(have) ? !have.includes(want) : have !== want) return false;
    }
    const from = f.get('from'), to = f.get('to'), d = r.date || r.document_date || r.period_start || '';
    if (from && (!d || d < from)) return false;
    if (to && (!d || d.slice(0, to.length) > to)) return false;
    return true;
  }
  function filterBar(rows, keys) {
    const f = params();
    const opt = (k, label, values) => `<label>${esc(label)}<select data-k="${k}"><option value="">Any</option>${values.map(([v, t]) => `<option value="${esc(v)}"${f.get(k) === v ? ' selected' : ''}>${esc(t)}</option>`).join('')}</select></label>`;
    const uniq = (get, vocab) => [...new Set(rows.flatMap(r => [].concat(get(r) ?? [])))].filter(Boolean).sort().map(v => [v, vocab ? vlabel(vocab, v) : v]);
    const entIds = [...new Set(rows.flatMap(r => JSON.stringify(r).match(/"ent-[a-z0-9-]+"/g) || []).map(s => s.slice(1, -1)))].filter(id => byId.has(id)).sort((a, b) => name(a).localeCompare(name(b)));
    const parts = [`<label class="grow">Search<input type="search" data-k="q" value="${esc(f.get('q') || '')}" placeholder="Company, funder, recipient, issue…"></label>`];
    if (entIds.length) parts.push(opt('entity', 'Company, funder or organization', entIds.map(id => [id, name(id)])));
    for (const [k, label, get, vocab] of keys) { const v = uniq(get, vocab); if (v.length) parts.push(opt(k, label, v)); }
    parts.push(`<label>From<input type="date" data-k="from" value="${esc(f.get('from') || '')}"></label><label>To<input type="date" data-k="to" value="${esc(f.get('to') || '')}"></label>`);
    return `<form class="filters" role="search" aria-label="Filter records" onsubmit="return false">${parts.join('')}
      <button type="button" class="clear" data-clear>Clear filters</button></form>`;
  }
  function wireFilters() {
    for (const el of app.querySelectorAll('.filters [data-k]')) {
      el.addEventListener(el.tagName === 'INPUT' && el.type === 'search' ? 'input' : 'change', () => setParam(el.dataset.k, el.value));
    }
    for (const b of app.querySelectorAll('[data-clear]')) b.addEventListener('click', () => { const [p] = location.hash.slice(1).split('?'); history.replaceState(null, '', '#' + (p || '/')); render(false); });
  }
  const count = (n, total, noun) => `<p class="count" role="status">${n} of ${total} ${noun}${n === total ? '' : ' match these filters'}.</p>`;
  const empty = `<div class="empty"><p><strong>No records match.</strong> Try fewer words, another filter, or <button type="button" class="linklike" data-clear>clear all filters</button>. An empty result is not evidence that something did not happen; see <a href="#/gaps">research gaps</a>.</p></div>`;

  /* ---------- card renderers per record type ---------- */
  const head = (r, title, meta) => `<h3><a href="#/record/${esc(r.id)}">${title}</a></h3><p class="meta">${meta}</p>`;
  const R = {
    source: r => `<article class="card" id="${esc(r.id)}">${head(r, esc(r.name), `${pill(vlabel('source_kind', r.kind))} ${pill(vlabel('update_method', r.update_method))} ${pill(vlabel('check_result', r.check_result), 'c-' + r.check_result)}`)}
      <p>${esc(r.covers)}</p>
      <dl class="facts"><dt>Publisher</dt><dd>${esc(r.publisher)}</dd><dt>Source's own date</dt><dd>${fmtDate(r.source_date)}</dd><dt>We last checked</dt><dd>${fmtDate(r.checked_date)}</dd>
      <dt>Cannot establish</dt><dd>${esc(r.cannot_establish)}</dd>${r.terms_note ? `<dt>Access terms</dt><dd>${esc(r.terms_note)}</dd>` : ''}</dl>
      <p><a href="${esc(r.url)}" rel="noopener" target="_blank">Open source</a>${r.feed_url ? ` · <a href="${esc(r.feed_url)}" rel="noopener" target="_blank">Official feed or API</a>` : ''}</p></article>`,
    money: r => `<article class="card" id="${esc(r.id)}">${head(r, `${esc(name(r.payer))} → ${esc(name(r.recipient))}`, `${pill(vlabel('flow_type', r.flow_type))} ${pill(vlabel('money_status', r.status), 's-' + r.status)} ${pill(r.jurisdiction || 'jurisdiction not stated')} · ${fmtDate(r.date)}`)}
      <dl class="facts"><dt>Amount</dt><dd>${money(r)}</dd><dt>Payer</dt><dd>${link(r.payer)}</dd>${r.recommending_org ? `<dt>Recommended by</dt><dd>${link(r.recommending_org)}</dd>` : ''}${r.intermediary ? `<dt>Through</dt><dd>${link(r.intermediary)}</dd>` : ''}
      <dt>Recipient</dt><dd>${link(r.recipient)}</dd><dt>Purpose (as stated)</dt><dd>${esc(r.purpose || 'not stated')}</dd></dl>${cites(r)}</article>`,
    lobbying: r => `<article class="card" id="${esc(r.id)}">${head(r, esc(r.title), `${pill(r.jurisdiction)} ${pill(vlabel('lobbying_type', r.type))} · ${fmtDate(r.period_start)}${r.period_end ? '–' + esc(r.period_end) : ''}`)}
      <dl class="facts">${r.filer ? `<dt>Filer</dt><dd>${link(r.filer)}</dd>` : ''}${r.client ? `<dt>Client</dt><dd>${link(r.client)}</dd>` : ''}${r.bills?.length ? `<dt>Bills</dt><dd>${r.bills.map(link).join(', ')}</dd>` : ''}
      ${r.amount != null || r.amount_note ? `<dt>Reported amount</dt><dd>${money(r)}</dd>` : ''}</dl><p>${esc(r.summary)}</p>${cites(r)}</article>`,
    position: r => `<article class="card" id="${esc(r.id)}">${head(r, `${esc(name(r.entity))}: ${esc(vlabel('position', r.position))}`, `${link(r.bill)} · ${esc(r.stage || '')} · ${fmtDate(r.date)}`)}<p>${esc(r.summary || '')}</p>${cites(r)}</article>`,
    evaluator: r => `<article class="card" id="${esc(r.id)}">${head(r, esc(name(r.evaluator)), `${pill('evaluator disclosure')} · ${fmtDate(r.date)}`)}
      <dl class="facts"><dt>Funders disclosed</dt><dd>${(r.funders || []).length ? r.funders.map(link).join(', ') : '<span class="muted">none named in this record</span>'}</dd>
      <dt>In-kind support (e.g. API credits, compute)</dt><dd>${esc(r.in_kind || 'none stated')}</dd><dt>Conflict policy</dt><dd>${esc(r.conflict_policy || 'none stated')}</dd>
      ${r.evaluates?.length ? `<dt>Companies it has evaluated (per source)</dt><dd>${r.evaluates.map(link).join(', ')}</dd>` : ''}</dl><p>${esc(r.summary || '')}</p>${cites(r)}</article>`,
    harm: r => `<article class="card" id="${esc(r.id)}">${head(r, esc(r.title), `${pill(vlabel('harm_type', r.harm_type))} ${pill(vlabel('record_kind', r.record_kind), 'k-' + r.record_kind)} · ${fmtDate(r.date)}`)}
      <p>${esc(r.summary)}</p><dl class="facts"><dt>Addressed by policy?</dt><dd>${(r.policy_links || []).map(p => `${link(p.bill)}: ${esc(p.note)}`).join('<br>') || '<span class="muted">no policy mapping recorded</span>'}</dd></dl>${cites(r)}</article>`,
    event: r => `<article class="card event" id="${esc(r.id)}">${head(r, `${fmtDate(r.date)} · ${esc(r.title)}`, `${pill(vlabel('event_type', r.type))} ${pill(vlabel('attribution', r.attribution || 'na'), 'a-' + r.attribution)} ${(r.actors || []).map(link).join(', ')}`)}
      <p>${esc(r.summary)}</p>${r.requested ? `<p class="small"><strong>What was requested:</strong> ${esc(r.requested)}</p>` : ''}${r.enacted ? `<p class="small"><strong>What the text says:</strong> ${esc(r.enacted)}</p>` : ''}${cites(r)}</article>`,
    entity: r => `<article class="card" id="${esc(r.id)}">${head(r, esc(r.name), `${pill(vlabel('entity_type', r.type))}${r.aliases?.length ? ` <span class="muted">also: ${esc(r.aliases.join(', '))}</span>` : ''}`)}
      ${r.note ? `<p>${esc(r.note)}</p>` : ''}${r.website ? `<p><a href="${esc(r.website)}" rel="noopener" target="_blank">Website</a></p>` : ''}</article>`,
  };
  const TYPE_OF = id => id.split('-')[0];
  const COLL = {src: 'sources', mon: 'money', lob: 'lobbying', pos: 'positions', evd: 'evaluator_disclosures', hrm: 'harms', evt: 'events', ent: 'entities', bill: 'bills', case: 'cases', chg: 'changes'};
  const RENDER_FOR = {sources: 'source', money: 'money', lobbying: 'lobbying', positions: 'position', evaluator_disclosures: 'evaluator', harms: 'harm', events: 'event', entities: 'entity'};

  /* ---------- views ---------- */
  function listView(title, intro, coll, keys, noun) {
    const all = D[coll], f = params(), rows = all.filter(r => matches(r, f)).sort((a, b) => (b.date || b.document_date || b.period_start || b.checked_date || '').localeCompare(a.date || a.document_date || a.period_start || a.checked_date || ''));
    return `<h1>${esc(title)}</h1>${intro}${filterBar(all, keys)}${count(rows.length, all.length, noun)}
      <div class="list">${rows.length ? rows.map(R[RENDER_FOR[coll]]).join('') : empty}</div>`;
  }
  const commonKeys = [['jurisdiction', 'Jurisdiction', r => r.jurisdiction], ['verification', 'Verification status', r => r.verification, 'verification'], ['issue', 'Issue', r => r.issues]];
  const VIEWS = {
    home() {
      const c = k => D[k].length;
      return `<section class="hero"><h1>AI Money &amp; Influence</h1>
        <p class="lead">${esc(D.meta.description)}</p>
        <p class="small muted">Dataset version ${esc(D.meta.version)} · records last verified ${esc(D.meta.last_verified)} · <a href="/ai-influence/data/ai_influence.json">JSON</a> · <a href="/ai-influence/data/README.md">CSV downloads and field guide</a></p></section>
        <h2>Four questions this tool helps you trace</h2>
        <div class="grid4">
          <a class="q" href="#/money"><strong>Who funds AI research and advocacy?</strong><span>${c('money')} money and in-kind records, each with payer, recipient, status and source.</span></a>
          <a class="q" href="#/lobbying"><strong>Who tries to shape a particular rule?</strong><span>${c('lobbying')} lobbying filings and ${c('positions')} recorded positions on bills.</span></a>
          <a class="q" href="#/evaluators"><strong>Who evaluates the companies being regulated, and who pays or supplies them?</strong><span>${c('evaluator_disclosures')} evaluator funding and in-kind disclosures.</span></a>
          <a class="q" href="#/harms"><strong>What harms are documented, and does the policy address them?</strong><span>${c('harms')} reported harms mapped to what a law does and doesn't cover.</span></a>
        </div>
        <h2>Start with the case study</h2>${D.cases.map(k => `<a class="q wide" href="#/cases/${esc(k.id)}"><strong>${esc(k.title)}</strong><span>${esc(k.question)}</span></a>`).join('')}
        <h2>How to read this</h2><ul class="read">${D.meta.reading_rules.map(x => `<li>${esc(x)}</li>`).join('')}</ul>`;
    },
    sources: () => listView('Sources and watchlist', `<p class="intro">Every place this tool takes records from: what it covers, whether it is a primary record or an index of other records, how it is updated, when we last checked it, and what it cannot establish. Indexes are used to find leads; factual claims link to original records.</p>`,
      'sources', [['kind', 'Source type', r => r.kind, 'source_kind'], ['check_result', 'Last check', r => r.check_result, 'check_result']], 'sources'),
    money: () => listView('Money', `<p class="intro">Grants, investments, contributions, contracts and in-kind support, kept as separate types. Each record keeps the payer, any recommending organization or intermediary, the recipient, the stated purpose and whether money was <em>recommended</em>, <em>awarded</em>, <em>paid</em>, <em>estimated</em> or <em>undisclosed</em>. Amounts are never added across types or statuses, and an unknown amount is shown as unknown, not zero.</p>`,
      'money', [['flow_type', 'Type of support', r => r.flow_type, 'flow_type'], ['status', 'Money status', r => r.status, 'money_status'], ...commonKeys], 'money records'),
    lobbying() {
      const pos = D.positions.filter(r => matches(r, params()));
      return listView('Lobbying & Bills', `<p class="intro">Official lobbying disclosures and recorded positions on bills. A lobbying report's total covers every issue in its period; this tool never assigns part of a total to one bill without a record that does so.</p>
        <p class="small">Bills tracked: ${D.bills.map(b => `<a href="#/record/${esc(b.id)}">${esc(b.jurisdiction)} ${esc(b.number)}</a>`).join(', ')}</p>`,
        'lobbying', [['type', 'Record type', r => r.type, 'lobbying_type'], ...commonKeys], 'lobbying records') +
        `<h2 id="positions">Recorded positions on bills</h2>${count(pos.length, D.positions.length, 'positions')}<div class="list">${pos.length ? pos.map(R.position).join('') : empty}</div>`;
    },
    evaluators: () => listView('Evaluators', `<p class="intro">Organizations that test or assess AI developers, and what they themselves disclose about who funds them or supplies them with model access, API credits or compute. A disclosure shows a relationship; it does not by itself show that an evaluation was influenced.</p>`,
      'evaluator_disclosures', commonKeys, 'evaluator disclosures'),
    harms: () => listView('Reported Harms', `<p class="intro">Documented harms and broader context, each mapped to whether a specific law addresses it. Entries from incident databases are <strong>reports, not findings</strong>, and do not measure how often something happens.</p>`,
      'harms', [['harm_type', 'Harm type', r => r.harm_type, 'harm_type'], ...commonKeys], 'reported harms'),
    cases: () => `<h1>Case Studies</h1>${D.cases.map(k => `<a class="q wide" href="#/cases/${esc(k.id)}"><strong>${esc(k.title)}</strong><span>${esc(k.question)}</span></a>`).join('')}`,
    changes() {
      const rows = [...D.changes].sort((a, b) => b.date.localeCompare(a.date));
      return `<h1>What Changed</h1><p class="intro">Every addition, correction and superseded record, newest first. A check that found nothing new is logged separately from a check that could not run.</p>
        <ol class="log">${rows.map(c => `<li id="${esc(c.id)}"><strong>${esc(c.date)}</strong> · ${pill(vlabel('change_type', c.type))} ${esc(c.note)}${(c.record_ids || []).length ? ` <span class="small">(${c.record_ids.map(link).join(', ')})</span>` : ''}</li>`).join('')}</ol>
        <h2>Source checks</h2><table class="tbl"><caption class="sr">Latest check per source</caption><thead><tr><th scope="col">Source</th><th scope="col">Checked</th><th scope="col">Result</th></tr></thead><tbody>
        ${D.sources.map(s => `<tr><th scope="row">${link(s.id)}</th><td>${fmtDate(s.checked_date)}</td><td>${esc(vlabel('check_result', s.check_result))}</td></tr>`).join('')}</tbody></table>`;
    },
    methodology: () => `<h1>Methodology</h1>${D.methodology.map(m => `<h2>${esc(m.heading)}</h2>${m.paragraphs.map(p => `<p>${esc(p)}</p>`).join('')}`).join('')}`,
    gaps: () => `<h1>Research gaps</h1><p class="intro">Questions this dataset cannot answer yet, stated neutrally. A gap is not evidence either way.</p><ul class="read">${D.gaps.map(g => `<li id="${esc(g.id)}"><strong>${esc(g.topic)}:</strong> ${esc(g.gap)}${g.next_step ? ` <span class="muted">Next step: ${esc(g.next_step)}</span>` : ''}</li>`).join('')}</ul>`,
  };
  function caseView(id) {
    const k = D.cases.find(c => c.id === id); if (!k) return notFound(id);
    const bill = byId.get(k.bill);
    const evts = D.events.filter(e => e.case === id).sort((a, b) => a.date.localeCompare(b.date));
    const f = params(), shown = evts.filter(e => matches(e, f));
    const pos = D.positions.filter(p => p.bill === k.bill);
    return `<p class="crumbs"><a href="#/cases">Case Studies</a> ›</p><h1>${esc(k.title)}</h1><p class="lead">${esc(k.question)}</p>
      <div class="note">${k.summary.map(p => `<p>${esc(p)}</p>`).join('')}</div>
      <h2>What the law covers, and what it doesn't</h2>
      <dl class="facts wide"><dt>Applies to</dt><dd>${esc(bill.scope.applies_to)}</dd><dt>Does not apply to</dt><dd>${esc(bill.scope.does_not_apply_to)}</dd><dt>Training a frontier model vs running a local model</dt><dd>${esc(bill.scope.local_model_note)}</dd></dl>${cites(bill.scope)}
      <h2>Bill versions</h2><table class="tbl"><caption class="sr">Official versions of ${esc(bill.number)}</caption><thead><tr><th scope="col">Date</th><th scope="col">Version</th><th scope="col">Who it covered (thresholds and scope)</th></tr></thead><tbody>
      ${bill.versions.map(v => `<tr id="${esc(v.id)}"><td>${esc(v.date)}</td><td><a href="${esc(v.url)}" rel="noopener" target="_blank">${esc(v.label)}</a></td><td>${esc(v.scope_text)}${v.verification !== 'verified' ? ` ${pill(vlabel('verification', v.verification), 'v-' + v.verification)}` : ''}</td></tr>`).join('')}</tbody></table>
      <h2>Timeline</h2>${filterBar(evts, [['type', 'Event type', r => r.type, 'event_type'], ['verification', 'Verification status', r => r.verification, 'verification']])}${count(shown.length, evts.length, 'events')}
      <div class="list">${shown.length ? shown.map(R.event).join('') : empty}</div>
      <h2>Positions recorded</h2><div class="list">${pos.map(R.position).join('') || '<p class="muted">None recorded.</p>'}</div>
      <h2>Competing explanations for major changes</h2>${(k.competing_explanations || []).map(x => `<div class="card"><h3>${esc(x.change)}</h3><ul>${x.explanations.map(e => `<li>${esc(e.explanation)} <span class="small">(${e.citations.map(c => `<a href="${esc(c.url)}" rel="noopener" target="_blank">${esc(c.title)}</a>`).join(', ')})</span></li>`).join('')}</ul>${x.attribution ? `<p class="small">${pill(vlabel('attribution', x.attribution), 'a-' + x.attribution)}</p>` : ''}</div>`).join('')}
      <h2>Entities checked and not found in this case</h2><p>${(k.no_role_found || []).map(x => `${link(x.entity)} <span class="muted">(${esc(x.note)})</span>`).join('; ') || 'None.'}</p>
      <h2>Open questions</h2><ul class="read">${(k.open_questions || []).map(q => `<li>${esc(q)}</li>`).join('')}</ul>`;
  }
  function recordView(id) {
    const r = byId.get(id); if (!r) return notFound(id);
    const t = TYPE_OF(id), coll = COLL[t];
    if (coll === 'cases') { location.hash = '#/cases/' + id; return ''; }
    if (coll === 'bills') return `<p class="crumbs"><a href="#/lobbying">Lobbying &amp; Bills</a> ›</p><h1>${esc(r.jurisdiction)} ${esc(r.number)}: ${esc(r.title)}</h1><p>${esc(r.status)}</p><p><a href="${esc(r.official_url)}" rel="noopener" target="_blank">Official bill record</a></p>${D.cases.filter(c => c.bill === id).map(c => `<p><a href="#/cases/${esc(c.id)}">Case study: ${esc(c.title)}</a></p>`).join('')}`;
    const related = ['money', 'lobbying', 'positions', 'evaluator_disclosures', 'harms', 'events'].flatMap(k => D[k].filter(x => x.id !== id && JSON.stringify(x).includes(`"${id}"`)).map(x => [k, x]));
    const back = {sources: 'sources', money: 'money', lobbying: 'lobbying', positions: 'lobbying', evaluator_disclosures: 'evaluators', harms: 'harms', events: 'cases', entities: ''}[coll];
    return `<p class="crumbs"><a href="#/${back}">${esc(back ? (document.querySelector(`[data-view="${back}"]`)?.textContent || back) : 'Overview')}</a> › <span class="muted">${esc(id)}</span></p>
      <h1 class="sr">${esc(r.name || r.title || (r.payer ? name(r.payer) + ' to ' + name(r.recipient) : r.entity ? name(r.entity) + ' on ' + name(r.bill) : r.evaluator ? name(r.evaluator) + ' disclosure' : id))}</h1>
      ${R[RENDER_FOR[coll]](r)}<p class="small">Permanent link: <code>https://danbeem.xyz/ai-influence/#/record/${esc(id)}</code></p>
      ${related.length ? `<h2>Records that mention this</h2><div class="list">${related.map(([k, x]) => R[RENDER_FOR[k]](x)).join('')}</div>` : ''}`;
  }
  const notFound = id => `<h1>Record not found</h1><p>No record has the ID <code>${esc(id)}</code>. It may have been renamed or superseded; check <a href="#/changes">What Changed</a>.</p>`;

  /* ---------- router ---------- */
  function render(focus = true) {
    const [path] = location.hash.replace(/^#/, '').split('?');
    const parts = (path || '/').split('/').filter(Boolean);
    let html, view = parts[0] || 'home';
    if (parts[0] === 'record' && parts[1]) html = recordView(decodeURIComponent(parts[1]));
    else if (parts[0] === 'cases' && parts[1]) { html = caseView(decodeURIComponent(parts[1])); view = 'cases'; }
    else html = (VIEWS[view] || (() => notFound(view)))();
    const active = document.activeElement, activeKey = active?.dataset?.k, pos = active?.selectionStart;
    app.innerHTML = html;
    for (const a of document.querySelectorAll('.views a')) a.toggleAttribute('aria-current', a.dataset.view === (parts[0] === 'record' ? COLL[TYPE_OF(decodeURIComponent(parts[1] || ''))] === 'sources' ? 'sources' : '' : view)), a.dataset.view === view && a.setAttribute('aria-current', 'page');
    wireFilters();
    if (activeKey) { const el = app.querySelector(`[data-k="${activeKey}"]`); if (el) { el.focus(); if (pos != null && el.setSelectionRange) try { el.setSelectionRange(pos, pos); } catch (_) {} } }
    else if (focus) { document.getElementById('main').focus({preventScroll: true}); window.scrollTo(0, 0); }
    const h1 = app.querySelector('h1'); document.title = (h1 ? h1.textContent + ' · ' : '') + 'AI Money & Influence | Dan Beem';
  }
  fetch(DATA_URL, {cache: 'no-cache'}).then(r => { if (!r.ok) throw new Error(r.status); return r.json(); }).then(data => {
    D = data;
    for (const k of ['entities', 'sources', 'bills', 'money', 'lobbying', 'positions', 'evaluator_disclosures', 'harms', 'events', 'cases', 'changes']) for (const r of D[k]) byId.set(r.id, r);
    window.addEventListener('hashchange', () => render(true));
    render(false);
  }).catch(() => { app.innerHTML = '<p>The dataset could not be loaded. You can still open <a href="/ai-influence/data/ai_influence.json">the JSON file</a> directly.</p>'; });
})();
