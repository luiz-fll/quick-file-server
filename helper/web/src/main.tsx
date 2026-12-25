import '@gjsify/adwaita-web';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App.tsx';
import './styles.css';

const rootElement = document.getElementById('root');
if (rootElement === null) {
  throw new Error('Root element was not found in the page.');
}

createRoot(rootElement).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
