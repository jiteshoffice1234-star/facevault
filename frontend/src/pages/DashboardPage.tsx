import type { CSSProperties, ReactNode } from 'react'

type Destination = 'scan' | 'avatar' | 'themes' | 'planner' | 'progress' | 'hair'

interface DashboardPageProps {
  onNavigate: (page: Destination) => void
  hasAnalysis: boolean
}

const panel: CSSProperties = {
  background: 'linear-gradient(145deg, color-mix(in srgb, var(--surface) 94%, var(--primary) 6%), var(--surface))',
  border: '1px solid var(--border)',
  borderRadius: 24,
  boxShadow: 'var(--shadow-md)',
}

function Mark({ children }: { children: ReactNode }) {
  return <span className="dash-mark" aria-hidden="true">{children}</span>
}

export default function DashboardPage({ onNavigate, hasAnalysis }: DashboardPageProps) {
  return (
    <div className="dashboard-shell">
      <section className="dashboard-hero" style={panel}>
        <div className="dashboard-hero-copy">
          <div className="dashboard-eyebrow"><span className="dashboard-live-dot" /> YOUR PRIVATE SELF-IMPROVEMENT STUDIO</div>
          <h1>Understand your features.<br /><span>Build your best routine.</span></h1>
          <p>Face analysis, practical guidance and creative tools in one private workspace. Your photos stay on your device.</p>
          <div className="dashboard-actions">
            <button className="dashboard-primary" onClick={() => onNavigate('scan')}>
              {hasAnalysis ? 'Scan again' : 'Start your face scan'} <span aria-hidden="true">↗</span>
            </button>
            <button className="dashboard-secondary" onClick={() => onNavigate('avatar')}>Open Avatar Studio</button>
          </div>
          <div className="dashboard-trust"><span>⌁</span> On-device analysis <i /> No account <i /> No photo uploads</div>
        </div>
        <div className="dashboard-visual" aria-hidden="true">
          <div className="dashboard-orbit orbit-one" />
          <div className="dashboard-orbit orbit-two" />
          <div className="dashboard-face">
            <svg viewBox="0 0 220 260" role="presentation">
              <defs><linearGradient id="faceLine" x1="0" x2="1" y1="0" y2="1"><stop stopColor="var(--primary)" /><stop offset="1" stopColor="var(--accent)" /></linearGradient></defs>
              <path d="M110 22 C58 22 42 67 47 126 C51 185 78 226 110 237 C142 226 169 185 173 126 C178 67 162 22 110 22Z" fill="none" stroke="url(#faceLine)" strokeWidth="2.4" />
              <path d="M66 105 Q85 91 101 105 M119 105 Q135 91 154 105 M104 145 Q110 151 116 145 M82 179 Q110 196 138 179" fill="none" stroke="url(#faceLine)" strokeWidth="2" strokeLinecap="round" />
              <path d="M110 29V231 M49 130H171 M63 81H157 M73 195H147" stroke="var(--primary)" opacity=".24" strokeDasharray="3 6" />
              {[[110,29],[49,130],[171,130],[110,237],[66,105],[154,105],[110,145],[82,179],[138,179]].map(([cx,cy],i)=><circle key={i} cx={cx} cy={cy} r="3" fill="var(--primary)" />)}
            </svg>
            <div className="dashboard-scanline" />
          </div>
          <div className="dashboard-chip chip-top">478 LANDMARKS</div>
          <div className="dashboard-chip chip-bottom">100% PRIVATE</div>
        </div>
      </section>

      <section className="dashboard-section">
        <div className="dashboard-section-heading">
          <div><div className="dashboard-kicker">YOUR WORKSPACE</div><h2>Tools to get started</h2></div>
          <span className="dashboard-section-note">Core tools</span>
        </div>
        <div className="dashboard-tool-grid">
          <button className="dashboard-tool-card" onClick={() => onNavigate('scan')}>
            <Mark>⌕</Mark><span className="dashboard-card-status">READY</span>
            <h3>Face analysis</h3><p>Scan facial landmarks, explore proportions and review your measurement breakdown.</p>
            <span className="dashboard-card-link">Open scanner <b>↗</b></span>
          </button>
          <button className="dashboard-tool-card" onClick={() => onNavigate('scan')}>
            <Mark>✧</Mark><span className="dashboard-card-status">READY</span>
            <h3>AI improvement coach</h3><p>Turn your scan measurements into clear, practical suggestions and next steps.</p>
            <span className="dashboard-card-link">Open AI coach <b>↗</b></span>
          </button>
          <button className="dashboard-tool-card" onClick={() => onNavigate('avatar')}>
            <Mark>◉</Mark><span className="dashboard-card-status">READY</span>
            <h3>Avatar studio</h3><p>Create a stylized face avatar, customize its look and export your artwork.</p>
            <span className="dashboard-card-link">Create avatar <b>↗</b></span>
          </button>
          <button className="dashboard-tool-card" onClick={() => onNavigate('planner')}>
            <Mark>✓</Mark><span className="dashboard-card-status">READY</span>
            <h3>Glow-up planner</h3><p>Build a daily routine with grooming, wellbeing and style habits you can actually keep.</p>
            <span className="dashboard-card-link">Open daily plan <b>↗</b></span>
          </button>
          <button className="dashboard-tool-card" onClick={() => onNavigate('progress')}>
            <Mark>⌁</Mark><span className="dashboard-card-status">READY</span>
            <h3>Progress tracker</h3><p>Keep a private scan archive, compare reports and see your routine consistency.</p>
            <span className="dashboard-card-link">View progress <b>↗</b></span>
          </button>
          <button className="dashboard-tool-card" onClick={() => onNavigate('hair')}>
            <Mark>✂</Mark><span className="dashboard-card-status">BETA</span>
            <h3>Hair Studio</h3><p>Preview haircut silhouettes and colour concepts on your latest local scan image.</p>
            <span className="dashboard-card-link">Try hair concepts <b>↗</b></span>
          </button>
          <button className="dashboard-tool-card" onClick={() => onNavigate('themes')}>
            <Mark>◐</Mark><span className="dashboard-card-status">READY</span>
            <h3>Personalize FaceVault</h3><p>Choose a visual theme and make the workspace feel like yours.</p>
            <span className="dashboard-card-link">Explore themes <b>↗</b></span>
          </button>
        </div>
      </section>

      <section className="dashboard-lower-grid">
        <div className="dashboard-progress" style={panel}>
          <div className="dashboard-section-heading"><div><div className="dashboard-kicker">YOUR JOURNEY</div><h2>Progress snapshot</h2></div><Mark>↗</Mark></div>
          {hasAnalysis ? (
            <><div className="dashboard-progress-ready"><span className="dashboard-progress-icon">✓</span><div><strong>First analysis completed</strong><p>Your latest scan is ready to revisit in the scanner.</p></div></div><button className="dashboard-text-link" onClick={() => onNavigate('scan')}>View latest analysis →</button></>
          ) : (
            <><div className="dashboard-empty-ring"><span>01</span></div><strong>Your first scan starts here</strong><p>Complete a scan to unlock your measurement report and personalized guidance.</p><button className="dashboard-text-link" onClick={() => onNavigate('scan')}>Start your baseline scan →</button></>
          )}
        </div>
        <div className="dashboard-roadmap" style={panel}>
          <div className="dashboard-kicker">THE BIGGER PICTURE</div><h2>More than a face score.</h2>
          <p>FaceVault is being built as a wider self-improvement toolkit. These modules need their own reliable models and testing before they can make useful claims.</p>
          <div className="dashboard-roadmap-list">
            <div><span className="roadmap-icon">✂</span><span><strong>Hair & beard try-on</strong><small>Hairstyle previews and grooming experiments</small></span><em>IN DEVELOPMENT</em></div>
            <div><span className="roadmap-icon">◈</span><span><strong>Personal color analysis</strong><small>Undertone, contrast and palette guidance</small></span><em>IN DEVELOPMENT</em></div>
            <div><span className="roadmap-icon">♫</span><span><strong>Voice & confidence coach</strong><small>Speech pace, pitch and clarity exercises</small></span><em>IN DEVELOPMENT</em></div>
            <div><span className="roadmap-icon">⌁</span><span><strong>Progress journal</strong><small>Private scan history and routine tracking</small></span><em>IN DEVELOPMENT</em></div>
          </div>
        </div>
      </section>

      <div className="dashboard-footnote"><span>ⓘ</span> Face geometry is an estimate, not an objective measure of attractiveness or personal worth. Recommendations are for general self-improvement, not medical advice.</div>
    </div>
  )
}
