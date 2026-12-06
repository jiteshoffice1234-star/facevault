import { useEffect, useMemo, useState } from 'react'
import AiReport from '../components/AiReport'
import type { FaceAnalysis } from '../lib/analysis'
import { DEFAULT_TASKS, getStreak, getTodayTasks, toggleTask } from '../lib/storage'
import type { TaskDay } from '../lib/storage'

interface Props { analysis: FaceAnalysis | null }
const filters = [{id:'all',label:'All tasks'},{id:'grooming',label:'Grooming'},{id:'wellness',label:'Wellness'},{id:'style',label:'Style'}] as const
export default function PlannerPage({analysis}:Props) {
 const [day,setDay]=useState<TaskDay>(()=>getTodayTasks())
 const [filter,setFilter]=useState<(typeof filters)[number]['id']>('all')
 const [notice,setNotice]=useState('')
 const [reminderTime,setReminderTime]=useState(()=>localStorage.getItem('facevault.reminder-time')||'20:00')
 const [reminderEnabled,setReminderEnabled]=useState(()=>typeof Notification!=='undefined'&&Notification.permission==='granted'&&!!localStorage.getItem('facevault.reminder-time'))
 const streak=getStreak(),done=day.completed.length,progress=Math.round(done/DEFAULT_TASKS.length*100)
 const tasks=useMemo(()=>DEFAULT_TASKS.filter(t=>filter==='all'||t.category===filter),[filter])
 const reminder=async()=>{
  if(!('Notification' in window)){setNotice('Notifications are not supported in this browser.');return}
  const permission=await Notification.requestPermission()
  if(permission==='granted'){localStorage.setItem('facevault.reminder-time',reminderTime);setReminderEnabled(true);setNotice('Daily reminder saved. FaceVault must remain open in this browser for it to fire.')}
  else setNotice('Notifications were not enabled. You can still use the checklist.')
 }
 useEffect(()=>{
  if(!reminderEnabled)return
  const check=()=>{
   const now=new Date(),parts=reminderTime.split(':').map(Number)
   if(now.getHours()<parts[0]||(now.getHours()===parts[0]&&now.getMinutes()<parts[1]))return
   const today=now.toLocaleDateString('en-CA')
   if(localStorage.getItem('facevault.reminder-last')===today)return
   if(Notification.permission==='granted'){new Notification('FaceVault daily check-in',{body:'Your self-improvement checklist is ready.'});localStorage.setItem('facevault.reminder-last',today)}
  }
  check();const timer=window.setInterval(check,30000);return()=>window.clearInterval(timer)
 },[reminderEnabled,reminderTime])
 return <div className="journey-page">
  <header className="journey-heading"><div className="journey-eyebrow">YOUR DAILY SYSTEM</div><h1>Glow-up planner</h1><p>Small, repeatable habits beat dramatic promises. Build a routine that feels realistic and sustainable.</p></header>
  <section className="journey-stats">
   <div className="journey-stat"><span>DAILY PROGRESS</span><strong>{done}<small>/{DEFAULT_TASKS.length}</small></strong><div className="journey-progress-track"><i style={{width:progress+'%'}}/></div><em>{progress}% completed today</em></div>
   <div className="journey-stat"><span>CURRENT STREAK</span><strong>{streak}<small> days</small></strong><em>Consistency, not perfection.</em></div>
   <div className="journey-stat"><span>TIME REMAINING</span><strong>{DEFAULT_TASKS.filter(t=>!day.completed.includes(t.id)).reduce((s,t)=>s+t.minutes,0)}<small> min</small></strong><em>Estimated time for today's tasks</em></div>
  </section>
  <section className="journey-panel">
   <div className="journey-panel-head"><div><div className="journey-eyebrow">TODAY'S CHECKLIST</div><h2>Keep it simple. Keep it moving.</h2></div><div className="journey-reminder-control"><label htmlFor="daily-reminder-time">Remind me at</label><input id="daily-reminder-time" type="time" value={reminderTime} onChange={e=>setReminderTime(e.target.value)}/><button className="journey-outline" onClick={()=>void reminder()}>{reminderEnabled?'Update reminder':'Enable reminder'}</button></div></div>
   {notice&&<p className="journey-notice">{notice}</p>}
   <div className="journey-filters">{filters.map(f=><button key={f.id} className={filter===f.id?'active':''} onClick={()=>setFilter(f.id)}>{f.label}</button>)}</div>
   <div className="journey-task-list">{tasks.map(task=>{const checked=day.completed.includes(task.id);return <label className={'journey-task '+(checked?'completed':'')} key={task.id}><input type="checkbox" checked={checked} onChange={()=>setDay(toggleTask(task.id))}/><span className="journey-check">{checked?'✓':''}</span><span className="journey-task-copy"><strong>{task.title}</strong><small>{task.detail}</small></span><span className="journey-task-time">{task.minutes} min</span></label>})}</div>
   {done===DEFAULT_TASKS.length&&<div className="journey-complete">✓ Daily checklist complete. Take the win.</div>}
  </section>
  {analysis?<section className="journey-panel"><div><div className="journey-eyebrow">PERSONALIZED GUIDANCE</div><h2>Coach notes from your latest scan</h2><p className="journey-muted">The AI Coach receives numeric measurements only, never your selfie or landmark coordinates.</p></div><AiReport result={analysis}/></section>:<section className="journey-empty"><div className="journey-empty-icon">✧</div><h2>Unlock your personal coach</h2><p>Complete a face scan to see measurement-based guidance here. The daily habits work without a scan.</p></section>}
  <p className="journey-disclaimer">This planner supports general grooming and wellbeing habits. It does not promise facial changes or replace professional skincare or medical advice.</p>
 </div>
}
