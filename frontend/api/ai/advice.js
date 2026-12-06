const rateBuckets = new Map()
const labelPattern = /^[a-zA-Z0-9][a-zA-Z0-9 /&()._'-]{0,59}$/
const suspicious = /ignore (all |any |the )?(previous|prior|above) instructions|system prompt|system override|you are now|roleplay as|jailbreak/i
function validLabel(value) { return typeof value === 'string' && value.length <= 60 && labelPattern.test(value) && !suspicious.test(value) }
function validPayload(body) {
 if (!body || typeof body !== 'object') return false
 if (!Number.isFinite(body.compositeScore) || body.compositeScore < 0 || body.compositeScore > 100) return false
 if (!Number.isFinite(body.pslBand) || body.pslBand < 1 || body.pslBand > 10) return false
 if (!Array.isArray(body.categories) || body.categories.length > 20 || !Array.isArray(body.metrics) || body.metrics.length > 60) return false
 if (body.faceShape && !validLabel(body.faceShape)) return false
 return body.categories.every(c => validLabel(c.label) && Number.isFinite(c.score) && c.score >= 0 && c.score <= 1) &&
  body.metrics.every(m => validLabel(m.label) && Number.isFinite(m.value) && Number.isFinite(m.ideal) && Number.isFinite(m.tolerance) && m.tolerance >= 0 && Number.isFinite(m.score) && m.score >= 0 && m.score <= 1.5 && (!m.unit || (typeof m.unit === 'string' && m.unit.length <= 8)))
}
function unavailable(message) { return { available:false, reason:'not-configured', message } }
function promptFor(data) {
 const categories=data.categories.map(c=>c.label+': '+Math.round(c.score*100)+'%').join('\n')
 const metrics=data.metrics.map(m=>m.label+': '+m.value.toFixed(3)+' '+(m.unit||'')+' (ideal '+m.ideal+', score '+Math.round(m.score*100)+'/100)').join('\n')
 return [
  'You are a warm, evidence-informed grooming and self-improvement advisor. Use only the supplied numeric measurements.',
  'Never shame or judge the person. Facial thirds and golden-ratio canons are loose references, not scientific rules. Do not recommend surgery, injections, medication, or pseudoscientific bone-changing methods. Focus on realistic free or low-cost grooming, sleep, skincare basics, posture, style and photo technique.',
  'Be encouraging, honest and concise. Output strict JSON only with this shape: {"summary":"one paragraph","priorities":[{"area":"label","score":0,"why":"measured reason","action":"practical action"}],"quickWins":["action 1","action 2"]}. Include 2-3 priorities and 2-3 quick wins.',
  'Score: '+data.compositeScore+'/100. Face shape: '+(data.faceShape||'unknown'),
  'Category scores:\n'+categories,
  'Metrics:\n'+metrics
 ].join('\n\n')
}
export default async function handler(req,res) {
 if (req.method !== 'POST') { res.setHeader('Allow','POST'); return res.status(405).json({error:'Method not allowed'}) }
 const ip=String(req.headers['x-forwarded-for']||'unknown').split(',')[0].trim()
 const now=Date.now(),bucket=rateBuckets.get(ip)
 if (bucket && now-bucket.start<3600000 && bucket.count>=20) return res.status(429).json({error:'AI advice limit reached. Try again later.'})
 if (!bucket || now-bucket.start>=3600000) rateBuckets.set(ip,{start:now,count:1}); else bucket.count++
 if (!validPayload(req.body)) return res.status(400).json({error:'Invalid numeric analysis payload'})
 const key=process.env.AI_API_KEY,base=(process.env.AI_BASE_URL||'').replace(/\/+$/,'')
 if (!key || !base) return res.status(200).json(unavailable('AI Coach is ready for a provider connection. Add AI_API_KEY and AI_BASE_URL to the Vercel project environment to enable generated coaching. Your local rule-based guidance remains available.'))
 const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),30000)
 try {
  const response=await fetch(base+'/chat/completions',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+key},body:JSON.stringify({model:process.env.AI_MODEL||'nvidia/llama-3.3-nemotron-super-49b-v1',temperature:0.5,max_tokens:900,messages:[{role:'system',content:'Output valid JSON only.'},{role:'user',content:promptFor(req.body)}]}),signal:controller.signal})
  if(!response.ok) throw new Error('Provider returned '+response.status)
  const data=await response.json(),raw=data?.choices?.[0]?.message?.content
  if(typeof raw!=='string') throw new Error('Empty AI response')
  const start=raw.indexOf('{'),end=raw.lastIndexOf('}')
  const parsed=JSON.parse(start>=0&&end>start?raw.slice(start,end+1):raw)
  if(typeof parsed.summary!=='string'||!Array.isArray(parsed.priorities)||!Array.isArray(parsed.quickWins)) throw new Error('Invalid AI response shape')
  return res.status(200).json({available:true,provider:base.includes('nvidia')||base.includes('integrate.api')?'NVIDIA NIM':'AI',summary:parsed.summary,priorities:parsed.priorities.slice(0,3),quickWins:parsed.quickWins.slice(0,3)})
 } catch(err) {
  const timeout=err?.name==='AbortError'
  return res.status(200).json({available:false,reason:timeout?'timeout':'malformed',message:timeout?'The AI provider timed out. Your local rule-based guidance is still available.':'The AI provider could not return a valid response. Your local rule-based guidance is still available.'})
 } finally { clearTimeout(timer) }
}
