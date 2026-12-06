import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import '../../sidepanel/src/index.css';
import { readThemeMode } from '../../shared/theme';

const themeMode = readThemeMode();
const systemThemeQuery = window.matchMedia('(prefers-color-scheme: light)');
const applyTheme = () => {
  document.documentElement.dataset.theme =
    themeMode === 'system' ? (systemThemeQuery.matches ? 'light' : 'dark') : themeMode;
};
applyTheme();
systemThemeQuery.addEventListener('change', applyTheme);

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
