import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import MotionProvider from './components/core/MotionProvider';
import ErrorBoundary from './components/core/ErrorBoundary';
import './index.css';
import './gmaps-torch.css';
import 'maplibre-gl/dist/maplibre-gl.css';

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <ErrorBoundary>
      <MotionProvider>
        <App />
      </MotionProvider>
    </ErrorBoundary>
  </React.StrictMode>
);
