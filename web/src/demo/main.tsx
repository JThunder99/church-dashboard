import { installFakeServer, resetDemo } from './fakeServer';
installFakeServer();

import { createRoot } from 'react-dom/client';
import { App } from '../App';
import '../styles.css';

createRoot(document.getElementById('root')!).render(
  <>
    <App />
    <div className="demo-bar" role="note">
      <span><strong>Demo:</strong> simulated devices. Settings are saved in this browser only.</span>
      <button type="button" onClick={resetDemo}>Reset demo</button>
    </div>
  </>,
);
