(() => {
const NS='http://www.w3.org/2000/svg';
const svg=(vb,inner,cls)=>{const s=document.createElementNS(NS,'svg');s.setAttribute('viewBox',vb);s.setAttribute('class',cls);s.innerHTML=inner;return s;};
const STATUS={
 'To do':'<circle cx="7" cy="7" r="5.5" fill="none" stroke="currentColor" stroke-width="1.5"/>',
 'Doing':'<circle cx="7" cy="7" r="5.5" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M7 3.5a3.5 3.5 0 0 1 0 7z" fill="currentColor"/>',
 'Done':'<circle cx="7" cy="7" r="6.2" fill="currentColor"/><path d="m4.4 7.2 1.8 1.8 3.5-3.8" fill="none" stroke="var(--surface)" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>',
};
const PRIO={none:'<path d="M2 7h2M6 7h2M10 7h2" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>',
 low:'<rect x="1.5" y="8" width="3" height="4" rx="1" fill="currentColor"/><rect x="5.5" y="5" width="3" height="7" rx="1" fill="currentColor" opacity=".25"/><rect x="9.5" y="2" width="3" height="10" rx="1" fill="currentColor" opacity=".25"/>',
 medium:'<rect x="1.5" y="8" width="3" height="4" rx="1" fill="currentColor"/><rect x="5.5" y="5" width="3" height="7" rx="1" fill="currentColor"/><rect x="9.5" y="2" width="3" height="10" rx="1" fill="currentColor" opacity=".25"/>',
 high:'<rect x="1.5" y="8" width="3" height="4" rx="1" fill="currentColor"/><rect x="5.5" y="5" width="3" height="7" rx="1" fill="currentColor"/><rect x="9.5" y="2" width="3" height="10" rx="1" fill="currentColor"/>',
 urgent:'<rect x="1" y="1" width="12" height="12" rx="3" fill="#e5704b"/><path d="M7 4v3.5M7 9.8v.2" stroke="#fff" stroke-width="1.6" stroke-linecap="round"/>'};
const fmt=(v)=>{ if(!v) return ''; const d=new Date(v+'T00:00'); return d.toLocaleDateString('en-GB',{day:'numeric',month:'short'}); };
for (const t of document.querySelectorAll('#tasks .task, #tasks .task-card')) {
  if (t.dataset.mocked) continue; t.dataset.mocked='1';
  const st=t.querySelector('.task-status-select .picker-text')?.textContent?.trim() ?? t.closest('[data-status]')?.dataset.status;
  const colName=t.closest('.task-column')?.querySelector('h2')?.textContent?.match(/to do|doing|done/i)?.[0]; const stName = st || (colName && colName[0].toUpperCase()+colName.slice(1).toLowerCase()) || ({todo:'To do',doing:'Doing',done:'Done'})[t.closest('.task-status,.task-column')?.dataset.status] || 'To do';
  const pr=t.querySelector('.task-priority'); const pv=pr?.dataset.priority||'none';
  const p=svg('0 0 14 14',PRIO[pv]||PRIO.none,'m-prio'); p.dataset.p=pv;
  const s=svg('0 0 14 14',STATUS[stName]||STATUS['To do'],'m-status'); s.dataset.s=stName;
  const key=t.querySelector('.task-key');
  if (key) { key.before(p); key.after(s); }
  const due=t.querySelector('.task-due'); if (due && due.value){ const sp=document.createElement('span'); sp.className='m-due'; sp.innerHTML='<svg viewBox="0 0 14 14" class="m-cal"><rect x="1.5" y="2.5" width="11" height="10" rx="2" fill="none" stroke="currentColor" stroke-width="1.3"/><path d="M1.5 5.5h11" stroke="currentColor" stroke-width="1.3"/></svg>'+fmt(due.value); t.querySelector('.task-row-fields, .task-card-fields')?.append(sp); }
}
for (const h of document.querySelectorAll('#tasks .task-status h2, #tasks .task-column h2')) {
  if (h.dataset.mocked) continue; h.dataset.mocked='1';
  const m=h.textContent.match(/^\s*([^(·\d]+?)\s*[(·]?\s*(\d+)\)?/i); if(!m) continue;
  const name=m[1].trim().toLowerCase().replace(/^\w/,c=>c.toUpperCase());
  const label = name==='To do'||name==='Doing'||name==='Done'?name:'To do';
  h.textContent=''; const ic=svg('0 0 14 14',STATUS[label],'m-status'); ic.dataset.s=label; h.append(ic);
  const n=document.createElement('span'); n.textContent=name; h.append(n);
  const c=document.createElement('span'); c.className='m-count'; c.textContent=m[2]; h.append(c);
  const plus=document.createElement('span'); plus.className='m-plus'; plus.textContent='+'; h.append(plus);
}
// Location bar + view bar for tasks
const tl=document.querySelector('#tasks .task-list');
if (tl && !tl.querySelector('.m-loc')) {
  const loc=document.createElement('div'); loc.className='m-loc';
  loc.innerHTML='<span class="m-crumb">🏮 Lantern Keeper</span><span class="m-sep">›</span><span class="m-here">Tasks</span><span class="m-star">☆</span><span style="flex:1"></span><span class="m-ib" title="Fields"><svg viewBox="0 0 16 16"><path d="M3 4h10M3 8h10M3 12h6"/></svg></span><span class="m-ib"><svg viewBox="0 0 16 16"><path d="M8 2v3M8 11v3M2 8h3M11 8h3"/><circle cx="8" cy="8" r="2"/></svg></span><span class="m-pill"><svg viewBox="0 0 16 16"><path d="M8 3v10M3 8h10"/></svg>New task<kbd>C</kbd></span>';
  tl.prepend(loc);
  const vb=document.createElement('div'); vb.className='m-viewbar';
  vb.innerHTML='<span class="m-tab on">All tasks</span><span class="m-tab">Active</span><span class="m-tab">Backlog</span><span class="m-tab m-add">+</span><span style="flex:1"></span><span class="m-btn"><svg viewBox="0 0 16 16"><path d="M2.5 4h11M4.5 8h7M6.5 12h3"/></svg>Filter</span><span class="m-btn"><svg viewBox="0 0 16 16"><path d="M2.5 4.5h6M11.5 4.5h2M2.5 11.5h2M7.5 11.5h6"/><circle cx="10" cy="4.5" r="1.5"/><circle cx="6" cy="11.5" r="1.5"/></svg>Display</span>';
  loc.after(vb);
}
})();
