import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './styles/dialektico-theme.css';
import './styles/editor.css';
import { App } from './App';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>
);
