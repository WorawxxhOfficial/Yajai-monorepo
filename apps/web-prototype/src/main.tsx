import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { required } from '@yajai/domain';
import '@fontsource-variable/inter';
import '@fontsource/anuphan/thai-400.css';
import '@fontsource/anuphan/thai-500.css';
import '@fontsource/anuphan/thai-600.css';
import '@fontsource/anuphan/thai-700.css';
import './styles.css';
import { App } from './App';

createRoot(required(document.getElementById('root'), '#root element')).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
