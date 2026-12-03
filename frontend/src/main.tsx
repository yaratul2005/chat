import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './styles/global.css';
import App from './App';
import AdminApp from './AdminApp';

const Root = window.location.pathname.replace(/\/$/, '') === '/admin' ? AdminApp : App;

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Root />
  </StrictMode>
);
