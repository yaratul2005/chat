const PILLARS = [
  {
    kicker: '01 / RUST CORE',
    color: 'var(--accent-cyan)',
    title: 'Axum + Tokio Concurrency',
    desc: 'Memory-safe, lock-free async matchmaking engineered to handle thousands of simultaneous WebSocket sessions.',
  },
  {
    kicker: '02 / HYBRID SPEED',
    color: 'var(--accent-lime)',
    title: 'WebSockets + WebRTC Ready',
    desc: 'Instant text transport today with clean signaling hooks for peer-to-peer voice, video, and WASM helpers.',
  },
  {
    kicker: '03 / ZERO FRICTION',
    color: 'var(--accent-violet)',
    title: 'Ephemeral Privacy',
    desc: 'No accounts, no persistent chat logs, and one-tap Next/Skip so every conversation starts fresh.',
  },
  {
    kicker: '04 / RESPONSIVE UI',
    color: 'var(--accent-coral)',
    title: 'Dark & White Contrast',
    desc: 'Mobile-first 100dvh layout with bold modern display type, crisp white highlights, and reduced-motion support.',
  },
];

export function TechPillars() {
  return (
    <section id="architecture" className="pillars-section container">
      <h2 className="section-heading">
        Built for <span className="highlight-cyan">super-responsive</span> hybrid
        scale.
      </h2>
      <div className="pillars-grid">
        {PILLARS.map((item) => (
          <article key={item.title} className="pillar-card">
            <div className="pillar-kicker" style={{ color: item.color }}>
              {item.kicker}
            </div>
            <h3 className="pillar-title">{item.title}</h3>
            <p className="pillar-desc">{item.desc}</p>
          </article>
        ))}
      </div>
    </section>
  );
}
