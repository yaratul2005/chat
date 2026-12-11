import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './styles/global.css';
import App from './App';
import AdminApp from './AdminApp';
import ProfilePage from './ProfilePage';

const currentPath = window.location.pathname.replace(/\/$/, '');
const Root = currentPath === '/admin' ? AdminApp : currentPath === '/profile' ? ProfilePage : App;

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Root />
  </StrictMode>
);
