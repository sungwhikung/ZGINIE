import '@fontsource-variable/noto-serif-kr/wght.css';
import 'pretendard/dist/web/variable/pretendardvariable-dynamic-subset.css';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import './styles.css';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router';
import { App } from './App.tsx';
import { StoreProvider } from './lib/store.tsx';
import { UiProvider } from './lib/ui.tsx';

// 새 버전을 배포하면 열어 둔 화면이 찾는 옛 파일이 사라진다. 한 번만 새로 연다.
window.addEventListener('vite:preloadError', (e) => {
  const last = Number(sessionStorage.getItem('ginie-reloaded') ?? 0);
  if (Date.now() - last < 60_000) return;
  e.preventDefault();
  sessionStorage.setItem('ginie-reloaded', String(Date.now()));
  location.reload();
});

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
