/** What every page of FlowBrain shares: its colors, its type and its controls. The viewer and the app (`app.ts`) start from here. */
export const BASE_CSS = `:root {
  color-scheme: dark;
  --sans: Inter, system-ui, -apple-system, "Segoe UI", sans-serif; --display: "Space Grotesk", Inter, system-ui, -apple-system, sans-serif;
  --bg: #0A0C11; --panel: #0D1016; --card: #10141C; --hover: #171B25; --text: #E6E8EE; --light: #D5DAE4; --mid: #A3ABBD; --soft: #8A93A6;
  --border: #1F2433; --border2: #2A3142; --line: #3A4256; --accent: #9DB4FF; --primary: #4060F5;
  --feat: #F5A524; --screen: #E879F9; --component: #A3E635; --endpoint: #7DD3FC; --table: #4ADE80; --svc: #5B7CFF; --repo: #B794F6; --lib: #FDE68A; --ext: #F472B6; --queue: #FB7185;
  --db: #14B8A6; --team: #FCA5A5; --decision: #C4B5FD; --contract: #64748B; --file: #94A3B8; --test: #2DD4BF; --doubtful: #F87171;
  /* States: the same thing is painted the same on all screens. Good: it is done. Attention: it needs completing. Bad: something is broken. */
  --good: #4ADE80; --good-bg: #10201A; --good-border: #1F4A3A; --attention: #F5A524; --attention-border: #5A4316; --bad: #F87171; --bad-bg: #2A1416; --bad-border: #5B2A2A;
  /* Controls: the selected one, the hover and the fields, the same on all screens. */
  --sel-bg: #1C2547; --sel-text: #C7D4FF; --border-hover: #5A6580; --field-bg: #0D1016; --field-border: #3A4358; --primary-hover: #5270FF;
  --request: #0EA5E9; --request-hover: #38BDF8; --request-in-list: #0B6FA0;
  --mono: ui-monospace, SFMono-Regular, Menlo, monospace;
  --class: #F59E0B; --method: var(--request-hover); --function: #818CF8; --hook: #22D3EE; --interface: #C084FC; --type: #A78BFA; --enum: #FB923C; --constant: #CBD5E1; --model: #34D399; --object: #FCD34D;
}
* { box-sizing: border-box; }
html, body { margin: 0; min-height: 100%; background: var(--bg); color: var(--text); font: 14px/1.5 var(--sans); }
a { color: var(--accent); } a:hover { color: var(--sel-text); }
h1, h2, h3 { font-family: var(--display); letter-spacing: -0.01em; }
code { font: 12px var(--mono); color: var(--soft); overflow-wrap: anywhere; }
.hidden { display: none !important; }
::-webkit-scrollbar { width: 8px; height: 8px; } ::-webkit-scrollbar-thumb { background: #262C3A; border-radius: 8px; }

#header { display: flex; align-items: center; gap: 8px 14px; flex-wrap: wrap; min-height: 56px; padding: 10px 24px; background: var(--panel); border-bottom: 1px solid var(--border); position: sticky; top: 0; z-index: 5; }
.mark { display: flex; color: var(--text); text-decoration: none; align-items: center; gap: 10px; font-family: var(--display); font-weight: 600; font-size: 18px; }
/* Right side of the header: view presets, language and Agent wrap together and share one height. */
.header-tools { display: flex; align-items: center; justify-content: flex-end; gap: 8px 12px; flex-wrap: wrap; }
#presets { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
#presets .lbl { margin-right: 4px; }
.locale { display: flex; gap: 4px; } .locale .chip { min-height: 30px; padding: 0 10px; font-size: 11px; letter-spacing: .04em; }

.lbl { font: 500 13px var(--sans); color: var(--mid); margin: 0; }
.sw, .dot { width: 12px; height: 12px; border-radius: 50%; display: inline-block; flex: none; box-shadow: inset 0 -2px 3px rgba(0,0,0,.35); }
.dot { width: 10px; height: 10px; vertical-align: -1px; }
.chips { display: flex; flex-wrap: wrap; gap: 6px; } .chips > .chip { overflow-wrap: anywhere; }
.chip { display: inline-flex; align-items: center; gap: 6px; max-width: 100%; overflow-wrap: break-word; padding: 3px 10px; border: 1px solid var(--border2); border-radius: 999px; background: #121620; color: #C9CFDB; font: 500 12px var(--sans); text-decoration: none; }
a.chip { color: var(--accent); } a.chip:hover { border-color: var(--border-hover); }
.chip.chip-failure { padding: 0 8px; font-size: 11px; color: var(--attention); border-color: var(--attention-border); }
button.chip { min-height: 30px; padding: 0 11px; cursor: pointer; }
button.chip:hover { border-color: var(--border-hover); color: #FFFFFF; }
.chip.on { background: var(--sel-bg); border-color: var(--primary); color: #FFFFFF; }
.btn, .button { display: inline-flex; align-items: center; justify-content: center; gap: 8px; min-height: 32px; padding: 4px 12px; border: 1px solid var(--border2); border-radius: 8px; background: #151A25; color: var(--text); font: 450 13px/1.35 var(--sans); text-decoration: none; cursor: pointer; }
.btn:hover, .button:hover { background: #1B2130; border-color: var(--border-hover); }
a.btn, a.button { color: var(--text); } a.btn:hover, a.button:hover { color: #FFFFFF; }
.btn.pri, .button.pri { background: var(--primary); border-color: var(--primary); color: #FFFFFF; } .btn.pri:hover, .button.pri:hover { background: var(--primary-hover); }
/* A switched-on button (opens a panel, activates a mode) looks the same on all screens. */
.btn.on, .button.on { border-color: var(--primary); color: var(--sel-text); }
.btn[disabled], .button[disabled] { opacity: .5; cursor: default; }
input[type=search], select { width: 100%; height: 38px; padding: 0 12px; border: 1px solid var(--field-border); border-radius: 10px; background: var(--field-bg); color: var(--text); font: 400 13px var(--sans); outline: none; }
/* Our own chevron: the browser's one sticks to the right edge. Whoever restyles a select sets background-color, not background, and keeps the right padding. */
select { appearance: none; -webkit-appearance: none; padding-right: 34px; background-image: url("data:image/svg+xml,%3Csvg xmlns='http:%2F%2Fwww.w3.org/2000/svg' viewBox='0 0 12 12' fill='none' stroke='%23A3ABBD' stroke-width='1.6' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M2.5 4.5 6 8l3.5-3.5'/%3E%3C/svg%3E"); background-repeat: no-repeat; background-position: right 12px center; background-size: 12px; text-overflow: ellipsis; cursor: pointer; }
select:disabled { opacity: .5; cursor: default; }
input[type=search]:focus, select:focus { border-color: var(--primary); }
input[type=range] { width: 100%; margin: 0; accent-color: var(--primary); }
label { display: flex; align-items: center; gap: 6px; cursor: pointer; }
.empty, .pending { color: var(--soft); }
.pending { font-style: italic; }
.status-dubious { color: var(--doubtful); font-weight: 600; }
.notice { padding: 12px 14px; border: 1px dashed var(--border2); border-radius: 12px; color: var(--mid); background: var(--card); margin: 0 0 16px; }

/* Pages: features, card, impact */
.page { max-width: none; margin: 0; padding: 24px 24px 64px; }
.page h1 { font-size: 28px; font-weight: 600; margin: 0 0 6px; }
.page h2 { font: 600 18px/1.3 var(--display); color: var(--text); margin: 0 0 10px; }
.page h3 { font-size: 17px; font-weight: 600; margin: 24px 0 8px; }
.page h4 { font-size: 14px; margin: 16px 0 6px; }
.subtitle { color: var(--mid); margin: 0 0 20px; }
.card-brains { align-items: center; margin: 0 0 10px; } .card-brains small { margin: 0 2px 0 6px; }
.back { display: inline-block; margin-bottom: 14px; text-decoration: none; font-size: 13px; }
.page h1.path { font-family: var(--mono); font-size: 24px; overflow-wrap: anywhere; }
.fd-state { padding: 2px 9px; border: 1px solid var(--border); border-radius: 8px; font-size: 12px; white-space: nowrap; }
.fd-state.ok { color: var(--good); border-color: var(--good-border); background: var(--good-bg); }
.fd-state.no { color: var(--bad); border-color: var(--bad-border); background: var(--bad-bg); }
.fd-state.na { color: var(--soft); border-style: dashed; }
.fd-state.missing { color: var(--attention); border-color: var(--attention-border); }
.ap-spin { display: inline-block; width: 12px; height: 12px; border: 2px solid var(--line); border-top-color: var(--accent); border-radius: 50%; animation: ap-turn .9s linear infinite; } @keyframes ap-turn { to { transform: rotate(360deg); } } @media (prefers-reduced-motion: reduce) { .ap-spin { animation: none; } }
#opening { position: fixed; inset: 0; z-index: 100; display: flex; align-items: center; justify-content: center; gap: 12px; padding: 24px; background: rgba(10,12,17,.86); color: var(--text); font: 500 17px/1.4 var(--sans); } #opening b { font-weight: 500; overflow-wrap: anywhere; } #opening .ap-spin { flex: none; width: 18px; height: 18px; }
.news { display: inline-flex; flex-wrap: wrap; align-items: center; gap: 8px; } .news:empty { display: none; } .button.news-button { border-color: var(--attention-border); color: var(--attention); } .button.news-button:hover { border-color: var(--attention); color: var(--attention); } .news-why { color: var(--mid); font-size: 13px; }
`;
