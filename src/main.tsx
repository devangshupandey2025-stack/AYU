import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { ConvexProvider, ConvexReactClient } from 'convex/react';
import { App } from './app/App';
import './styles/tokens.css';
import './styles/global.css';
import './index.css';

const convexUrl = import.meta.env.VITE_CONVEX_URL || 'https://capable-guineapig-23.convex.cloud';
const client = new ConvexReactClient(convexUrl);

const root = document.getElementById('root');
if (!root) throw new Error('Application root element is missing.');

createRoot(root).render(
  <StrictMode>
    <ConvexProvider client={client}>
      <BrowserRouter>
        <App />
      </BrowserRouter>
    </ConvexProvider>
  </StrictMode>,
);
