import { createElement, StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './app.tsx';
import { createSampleReader } from './sample-workspace.ts';
import './styles.css';

const container = document.getElementById('app');
if (!container) throw new Error('Missing application mount');
createRoot(container).render(
  createElement(
    StrictMode,
    null,
    createElement(App, { reader: createSampleReader() }),
  ),
);
