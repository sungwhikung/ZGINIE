import { Fragment, type ReactNode } from 'react';
import { Link, NavLink, useParams } from 'react-router';
import { GradeRibbon } from '../components/Book.tsx';
import { PageHead } from '../components/Layout.tsx';
import { PRIVACY_TEXT, TERMS } from '../content/legal.ts';
import { useStore } from '../lib/store.tsx';

const GRADES: { grade: string; ratio: string; summary: string; cover: string; spine: string; inside: string }[] = [
  {
    grade: '최상',
    ratio: '정가의 85%',
    summary: '새것에 가까운 책',
    cover: '변색, 찢어짐, 닳음, 낙서, 얼룩 없음. 양장본의 겉표지 있음',
    spine: '변색, 낙서, 닳음, 얼룩 없음',
    inside: '변색, 낙서, 변형, 얼룩, 접힘, 제본 탈착 없음',
  },
  {
    grade: '상',
    ratio: '정가의 50%',
    summary: '사용감은 조금 있지만 깨끗한 책',
    cover: '희미한 변색이나 작은 얼룩, 약간의 모서리 해짐. 찢어짐과 낙서 없음. 양장본의 겉표지 있음',
    spine: '희미한 변색이나 작은 얼룩, 약간의 닳음. 낙서 없음',
    inside: '아주 약간의 접힘. 변색, 낙서, 변형, 얼룩, 제본 탈착 없음',
  },
  {
    grade: '중',
    ratio: '정가의 30%',
    summary: '사용감이 많아 헌 느낌이 나는 책',
    cover: '전체적인 변색, 모서리 해짐, 2cm 이하 찢어짐, 오염, 낙서. 양장본의 겉표지 없음',
    spine: '전체적인 변색, 모서리 해짐, 오염, 낙서(이름 포함)',
    inside: '변색, 2cm 이하 찢어짐, 5쪽 이하의 필기와 밑줄, 얼룩. 제본 탈착 없음',
  },
];

const TABS: Record<string, string> = { grades: '검수 기준', refund: '취소·환불', terms: '이용약관', privacy: '개인정보 처리방침' };

export function GuidePage() {
  const { tab = 'grades' } = useParams();
  const content: Record<string, ReactNode> = {
    grades: <Grades />,
    refund: <Refund />,
    terms: <div className="legal">{TERMS}</div>,
    privacy: <Privacy />,
  };
  const current = tab in TABS ? tab : 'grades';
  return (
    <div className="wrap page guide">
      <PageHead title={TABS[current]!} />
      <nav className="tabs" aria-label="안내">
        {Object.entries(TABS).map(([key, label]) => (
          <NavLink key={key} to={`/guide/${key}`} className={current === key ? 'active' : ''}>
            {label}
          </NavLink>
        ))}
      </nav>
      {content[current]}
    </div>
  );
}

function Grades() {
  return (
    <div className="guide-body">
      <p>동아리가 책을 매입하고 검수할 때 쓰는 기준입니다. 표지, 책등, 속지 가운데 가장 낮은 단계가 그 책의 등급이 됩니다.</p>
      {GRADES.map((g) => (
        <section key={g.grade} className="grade">
          <GradeRibbon grade={g.grade} />
          <div>
            <h2>{g.summary}</h2>
            <p className="hint">{g.ratio}</p>
            <dl className="facts">
              {(
                [
                  ['표지', g.cover],
                  ['책등·책배', g.spine],
                  ['속지·제본', g.inside],
                ] as const
              ).map(([k, v]) => (
                <div key={k}>
                  <dt>{k}</dt>
                  <dd>{v}</dd>
                </div>
              ))}
            </dl>
          </div>
        </section>
      ))}
      <section>
        <h2>매입하지 않는 책</h2>
        <ul className="bullets">
          <li>2cm가 넘는 찢어짐, 5쪽이 넘는 낙서, 심한 오염이나 젖은 흔적이 있는 책</li>
          <li>낙장이 있거나 제본이 떨어진 책, 나눠 묶은 책</li>
          <li>부록이 없는 학습서</li>
          <li>도서관·대여점·공공기관 스티커가 붙었거나 증정·비매품 도장이 찍힌 책</li>
          <li>이미 재고가 많은 책, 불법 복제한 책</li>
        </ul>
        <p className="hint">
          받을 수 있는 책이라면 <Link to="/sell">책 팔기·기부</Link>에서 신청해 주세요.
        </p>
      </section>
      <section>
        <h2>예를 들면</h2>
        <ul className="bullets">
          <li>새 책처럼 깨끗해도 겉표지가 없는 양장본은 ‘중’입니다.</li>
          <li>새것 같아도 북클릿이 반으로 찢어진 음반은 매입하지 않습니다.</li>
        </ul>
      </section>
    </div>
  );
}

function Refund() {
  const { settings } = useStore();
  const rows: [string, ReactNode][] = [
    [
      '받기 전에 취소하기',
      <>
        수령일 전날까지 내 정보 &gt; 주문 내역에서 직접 취소할 수 있습니다. 이미 입금했다면 환불받을
        계좌를 적어 주세요. 동아리가 확인하고 보내 드립니다.
      </>,
    ],
    [
      '받는 날 바꾸기',
      <>입금이 확인된 주문은 수령일 전날까지 주문 내역에서 날짜를 바꿀 수 있습니다. 수령일부터는 1:1 문의로 알려 주세요.</>,
    ],
    [
      '받은 뒤에 문제를 발견했을 때',
      <>
        설명과 다른 책이거나 적혀 있지 않은 파손·오염이 있으면 받은 날부터 20일 안에 알려 주세요. 낙장이나 인쇄 오류 같은 파본은
        발견한 날부터 30일(받은 날부터 최대 3개월)입니다. 이때 드는 비용은 지니가 냅니다.
      </>,
    ],
    [
      '마음이 바뀌었을 때',
      <>받은 날부터 20일 안에, 받은 상태 그대로인 책만 돌려받습니다. 잡지·만화책·화보집은 마음이 바뀌어 반품할 수 없습니다.</>,
    ],
    [
      '입금 마감',
      <>
        수령일 3일 전까지 입금해야 합니다. 마감이 지나면 예약이 자동으로 취소됩니다. 입금한 뒤 주문 내역에서 ‘입금했어요’를
        누르면 동아리가 확인할 때까지 예약이 유지됩니다.
      </>,
    ],
    [
      '이용 제한',
      <>
        입금하지 않아 동아리가 취소했거나 말없이 책을 받으러 오지 않으면 첫 번째는 14일, 두 번째부터는 그 학기가 끝날 때까지 주문할 수
        없습니다.
      </>,
    ],
    [
      '받는 곳',
      <>
        {settings.pickupPlace}, {settings.pickupTime}
      </>,
    ],
  ];
  return (
    <div className="guide-body">
      {rows.map(([title, body]) => (
        <section key={title}>
          <h2>{title}</h2>
          <p>{body}</p>
        </section>
      ))}
    </div>
  );
}

function Privacy() {
  const { business } = useStore();
  const officer = [business.privacyOfficer, business.email, business.phone].filter(Boolean);
  return (
    <div className="legal">
      {PRIVACY_TEXT}
      {officer.length > 0 && (
        <Fragment>
          {'\n  '}
          {officer.join(' · ')}
        </Fragment>
      )}
    </div>
  );
}
