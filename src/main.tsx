import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { ClerkProvider } from '@clerk/react';
import { ConvexProvider, ConvexReactClient } from 'convex/react';
import { App } from './app/App';
import './styles/tokens.css';
import './styles/global.css';
import './index.css';

const clerkPublishableKey = import.meta.env.VITE_CLERK_PUBLISHABLE_KEY;

if (!clerkPublishableKey) {
  throw new Error('Missing VITE_CLERK_PUBLISHABLE_KEY');
}

/**
 * The fallback is kept so a build without the variable still runs, but it is the
 * reason the project silently sat on the wrong Convex deployment until that team's
 * free tier filled: nothing failed, so nothing was noticed. If the dashboard ever
 * shows empty data for no apparent reason, check this URL first.
 */
const convexUrl =
  import.meta.env.VITE_CONVEX_URL ||
  'https://fleet-canary-548.convex.cloud';

const client = new ConvexReactClient(convexUrl);

const root = document.getElementById('root');

if (!root) {
  throw new Error('Application root element is missing.');
}

createRoot(root).render(
  <StrictMode>
    <ClerkProvider publishableKey={clerkPublishableKey}>
      <ConvexProvider client={client}>
        <BrowserRouter>
          <App />
        </BrowserRouter>
      </ConvexProvider>
    </ClerkProvider>
  </StrictMode>,
)