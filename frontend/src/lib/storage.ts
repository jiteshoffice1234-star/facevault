import type { FaceAnalysis } from './analysis'

export interface ScanRecord {
  id: string
  createdAt: string
  score: number
  faceShape: string
  categories: { id: string; label: string; score: number }[]
}
export interface DailyTask {
  id: string
  title: string
  detail: string
  category: 'grooming' | 'wellness' | 'style'
  minutes: number
}
export interface TaskDay { date: string; completed: string[] }
const HISTORY_KEY = 'facevault.scan-history.v1'
const TASKS_KEY = 'facevault.task-days.v1'
const ANALYSIS_KEY = 'facevault.latest-analysis.v1'
export const DEFAULT_TASKS: DailyTask[] = [
 {id:'water',title:'Stay hydrated',detail:'Keep water nearby and drink regularly.',category:'wellness',minutes:1},
 {id:'sleep',title:'Protect your sleep window',detail:'Aim for a consistent, restorative bedtime.',category:'wellness',minutes:2},
 {id:'cleanse',title:'Simple skincare routine',detail:'Cleanse gently and moisturize with products suited to your skin.',category:'grooming',minutes:5},
 {id:'spf',title:'Apply sun protection',detail:'Use broad-spectrum SPF 30+ when heading outdoors.',category:'grooming',minutes:2},
 {id:'hair',title:'Hair and grooming check',detail:'Keep hair, facial hair and nails tidy.',category:'grooming',minutes:5},
 {id:'posture',title:'Posture reset',detail:'Take a short movement break and reset your posture.',category:'wellness',minutes:3},
 {id:'movement',title:'Move your body',detail:'Take a walk or do movement you enjoy.',category:'wellness',minutes:20},
 {id:'style',title:'Plan tomorrow’s outfit',detail:'Choose something comfortable that fits your day.',category:'style',minutes:3},
]
function read<T>(key:string,fallback:T):T { try { const value=localStorage.getItem(key); return value ? JSON.parse(value) as T : fallback } catch { return fallback } }
function write<T>(key:string,value:T):void { try { localStorage.setItem(key,JSON.stringify(value)) } catch { /* storage unavailable */ } }
export function getHistory():ScanRecord[]{ return read<ScanRecord[]>(HISTORY_KEY,[]) }
export function getLatestAnalysis():FaceAnalysis|null { return read<FaceAnalysis|null>(ANALYSIS_KEY,null) }
export function saveScan(analysis:FaceAnalysis):ScanRecord[]{
 const record:ScanRecord={id:typeof crypto!=='undefined'&&crypto.randomUUID?crypto.randomUUID():String(Date.now()),createdAt:new Date().toISOString(),score:Math.round(analysis.breakdown.composite),faceShape:analysis.faceShape,categories:analysis.breakdown.categories.map(c=>({id:c.id,label:c.label,score:Math.round(c.score)}))}
 const history=[record,...getHistory()].slice(0,50);write(HISTORY_KEY,history);write(ANALYSIS_KEY,analysis);return history
}
export function getTaskDays():TaskDay[]{return read<TaskDay[]>(TASKS_KEY,[])}
export function getTodayTasks():TaskDay{const today=new Date().toLocaleDateString('en-CA');return getTaskDays().find(d=>d.date===today)??{date:today,completed:[]}}
export function toggleTask(id:string):TaskDay{const today=getTodayTasks();const completed=today.completed.includes(id)?today.completed.filter(x=>x!==id):[...today.completed,id];const next={date:today.date,completed};write(TASKS_KEY,[next,...getTaskDays().filter(d=>d.date!==today.date)].slice(0,180));return next}
export function getStreak():number{const days=new Set(getTaskDays().filter(d=>d.completed.length>0).map(d=>d.date));let streak=0;const cursor=new Date();if(!days.has(cursor.toLocaleDateString('en-CA')))cursor.setDate(cursor.getDate()-1);while(days.has(cursor.toLocaleDateString('en-CA'))){streak++;cursor.setDate(cursor.getDate()-1)}return streak}
export function clearLocalProgress():void{try{localStorage.removeItem(HISTORY_KEY);localStorage.removeItem(TASKS_KEY);localStorage.removeItem(ANALYSIS_KEY)}catch{/* storage unavailable */}if(typeof window!=='undefined')window.dispatchEvent(new Event('facevault:progress-cleared'))}
