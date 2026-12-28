import { Component, type ReactNode } from 'react';

/** 화면을 그리다 오류가 나도 빈 화면 대신 안내를 보여 준다. */
export class ErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  override componentDidCatch(err: unknown) {
    console.error('화면 오류', err);
  }

  override render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div className="wrap solo empty">
        <strong>화면을 그리지 못했습니다</strong>
        <p>새로고침해도 계속되면 동아리에 알려 주세요.</p>
        <button className="btn btn-primary" onClick={() => location.reload()}>
          새로고침
        </button>
      </div>
    );
  }
}
