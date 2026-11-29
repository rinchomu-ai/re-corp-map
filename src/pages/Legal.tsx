/**
 * 特定商取引法に基づく表記・利用規約・プライバシーポリシー（#/legal/tokushoho・#/legal/terms・#/legal/privacy）
 * 文面の元：Claude Docs の下書き「特定商取引法の表記・利用規約・プライバシーポリシー（下書き）」
 * 販売者名などは LEGAL_INFO に入れる。空のあいだは「（準備中）」と出る（公開前に必ず埋める）
 */
import type { ReactNode } from "react";
import { href } from "../router";

/** 販売者の氏名・住所・電話番号は載せず、請求があれば開示する（特商法の表示の省略。請求されたら遅滞なく開示する義務がある） */
export const DISCLOSE_ON_REQUEST = "請求があれば遅滞なく開示します";
/** 規約などで運営者を指す呼び方（氏名の代わり） */
export const OPERATOR = "「建物と企業マップ」運営者";

export const LEGAL_INFO = {
  /** 問い合わせ先メールアドレス */
  email: "recorpmap.info@gmail.com",
  /** 管轄裁判所（例：東京地方裁判所） */
  court: "長崎地方裁判所",
  /** 制定日（例：2026年12月1日） */
  enactedAt: "2026年12月9日",
};
export const SERVICE_NAME = "建物と企業マップ（re-corp-map）";
export const PRICE_TEXT = "月額980円（税込）";

export type LegalDoc = "tokushoho" | "terms" | "privacy";
export const LEGAL_TITLES: Record<LegalDoc, string> = {
  tokushoho: "特定商取引法に基づく表記",
  terms: "利用規約",
  privacy: "プライバシーポリシー",
};

/** 公開前に埋める欄がすべて埋まったか */
export const legalReady = () => Object.values(LEGAL_INFO).every((v) => v.trim() !== "");
const v = (x: string) => x.trim() || "（準備中）";

/** 3つの文書へのリンク（マイページや説明ページの下に置く） */
export function LegalLinks() {
  return (
    <nav className="legal-links" aria-label="規約など">
      <a href={href.legal("tokushoho")}>{LEGAL_TITLES.tokushoho}</a>
      <a href={href.legal("terms")}>{LEGAL_TITLES.terms}</a>
      <a href={href.legal("privacy")}>{LEGAL_TITLES.privacy}</a>
    </nav>
  );
}

function Tokushoho() {
  const rows: [string, ReactNode][] = [
    ["販売者", DISCLOSE_ON_REQUEST],
    ["運営責任者", DISCLOSE_ON_REQUEST],
    ["所在地", "請求があれば遅滞なく開示します"],
    ["電話番号", "請求があれば遅滞なく開示します"],
    ["メールアドレス", v(LEGAL_INFO.email)],
    ["販売者情報の開示", "販売者の氏名・住所・電話番号は、上のメールアドレスへご請求いただければ遅滞なく開示します"],
    ["サービス名", `${SERVICE_NAME} 有料プラン`],
    ["販売価格", PRICE_TEXT],
    ["商品代金以外の必要料金", "インターネット接続にかかる通信料はお客様のご負担です"],
    ["支払い方法", "クレジットカード（決済代行：Stripe）"],
    ["支払い時期", "申し込み時に初回分をお支払いいただき、以後は毎月同じ日に自動で更新・請求します"],
    ["提供時期", "決済完了後、すぐにご利用いただけます"],
    ["解約方法", "マイページの「支払いの管理」から、いつでも解約できます。解約後も、支払い済みの期間の終わりまでご利用いただけます"],
    ["返品・返金", "デジタルサービスの性質上、支払い済みの料金の返金はいたしません。ただし、当方の不具合でご利用いただけなかった場合は、問い合わせ先へご連絡ください"],
    ["動作環境", "最新版の Chrome、Safari、Edge、Firefox（スマートフォンを含む）"],
  ];
  return (
    <dl className="kv kv--wide legal__table">
      {rows.map(([k, x]) => (
        <div key={k} className="legal__row">
          <dt>{k}</dt>
          <dd>{x}</dd>
        </div>
      ))}
    </dl>
  );
}

function Terms() {
  return (
    <>
      <p>
        この規約は、{OPERATOR}（以下「運営者」）が提供する「{SERVICE_NAME}」（以下「本サービス」）の利用条件を定めるものです。本サービスを利用した時点で、この規約に同意したものとみなします。
      </p>
      <h2>第1条（本サービスの内容）</h2>
      <ol>
        <li>本サービスは、建物ごとに運営・所有・開発・設計・施工などに関わる会社の情報を、地図上で表示するものです。</li>
        <li>表示する情報は、公開資料や公開データをもとに運営者が集めたものです。位置や名称から推定した情報を含み、推定した情報にはその旨を表示します。</li>
      </ol>
      <h2>第2条（会員登録）</h2>
      <ol>
        <li>会員登録には、本人のメールアドレスを使ってください。</li>
        <li>パスワードは会員が自分で管理し、他人に使わせないでください。</li>
        <li>未成年の方が有料プランを申し込む場合は、保護者の同意を得てください。</li>
      </ol>
      <h2>第3条（無料での利用と有料プラン）</h2>
      <ol>
        <li>会社の情報は、月ごとに一定の件数まで無料で見られます。件数は本サービスの画面に表示し、運営者が変更することがあります。</li>
        <li>有料プランは{PRICE_TEXT}で、会社の情報を件数の制限なく見られます。</li>
        <li>有料プランは申し込み日から1か月ごとに自動で更新され、登録したクレジットカードに請求します。</li>
        <li>会員はいつでも解約できます。解約しても、支払い済みの期間の終わりまで利用できます。日割りの返金はしません。</li>
        <li>支払いが確認できない場合、有料プランの利用を止めることがあります。</li>
        <li>料金を変える場合は、事前に本サービス上でお知らせします。</li>
      </ol>
      <h2>第4条（禁止事項）</h2>
      <p>次の行為を禁止します。</p>
      <ol>
        <li>本サービスの情報を、プログラムなどでまとめて取得すること</li>
        <li>本サービスの情報を、まとまった形で複製したり、他人に配布・販売したりすること</li>
        <li>無料で見られる件数の制限を、不正な方法で回避すること</li>
        <li>1つの有料プランを複数の人で共有すること</li>
        <li>本サービスの運営を妨げること、法令に違反すること</li>
        <li>本サービスの情報を使って、企業や人の名誉を傷つけること</li>
      </ol>
      <h2>第5条（情報の正確さと免責）</h2>
      <ol>
        <li>運営者は、表示する情報が正確で最新であることを保証しません。取引や投資などの判断に使う場合は、必ず出典や当事者に確認してください。</li>
        <li>情報の誤りは、建物ごとの「誤りを指摘」から知らせてください。確認のうえで直します。</li>
        <li>運営者は、事前のお知らせなく、本サービスの内容を変えたり、一時的に止めたりすることがあります。</li>
        <li>本サービスの利用で会員に損害が生じた場合、運営者の故意または重大な過失による場合を除き、運営者の責任はその会員が過去1か月に支払った料金の額を上限とします。</li>
      </ol>
      <h2>第6条（退会）</h2>
      <p>会員は、マイページの「退会する」からいつでも退会できます。続いている有料プランの契約は退会と同時に解約され、支払い済みの料金の日割りの返金はしません。退会すると、会員登録と記録は削除され、元に戻せません。</p>
      <h2>第7条（利用の停止）</h2>
      <p>会員がこの規約に違反した場合、運営者は事前のお知らせなく、その会員の利用を止めたり登録を削除したりできます。</p>
      <h2>第8条（規約の変更）</h2>
      <p>運営者は、必要に応じてこの規約を変えることがあります。変える場合は、変更後の内容と実施日を本サービス上で事前にお知らせします。</p>
      <h2>第9条（準拠法と裁判所）</h2>
      <p>この規約は日本の法律に従います。本サービスに関する争いは、{v(LEGAL_INFO.court)}を第一審の専属的合意管轄裁判所とします。</p>
      <p className="muted">{v(LEGAL_INFO.enactedAt)}制定</p>
    </>
  );
}

function Privacy() {
  return (
    <>
      <p>{OPERATOR}（以下「運営者」）は、「{SERVICE_NAME}」で利用者の情報を次のとおり扱います。</p>
      <h2>1. 集める情報</h2>
      <div className="admin__scroll">
        <table className="admin-table admin-table--left">
          <thead>
            <tr>
              <th>情報</th>
              <th>集めるとき</th>
              <th>保存先</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>メールアドレス、パスワード（暗号化して保存）</td>
              <td>会員登録のとき</td>
              <td>Supabase</td>
            </tr>
            <tr>
              <td>有料プランの契約状態</td>
              <td>申し込み・更新・解約のとき</td>
              <td>Supabase</td>
            </tr>
            <tr>
              <td>クレジットカードの情報</td>
              <td>申し込みのとき</td>
              <td>Stripe（運営者はカード番号を受け取らず、保存しません）</td>
            </tr>
            <tr>
              <td>その月に会社の情報を開いた建物</td>
              <td>建物を開いたとき</td>
              <td>会員はアカウントごとに Supabase。ログインしていない方は、端末ごとの番号（名前やメールとは結び付かない）といっしょに Supabase</td>
            </tr>
            <tr>
              <td>情報の誤りの指摘の内容</td>
              <td>指摘を送ったとき</td>
              <td>Supabase</td>
            </tr>
          </tbody>
        </table>
      </div>
      <h2>2. 使い道</h2>
      <ul>
        <li>ログインと本人の確認</li>
        <li>有料プランの提供、料金の請求、解約の手続き</li>
        <li>無料で見られる件数の管理と、利用状況の集計（日ごと・月ごとの利用件数）</li>
        <li>情報の誤りの修正</li>
        <li>問い合わせへの返信と、重要なお知らせ</li>
      </ul>
      <p>広告の配信や、利用者の情報の販売には使いません。</p>
      <h2>3. 外部サービスへの預け入れと送信</h2>
      <p>本サービスは次の外部サービスを使い、それぞれに必要な情報を預けまたは送信します。一部は日本の外にあるサーバーで扱われます。</p>
      <div className="admin__scroll">
        <table className="admin-table admin-table--left">
          <thead>
            <tr>
              <th>サービス</th>
              <th>渡る情報</th>
              <th>用途</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>Supabase</td>
              <td>メールアドレス、契約状態、閲覧件数、指摘の内容</td>
              <td>会員管理とデータの保存</td>
            </tr>
            <tr>
              <td>Stripe</td>
              <td>メールアドレス、カード情報、契約内容</td>
              <td>決済</td>
            </tr>
            <tr>
              <td>Cloudflare</td>
              <td>アクセスの記録（IPアドレスなど）</td>
              <td>サイトの配信</td>
            </tr>
            <tr>
              <td>国土地理院</td>
              <td>押した建物の緯度・経度</td>
              <td>住所の表示</td>
            </tr>
            <tr>
              <td>OpenFreeMap</td>
              <td>表示している地図の範囲</td>
              <td>背景地図の表示</td>
            </tr>
          </tbody>
        </table>
      </div>
      <p>これ以外に、本人の同意なく第三者へ個人情報を渡すことはありません（法令による場合を除きます）。</p>
      <h2>4. 端末への保存</h2>
      <p>ログインの状態、ログインしていない方の閲覧件数、端末ごとの番号を、ブラウザの保存領域に記録します。広告や行動の追跡のための Cookie は使いません。</p>
      <h2>5. 開示・訂正・削除</h2>
      <p>会員登録の削除（退会）は、マイページの「退会する」からいつでもできます。退会すると、会員登録と記録は削除されます。ご自身の情報の開示、訂正、利用の停止を希望される場合は、問い合わせ先へご連絡ください。本人であることを確かめたうえで対応します。</p>
      <h2>6. 安全管理</h2>
      <p>パスワードは暗号化して保存し、契約状態は本人だけが読めるようにしています。決済に使う秘密の鍵はサーバー側だけで扱います。</p>
      <h2>7. 変更と問い合わせ</h2>
      <p>このポリシーを変える場合は、本サービス上でお知らせします。問い合わせ先：{v(LEGAL_INFO.email)}</p>
      <p className="muted">{v(LEGAL_INFO.enactedAt)}制定</p>
    </>
  );
}

export function LegalPage({ doc }: { doc: LegalDoc }) {
  return (
    <div className="page" role="dialog" aria-modal="true" aria-label={LEGAL_TITLES[doc]}>
      <header className="page__head">
        <a className="page__back" href={href.map()} aria-label="地図に戻る">
          ← 地図
        </a>
        <h1 className="page__title">{LEGAL_TITLES[doc]}</h1>
      </header>
      <div className="page__body legal">
        {doc === "tokushoho" ? <Tokushoho /> : doc === "terms" ? <Terms /> : <Privacy />}
        <LegalLinks />
      </div>
    </div>
  );
}
