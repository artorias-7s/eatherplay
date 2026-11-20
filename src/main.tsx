import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import { ControllerProvider } from './context/ControllerContext.tsx';
import './index.css';

createRoot(document.getElementById('root')!).render(
  <ControllerProvider>
    <App />
  </ControllerProvider>,
);
