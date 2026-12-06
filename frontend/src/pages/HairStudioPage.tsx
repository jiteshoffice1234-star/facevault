import { useEffect, useRef, useState } from 'react'
import type { Landmarks } from '../lib/geometry'
import { LM } from '../lib/landmarks'

type StyleId='buzz'|'crop'|'curtains'|'long'|'fade'
interface Props { imageDataUrl:string|null; landmarks:Landmarks|null; onScan:()=>void }
const styles:{id:StyleId;name:string;note:string}[]=[
 {id:'buzz',name:'Buzz cut',note:'Very short, clean silhouette'},
 {id:'crop',name:'Textured crop',note:'Short fringe with soft texture'},
 {id:'curtains',name:'Curtains',note:'Center-parted fringe concept'},
 {id:'long',name:'Long layers',note:'Longer side framing concept'},
 {id:'fade',name:'Taper fade',note:'Tighter sides with more volume on top'},
]
const colors=[{name:'Natural black',value:'#17151a'},{name:'Dark brown',value:'#3b261d'},{name:'Chestnut',value:'#70432c'},{name:'Ash brown',value:'#78695c'},{name:'Copper',value:'#a4512c'},{name:'Blonde',value:'#b99a55'}]
export default function HairStudioPage({imageDataUrl,landmarks,onScan}:Props){
 const canvasRef=useRef<HTMLCanvasElement|null>(null)
 const [style,setStyle]=useState<StyleId>('crop')
 const [color,setColor]=useState(colors[0].value)
 const [note,setNote]=useState('')
 useEffect(()=>{
  const canvas=canvasRef.current
  if(!canvas||!imageDataUrl||!landmarks||landmarks.length<478)return
  const image=new Image()
  image.onload=()=>{
   const w=image.naturalWidth,h=image.naturalHeight
   canvas.width=w;canvas.height=h
   const ctx=canvas.getContext('2d')
   if(!ctx)return
   ctx.drawImage(image,0,0,w,h)
   const p=(index:number)=>landmarks[index]
   const left=p(LM.jawEdgeImageLeft),right=p(LM.jawEdgeImageRight),forehead=p(LM.foreheadTop)
   const cx=(left.x+right.x)/2*w,faceW=Math.abs(right.x-left.x)*w
   const hairline=forehead.y*h+faceW*.025
   const top=Math.max(2,forehead.y*h-faceW*.34)
   const width=faceW*(style==='buzz'?.98:1.12)
   const leftX=cx-width*.5,rightX=cx+width*.5
   const cap=()=>{
    ctx.beginPath()
    ctx.moveTo(leftX,hairline)
    ctx.bezierCurveTo(cx-width*.57,top+faceW*.12,cx-width*.32,top,cx,top)
    ctx.bezierCurveTo(cx+width*.32,top,cx+width*.57,top+faceW*.12,rightX,hairline)
    ctx.closePath();ctx.fill()
   }
   ctx.save();ctx.fillStyle=color;ctx.strokeStyle='rgba(255,255,255,.16)';ctx.lineWidth=Math.max(1,w*.002)
   ctx.shadowColor='rgba(0,0,0,.22)';ctx.shadowBlur=faceW*.025
   ctx.globalAlpha=.9
   if(style==='buzz'){
    ctx.beginPath();ctx.ellipse(cx,top+faceW*.19,width*.49,faceW*.22,0,Math.PI,Math.PI*2);ctx.lineTo(rightX,hairline);ctx.quadraticCurveTo(cx,hairline+faceW*.02,leftX,hairline);ctx.closePath();ctx.fill()
   }else{
    cap()
    if(style==='crop'||style==='fade'){
     for(let i=0;i<11;i++){const x=cx-width*.42+i*width*.084;ctx.beginPath();ctx.moveTo(x,hairline-faceW*.01);ctx.quadraticCurveTo(x+width*.025,top+faceW*(.08+(i%3)*.018),x+width*.045,hairline-faceW*.005);ctx.stroke()}
    }
    if(style==='curtains'){
     ctx.globalCompositeOperation='destination-out';ctx.beginPath();ctx.moveTo(cx,top-faceW*.01);ctx.lineTo(cx-width*.018,hairline+faceW*.02);ctx.lineTo(cx+width*.018,hairline+faceW*.02);ctx.closePath();ctx.fill();ctx.globalCompositeOperation='source-over'
     ctx.beginPath();ctx.moveTo(cx,hairline);ctx.quadraticCurveTo(cx-width*.24,top+faceW*.1,cx-width*.3,top+faceW*.2);ctx.stroke()
     ctx.beginPath();ctx.moveTo(cx,hairline);ctx.quadraticCurveTo(cx+width*.24,top+faceW*.1,cx+width*.3,top+faceW*.2);ctx.stroke()
    }
    if(style==='long'){
     ctx.beginPath();ctx.moveTo(leftX+width*.06,hairline-faceW*.02);ctx.bezierCurveTo(leftX-width*.08,hairline+faceW*.35,leftX+width*.02,hairline+faceW*.72,leftX+width*.13,hairline+faceW*.82);ctx.lineTo(leftX+width*.24,hairline+faceW*.48);ctx.closePath();ctx.fill()
     ctx.beginPath();ctx.moveTo(rightX-width*.06,hairline-faceW*.02);ctx.bezierCurveTo(rightX+width*.08,hairline+faceW*.35,rightX-width*.02,hairline+faceW*.72,rightX-width*.13,hairline+faceW*.82);ctx.lineTo(rightX-width*.24,hairline+faceW*.48);ctx.closePath();ctx.fill() 
    }
   }
   ctx.restore()
   setNote('Preview is a stylized on-device overlay, not a photorealistic AI haircut simulation.')
  }
  image.src=imageDataUrl
 },[imageDataUrl,landmarks,style,color])
 const download=()=>{const canvas=canvasRef.current;if(!canvas)return;const link=document.createElement('a');link.download='facevault-hair-preview.png';link.href=canvas.toDataURL('image/png');link.click()}
 if(!imageDataUrl||!landmarks)return <div className="journey-page"><header className="journey-heading"><div className="journey-eyebrow">STYLE EXPERIMENTS</div><h1>Hair Studio</h1><p>Try a few haircut silhouettes against your own scan photo.</p></header><section className="journey-empty"><div className="journey-empty-icon">✂</div><h2>Scan your face first</h2><p>Hair previews use your latest on-device scan image. Your photo remains in this browser.</p><button className="journey-outline" onClick={onScan}>Open face scanner</button></section></div>
 return <div className="journey-page"><header className="journey-heading"><div className="journey-eyebrow">STYLE EXPERIMENTS</div><h1>Hair Studio</h1><p>Explore haircut silhouettes and hair colours before making a real-world change.</p></header>
  <div className="hair-studio-grid"><section className="journey-panel hair-preview-panel"><div className="journey-panel-head"><div><div className="journey-eyebrow">LIVE PREVIEW</div><h2>Your hairstyle concepts</h2></div><button className="journey-outline" onClick={download}>↓ Export PNG</button></div><div className="hair-canvas-wrap"><canvas ref={canvasRef}/></div><p className="journey-muted">{note}</p></section>
  <section className="journey-panel"><div><div className="journey-eyebrow">CHOOSE A CUT</div><h2>Haircut presets</h2></div><div className="hair-style-list">{styles.map(s=><button key={s.id} className={style===s.id?'active':''} onClick={()=>setStyle(s.id)}><strong>{s.name}</strong><small>{s.note}</small></button>)}</div><div><div className="journey-eyebrow">HAIR COLOUR</div><h2>Choose a shade</h2></div><div className="hair-colors">{colors.map(c=><button key={c.value} title={c.name} aria-label={c.name} className={color===c.value?'active':''} style={{background:c.value}} onClick={()=>setColor(c.value)}/>)}</div><p className="journey-disclaimer">The overlay is illustrative and may not follow your exact hairline. It does not alter your facial geometry or predict a real haircut result.</p></section></div>
 </div>
}
