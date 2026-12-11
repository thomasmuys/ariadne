window.__prioInPicker=true;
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
  if (key) { if (window.__prioInPicker && pr) { pr.prepend(p); key.before(s); } else { key.before(p); key.after(s); } }
  const due=t.querySelector('.task-due'); if (due && due.value){ const sp=document.createElement('span'); sp.className='m-due'; sp.innerHTML='<svg viewBox="0 0 14 14" class="m-cal"><rect x="1.5" y="2.5" width="11" height="10" rx="2" fill="none" stroke="currentColor" stroke-width="1.3"/><path d="M1.5 5.5h11" stroke="currentColor" stroke-width="1.3"/></svg>'+fmt(due.value); t.querySelector('.task-row-fields, .task-card-fields')?.append(sp); }
}
for (const h of document.querySelectorAll('#tasks .task-status h2, #tasks .task-column h2')) {
  if (h.querySelector('.m-status')) continue;
  const m=h.textContent.match(/^\s*([^(·\d]+?)\s*[(·]?\s*(\d+)\)?/i); if(!m) continue;
  const name=m[1].trim().toLowerCase().replace(/^\w/,c=>c.toUpperCase());
  const label = name==='To do'||name==='Doing'||name==='Done'?name:'To do';
  h.textContent=''; const ic=svg('0 0 14 14',STATUS[label],'m-status'); ic.dataset.s=label; h.append(ic);
  const n=document.createElement('span'); n.textContent=name; h.append(n);
  const c=document.createElement('span'); c.className='m-count'; c.textContent=m[2]; h.append(c);
  const plus=document.createElement('span'); plus.className='m-plus'; plus.textContent='+'; h.append(plus);
}
})();
