interface NavbarProps {
  backendOnline: boolean;
  onStartChat: () => void;
}

export function Navbar({ backendOnline, onStartChat }: NavbarProps) {
  return (
    <header className="navbar">
      <div className="container navbar-inner">
        <a href="#top" className="brand" aria-label="strangerchat.help home">
          <span className="brand-mark">S/</span>
          <span>strangerchat.help</span>
        </a>

        <div className="nav-actions">
          <div className="status-pill" title="Rust hybrid engine status">
            <span className={`pulse-dot ${backendOnline ? '' : 'dev'}`} />
            <span>{backendOnline ? 'RUST WS LIVE' : 'DEV SANDBOX'}</span>
            <span className="status-pill-text">• &lt;50ms</span>
          </div>
          <button type="button" className="btn btn-white" onClick={onStartChat}>
            Start Chat
          </button>
        </div>
      </div>
    </header>
  );
}
