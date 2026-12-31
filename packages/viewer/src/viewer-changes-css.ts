/**
 * Styles of the "Changes" screens (`#/changes` and `#/change/<id>/<tab>`). Every class has the prefix `ch-` so nothing
 * else in the viewer is touched; the colors are the viewer's tokens (`var(--…)`), and the few the design uses that have no
 * token live in `#changes` as `--ch-*`. Nothing external: no fonts, no images.
 */
export const CHANGES_CSS = String.raw`
/* Changes */
/* The code boxes are also in Specifications and in the Tests of a feature. */
:is(#changes, #specs, #product, #contracts, #fidelity, #architecture) { --ch-code: #0B0E14; --ch-str: #A5D6A7; --ch-add: var(--good-bg); }
#changes { display: flex; flex-direction: column; gap: 20px; --ch-edge: #5B6580; --ch-blu-border: #33406B; }
#changes * { box-sizing: border-box; }
#changes h1 { font: 600 28px/1.2 var(--display); letter-spacing: -.01em; margin: 0; overflow-wrap: anywhere; }
#changes h2 { font: 600 17px var(--display); letter-spacing: -.01em; text-transform: none; color: var(--text); margin: 0; }
#changes h3 { font: 600 15px var(--display); letter-spacing: -.01em; margin: 0; }
#changes p { margin: 0; }
#changes a { text-decoration: none; } #changes a:hover { color: var(--sel-text); }
#changes .ch-col { display: flex; flex-direction: column; gap: 20px; min-width: 0; }
.ch-row { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 14px; }
.ch-sp { justify-content: space-between; }
.ch-card { border: 1px solid var(--border); border-radius: 12px; background: var(--card); padding: 18px; min-width: 0; }
.ch-stack { display: flex; flex-direction: column; gap: 10px; }
.ch-mid { color: var(--mid); } .ch-soft { color: var(--soft); } .ch-s { font-size: 13px; }
.ch-m { font: 12px var(--mono); overflow-wrap: anywhere; }
.ch-chip { display: inline-flex; align-items: center; gap: 6px; padding: 2px 10px; border: 1px solid var(--border2); border-radius: 999px; background: #121620; color: #C9CFDB; font: 500 12px var(--sans); white-space: nowrap; }
.ch-ok { color: var(--good); border-color: var(--good-border); } .ch-bad { color: var(--bad); border-color: var(--bad-border); }
.ch-att { color: var(--attention); border-color: var(--attention-border); } .ch-blu { color: var(--accent); border-color: var(--ch-blu-border); }
#changes button.ch-b, #changes a.ch-b { display: inline-flex; align-items: center; justify-content: center; gap: 8px; min-height: 32px; padding: 4px 12px; border: 1px solid var(--border2); border-radius: 8px; background: #151A25; color: var(--text); font: 450 13px/1.35 var(--sans); cursor: pointer; text-decoration: none; }
#changes button.ch-b:hover, #changes a.ch-b:hover { border-color: var(--border-hover); background: #1B2130; color: var(--text); }
#changes button.ch-b.on { background: var(--sel-bg); border-color: var(--primary); color: #FFFFFF; }
#changes button.ch-b.pri { background: var(--primary); border-color: var(--primary); color: #FFFFFF; }
#changes button.ch-b[disabled] { opacity: .5; cursor: default; }
:is(#changes, #specs, #product, #contracts, #fidelity, #architecture) button:focus-visible, #changes a:focus-visible, #changes input:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
.ch-tabs { display: flex; flex-wrap: wrap; gap: 4px; border-bottom: 1px solid var(--border); }
.ch-tabs a { padding: 10px 14px; border-bottom: 2px solid transparent; color: var(--mid); font-weight: 500; text-decoration: none; }
.ch-tabs a.on { color: #FFFFFF; border-color: var(--primary); }
.ch-tabs b { margin-left: 6px; color: var(--accent); font-weight: 600; } .ch-tabs b.warn, .ch-tiles b.warn { color: var(--attention); }
.ch-alert { border-color: var(--attention-border); } .ch-alert.ok { border-color: var(--good-border); } .ch-alert.bad { border-color: var(--bad-border); }
.ch-tiles { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 190px), 1fr)); gap: 12px; } .ch-tiles > div { display: flex; flex-direction: column; gap: 3px; padding: 12px 14px; border: 1px solid var(--border); border-radius: 10px; background: var(--ch-code); } .ch-tiles b { font: 600 22px/1.2 var(--display); }
.ch-twarn { color: var(--attention); } .ch-alt { display: flex; flex-direction: column; gap: 8px; } .ch-alt .sp-text { flex: 1 1 360px; margin: 0; } .ch-alt p { margin: 0; } #changes a.ch-chip { text-decoration: none; }
.ch-two { display: flex; flex-wrap: wrap; gap: 20px; align-items: flex-start; }
.ch-two > * { min-width: 0; }
.ch-verdict { border-color: var(--attention-border); } .ch-verdict.ok { border-color: var(--good-border); } .ch-verdict.wait { border-color: var(--border); } #changes .ch-verdict h2 { font-size: 20px; }
.ch-steps { margin: 0; padding: 0; list-style: none; counter-reset: st; } .ch-steps > li { counter-increment: st; position: relative; padding: 9px 0 9px 30px; border-top: 1px solid var(--border); } .ch-steps > li:before { content: counter(st); position: absolute; left: 0; top: 10px; width: 20px; height: 20px; border-radius: 50%; background: var(--border); color: var(--text); font: 600 12px/20px var(--sans); text-align: center; }
.ch-seg { display: flex; gap: 2px; height: 8px; margin: 4px 0; } .ch-seg i { display: block; min-width: 3px; border-radius: 3px; } .ch-made .ch-seg { height: 16px; }
.ch-key { display: inline-flex; align-items: center; gap: 6px; } .ch-key i { width: 10px; height: 10px; border-radius: 3px; flex: none; } .ch-key b { font-weight: 600; }
#ch-casebar:empty { display: none; } #ch-casebar .ch-sel { flex: 0 1 440px; max-width: 100%; min-width: 0; } #ch-tracebar .ch-sel { flex: 0 1 420px; max-width: 100%; min-width: 0; } .ch-pair { gap: 14px; } .ch-pair > * { flex: 1 1 400px; } #changes a.ch-cname { color: var(--text); font-weight: 600; text-decoration: none; } #changes a.ch-cname:hover { color: var(--accent); }
#changes .ch-crow { display: grid; grid-template-columns: minmax(0, 5fr) minmax(0, 3fr) auto; gap: 8px 16px; align-items: center; padding: 10px 6px; border-top: 1px solid var(--border); color: var(--text); overflow-wrap: anywhere; }
#changes .ch-steps details.tf, #changes .ch-tiles details.tf, #changes .ch-card > details.tf:only-child { border: 0; padding: 4px 0 0; margin: 0; } .ch-cmore > summary { padding: 6px 0; cursor: pointer; } .ch-tiles .ch-list { overflow-wrap: anywhere; }
@media (max-width: 640px) { #changes .ch-crow { grid-template-columns: minmax(0, 1fr); gap: 6px; } }
.ch-big { font: 600 30px/1.1 var(--display); font-variant-numeric: tabular-nums; }
.ch-bar { height: 8px; border-radius: 9px; background: var(--border); position: relative; overflow: hidden; }
.ch-bar i { display: block; height: 100%; border-radius: 9px; }
.ch-bar span { position: absolute; top: 0; width: 2px; height: 8px; background: #FFFFFF; }
.ch-tablecard { padding: 0; overflow-x: auto; }
.ch-t { width: 100%; min-width: 900px; border-collapse: separate; border-spacing: 0; }
.ch-t th { text-align: left; color: var(--soft); font-size: 13px; font-weight: 500; padding: 10px 12px; border-bottom: 1px solid var(--border); }
.ch-t td { padding: 12px; border-bottom: 1px solid var(--border); vertical-align: top; overflow-wrap: anywhere; }
.ch-t tbody tr:last-child td { border-bottom: 0; }
.ch-t tbody tr { cursor: pointer; } .ch-t tbody tr:hover td { background: #141925; }
.ch-t a.ch-title { color: var(--text); font-weight: 600; text-decoration: none; }
.ch-repo { border-top: 1px solid var(--border); padding: 6px 0; }
.ch-repo:first-of-type { border-top: 1px solid var(--border); }
#changes button.ch-rt { border: 0; background: none; padding: 0 4px; min-height: 28px; font: 600 14px var(--sans); color: var(--text); cursor: pointer; display: inline-flex; gap: 6px; align-items: center; }
.ch-branch { display: inline-flex; gap: 7px; align-items: center; }
.ch-warn { margin: 4px 0 6px 26px; padding: 8px 12px; border: 1px solid var(--attention-border); border-radius: 10px; background: #1A1608; font-size: 13px; display: flex; flex-direction: column; gap: 4px; }
.ch-warn.ch-shared { margin: 0 0 12px; }
.ch-t tr.ch-group th { padding-top: 18px; text-align: left; font-size: 13px; }
.ch-wts { display: flex; flex-direction: column; gap: 6px; padding: 6px 0 10px 26px; }
.ch-states { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 14px; }
#changes button.ch-state { display: flex; align-items: center; justify-content: flex-start; gap: 16px; min-height: 80px; padding: 14px 18px; border: 1px solid var(--border2); border-radius: 10px; background: var(--card); color: var(--text); font: 500 13px var(--sans); cursor: pointer; text-align: left; }
#changes button.ch-state:hover { border-color: var(--border-hover); background: #1B2130; }
#changes button.ch-state.on { background: var(--sel-bg); border-color: var(--primary); }
.ch-state .ch-nm { display: flex; flex-direction: column; gap: 2px; text-align: left; }
.ch-state .ch-nm b { font-weight: 600; font-size: 14px; }
.ch-state .ch-nm span { font-weight: 400; font-size: 13px; color: var(--soft); }
#changes select.ch-sel { height: 38px; max-width: 260px; padding: 0 34px 0 12px; border: 1px solid var(--field-border); border-radius: 10px; background-color: var(--field-bg); color: var(--text); font: 400 14px var(--sans); }
#changes input.ch-q { width: 100%; height: 38px; padding: 0 12px; border: 1px solid var(--field-border); border-radius: 10px; background: var(--field-bg); color: var(--text); font: 400 14px var(--sans); }
.ch-cond { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px 14px; padding: 11px 0; border-top: 1px solid var(--border); }
.ch-cond > div:first-child { flex: 1 1 300px; min-width: 0; }
.md { max-width: 820px; overflow-wrap: anywhere; color: var(--light); line-height: 1.6; } .md > :first-child { margin-top: 0; } .md > :last-child { margin-bottom: 0; } .md p { margin: 0 0 12px; } .md strong { color: var(--text); font-weight: 600; }
.md h3 { margin: 22px 0 8px; font-size: 16px; } .md h4, .md h5 { margin: 18px 0 6px; font-size: 14px; }
.md ul, .md ol { margin: 0 0 12px; padding-left: 24px; } .md li { margin: 4px 0; } .md li > ul, .md li > ol { margin: 4px 0; } .md .md-task { display: flex; gap: 8px; margin-left: -22px; } .md-task input { flex: none; margin: 5px 0 0; accent-color: var(--primary); }
.md code { padding: 1px 5px; border-radius: 5px; background: var(--hover); color: var(--text); } .md-code { margin: 0 0 12px; padding: 12px 14px; overflow-x: auto; border: 1px solid var(--border); border-radius: 10px; background: var(--field-bg); } .md .md-code code { padding: 0; background: none; white-space: pre; overflow-wrap: normal; }
.md blockquote { margin: 0 0 12px; padding: 2px 14px; border-left: 3px solid var(--border2); color: var(--mid); } .md blockquote > :last-child { margin-bottom: 0; } .md hr { margin: 18px 0; border: 0; border-top: 1px solid var(--border); }
.md-table { margin: 0 0 12px; overflow-x: auto; } .md-table table { border-collapse: collapse; font: inherit; color: inherit; } .md-table th, .md-table td { padding: 6px 12px; border: 1px solid var(--border); text-align: left; vertical-align: top; overflow-wrap: normal; } .md-table th { color: var(--text); font-weight: 600; background: var(--hover); }
.ch-list { margin: 0; padding-left: 18px; color: var(--mid); font-size: 13px; }
.ch-note { padding: 10px 14px; border: 1px dashed var(--border2); border-radius: 12px; color: var(--mid); background: var(--card); overflow-wrap: anywhere; }
.ch-err { padding: 10px 14px; border: 1px solid var(--bad-border); border-radius: 12px; background: var(--bad-bg); color: var(--text); overflow-wrap: anywhere; }
.ch-pre { margin: 6px 0 0; padding: 10px 12px; border-radius: 8px; background: var(--ch-code); border: 1px solid var(--border); color: var(--light); font: 12px/1.5 var(--mono); white-space: pre-wrap; overflow-wrap: anywhere; max-height: 360px; overflow: auto; }
.ch-tcase { display: flex; flex-direction: column; gap: 10px; }
.ch-tcase small { color: var(--soft); font-size: 12px; } .ch-tcase .list { margin: 0; padding: 0; list-style: none; } .ch-tcase > .list > .sp-rule:first-child { border-top: 1px solid var(--border); }
#changes .ch-tcase details.sp-rules > p { padding-top: 8px; }
.ch-vt > summary { cursor: pointer; } .ch-vt ul { margin: 8px 0 2px; padding: 0; list-style: none; display: grid; grid-template-columns: minmax(0, 1fr); gap: 8px; }
.sp-ref > div, .ch-vt li, .ch-bx { min-width: 0; }
:is(#changes, #specs, #product, #contracts, #fidelity, #architecture) .ch-vt li { display: flex; flex-direction: column; gap: 1px; padding: 0 0 0 14px; border: 0; overflow-wrap: anywhere; }
:is(#changes, #specs, #product, #contracts, #fidelity, #architecture) button.ch-bb { padding: 2px 0; border: 0; background: none; color: var(--accent); font: inherit; text-align: left; cursor: pointer; overflow-wrap: anywhere; } :is(#changes, #specs, #product, #contracts, #fidelity, #architecture) button.ch-bb:hover { text-decoration: underline; }
:is(#changes, #specs, #product, #contracts, #fidelity, #architecture) button.ch-bb.name { color: var(--text); } :is(#changes, #specs, #product, #contracts, #fidelity, #architecture) button.ch-bb.name:hover { color: var(--accent); } .ch-bb code { color: inherit; } .ch-bb + .ch-bb { margin-left: 8px; }
.ch-bb:before { content: ""; display: inline-block; margin: 0 7px 1px 1px; border: solid transparent; border-width: 4px 0 4px 6px; border-left-color: var(--soft); } .ch-bb[aria-expanded="true"]:before { transform: rotate(90deg); }
/* With nothing changed, the two line numbers are the same one. */
.ch-bx.same .ch-ln .cv + .no { display: none; }
.ch-dot { display: inline-block; width: 7px; height: 7px; margin: 0 6px 0 2px; border-radius: 50%; background: var(--attention); }
.ch-bx { margin: 8px 0 6px; border: 1px solid var(--border2); border-radius: 10px; background: var(--ch-code); position: relative; } .ch-bxh { border-radius: 9px 9px 0 0; } .ch-bx > :last-child, .ch-ask > .ch-bxf { border-radius: 0 0 9px 9px; }
.ch-bxh { padding: 7px 12px; background: var(--card); font-size: 12px; } .ch-bx > p:not(.ch-bxf) { padding: 0 12px 8px; background: var(--card); } .ch-bx .ch-code { max-height: 440px; overflow: auto; position: relative; }
:is(#changes, #specs, #product, #contracts, #fidelity, #architecture) button.ch-bl { padding: 4px 0; border: 0; background: none; color: var(--accent); font: 400 13px var(--sans); cursor: pointer; } :is(#changes, #specs, #product, #contracts, #fidelity, #architecture) button.ch-bl:hover { color: var(--sel-text); }
.ch-ln.at { box-shadow: inset 3px 0 var(--attention); background: #1D1810; } .ch-ln.at.add { background: var(--ch-add); }
:is(#changes, #specs, #product, #contracts, #fidelity, #architecture) button.no { border: 0; background: none; padding: 0 8px 0 0; font: inherit; color: var(--soft); cursor: pointer; } :is(#changes, #specs, #product, #contracts, #fidelity, #architecture) button.no:hover { color: var(--accent); text-decoration: underline; }
:is(#changes, #specs, #product, #contracts, #fidelity, #architecture) .ch-ln.pk { background: var(--sel-bg); box-shadow: inset 3px 0 var(--accent); } .ch-bxf { padding: 10px 12px; border-top: 1px solid var(--border); background: var(--card); } :is(#changes, #specs, #product, #contracts, #fidelity, #architecture) p.ch-bxf { margin: 0; }
.ch-tip { position: absolute; z-index: 5; width: min(440px, calc(100% - 16px)); box-sizing: border-box; padding: 12px; border: 1px solid var(--border-hover); border-radius: 12px; background: var(--card); box-shadow: 0 12px 32px rgba(0, 0, 0, .55); font: 400 13px/1.45 var(--sans); } .ch-tip .ch-tipw { color: var(--attention); } .ch-tip .ch-m { overflow-wrap: anywhere; }
.ch-res { font-weight: 600; } .ch-res.passed { color: var(--good); } .ch-res.failed { color: var(--bad); } .ch-res.skipped, .ch-res.not_run { color: var(--soft); }
.ch-tree ul { margin: 0; padding: 0; list-style: none; } .ch-tree ul ul { margin-left: 7px; padding-left: 9px; border-left: 1px solid var(--border); } .ch-tree li { min-width: 0; }
.ch-tree summary { display: flex; align-items: flex-start; gap: 7px; padding: 5px 4px; border-radius: 6px; color: var(--light); font-size: 13px; line-height: 20px; list-style: none; cursor: pointer; } .ch-tree summary::-webkit-details-marker { display: none; } .ch-tree summary:hover { background: var(--sel-bg); color: var(--text); } .ch-tree summary:focus-visible { outline: 2px solid var(--accent); outline-offset: -2px; }
.ch-fo { flex: none; margin-top: 2px; color: var(--accent); } .ch-fo .open, .ch-tree details[open] > summary .shut { display: none; } .ch-tree details[open] > summary .open { display: inline; } .ch-fn { flex: 1 1 auto; min-width: 0; overflow-wrap: anywhere; }
.ch-n2 { flex: none; min-width: 22px; padding: 0 7px; border-radius: 999px; background: var(--sel-bg); color: var(--mid); font-size: 11px; text-align: center; font-variant-numeric: tabular-nums; } .ch-n2.all { background: var(--good-bg); color: var(--good); }
.ch-treecard { flex: 1 1 330px; padding: 14px; position: sticky; top: 76px; max-height: calc(100vh - 96px); overflow: auto; }
.ch-codecol { flex: 999 1 620px; min-width: 0; display: flex; flex-direction: column; gap: 16px; }
#changes button.ch-tf { display: flex; flex-wrap: wrap; align-items: flex-start; gap: 0 10px; width: 100%; text-align: left; background: none; border: 0; padding: 5px 4px; min-height: 0; border-radius: 6px; cursor: pointer; color: var(--text); font: inherit; line-height: 20px; } #changes button.ch-tf.seen .ch-m { color: var(--mid); } .ch-tf .ch-m { flex: 1 1 0; min-width: 90px; line-height: 20px; } .ch-pm { flex: none; margin-left: auto; font-size: 12px; font-variant-numeric: tabular-nums; white-space: nowrap; } .ch-more { flex: 1 1 100%; font-size: 12px; line-height: 16px; }
#changes button.ch-tf:hover { background: #141925; }
.ch-file { border: 1px solid var(--border); border-radius: 12px; background: var(--card); overflow: hidden; }
.ch-fh { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px 14px; padding: 10px 14px; }
.ch-fh > :first-child { flex: 1 1 320px; min-width: 0; }
.ch-code { overflow-x: auto; border-top: 1px solid var(--border); background: var(--ch-code); font: 12.5px/21px var(--mono); }
.ch-in { min-width: max-content; }
.ch-split { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); border-top: 1px solid var(--border); background: var(--ch-code); font: 12.5px/21px var(--mono); }
.ch-split > div { overflow-x: auto; } .ch-split > div:first-child { border-right: 1px solid var(--border); }
.ch-ln { display: flex; min-height: 21px; }
.ch-ln.add { background: var(--ch-add); } .ch-ln.del { background: var(--bad-bg); } .ch-ln.empty { background: var(--card); }
.ch-ln.hunk { background: #121620; color: var(--soft); }
.ch-ln .cv { width: 5px; flex: none; } .ch-ln .cv.c { background: var(--good); } .ch-ln .cv.u { background: repeating-linear-gradient(var(--attention) 0 4px, transparent 4px 7px); }
.ch-ln .no { width: 44px; flex: none; text-align: right; padding-right: 8px; color: var(--soft); user-select: none; }
.ch-ln .sg { width: 16px; flex: none; text-align: center; color: var(--mid); user-select: none; }
.ch-ln .tx { flex: 1; white-space: pre; padding: 0 10px; color: var(--light); }
.ch-ln .hk { white-space: pre; padding: 0 10px 0 15px; font-style: italic; }
.ch-k { color: var(--decision); } .ch-s2 { color: var(--ch-str); } .ch-c { color: var(--soft); font-style: italic; } .ch-n { color: var(--enum); }
.ch-leg { display: inline-flex; align-items: center; gap: 7px; }
.ch-leg i { width: 5px; height: 16px; display: inline-block; background: var(--good); }
.ch-leg i.u { background: repeating-linear-gradient(var(--attention) 0 4px, transparent 4px 7px); }
.ch-mlay { display: grid; grid-template-columns: 236px minmax(0, 1fr); gap: 20px; align-items: start; }
.ch-mlist { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
#changes h3.ch-mlh { padding: 4px 10px 8px; }
#changes button.ch-mcase { display: flex; flex-direction: column; align-items: flex-start; gap: 1px; width: 100%; min-height: 44px; padding: 8px 10px; border: 1px solid transparent; border-radius: 10px; background: transparent; color: #C9CFDB; font: 500 13px/1.35 var(--sans); text-align: left; cursor: pointer; overflow-wrap: anywhere; }
#changes button.ch-mcase:hover { background: #141925; }
#changes button.ch-mcase.on { background: var(--sel-bg); border-color: var(--primary); color: #FFFFFF; }
.ch-mcase i { font-style: normal; font-size: 12px; font-weight: 400; }
.ch-tok { color: var(--good); } .ch-tbad { color: var(--bad); } .ch-tatt { color: var(--attention); }
.ch-mpath { padding: 16px; }
.ch-mgrid { display: grid; grid-template-columns: 130px 22px minmax(0, 196fr) 22px minmax(0, 200fr) minmax(0, 540fr); }
.ch-mgrid.only { grid-template-columns: 200px 22px minmax(0, 420px); }
.ch-mcols { display: contents; font-size: 12px; color: var(--soft); font-weight: 500; }
.ch-mcols > * { padding-bottom: 10px; }
.ch-mst { display: flex; flex-direction: column; gap: 6px; min-width: 0; }
.ch-mlbl { display: none; font-size: 12px; color: var(--soft); }
.ch-mbrs { min-width: 0; }
.ch-mbr { display: grid; grid-template-columns: 44px minmax(0, 268fr) 22px minmax(0, 200fr); position: relative; }
.ch-mbrs .ch-mbr { padding-bottom: 18px; } .ch-mbrs .ch-mbr.last, .ch-mbrs .ch-mbr.one { padding-bottom: 0; }
.ch-mbrs .ch-mbr:before { content: ""; position: absolute; left: 21px; top: 0; bottom: 0; width: 1px; background: #4A5675; }
.ch-mbrs .ch-mbr.first:before { top: 22px; } .ch-mbrs .ch-mbr.last:before { bottom: auto; height: 22px; } .ch-mbrs .ch-mbr.one:before { display: none; }
.ch-mbrs .ch-mbr:not(.first):not(.one) > .ch-ar:first-child { margin-left: 21px; }
.ch-ar { height: 1px; background: #4A5675; margin-top: 22px; position: relative; }
.ch-ar:after { content: ""; position: absolute; right: 1px; top: -3px; width: 6px; height: 6px; border: solid #4A5675; border-width: 1px 1px 0 0; transform: rotate(45deg); }
#changes button.ch-step { display: flex; flex-direction: column; align-items: flex-start; gap: 1px; width: 100%; min-height: 44px; padding: 7px 9px; border: 1px solid #384158; border-radius: 9px; background: var(--card); color: var(--mid); font: 500 12.5px/1.35 var(--sans); text-align: left; cursor: pointer; overflow-wrap: anywhere; }
#changes button.ch-step:hover { border-color: #6B7690; }
#changes button.ch-step.changed { border-color: #A87420; background: #1D1810; color: #FFFFFF; } #changes button.ch-step.changed:hover { border-color: var(--attention); }
#changes button.ch-step.related { border-color: #4F62A8; background: #12182A; color: #FFFFFF; }
#changes button.ch-step.sel { outline: 2px solid var(--accent); outline-offset: 1px; }
.ch-step .f { font: 400 12px/1.4 var(--mono); color: var(--soft); } .ch-step.changed .f { color: #C9B48A; } .ch-step .t { font-size: 12px; margin-top: 2px; }
#changes button.ch-fold { width: 100%; min-height: 32px; padding: 4px 9px; border: 1px dashed #4A5675; border-radius: 9px; background: transparent; color: var(--soft); font: 500 12px/1.35 var(--sans); text-align: left; cursor: pointer; overflow-wrap: anywhere; }
#changes button.ch-fold:hover { color: var(--text); } #changes button.ch-fold.beside { border-color: #A87420; color: #C9B48A; }
#changes p.ch-mfoot { margin-top: 12px; }
.ch-mstick { position: sticky; bottom: 12px; z-index: 2; }
.ch-mdet { background: #151A25; border-color: #384158; box-shadow: 0 -8px 24px rgba(0, 0, 0, .45); max-height: 40vh; overflow: auto; }
.ch-mrule { display: flex; gap: 12px; align-items: flex-start; } .ch-mrule p { max-width: 78ch; }
.ch-mleg { display: inline-flex; align-items: center; gap: 7px; } .ch-mleg i { width: 16px; height: 12px; border: 1px solid #384158; border-radius: 4px; background: var(--card); }
.ch-mleg i.changed { border-color: #A87420; background: #1D1810; } .ch-mleg i.related { border-color: #4F62A8; background: #12182A; }
.ch-mrest { border-top: 1px solid var(--border); padding-top: 16px; }
.ch-mfiles { list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 320px), 1fr)); gap: 10px 20px; }
.ch-mfiles li { display: flex; flex-direction: column; min-width: 0; overflow-wrap: anywhere; }
@media (max-width: 1180px) { .ch-mlay { grid-template-columns: minmax(0, 1fr); } .ch-mgrid, .ch-mgrid.only, .ch-mbr { grid-template-columns: minmax(0, 1fr); gap: 10px; } .ch-mcols, .ch-ar, .ch-mbrs .ch-mbr:before { display: none; } .ch-mlbl { display: block; } }
.ch-spin { display: inline-block; width: 12px; height: 12px; border: 2px solid var(--border2); border-top-color: var(--accent); border-radius: 50%; animation: ch-spin 1s linear infinite; }
@keyframes ch-spin { to { transform: rotate(360deg); } }
@media (prefers-reduced-motion: reduce) { .ch-spin { animation: none; } }
@media (max-width: 640px) { #changes.page { padding: 20px 14px 56px; } #changes h1 { font-size: 24px; } .ch-treecard { position: static; max-height: none; } .ch-split { grid-template-columns: minmax(0, 1fr); } .ch-split > div:first-child { border-right: 0; border-bottom: 1px solid var(--border); } }
`;
