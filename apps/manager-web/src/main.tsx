import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { createBrowserRouter } from 'react-router';
import { createQueryClient } from './api/queries';
import { App } from './app/App';
import { routes } from './app/routes';
import './styles/global.css';
import { applyTheme, readStoredPreference, resolveTheme } from './theme/theme';

// Apply the stored appearance before React mounts to avoid a flash.
applyTheme(resolveTheme(readStoredPreference()));

const router = createBrowserRouter(routes);
const queryClient = createQueryClient();

const container = document.getElementById('root');
if (!container) throw new Error('Missing #root element');

createRoot(container).render(
  <StrictMode>
    <App router={router} queryClient={queryClient} />
  </StrictMode>,
);
