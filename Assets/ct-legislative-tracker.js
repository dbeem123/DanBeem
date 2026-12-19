/* Connecticut Long-Term Care Legislative Tracker. Reads two /data files through the shared loader. */
(function () {
  'use strict';
  const TRACKER_URL = '/data/ct_ltcop_legislative_tracker.json';
  const STATS_URL = '/data/ct_legislative_research_stats.json';
  const DAY = 86400000;

  function el(tag, attrs, children) {
    const node = document.createElement(tag);
    Object.entries(attrs || {}).forEach(([k, v]) => {
      if (v === null || v === undefined || v === false) return;
      if (k === 'text') node.textContent = v;
      else if (k === 'className') node.className = v;
      else node.setAttribute(k, v);
    });
    (children || []).forEach((c) => { if (c !== null && c !== undefined && c !== '') node.append(c); });
    return node;
  }
  const link = (href, text) => el('a', { href, text });
  function parseDate(iso) { const [y, m, d] = iso.split('-').map(Number); return new Date(y, m - 1, d); }
  function niceDate(iso) {
    if (!iso) return '';
    return parseDate(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
  }
  function today() { const t = new Date(); return new Date(t.getFullYear(), t.getMonth(), t.getDate()); }

  async function load(url) {
    if (window.DanBeemData && typeof window.DanBeemData.loadJson === 'function') return window.DanBeemData.loadJson(url);
    const r = await fetch(url, { cache: 'no-store' });
    if (!r.ok) throw new Error(`Failed to load ${url}: ${r.status}`);
    return r.json();
  }

  let toastTimer;
  function toast(msg) {
    const t = document.getElementById('toast');
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove('show'), 2200);
  }
  async function copyText(text) {
    try {
      await navigator.clipboard.writeText(text);
      toast('Copied with source');
    } catch (_) {
      const area = el('textarea', { 'aria-label': 'Copy this text' });
      area.value = text;
      document.body.append(area);
      area.select();
      let ok = false;
      try { ok = document.execCommand('copy'); } catch (_) { ok = false; }
      area.remove();
      toast(ok ? 'Copied with source' : 'Copy failed. Select the text and copy it.');
    }
  }

  function renderSession(data) {
    const s = data.session;
    const start = parseDate(s.convenes), end = parseDate(s.adjourns), now = today();
    let headline, sub;
    if (now < start) {
      const days = Math.round((start - now) / DAY);
      headline = `${days} days`;
      sub = `until the ${s.year} session convenes`;
    } else if (now <= end) {
      headline = `Day ${Math.round((now - start) / DAY) + 1}`;
      sub = `of the ${s.year} session; ${Math.round((end - now) / DAY)} days to adjournment`;
    } else {
      headline = 'Adjourned';
      sub = `The ${s.year} regular session has ended`;
    }
    const tile = (label, value, subText) => el('div', { className: 'summary-card' }, [
      el('span', { className: 'summary-label', text: label }), el('strong', { text: value }), subText ? el('div', { className: 'microcopy', text: subText }) : '']);
    document.getElementById('session-banner').replaceChildren(
      tile(`${s.year} session`, headline, sub),
      tile('Convenes', niceDate(s.convenes), s.type),
      tile('Adjourns by', niceDate(s.adjourns), 'Constitutional deadline'),
      tile('Bills tracked', String(data.bills_current.filter((b) => b.bill).length), `${data.bills_current.filter((b) => !b.bill).length} issues on the watch list`));
    document.getElementById('disclaimer').textContent = data.disclaimer;
  }

  function statusChip(statuses, id) {
    const st = statuses.find((x) => x.id === id) || { label: id };
    return el('span', { className: `status-pill status-${id}`, title: st.detail || '', text: st.label });
  }
  const topicName = (data, id) => (data.topics.find((t) => t.id === id) || { name: id }).name;
  const allBills = (data) => new Map([...data.bills_past, ...data.bills_current].map((b) => [b.id, b]));

  function fillSelect(select, options) {
    options.forEach(([value, label]) => select.append(el('option', { value, text: label })));
  }

  let byRef = new Map();
  let threadList = [];
  let legCtx = null;
  const threadText = (id) => (byRef.get(id) || []).map((th) => `${th.title} ${th.summary}`).join(' ');
  const chips = (id) => (window.CTLegThreads ? window.CTLegThreads.partOfChips(byRef, id) : '');

  function currentRows(data) {
    const q = document.getElementById('bill-search').value.trim().toLowerCase();
    const topic = document.getElementById('bill-topic').value;
    const status = document.getElementById('bill-status').value;
    return data.bills_current.filter((b) => (topic === 'all' || b.topics.includes(topic))
      && (status === 'all' || b.status === status)
      && (!q || [b.bill, b.title, b.summary, b.public_act, threadText(b.id)].join(' ').toLowerCase().includes(q)));
  }

  function threadMatches(q) {
    if (!q) return '';
    const hits = threadList.filter((th) => `${th.title} ${th.summary} ${th.question}`.toLowerCase().includes(q));
    return hits.length ? el('p', { className: 'microcopy thread-hits' }, [document.createTextNode('Storylines matching your search: '),
      ...hits.flatMap((th, i) => [i ? ', ' : '', link(`#thread-${th.id}`, th.title)])]) : '';
  }

  function renderCurrent(data) {
    const rows = currentRows(data);
    const lookup = allBills(data);
    const box = document.getElementById('current-bills');
    const hits = threadMatches(document.getElementById('bill-search').value.trim().toLowerCase());
    if (!rows.length) { box.replaceChildren(el('p', { className: 'empty', text: 'No bills match these filters.' }), hits); return; }
    const body = rows.map((b) => el('tr', {}, [
      el('th', { scope: 'row' }, [
        el('div', { text: b.bill ? b.bill : 'Watch list' }),
        b.public_act ? el('div', { className: 'microcopy', text: b.public_act }) : '',
      ]),
      el('td', {}, [
        el('strong', { text: b.title }),
        el('div', { className: 'microcopy', text: b.summary }),
        el('div', {}, b.topics.map((t) => el('span', { className: 'tag', text: topicName(data, t) }))),
        (b.related || []).length ? el('div', { className: 'microcopy' }, [document.createTextNode('Related: '),
          ...b.related.flatMap((id, i) => { const r = lookup.get(id); return r ? [i ? ', ' : '', link(r.bill_status_url, `${r.session} ${r.bill}`)] : []; })]) : '',
        chips(b.id),
        legCtx && window.CTLegThreads && window.CTLegThreads.proposalChipsFor ? window.CTLegThreads.proposalChipsFor(legCtx, b.id) : '',
      ]),
      el('td', {}, [statusChip(data.statuses, b.status), b.last_action ? el('div', { className: 'microcopy', text: `${b.last_action}${b.last_action_date ? ` (${niceDate(b.last_action_date)})` : ''}` }) : '']),
      el('td', {}, [b.bill_status_url ? link(b.bill_status_url, 'Bill status') : el('span', { className: 'microcopy', text: 'No bill yet' })]),
    ]));
    const table = el('table', { className: 'stack' }, [
      el('caption', { text: `${rows.length} shown` }),
      el('thead', {}, [el('tr', {}, ['Bill', 'What it would do', 'Status', 'Links'].map((h) => el('th', { scope: 'col', text: h })))]),
      el('tbody', {}, body)]);
    box.replaceChildren(el('div', { className: 'table-scroll' }, [table]), hits);
  }

  function citation(s) { return `${s.display} ${s.label} (${s.period}). Source: ${s.source}. ${s.caveat}`.replace(/\s+/g, ' ').trim(); }

  /* Topic browser: one topic at a time, tabs with arrow keys, deep links #topic-<id>. */
  function selectTopic(id, opts) {
    const o = opts || {};
    const tabs = [...document.querySelectorAll('#topic-nav [role="tab"]')];
    const tab = tabs.find((t) => t.getAttribute('data-topic') === id);
    if (!tab) return false;
    tabs.forEach((t) => {
      const on = t === tab;
      t.setAttribute('aria-selected', on ? 'true' : 'false');
      t.tabIndex = on ? 0 : -1;
      document.getElementById(t.getAttribute('aria-controls')).hidden = !on;
    });
    if (o.focus) tab.focus();
    if (o.hash && location.hash !== `#topic-${id}`) history.replaceState(null, '', `#topic-${id}`);
    if (o.scroll) document.getElementById(`topic-${id}`).scrollIntoView({ block: 'start' });
    return true;
  }

  function renderTopics(data, stats, ctx) {
    const T = window.CTLegThreads;
    const byKey = new Map(stats.stats.map((s) => [s.key, s]));
    const nav = document.getElementById('topic-nav');
    nav.replaceChildren(...data.topics.map((t, i) => el('button', {
      type: 'button', className: 'mode-button topic-tab', role: 'tab', id: `tab-${t.id}`, 'data-topic': t.id,
      'aria-controls': `topic-${t.id}`, 'aria-selected': i ? 'false' : 'true', tabindex: i ? '-1' : '0', text: t.name })));
    nav.addEventListener('click', (e) => { const b = e.target.closest('[role="tab"]'); if (b) selectTopic(b.getAttribute('data-topic'), { hash: true }); });
    nav.addEventListener('keydown', (e) => {
      const tabs = [...nav.querySelectorAll('[role="tab"]')];
      const i = tabs.indexOf(document.activeElement);
      if (i < 0) return;
      const next = { ArrowRight: i + 1, ArrowDown: i + 1, ArrowLeft: i - 1, ArrowUp: i - 1, Home: 0, End: tabs.length - 1 }[e.key];
      if (next === undefined) return;
      e.preventDefault();
      selectTopic(tabs[(next + tabs.length) % tabs.length].getAttribute('data-topic'), { focus: true, hash: true });
    });
    const heading = (text) => el('h4', { className: 'col-heading', text });
    document.getElementById('topics').replaceChildren(...data.topics.map((t, i) => {
      const cards = t.stat_keys.map((k) => byKey.get(k)).filter(Boolean).map((s) => el('div', { className: 'summary-card stat-card' }, [
        el('strong', { text: s.display }),
        el('p', { className: 'stat-label', text: s.label }),
        el('div', { className: 'microcopy' }, [document.createTextNode(`${s.period}. `), s.link ? link(s.link, s.source) : document.createTextNode(s.source)]),
        el('button', { type: 'button', className: 'action-button secondary copy-btn', 'data-copy': citation(s), text: 'Copy for testimony' }),
      ]));
      const facts = (t.context_facts || []).map((f) => el('li', {}, [document.createTextNode(`${f.text} `), el('span', { className: 'src' }, [link(f.source_url, f.source_title)])]));
      const background = (t.background || []).map((b) => el('li', {}, [el('strong', { className: 'bg-year', text: String(b.year) }),
        document.createTextNode(` ${b.label}. ${b.summary} `), el('span', { className: 'src' }, [link(b.source_url, 'Source')])]));
      return el('article', { className: 'card topic', id: `topic-${t.id}`, role: 'tabpanel', 'aria-labelledby': `tab-${t.id}`, tabindex: '0', hidden: i ? 'hidden' : null }, [
        el('h3', { text: t.name }),
        el('p', { text: t.why }),
        cards.length ? el('div', { className: 'summary-grid' }, cards) : '',
        facts.length ? el('ul', { className: 'fact-list' }, facts) : '',
        ((cmp) => (cmp ? el('div', { className: 'topic-block' }, [cmp]) : ''))(T ? T.comparisonFor(t.id, ctx) : ''),
        el('div', { className: 'topic-block' }, [heading('Background before 2021'),
          background.length ? el('ul', { className: 'fact-list background-list' }, background) : el('p', { className: 'microcopy', text: 'None recorded yet.' })]),
        el('div', { className: 'topic-block' }, [heading('History 2021–2027'), T ? T.historyFor(t.id, ctx) : '']),
        el('div', { className: 'topic-block' }, [heading('Storylines in this topic'), T ? T.threadsForTopic(t.id, ctx) : '']),
        el('div', { className: 'topic-block' }, [heading('2027 proposals in this topic'), T && T.proposalsForTopic ? T.proposalsForTopic(t.id, ctx) : '']),
        el('div', { className: 'two-col' }, [
          el('div', {}, [heading('Questions testimony can address'), el('ul', {}, t.questions.map((q) => typeof q === 'string' ? el('li', { text: q }) : el('li', {}, [link(q.link, q.text)])))]),
          el('div', {}, [
            (t.tool_links || []).length ? heading('Data tools') : '',
            (t.tool_links || []).length ? el('ul', {}, t.tool_links.map((x) => el('li', {}, [link(x.url, x.title)]))) : '',
          ]),
        ]),
      ]);
    }));
    if (data.notes && data.notes.denominators) document.getElementById('topics').append(el('p', { className: 'microcopy', text: data.notes.denominators }));
    document.getElementById('topics').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-copy]');
      if (btn) copyText(btn.getAttribute('data-copy'));
    });
  }

  function followHash() {
    const h = decodeURIComponent(location.hash.slice(1));
    if (h.startsWith('topic-')) { selectTopic(h.slice(6), { scroll: true }); return; }
    const target = h && document.getElementById(h);
    if (target && h.startsWith('thread-')) target.scrollIntoView({ block: 'start' });
  }

  function renderCommittees(data) {
    const c = data.committees;
    const box = document.getElementById('committee-leadership');
    if (!box) return;
    if (!c || !(c.list || []).length) { box.hidden = true; return; }
    const who = (m) => `${m.chamber === 'Senate' ? 'Sen.' : 'Rep.'} ${m.name}${m.party ? ` (${m.party})` : ''}`;
    document.getElementById('committees-label').textContent = c.label;
    document.getElementById('committee-list').replaceChildren(...c.list.map((cm) => el('article', { className: 'card committee-card', id: `committee-${cm.id}` }, [
      el('h4', {}, [link(cm.url, `${cm.name} Committee`)]),
      el('dl', {}, [
        el('dt', { text: `Co-chairs (${c.leadership_session})` }), el('dd', { text: cm.co_chairs.map(who).join('; ') }),
        el('dt', { text: `Ranking members (${c.leadership_session})` }), el('dd', { text: cm.ranking_members.map(who).join('; ') }),
      ]),
      cm.news_2027 ? el('div', { className: 'microcopy', text: `2027: ${cm.news_2027}` }) : '',
      el('div', { className: 'src' }, [link(cm.url, 'cga.ct.gov committee page'), document.createTextNode(` · checked ${niceDate(cm.checked_date)}`)]),
    ])));
    const note = document.getElementById('committees-note');
    note.replaceChildren(document.createTextNode(c.note));
    if (c.news_2027) note.append(' ', document.createTextNode(c.news_2027.text), ' ', link(c.news_2027.source_url, c.news_2027.source_label));
  }

  function renderDates(data) {
    const now = today();
    const items = [
      { date: data.session.convenes, what: `${data.session.year} session convenes`, session: true },
      { date: data.session.adjourns, what: `${data.session.year} session must adjourn`, session: true },
      ...data.deadlines,
    ].sort((a, b) => a.date.localeCompare(b.date));
    document.getElementById('key-dates').replaceChildren(...items.map((d) => el('li', { className: `${d.session ? 'is-session' : ''} ${d.end_date ? 'is-window' : ''} ${parseDate(d.end_date || d.date) < now ? 'is-past' : ''}`.replace(/\s+/g, ' ').trim() || null }, [
      el('div', { className: 'when', text: d.end_date ? `${niceDate(d.date)} to ${niceDate(d.end_date)}` : niceDate(d.date) }),
      el('div', {}, [document.createTextNode(d.what), d.source_url ? el('div', { className: 'src' }, [link(d.source_url, 'Source')]) : '']),
    ])));
  }

  function renderPast(data) {
    const session = document.getElementById('past-session').value;
    const topic = document.getElementById('past-topic').value;
    const outcome = document.getElementById('past-outcome').value;
    const rows = data.bills_past.filter((b) => (session === 'all' || b.session === session)
      && (topic === 'all' || b.topics.includes(topic))
      && (outcome === 'all' || (outcome === 'enacted' ? b.enacted : !b.enacted)))
      .sort((a, b) => String(b.session).localeCompare(String(a.session)) || String(a.bill).localeCompare(String(b.bill)));
    const box = document.getElementById('past-bills');
    if (!rows.length) { box.replaceChildren(el('p', { className: 'empty', text: 'No bills match these filters.' })); return; }
    const body = rows.map((b) => el('tr', {}, [
      el('th', { scope: 'row' }, [el('div', { text: `${b.session} ${b.bill}` }), el('div', { className: 'microcopy', text: b.public_act || '' })]),
      el('td', {}, [el('strong', { text: b.short_title || b.title }), el('div', { className: 'microcopy', text: b.summary }), b.short_title && b.short_title !== b.title ? el('div', { className: 'microcopy official-title', text: `Official title: ${b.title}` }) : '',
        el('div', {}, b.topics.map((t) => el('span', { className: 'tag', text: topicName(data, t) }))), chips(b.id)]),
      el('td', {}, [statusChip(data.statuses, b.enacted ? 'signed' : 'failed'), el('div', { className: 'microcopy', text: b.last_action || '' }),
        (b.key_dates || []).filter((k) => !/signed/i.test(k.what)).length ? el('ul', { className: 'microcopy' },
          b.key_dates.filter((k) => !/signed/i.test(k.what)).map((k) => el('li', { text: `${niceDate(k.date)}: ${k.what}` }))) : '']),
      el('td', {}, [link(b.bill_status_url, 'Bill status'), ...(b.sources || []).slice(0, 2).map((s) => el('div', { className: 'microcopy' }, [link(s.url, s.title)]))]),
    ]));
    const table = el('table', { className: 'stack' }, [
      el('caption', { text: `${rows.length} bills` }),
      el('thead', {}, [el('tr', {}, ['Bill', 'Summary', 'Outcome', 'Sources'].map((h) => el('th', { scope: 'col', text: h })))]),
      el('tbody', {}, body)]);
    box.replaceChildren(el('div', { className: 'table-scroll' }, [table]));
    const summary = document.querySelector('#past-details > summary');
    if (summary) summary.textContent = `Show ${rows.length} past bills`;
  }

  function renderHowTo(data, stats) {
    document.getElementById('howto').replaceChildren(...data.how_to.map((h) => el('article', { className: 'card' }, [
      el('h3', { text: h.title }), el('p', { text: h.text }), h.url ? el('p', {}, [link(h.url, 'Connecticut General Assembly')]) : ''])));
    document.getElementById('updated-note').textContent =
      `Bill list last updated ${niceDate(data.last_updated)}. Statistics computed ${stats.generated_at.slice(0, 10)} from data published on this site. ${data.maintained_by}`;
  }

  function csvDownload(data) {
    const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const head = ['session', 'bill', 'public_act', 'status', 'title', 'topics', 'last_action', 'bill_status_url'];
    const lines = [head.join(',')];
    data.bills_current.forEach((b) => lines.push([b.session, b.bill || 'watch list', b.public_act, b.status, b.title, b.topics.join('; '), b.last_action, b.bill_status_url].map(esc).join(',')));
    data.bills_past.forEach((b) => lines.push([b.session, b.bill, b.public_act, b.enacted ? 'signed' : 'failed', b.short_title || b.title, b.topics.join('; '), b.last_action, b.bill_status_url].map(esc).join(',')));
    const url = URL.createObjectURL(new Blob([lines.join('\r\n')], { type: 'text/csv' }));
    const a = el('a', { href: url, download: `ct-ltc-legislative-tracker-${data.last_updated}.csv` });
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  async function init() {
    let data, stats;
    try {
      [data, stats] = await Promise.all([load(TRACKER_URL), load(STATS_URL)]);
    } catch (error) {
      document.getElementById('tracker-note').replaceChildren(el('span', { className: 'notice error', text: `The tracker data could not be loaded (${error.message}).` }));
      return;
    }
    const topics = data.topics.map((t) => [t.id, t.name]);
    fillSelect(document.getElementById('bill-topic'), topics);
    fillSelect(document.getElementById('past-topic'), topics);
    fillSelect(document.getElementById('bill-status'), data.statuses.map((s) => [s.id, s.label]));
    fillSelect(document.getElementById('past-session'), [...new Set(data.bills_past.map((b) => b.session))].sort().reverse().map((s) => [s, s]));
    const billCount = data.bills_current.filter((b) => b.bill).length;
    document.getElementById('tracker-note').textContent = billCount
      ? `${billCount} ${data.session.year} bills tracked, plus issues on the watch list.`
      : `No ${data.session.year} bills have been filed yet. Bills are introduced once the session convenes; until then, the watch list shows issues likely to return.`;
    const T = window.CTLegThreads;
    const ctx = Object.assign({ tracker: data }, T ? await T.loadAll() : {});
    if (T && ctx.threads && ctx.threads.threads.some((th) => th.data_series)) {
      try { ctx.statewide = await T.load('/data/nursing_home_ct_statewide_context.json'); } catch (error) { console.error('Statewide data failed to load', error); }
    }
    if (T) { byRef = T.threadsByRef(ctx.threads); threadList = ctx.threads ? ctx.threads.threads : []; }
    legCtx = ctx;
    const steps = [
      () => renderSession(data), () => renderCommittees(data), () => renderCurrent(data), () => renderTopics(data, stats, ctx),
      () => T && T.renderThreads(ctx, copyText), () => T && T.renderActs(ctx), () => T && T.renderBuilder(ctx, stats, copyText),
      () => renderDates(data), () => renderPast(data), () => renderHowTo(data, stats)];
    steps.forEach((step) => { try { step(); } catch (error) { console.error('Legislative tracker render failed', error); } });
    followHash();
    window.addEventListener('hashchange', followHash);
    ['bill-search', 'bill-topic', 'bill-status'].forEach((id) => document.getElementById(id).addEventListener('input', () => renderCurrent(data)));
    ['past-session', 'past-topic', 'past-outcome'].forEach((id) => document.getElementById(id).addEventListener('input', () => renderPast(data)));
    document.getElementById('download-csv').addEventListener('click', () => csvDownload(data));
    document.getElementById('print-page').addEventListener('click', () => window.print());
    ['past-session', 'past-topic', 'past-outcome'].forEach((id) => document.getElementById(id).addEventListener('input', () => { document.getElementById('past-details').open = true; }));
    window.addEventListener('beforeprint', () => { document.getElementById('past-details').open = true; });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
