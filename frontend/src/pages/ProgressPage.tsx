import { useMemo, useState } from 'react'
import { clearLocalProgress, getHistory, getTaskDays } from '../lib/storage'
import type { ScanRecord } from '../lib/storage'
function formatDate(value:string){return new Intl.DateTimeFormat(undefined,{month:'short',day:'numeric'}).format(new Date(value))}
export default function ProgressPage(){
 const [history,setHistory]=useState<ScanRecord[]>(()=>getHistory())
 const [confirmClear,setConfirmClear]=useState(false)
 const taskDays=getTaskDays(),activeDays=taskDays.filter(d=>d.completed.length>0).length
 const latest=history[0],first=history[history.length-1]
 const delta=latest&&first&&history.length>1?latest.score-first.score:null
 const chart=useMemo(()=>[...history].reverse().slice(-12),[history])
 const clear=()=>{clearLocalProgress();setHistory([]);setConfirmClear(false)}
 const x=(i:number)=>chart.length===1?371:42+i*658/(chart.length-1)
 return <div className="journey-page">
  <header className="journey-heading"><div className="journey-eyebrow">YOUR PRIVATE HISTORY</div><h1>Progress tracker</h1><p>Review scan history and routine consistency. Lighting, pose and camera distance can change facial measurement results.</p></header>
  <section className="journey-stats">
   <div className="journey-stat"><span>SCANS SAVED</span><strong>{history.length}</strong><em>Stored only in this browser</em></div>
   <div className="journey-stat"><span>ACTIVE ROUTINE DAYS</span><strong>{activeDays}</strong><em>Days with at least one completed task</em></div>
   <div className="journey-stat"><span>FIRST TO LATEST</span><strong>{delta===null?'—':(delta>0?'+':'')+delta}<small>{delta===null?'':' pts'}</small></strong><em>{delta===null?'Complete another scan to compare':'A geometry score difference, not a beauty rating'}</em></div>
  </section>
  <section className="journey-panel"><div className="journey-panel-head"><div><div className="journey-eyebrow">SCAN TREND</div><h2>Latest score history</h2></div><span className="journey-muted">Up to 12 scans</span></div>
   {chart.length?<div className="journey-chart-wrap"><svg viewBox="0 0 720 230" role="img" aria-label="Chart of saved scan scores over time" className="journey-chart">
    {[0,25,50,75,100].map(v=><g key={v}><line x1="42" x2="700" y1={190-v*1.6} y2={190-v*1.6} stroke="var(--border)" strokeDasharray="4 6"/><text x="8" y={194-v*1.6} fill="var(--muted)" fontSize="11">{v}</text></g>)}
    <polyline points={chart.map((r,i)=>x(i)+','+(190-r.score*1.6)).join(' ')} fill="none" stroke="var(--primary)" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"/>
    {chart.map((r,i)=><g key={r.id}><circle cx={x(i)} cy={190-r.score*1.6} r="5" fill="var(--primary)" stroke="var(--surface)" strokeWidth="2"/><text x={x(i)} y="216" textAnchor="middle" fill="var(--muted)" fontSize="10">{formatDate(r.createdAt)}</text></g>)}
   </svg></div>:<div className="journey-empty-inline"><span>◷</span><strong>No scan history yet</strong><p>Your saved reports appear here after your next face scan.</p></div>}
  </section>
  <section className="journey-panel"><div className="journey-panel-head"><div><div className="journey-eyebrow">REPORT ARCHIVE</div><h2>Previous scans</h2></div></div>
   {history.length?<div className="journey-history">{history.map(record=><article key={record.id} className="journey-history-row"><div><strong>{formatDate(record.createdAt)}</strong><small>{new Date(record.createdAt).toLocaleTimeString([],{hour:'2-digit',minute:'2-digit'})} · {record.faceShape} face shape</small></div><strong className="journey-history-score">{record.score}<small>/100</small></strong><div className="journey-mini-bars">{record.categories.slice(0,4).map(c=><span key={c.id} title={c.label}><i style={{width:c.score+'%'}}/></span>)}</div></article>)}</div>:<p className="journey-muted">Nothing saved yet. Scan a face to create your first report.</p>}
  </section>
  <section className="journey-danger-zone"><div><strong>Clear local progress</strong><p>Delete saved scan scores and completed daily tasks from this browser. This cannot be undone.</p></div>{confirmClear?<div className="journey-danger-actions"><button onClick={clear}>Confirm delete</button><button onClick={()=>setConfirmClear(false)}>Cancel</button></div>:<button onClick={()=>setConfirmClear(true)}>Clear my data</button>}</section>
  <p className="journey-disclaimer">Scores are estimates from a single 2D image, not an objective measure of attractiveness, health or personal value.</p>
 </div>
}
