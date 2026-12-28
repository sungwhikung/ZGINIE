import '@fontsource-variable/noto-serif-kr/wght.css';
import 'pretendard/dist/web/variable/pretendardvariable-dynamic-subset.css';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import './styles.css';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router';
import { App } from './App.tsx';
import { StoreProvider } from './lib/store.tsx';
import { UiProvider } from './lib/ui.tsx';

createRoot(document.getElementById('root')!).render(
  <BrowserRouter>
    <UiProvider>
      <StoreProvider>
        <ErrorBoundary>
          <App />
        </ErrorBoundary>
      </StoreProvider>
    </UiProvider>
  </BrowserRouter>,
);
