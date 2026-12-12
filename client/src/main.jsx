import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { Provider } from 'react-redux';
import App from './App.jsx';
import './index.css';
import { store } from './app/store.js';
import { configureApiClient } from './services/apiClient.js';

configureApiClient({
  getAccessToken: () => store.getState().auth.accessToken,
  getCsrfToken: () => store.getState().auth.csrfToken,
  getSessionGeneration: () => store.getState().companies.sessionGeneration,
  onUnauthorized: () => store.dispatch({ type: 'auth/clearCredentials' }),
});

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <Provider store={store}>
      <BrowserRouter>
        <App />
      </BrowserRouter>
    </Provider>
  </StrictMode>,
);
