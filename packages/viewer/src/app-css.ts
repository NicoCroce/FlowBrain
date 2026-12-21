export const APP_CSS = `
#ap-main { max-width: 1240px; margin: 0 auto; }
.ap-top { display: flex; flex-wrap: wrap; align-items: flex-end; justify-content: space-between; gap: 12px 20px; margin-bottom: 20px; } .ap-top .subtitle { margin: 0; }
.ap-row { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 12px; }
.header-tools a.on { border-color: var(--primary); color: var(--sel-text); } #header .header-tools { margin-left: auto; }
.ap-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 340px), 1fr)); gap: 16px; margin: 0; padding: 0; list-style: none; }
.ap-card { display: flex; flex-direction: column; gap: 8px; min-width: 0; padding: 18px 20px; border: 1px solid var(--border); border-radius: 12px; background: var(--card); }
.ap-card h2 { margin: 0; overflow-wrap: anywhere; } .ap-card h2 a { color: var(--text); text-decoration: none; } .ap-card h2 a:hover { color: var(--accent); }
.ap-card p { margin: 0; color: var(--mid); font-size: 13px; } .ap-card .ap-row:last-child { margin-top: auto; padding-top: 6px; }
.ap-block { margin-bottom: 16px; padding: 18px 20px; border: 1px solid var(--border); border-radius: 12px; background: var(--card); } .ap-block p { margin: 0 0 12px; color: var(--mid); } .ap-block > :last-child { margin-bottom: 0; } .ap-block.next { border-color: var(--primary); }
.ap-list { margin: 0; padding: 0; list-style: none; } .ap-list > li { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px 16px; padding: 12px 0; border-top: 1px solid var(--border); } .ap-list > li > div:first-child { flex: 1 1 300px; min-width: 0; } .ap-list small { display: block; color: var(--mid); font-size: 13px; } .ap-list b { font-weight: 600; } .ap-list b, .ap-list small, .ap-list code { overflow-wrap: anywhere; } .ap-list .chip { max-width: 100%; text-align: left; overflow-wrap: anywhere; }
.ap-folders { max-height: 420px; margin: 0 0 12px; padding: 0; overflow-y: auto; list-style: none; border: 1px solid var(--border); border-radius: 10px; } .ap-folders li + li { border-top: 1px solid var(--border); }
.ap-folders button { display: flex; align-items: center; gap: 10px; width: 100%; min-height: 40px; padding: 8px 12px; border: 0; background: none; color: var(--text); font: 400 14px var(--sans); text-align: left; cursor: pointer; } .ap-folders button:hover { background: var(--hover); } .ap-folders button span:first-of-type { flex: 1; min-width: 0; overflow-wrap: anywhere; } .ap-folders svg { flex: none; color: var(--soft); }
.ap-input { flex: 1 1 260px; min-width: 0; height: 38px; padding: 0 12px; border: 1px solid var(--field-border); border-radius: 10px; background: var(--field-bg); color: var(--text); font: 400 14px var(--sans); } .ap-input:focus, .ap-answer:focus { border-color: var(--primary); outline: none; } .ap-input.mono { font-family: var(--mono); font-size: 13px; }
.ap-answer { display: block; width: 100%; min-height: 64px; margin: 8px 0; padding: 10px 12px; border: 1px solid var(--field-border); border-radius: 10px; background: var(--field-bg); color: var(--text); font: 400 14px/1.5 var(--sans); resize: vertical; }
.ap-check { align-items: flex-start; gap: 10px; } .ap-check input { flex: none; margin-top: 4px; accent-color: var(--primary); } .ap-check select { width: auto; }
.ap-log { max-height: 300px; margin: 0 0 12px; padding: 12px 14px; overflow: auto; border: 1px solid var(--border); border-radius: 10px; background: var(--field-bg); color: var(--light); font: 12px/1.6 var(--mono); white-space: pre-wrap; overflow-wrap: anywhere; }
.ap-error { margin: 0 0 16px; padding: 12px 14px; border: 1px solid var(--bad-border); border-radius: 12px; background: var(--bad-bg); color: var(--text); overflow-wrap: anywhere; } .ap-error:empty { display: none; }
@media (max-width: 640px) { #header { padding: 10px 14px; } .page { padding: 20px 14px 56px; } } @media (pointer: coarse) { .button, .ap-input { min-height: 44px; } }
`;
