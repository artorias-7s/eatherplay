import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import { ControllerProvider } from './context/ControllerContext.tsx';
import { LanguageProvider } from './context/LanguageContext.tsx';
import './index.css';

createRoot(document.getElementById('root')!).render(
  <LanguageProvider>
    <ControllerProvider>
      <App />
    </ControllerProvider>
  </LanguageProvider>,
);
