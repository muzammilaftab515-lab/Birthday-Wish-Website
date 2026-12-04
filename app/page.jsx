'use client';

import { useEffect, useRef } from 'react';

const APP_INITIALIZATION_KEY = '__birthdaySurpriseInitialization';

export default function Home() {
  const root = useRef(null);

  useEffect(() => {
    const container = root.current;
    if (!container || container.dataset.initialized === 'true') return;
    container.dataset.initialized = 'true';

    if (!window[APP_INITIALIZATION_KEY]) {
      window[APP_INITIALIZATION_KEY] = fetch('/birthday-ui.html')
        .then((response) => {
          if (!response.ok) throw new Error('Could not load the birthday surprise page.');
          return response.text();
        })
        .then((markup) => {
          if (!container.isConnected) throw new Error('The birthday surprise page was closed before it finished loading.');
          container.innerHTML = markup;
          return new Promise((resolve, reject) => {
            const script = document.createElement('script');
            script.src = '/app.js';
            script.onload = resolve;
            script.onerror = () => reject(new Error('Could not load the birthday surprise controls.'));
            document.body.appendChild(script);
          });
        });
    }

    window[APP_INITIALIZATION_KEY].catch(() => {
      delete window[APP_INITIALIZATION_KEY];
      container.dataset.initialized = 'false';
      if (container.isConnected) container.textContent = 'The birthday surprise could not be loaded. Refresh the page to try again.';
    });
  }, []);

  return <div ref={root} />;
}
