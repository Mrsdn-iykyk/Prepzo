import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import {FirebaseErrorBoundary} from './firebase/FirebaseErrorBoundary';
import './index.css';

createRoot(document.getElementById('root')!).render(
  <FirebaseErrorBoundary>
    <App />
  </FirebaseErrorBoundary>,
);
