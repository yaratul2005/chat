const AVAILABLE_TOPICS = [
  'Rust & Systems',
  'Late Night',
  'Music',
  'Tech & AI',
  'Gaming',
  'Random',
];

interface HeroSectionProps {
  selectedTopics: string[];
  onToggleTopic: (topic: string) => void;
  onStartChat: () => void;
}

export function HeroSection({
  selectedTopics,
  onToggleTopic,
  onStartChat,
}: HeroSectionProps) {
  return (
    <div>
      <div className="eyebrow">
        <span>strangerchat.help</span>
        <span>•</span>
        <span>Rust + Hybrid Real-Time</span>
      </div>

      <h1 className="hero-title">
        Talk to <span className="highlight-badge">strangers</span>{' '}
        <span className="highlight-cyan">instantly.</span> Zero friction.
      </h1>

      <p className="hero-subtitle">
        A high-contrast, ultra-responsive anonymous chat platform engineered with{' '}
        <strong className="highlight-lime">Rust WebSockets</strong> and a modern
        hybrid frontend. No sign-ups, no clutter — just real conversations.
      </p>

      <div className="interests-box">
        <span className="interests-label">Pick vibes (optional)</span>
        <div className="tag-list">
          {AVAILABLE_TOPICS.map((topic) => {
            const active = selectedTopics.includes(topic);
            return (
              <button
                key={topic}
                type="button"
                className={`tag-chip ${active ? 'active' : ''}`}
                onClick={() => onToggleTopic(topic)}
                aria-pressed={active}
              >
                #{topic}
              </button>
            );
          })}
        </div>
      </div>

      <div className="hero-cta-row">
        <button type="button" className="btn btn-white" onClick={onStartChat}>
          Match with a Stranger →
        </button>
        <a href="#architecture" className="btn btn-outline">
          Hybrid Stack
        </a>
      </div>

      <div className="telemetry-strip">
        <div className="telemetry-item">
          <strong>&lt; 25ms</strong>
          <span>RUST MATCHMAKER</span>
        </div>
        <div className="telemetry-item">
          <strong>0 Logs</strong>
          <span>EPHEMERAL BY DEFAULT</span>
        </div>
        <div className="telemetry-item">
          <strong>100%</strong>
          <span>RESPONSIVE HYBRID UI</span>
        </div>
      </div>
    </div>
  );
}
