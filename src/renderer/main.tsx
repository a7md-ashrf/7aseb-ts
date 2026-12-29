import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '../../assets/styling/theme.css';
import '../../assets/styling/main.css';
import '../../assets/styling/receipt.css';
import '../../assets/tailwind.css';
import { App } from './App';

const container = document.getElementById('root');
if (!container) {
  throw new Error('root element #root not found');
}

createRoot(container).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
