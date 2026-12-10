/* 2027 proposals workspace on /legislation/2027/: quick reference, research briefs and the bill-linking path.
   Data: ct_ltcop_proposals_2027.json (public research), the 2027 session file (verified bills only; the
   labeled test fixture with ?fixture=1), threads, tracker, act reference and research stats.
   On a local development server only, an optional extension script (/_local-review/review.js, never
   committed and excluded from the published site) may add a block to each section. Stores and sends nothing. */
(function () {
  'use strict';
  const FILES = {
    proposals: '/data/ct_ltcop_proposals_2027.json',
    tracker: '/data/ct_ltcop_legislative_tracker.json',
    threads: '/data/ct_ltcop_legislative_threads.json',
    acts: '/data/ct_ltcop_act_reference.json',
    stats: '/data/ct_legislative_research_stats.json',
    authorities: '/data/ct_ltc_authorities.json',
    testimony: '/data/testimony_by_proposal.json',
    analysis: '/data/fiscal_legislative_analysis_by_proposal.json',
    research: '/data/research_evidence_by_proposal.json',
  };
  const LOCAL_EXTENSION = '/_local-review/review.js';
  const FIXTURE_TESTIMONY = '/_dev/fixtures/testimony_by_proposal.test_fixture.json';
  const LOCAL_HOSTS = ['localhost', '127.0.0.1', '[::1]'];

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
  const txt = (s) => document.createTextNode(s);
  function parseDate(iso) { const [y, m, d] = iso.split('-').map(Number); return new Date(y, m - 1, d); }
  const niceDate = (iso) => (iso ? parseDate(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : '');

  async function load(url) {
    if (window.DanBeemData && typeof window.DanBeemData.loadJson === 'function') return window.DanBeemData.loadJson(url);
    const r = await fetch(url, { cache: 'no-store' });
    if (!r.ok) throw new Error(`Failed to load ${url}: ${r.status}`);
    return r.json();
  }
  async function loadQuiet(url) { try { return await load(url); } catch (e) { console.error('Proposal data failed to load', url, e); return null; } }

  /* The fixture is opt-in (?fixture=1) and always labeled. Shared with ct-session-tracker.js and the builder. */
  function sessionFile() {
    const main = document.getElementById('main-content');
    /* Test fixtures live in /_dev/, which the published site does not include; only a local server can use them. */
    const fixture = LOCAL_HOSTS.includes(location.hostname) && new URLSearchParams(location.search).get('fixture') === '1';
    const real = (main && main.getAttribute('data-session-file')) || '/data/ct_ltcop_bill_tracker_2027.json';
    const fx = (main && main.getAttribute('data-fixture-file')) || '/_dev/fixtures/ct_ltcop_bill_tracker_2027.test_fixture.json';
    return { url: fixture ? fx : real, fixture };
  }

  function loadLocalExtension() {
    if (!LOCAL_HOSTS.includes(location.hostname)) return Promise.resolve(null);
    return new Promise((resolve) => {
      const tag = document.createElement('script');
      tag.src = LOCAL_EXTENSION;
      tag.onload = async () => { const ext = window.CTLocalReview || null; try { if (ext && ext.init) await ext.init(); } catch (e) { console.error(e); } resolve(ext); };
      tag.onerror = () => { tag.remove(); resolve(null); };
      document.head.append(tag);
    });
  }


  /* Bills linked to each proposal, from the session file's bills[].proposals (verified bills only). */
  function billsByProposal(session) {
    const map = new Map();
    ((session && session.bills) || []).forEach((b) => (b.proposals || []).forEach((p) => {
      if (!map.has(p.id)) map.set(p.id, []);
      map.get(p.id).push({ bill: b, link: p });
    }));
    return map;
  }
  /* Effective status: the stored status, or what verified bill links imply when the stored one is behind. */
  function effectiveStatus(p, links) {
    if (p.status !== 'no_bill' || !links.length) return p.status;
    return links.some((x) => x.link.relation === 'whole' || x.link.relation === 'partial') ? 'bill_filed' : 'in_substitute';
  }

  function citationFor(p, ctx, links) {
    const bills = links.length ? links.map((x) => `${x.bill.bill} (${ctx.session.session.year})`).join(', ') : 'No bill identified';
    return `${p.number} ${p.title}. ${bills}. CT Long-Term Care Advocacy, 2027 proposals workspace, danbeem.xyz/legislation/2027/#${p.id} (last verified ${p.last_verified}). Independent research; not a Long Term Care Ombudsman Program position.`;
  }

  function render(ctx) {
    const box = document.getElementById('proposals');
    if (!box) return;
    const D = ctx.proposals;
    if (!D) { box.replaceChildren(el('p', { className: 'empty', text: 'The proposals workspace could not be loaded.' })); return; }
    const linksBy = billsByProposal(ctx.session);
    const statusMeta = (id) => D.proposal_statuses.find((s) => s.id === id) || { label: id, detail: '' };
    const levelMeta = (id) => D.method.crosswalk_levels.find((s) => s.id === id) || { label: id, detail: '' };
    const settingLabel = (id) => (D.settings.find((s) => s.id === id) || { label: id }).label;
    const areaLabel = (id) => (D.areas.find((a) => a.id === id) || { label: String(id) }).label;
    const topicName = (id) => ((ctx.tracker && ctx.tracker.topics.find((t) => t.id === id)) || { name: id }).name;
    const thread = (id) => ctx.threads && ctx.threads.threads.find((t) => t.id === id);
    const watch = (id) => ctx.tracker && ctx.tracker.bills_current.find((b) => b.id === id);
    const pastOrAct = (id) => (ctx.tracker && ctx.tracker.bills_past.find((b) => b.id === id)) || (ctx.acts && ctx.acts.acts.find((a) => a.id === id));
    const stat = (k) => ctx.stats && ctx.stats.stats.find((s) => s.key === k);
    const byId = new Map(D.proposals.map((p) => [p.id, p]));
    const ext = ctx.ext;

    // Filters
    const f = { q: el('input', { id: 'p-search', type: 'search', placeholder: 'Number, word or statute' }),
      setting: el('select', { id: 'p-setting' }, [el('option', { value: 'all', text: 'All settings' }), ...D.settings.map((s) => el('option', { value: s.id, text: s.label }))]),
      area: el('select', { id: 'p-area' }, [el('option', { value: 'all', text: 'All priority areas' }), ...D.areas.map((a) => el('option', { value: String(a.id), text: `${a.id}. ${a.label}` }))]),
      committee: el('select', { id: 'p-committee' }, [el('option', { value: 'all', text: 'All committees' })]),
      status: el('select', { id: 'p-status' }, [el('option', { value: 'all', text: 'All statuses' }), ...D.proposal_statuses.map((s) => el('option', { value: s.id, text: s.label }))]),
      coverage: el('select', { id: 'p-coverage' }, [el('option', { value: 'all', text: 'All coverage levels' }), ...D.method.crosswalk_levels.map((s) => el('option', { value: s.id, text: s.label }))]) };
    const committeesOf = (p) => [...new Set([...(p.committees_recent || []).map((c) => c.name), ...(linksBy.get(p.id) || []).map((x) => x.bill.committee)])];
    [...new Set(D.proposals.flatMap(committeesOf))].sort().forEach((c) => f.committee.append(el('option', { value: c, text: c })));
    const field = (id, label, input) => el('div', {}, [el('label', { for: id, text: label }), input]);
    const filterRow = el('div', { className: 'filter-grid' }, [field('p-search', 'Search', f.q), field('p-setting', 'Setting', f.setting),
      field('p-area', 'Priority area', f.area), field('p-committee', 'Committee', f.committee), field('p-status', 'Proposal status', f.status), field('p-coverage', 'Site coverage', f.coverage)]);
    const note = el('p', { className: 'microcopy result-note', id: 'p-result', 'aria-live': 'polite' });
    const tableBox = el('div', { id: 'p-table' });
    const briefsBox = el('div', { id: 'p-briefs' });

    const intro = [el('p', { className: 'notice warning', text: `${D.label} ${D.disclaimer}` })];
    if (ctx.fixture) intro.push(el('p', { className: 'notice error fixture-banner', role: 'note', text: 'TEST FIXTURE MODE: bills below come from a labeled test file, not the General Assembly. Remove ?fixture=1 from the address to see real data.' }));
    if (ext && ext.banner) intro.push(ext.banner());
    const counts = D.method.crosswalk_levels.map((l) => `${D.proposals.filter((p) => p.crosswalk.level === l.id).length} ${l.label.toLowerCase()}`).join(', ');
    if (D.session_note) intro.push(el('p', { className: 'microcopy session-note' }, [txt(`${D.session_note.text} `), link(D.session_note.url, 'Source')]));
    intro.push(el('p', { className: 'microcopy', text: `${D.proposals.length} proposals. Site coverage, rechecked ${niceDate(D.method.rechecked)}: ${counts}. A proposal shows "No bill identified" until a filed 2027 bill is verified on cga.ct.gov; numbers are never guessed.` }));

    function match(p) {
      const q = f.q.value.trim().toLowerCase();
      const st = effectiveStatus(p, linksBy.get(p.id) || []);
      const hay = [p.number, p.title, p.summary, p.question, p.affects, ...p.current_law.map((c) => `${c.citation} ${c.plain}`), ...p.federal.map((c) => `${c.citation} ${c.plain}`), ...p.ct_history.map((h) => h.text), ...(p.open_questions || []).map((q) => q.text), ...(linksBy.get(p.id) || []).map((x) => `${x.bill.bill} ${x.bill.title}`)].join(' ').toLowerCase();
      return (f.setting.value === 'all' || p.settings.includes(f.setting.value))
        && (f.area.value === 'all' || String(p.area) === f.area.value)
        && (f.committee.value === 'all' || committeesOf(p).includes(f.committee.value))
        && (f.status.value === 'all' || st === f.status.value)
        && (f.coverage.value === 'all' || p.crosswalk.level === f.coverage.value)
        && (!q || hay.includes(q));
    }

    const statusPill = (id) => el('span', { className: `status-pill pstatus-${id}`, title: statusMeta(id).detail, text: statusMeta(id).label });
    const levelPill = (id) => el('span', { className: `status-pill cover-${id}`, title: levelMeta(id).detail, text: levelMeta(id).label });
    const seeAlso = (p) => ((p.see_also || []).length ? el('div', { className: 'microcopy see-also' }, [txt('Cross-linked: '),
      ...p.see_also.flatMap((id, i) => { const o = byId.get(id); return o ? [i ? ' ' : '', el('a', { className: 'tag', href: `#${id}`, text: `${o.number} ${o.title.split(',')[0]}` })] : []; })]) : '');

    function billCell(p) {
      const links = linksBy.get(p.id) || [];
      if (!links.length) return el('div', { className: 'microcopy', text: 'No bill identified. Prefiling issues stay on the watch list.' });
      return el('ul', { className: 'bill-links' }, links.map(({ bill, link: l }) => el('li', {}, [
        bill.test_fixture ? el('span', { className: 'status-pill fixture-pill', text: 'TEST FIXTURE' }) : '',
        link(bill.bill_status_url, bill.bill), txt(` · ${(D.bill_relations.find((r) => r.id === l.relation) || { label: l.relation }).label}`),
        el('div', { className: 'microcopy', text: `${bill.latest_action}${bill.latest_action_date ? ` (${niceDate(bill.latest_action_date)})` : ''}` }),
        bill.next_deadline ? el('div', { className: 'microcopy' }, [txt(`Next confirmed deadline: ${niceDate(bill.next_deadline.date)}, ${bill.next_deadline.what} `), bill.next_deadline.source_url ? link(bill.next_deadline.source_url, 'source') : '']) : '',
      ])));
    }

    function drawTable(list) {
      if (!list.length) { tableBox.replaceChildren(el('p', { className: 'empty', text: 'No proposals match these filters. Clear a filter to see more.' })); return; }
      const table = el('table', { className: 'stack proposals-table' }, [
        el('caption', { text: `Quick reference: ${list.length} of ${D.proposals.length} proposals` }),
        el('thead', {}, [el('tr', {}, ['#', 'Proposal', 'Status and bills', 'Coverage', 'Links'].map((h) => el('th', { scope: 'col', text: h })))]),
        el('tbody', {}, list.map((p) => {
          const st = effectiveStatus(p, linksBy.get(p.id) || []);
          return el('tr', { 'data-proposal': p.id }, [
            el('th', { scope: 'row', text: p.number }),
            el('td', {}, [el('strong', { text: p.title }), el('div', { className: 'microcopy', text: areaLabel(p.area) }),
              el('div', {}, p.settings.map((s) => el('span', { className: 'tag', text: settingLabel(s) }))), seeAlso(p)]),
            el('td', {}, [statusPill(st), billCell(p)]),
            el('td', {}, [levelPill(p.crosswalk.level)]),
            el('td', {}, [el('div', {}, [link(`#${p.id}`, 'Research brief')]),
              el('button', { type: 'button', className: 'action-button secondary copy-btn', 'data-copy-proposal': p.id, text: 'Copy citation' }),
              el('div', { className: 'microcopy', text: `Last verified ${niceDate(p.last_verified)}` })]),
          ]);
        }))]);
      tableBox.replaceChildren(el('div', { className: 'table-scroll' }, [table]));
    }

    const refLink = (r) => {
      if (r.kind === 'thread') { const t = thread(r.ref); return link(`/legislation/#thread-${r.ref}`, `Storyline: ${t ? t.title : r.ref}`); }
      if (r.kind === 'watch') { const w = watch(r.ref); return link('/legislation/#tracker-title', `Watch list: ${w ? (w.short_title || w.title) : r.ref}`); }
      if (r.kind === 'topic') return link(`/legislation/#topic-${r.ref}`, `Topic: ${topicName(r.ref)}`);
      if (r.kind === 'law') return link(`/legislation/law/#${r.ref}`, `Law page: ${r.ref}`);
      if (r.kind === 'tool') return link(r.ref, 'Data tool');
      const b = pastOrAct(r.ref);
      return b ? link(b.bill_status_url || b.source_url, `${b.session} ${b.bill}${b.public_act ? ` (${b.public_act})` : ''}`) : txt(r.ref);
    };
    const section = (title, kind, body) => el('section', { className: `brief-block kind-${kind}`, 'data-part': kind }, [el('h4', { className: 'col-heading', text: title }), body]);
    const vMeta = (id) => (D.verification_levels || []).find((v) => v.id === id) || { label: id, detail: '' };
    const vBadge = (x) => (x && x.verification && x.verification !== 'verified')
      ? el('span', { className: `status-pill verify-${x.verification}`, title: vMeta(x.verification).detail, text: vMeta(x.verification).label.toLowerCase() === 'needs verification' ? 'needs verification' : vMeta(x.verification).label }) : '';
    const OUTCOMES = { enacted: 'Enacted law', not_enacted: 'Not enacted', background: 'Background' };
    const outcomePill = (h) => (h.outcome && OUTCOMES[h.outcome]) ? el('span', { className: `status-pill outcome-${h.outcome}`, text: OUTCOMES[h.outcome] }) : '';
    const citeList = (items, empty) => (items.length ? el('ul', { className: 'fact-list' }, items.map((c) => el('li', {}, [
      el('strong', { text: c.citation }), txt(`: ${c.plain} `), vBadge(c), txt(' '), el('span', { className: 'src' }, [link(c.url, 'Source'), txt(` · ${c.basis}`),
        ...(c.official_url && c.official_url !== c.url ? [txt(' · '), link(c.official_url, 'Official text')] : [])]),
      c.verification_note ? el('div', { className: 'microcopy verify-note', text: `Note: ${c.verification_note}` }) : '']))) : el('p', { className: 'microcopy', text: empty }));

    /* Past testimony, by proposal: only entries verified with a cga.ct.gov link are shown. Separate from 2027 bills. */
    const verifiedTestimony = (id) => ((ctx.testimony && ctx.testimony.by_proposal && ctx.testimony.by_proposal[id]) || [])
      .filter((t) => t.verification === 'verified' && t.cga_url && (ctx.testimony.test_fixture || /^https:\/\/([a-z0-9-]+\.)?cga\.ct\.gov\//.test(t.cga_url)));
    function pastTestimony(p) {
      const list = verifiedTestimony(p.id);
      if (!list.length) return el('p', { className: 'microcopy', text: 'No verified testimony link yet for this topic. Past testimony appears here once each entry is checked against its cga.ct.gov record.' });
      return el('ul', { className: 'fact-list' }, list.map((t) => el('li', {}, [
        ctx.testimony.test_fixture ? el('span', { className: 'status-pill fixture-pill', text: 'TEST FIXTURE' }) : '',
        el('strong', { text: `${t.year}${t.bill ? ` ${t.bill}` : ''}` }), txt(`: ${[t.author, t.organization].filter(Boolean).join(', ')}. Position as stated: ${t.position_stated}. `),
        t.filed_under ? txt(`Filed under ${t.filed_under}. `) : '',
        t.date ? txt(`${niceDate(t.date)}. `) : '', link(t.cga_url, 'Testimony on cga.ct.gov'),
        el('span', { className: 'microcopy', text: ` · verified ${niceDate(t.verified_date)}` }),
        t.note ? el('div', { className: 'microcopy testimony-note', text: `What the testimony says (summary): ${t.note}` }) : ''])));
    }

    /* Historical evidence: OFA fiscal notes and OLR analyses. Only verified entries with a direct cga.ct.gov PDF link are shown. */
    const verifiedAnalysis = (id) => ((ctx.analysis && ctx.analysis.by_proposal && ctx.analysis.by_proposal[id]) || [])
      .filter((a) => a.verification === 'verified' && /^https:\/\/(www\.)?cga\.ct\.gov\/.+\.pdf$/i.test(a.url || ''));
    function fiscalAnalysis(p) {
      const list = verifiedAnalysis(p.id);
      if (!list.length) return el('p', { className: 'microcopy', text: 'No verified fiscal or legislative analysis yet.' });
      return el('ul', { className: 'fact-list analysis-list' }, list.map((a) => el('li', {}, [
        el('span', { className: 'tag doc-type', text: a.doc_type }), txt(' '),
        el('strong', { text: `${a.year}${a.bill ? ` ${a.bill}` : ''}, ${a.bill_version}` }), txt(`. ${a.doc_date ? niceDate(a.doc_date) : 'Undated'}. `),
        el('div', { className: 'analysis-findings', text: a.findings }),
        (a.figures || []).length ? el('ul', { className: 'analysis-figures' }, a.figures.map((f) => el('li', { text: `${f.fiscal_year}: ${f.amount} (${f.level}${f.detail ? `; ${f.detail}` : ''})` }))) : '',
        el('div', { className: 'microcopy' }, [link(a.url, `${a.doc_type} on cga.ct.gov`), txt(` · ${a.pinpoint} · verified ${niceDate(a.verified_on)}`)])])));
    }

    /* Data and research: agency data and reports, federal datasets, studies and advocacy analyses. Only verified
       entries with caveats (and a denominator whenever a value is shown) are displayed. */
    const verifiedResearch = (id) => ((ctx.research && ctx.research.by_proposal && ctx.research.by_proposal[id]) || [])
      .filter((r) => r.verification === 'verified' && /^https:\/\//.test(r.url || '') && (r.caveats || []).length && (!r.value || r.denominator));
    function researchEvidence(p) {
      const list = verifiedResearch(p.id);
      if (!list.length) return el('p', { className: 'microcopy', text: 'No verified data or research yet.' });
      return el('ul', { className: 'fact-list research-list' }, list.map((r) => el('li', {}, [
        el('span', { className: 'tag source-type', text: r.source_type }), txt(' '),
        el('strong', { text: r.title }), txt(`. ${r.publisher}. ${r.period}.`),
        el('div', { className: 'research-finding', text: r.finding }),
        r.value ? el('div', { className: 'microcopy research-value', text: `Figure: ${r.value}. Denominator: ${r.denominator}.` }) : '',
        el('ul', { className: 'research-caveats' }, r.caveats.map((c) => el('li', { text: c }))),
        r.method ? el('div', { className: 'microcopy', text: r.method }) : '',
        el('div', { className: 'microcopy' }, [link(r.url, `Source: ${r.publisher}`), txt(` · ${r.pinpoint} · verified ${niceDate(r.verified_on)}`)])])));
    }

    function brief(p) {
      const links = linksBy.get(p.id) || [];
      const st = effectiveStatus(p, links);
      const stats = (p.stat_keys || []).map(stat).filter(Boolean);
      const billBlock = links.length ? el('ul', { className: 'fact-list' }, links.map(({ bill: b, link: l }) => el('li', {}, [
        b.test_fixture ? el('span', { className: 'status-pill fixture-pill', text: 'TEST FIXTURE' }) : '',
        el('strong', { text: `${b.bill}: ` }), txt(`${b.title} `), el('span', { className: 'microcopy', text: `(${(D.bill_relations.find((r) => r.id === l.relation) || { label: l.relation }).label}${l.provisions ? `; ${l.provisions}` : ''})` }),
        el('div', { className: 'microcopy', text: `Committee: ${b.committee}. Latest official action: ${b.latest_action}${b.latest_action_date ? `, ${niceDate(b.latest_action_date)}` : ''}.` }),
        b.next_deadline ? el('div', { className: 'microcopy', text: `Next confirmed deadline: ${niceDate(b.next_deadline.date)}, ${b.next_deadline.what}.` }) : el('div', { className: 'microcopy', text: 'Next deadline: none confirmed yet.' }),
        el('div', { className: 'microcopy link-row' }, [link(b.bill_status_url, 'CGA bill history'),
          ...(b.versions || []).flatMap((v) => [txt(' · '), link(v.url, `Text: ${v.label}`)]),
          ...(b.hearing ? [txt(' · '), link(b.hearing.url, `Hearing ${niceDate(b.hearing.date)}`)] : []),
          ...(b.testimony_url ? [txt(' · '), link(b.testimony_url, 'Testimony')] : []),
          ...(b.olr_url ? [txt(' · '), link(b.olr_url, 'OLR analysis')] : [txt(' · OLR analysis: not yet published')]),
          ...(b.ofa_url ? [txt(' · '), link(b.ofa_url, 'OFA fiscal note')] : [txt(' · OFA fiscal note: not yet published')])]),
        (b.action_history || []).length ? el('details', { className: 'microcopy' }, [el('summary', { text: `Action history (${b.action_history.length})` }),
          el('ol', {}, b.action_history.map((a) => el('li', { text: `${niceDate(a.date)}: ${a.action}` })))]) : '',
        el('div', { className: 'microcopy', text: `Bill entry last verified ${niceDate(b.last_verified || ctx.session.report.status_as_of)}.` }),
      ]))) : el('p', { className: 'microcopy', text: 'No 2027 bill identified. When one is filed, add the proposal id to the bill in the 2027 session file (see the runbook); this page then shows it here.' });
      const det = el('details', { className: 'card proposal-brief', id: p.id }, [
        el('summary', {}, [el('span', { className: 'brief-num', text: p.number }), el('span', { className: 'brief-title', text: p.title }), statusPill(st), levelPill(p.crosswalk.level)]),
        el('div', { className: 'brief-body' }, [
          section('Issue summary', 'summary', el('div', {}, [p.problem ? el('p', { className: 'issue-problem' }, [el('strong', { text: 'The problem: ' }), txt(p.problem)]) : '', el('p', { className: 'issue-summary', text: p.summary }), el('p', { className: 'thread-question', text: p.question }), el('p', { text: `Who it affects: ${p.affects}` }),
            el('p', { className: 'microcopy' }, [txt(`Settings: ${p.settings.map(settingLabel).join(', ')}. Priority area ${p.area}: ${areaLabel(p.area)}. Topics: `),
              ...p.topics.flatMap((t, i) => [i ? ', ' : '', link(`/legislation/#topic-${t}`, topicName(t))])]),
            seeAlso(p)])),
          section('What the site already covers', 'crosswalk', el('div', {}, [el('p', {}, [levelPill(p.crosswalk.level), txt(` ${p.crosswalk.note}`)]),
            el('ul', { className: 'fact-list' }, p.crosswalk.refs.map((r) => el('li', {}, [refLink(r)])))])),
          section('Current law (Connecticut)', 'current-law', citeList(p.current_law, 'No controlling Connecticut text verified yet.')),
          section('Federal baseline', 'federal', citeList(p.federal || [], 'No federal provision identified for this question.')),
          section('Connecticut bill and act history', 'history', p.ct_history.length ? el('ul', { className: 'fact-list' }, p.ct_history.map((h) => { const b = h.ref && pastOrAct(h.ref); const u = (b && (b.bill_status_url || b.source_url)) || h.url; return el('li', {}, [outcomePill(h), txt(`${h.text} `), vBadge(h), txt(' '), u ? el('span', { className: 'src' }, [link(u, 'Source')]) : '']); })) : el('p', { className: 'microcopy', text: 'No earlier Connecticut bill found on this question.' })),
          section('Pending 2027 bills', 'pending', el('div', {}, [billBlock, (!links.length && p.filing_check) ? el('p', { className: 'microcopy filing-check' }, [txt(`${p.filing_check.text} `), link(p.filing_check.url, 'CGA bill status')]) : ''])),
          section('Competing views', 'views', (p.competing_views || []).length ? el('ul', { className: 'fact-list' }, p.competing_views.map((v) => el('li', {}, [txt(`${v.text} `), link(v.source_url, 'Source')]))) : el('p', { className: 'microcopy', text: 'Not yet researched from hearing testimony. Listed as a gap rather than guessed.' })),
          section('Relevant data', 'data', stats.length ? el('ul', { className: 'fact-list' }, stats.map((s) => el('li', {}, [el('strong', { text: s.display }), txt(` ${s.label} (${s.period}). `), el('span', { className: 'src', text: `${s.source}. ${s.caveat || ''}` })]))) : el('p', { className: 'microcopy', text: 'No site statistic fits this question yet.' })),
          section('Reading list', 'reading', el('ul', { className: 'fact-list' }, p.reading.map((r) => el('li', {}, [link(r.url, r.title), r.official ? '' : el('span', { className: 'tag', text: 'Unofficial copy' }), txt(` ${r.why}`),
            (r.source_type || r.pinpoint) ? el('div', { className: 'microcopy reading-meta', text: [r.source_type && `Type: ${r.source_type}`, r.pinpoint && `Pinpoint: ${r.pinpoint}`, r.date && `Date: ${r.date}`, r.scope && `Scope: ${r.scope}`].filter(Boolean).join(' · ') }) : ''])))),
          section('Open research questions', 'open-questions', el('ul', { className: 'fact-list' }, (p.open_questions || []).map((q) => el('li', {}, [el('span', { className: `tag oq-${q.kind}`, text: { research: 'Research', implementation: 'Implementation', verification: 'Needs verification' }[q.kind] || q.kind }), txt(` ${q.text}`)])))),
          section('Past testimony (public record)', 'past-testimony', pastTestimony(p)),
          section('Historical evidence: Fiscal and Legislative Analysis', 'fiscal-analysis', el('div', {}, [el('p', { className: 'microcopy', text: 'Office of Fiscal Analysis notes and Office of Legislative Research analyses on earlier bills. Each entry names the bill version it covers; findings are summarized for this site.' }), fiscalAnalysis(p)])),
          section('Data and research', 'research-evidence', el('div', {}, [el('p', { className: 'microcopy', text: 'Public data, agency reports and published research on this topic. Each figure shows its period and denominator, and caveats say what it does not show. Analyses by advocacy organizations are labeled. Research context only, not a legal finding about any home.' }), researchEvidence(p)])),
          ext && ext.render ? ext.render(p) : '',
          el('details', { className: 'microcopy' }, [el('summary', { text: 'Change log' }), el('ol', {}, (p.history || []).map((h) => el('li', { text: `${h.date}: ${h.change}` })))]),
          el('div', { className: 'action-row' }, [el('button', { type: 'button', className: 'action-button secondary copy-btn', 'data-copy-proposal': p.id, text: 'Copy citation' }),
            link(`/legislation/?start=proposal:${p.id}#testimony-builder`, 'Draft testimony from this proposal'),
            el('span', { className: 'microcopy', text: `Last verified ${niceDate(p.last_verified)}` })]),
        ]),
      ]);
      return det;
    }

    const briefs = new Map(D.proposals.map((p) => [p.id, brief(p)]));
    function draw() {
      const list = D.proposals.filter(match);
      note.textContent = `${list.length} of ${D.proposals.length} proposals shown.`;
      drawTable(list);
      briefs.forEach((node, id) => { node.hidden = !list.some((p) => p.id === id); });
    }
    briefsBox.replaceChildren(el('h3', { text: 'Research briefs' }), el('p', { className: 'microcopy', text: 'Each brief separates current law, earlier proposals, pending bills and evidence gaps. Open a brief or link to it with its number, for example #p27-6-3.' }), ...briefs.values());
    box.replaceChildren(...intro, filterRow, note, tableBox, briefsBox);
    Object.values(f).forEach((n) => n.addEventListener('input', draw));
    box.addEventListener('click', (e) => {
      const b = e.target.closest('[data-copy-proposal]');
      if (!b) return;
      const p = byId.get(b.getAttribute('data-copy-proposal'));
      copy(citationFor(p, ctx, linksBy.get(p.id) || []));
    });
    draw();

    function follow() {
      const id = decodeURIComponent(location.hash.slice(1));
      const node = briefs.get(id);
      if (!node) return;
      if (node.hidden) { Object.values(f).forEach((n) => { n.value = n.tagName === 'INPUT' ? '' : 'all'; }); draw(); }
      node.open = true;
      node.scrollIntoView({ block: 'start' });
      node.querySelector('summary').focus({ preventScroll: true });
      /* Sections above (the bill list) can finish rendering after this; settle on the section once more. */
      setTimeout(() => node.scrollIntoView({ block: 'start' }), 400);
    }
    follow();
    window.addEventListener('hashchange', follow);
  }

  let toastTimer;
  async function copy(text) {
    const t = document.getElementById('toast');
    let ok = true;
    try { await navigator.clipboard.writeText(text); } catch (_) {
      const area = el('textarea', { 'aria-label': 'Copy this text' }); area.value = text; document.body.append(area); area.select();
      try { ok = document.execCommand('copy'); } catch (__) { ok = false; } area.remove();
    }
    if (t) { t.textContent = ok ? 'Citation copied' : 'Copy failed. Select the text and copy it.'; t.classList.add('show'); clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('show'), 2200); }
  }

  async function init() {
    if (!document.getElementById('proposals')) return;
    const sf = sessionFile();
    const entries = await Promise.all(Object.entries(FILES).map(async ([k, url]) => [k, await loadQuiet(url)]));
    const ctx = Object.fromEntries(entries);
    ctx.session = await loadQuiet(sf.url);
    ctx.fixture = sf.fixture;
    ctx.testimony = sf.fixture ? (await loadQuiet(FIXTURE_TESTIMONY)) : ctx.testimony;
    ctx.ext = await loadLocalExtension();
    try { render(ctx); } catch (e) { console.error('Proposals render failed', e); }
  }

  window.CTProposals2027 = { sessionFile, billsByProposal, effectiveStatus };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
