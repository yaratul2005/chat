import { useEffect, useState } from 'react';
import { Navbar } from './components/Navbar';
import { HeroSection } from './components/HeroSection';
import { ChatPreview } from './components/ChatPreview';
import { TechPillars } from './components/TechPillars';

export function App() {
  const [selectedTopics, setSelectedTopics] = useState<string[]>(['Rust & Systems']);
  const [matchTrigger, setMatchTrigger] = useState(0);
  const [backendOnline, setBackendOnline] = useState(false);

  useEffect(() => {
    let active = true;
    fetch('/health')
      .then((res) => {
        if (active && res.ok) setBackendOnline(true);
      })
      .catch(() => {
        if (active) setBackendOnline(false);
      });
    return () => {
      active = false;
    };
  }, []);

  function handleToggleTopic(topic: string) {
    setSelectedTopics((prev) =>
      prev.includes(topic) ? prev.filter((t) => t !== topic) : [...prev, topic]
    );
  }

  function handleStartChat() {
    setMatchTrigger((n) => n + 1);
  }

  return (
    <div id="top" className="page-shell">
      <Navbar backendOnline={backendOnline} onStartChat={handleStartChat} />

      <main>
        <section className="hero-section container">
          <div className="hero-grid">
            <HeroSection
              selectedTopics={selectedTopics}
              onToggleTopic={handleToggleTopic}
              onStartChat={handleStartChat}
            />
            <ChatPreview
              selectedTopics={selectedTopics}
              matchTrigger={matchTrigger}
              backendOnline={backendOnline}
            />
          </div>
        </section>

        <TechPillars />
      </main>

      <footer className="footer">
        <div className="container footer-inner">
          <span>
            <strong style={{ color: 'var(--text-white)' }}>strangerchat.help</strong>{' '}
            — Development Homepage Foundation
          </span>
          <a
            href="https://github.com/yaratul2005/chat"
            target="_blank"
            rel="noreferrer"
            style={{ color: 'var(--accent-cyan)' }}
          >
            github.com/yaratul2005/chat ↗
          </a>
        </div>
      </footer>
    </div>
  );
}

export default App;
