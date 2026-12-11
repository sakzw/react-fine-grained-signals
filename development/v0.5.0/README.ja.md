# v0.5.0 ロードマップ

- 状態: **2026-12-11にv0.5.0を公開した（npm、tag、GitHub Release、Pages）**。下記の変更を`main`に入れ（`8fba034`〜`7c5e618`）、両packageの版を0.5.0にして`docs/releases/v0.5.0.md`を書いた（`fd45bb2`）。
- 方針: 破壊的変更あり。APIの追加は`linkedSignal`と`useLinkedSignal`だけで、ほかは端の挙動の変更とバンドルの縮小。利用者向けの一覧は[v0.5移行ガイド](../../docs/migration/v0.5.ja.md)と[release notes](../../docs/releases/v0.5.0.md)にある。

## 入れたもの

1. **`linkedSignal`と`useLinkedSignal`**（`628165e`、`61f1a5d`、`47a1db6`）。書き込みは、`compute`の値が`Object.is`で変わったときに捨てる。比較は読み取りのときに行う。`useLinkedSignal`は依存配列が変わったときにも捨てる。signalは`useMemo`ではなくrefに持つ。Fast Refreshがmemoを作り直すと、書き込みが消えるため。pluginは両方をsignalを作る関数として扱う。
2. **静的な誤用チェックを開発用ランタイムだけにした**（`c83ba9f`、`713302c`）。Full、Liteとも、要素の書き方だけで決まる誤用は`jsxDEV`だけが報告する。classicの`createElement`は検査しない。
3. **deep stateのサイズ削減と挙動の整理**（`fdda566`、`bc045e5`、`5400bdb`、`e9ee861`、`bfae8ef`、`693f093`）。
   - 代入した値はcopyせず、そのまま採用する。
   - 不透明な値は検査しない。
   - 拒否するprototypeは`Array.prototype`だけにした。
   - 凍結した、objectを持つslotは、作成時と代入時に拒否する。
4. **JSXバインディングをReact DOMに合わせた**（`a56d1d7`、`f049faa`、`3037b7c`、`be6ada3`、`798aaf2`、`a364550`）。
   - `hidden`と`disabled`は、Reactのboolean属性の規則に従う。
   - 読み取りの失敗は、listenerのguardから毎回報告する。
   - form部品のsignal `disabled`は、小さなcomponentを通して描画する。signalが`false`に戻ると`onClick`が届かなかったため。
   - checkboxやradioのclickの後始末は、次のtaskで1回だけ行う。
   - 実装のない、単位なしのstyle名を削除した。
   - custom elementがpropertyを持っていれば、propertyに書く。`a56d1d7`で属性だけになっていた回帰を直した。
5. **購読者がいなくなってもcomputedのキャッシュを残す**（`334bf4d`）。それまでは、購読が外れるとdirtyとして切り離していた。そのため、Activityで隠して再表示するたびに、またStrictModeのeffectの再実行でも、getterがもう一度走った。`compute`が新しいobjectを返す`linkedSignal`では、最後の読み手が離れると書き込みが消えた。今は、cleanな状態で切り離すとlinkをsnapshotとして残し、次に読んだときに一度だけsnapshotを確かめる。dirty、pending、実行中のもの、getterがeffectを作ったものは、これまでどおりdirtyとして切り離す。
6. **コアとReact層の到達しないコードを削除した**（`5460e36`、`9c06787`、`0775680`、`4dd3b2f`、`2dcb42f`、`cd28e98`）。合わせてsizeの予算を下げた（`ebe9e0c`）。
7. **開発用ツールチェーンを更新した**（`3d0e612`）。記録は[toolchain-update.ja.md](../v0.4.0/toolchain-update.ja.md)の「2026-12-10の更新」にある。

## リリース前レビュー（2026-12-10）

v0.4.1..HEADの全体について、独立したレビューを受けた。リリースを止める不具合はなかった。コードの修正が必要だったのは2件で、どちらも反映した。

- custom elementの`disabled`と`hidden`の回帰。上の4。
- `linkedSignal`の書き込みが消える問題。`compute`が新しいobjectを作り、最後の読み手が離れると起きた。直し方を3つ比べた。
  1. docsに書くだけにする。
  2. `linkedSignal`の中で対処する。
  3. computedのキャッシュを残す。

  メンテナと相談して3にした。上の5。

3のレビューでは、購読が外れる経路を約15通り試した。対象は、batchの中、flushの中、effectのcleanup、エラーのキャッシュ、deep signal、Reactのrender attemptである。指摘は1件だった。切り離すときに`checkedAt`を`writeVersion`にしていたので、書き込みのないまま再実行された依存（getterがeffectを作るcomputed）を見落とし、値の同一性がずれた。`checkedAt = -1`にして直し、回帰テストを足した。修正を外すと、足したテストがすべて失敗することを確かめた。

docsのレビューで見つかった古い記述は、`7c5e618`とこの準備で直した。直したのは、ガイドの記述、`isSignal`の説明（`linkedSignal`）、README、website、pluginのREADMEにある版の表記である。

## 見送り（v0.5.0では扱わない）

- 切り離したcomputedのsnapshotは、依存のnodeを参照し続ける。保持される量は、最後に実行したときの依存の数に限られる。
- キャッシュのあるcomputedを購読しても、getterの中のeffectは、依存が変わるまで作られない。v0.4.1から同じで、docsに書いてある。
- 書き込みできないslotへの代入が失敗したとき、代入した値（carrier）は書き換わったまま残る。
- `disabled`の包みcomponentを通すと、`defaultValue`が古いまま残ることがある。
- 利用者の本物のclickが、後始末の前に2回届く場合。clickは1 taskに1回届く前提で、docsに書いてある。
- tsdown 0.23.9が持つagent skillsの承認（`pnpm approve`）は、メンテナの判断で保留している。frozen installは通る。

## ゲート

`334bf4d`と`7c5e618`の時点で、次のゲートが通った。

- lint、fmt:check、typecheck
- runtime vitest（`--maxWorkers=2`、51ファイル・1053件）
- size（予算内）
- consumer
- website（typecheck、build、smoke）

transformは2129件が通った。esbuild adapterのテスト1件は5秒のtimeoutで落ちることがあり、変更前のHEADでも同じように落ちる。

`test:browser`は53件中50件が通った。WebKitで、transitionの中でmountするテストが3件落ちた。clickが届かず、onClickが走らない形で落ちる。別のworktreeで変更前と交互に流すと、変更前は18回中11回、変更後は18回中8回落ちたので、もとからの不安定さと判断した。

## 公開の準備

- 両packageを0.5.0にした。pluginのコードの変更は、signalを作る関数の一覧に2つ足しただけである。版を揃えるのは、`release.yml`の`check`がtagと同じ版を両方npmに求めるからで、移行ガイドの「両packageを同じ`0.5.x`で使う」とも揃う。
- `docs/releases/v0.5.0.md`を書いた。READMEとdocsの索引から、v0.5.0 release notesへリンクした。
- サイズ（gzip、`pnpm size`）をv0.4.1と比べた。v0.4.1は`v0.4.1`のtagを別のworktreeでbuildして測った。

  | 対象 | v0.4.1 | v0.5.0 |
  | --- | --- | --- |
  | signal-only | 4.49 | 4.34 |
  | core+hooks | 7.28 | 6.63 |
  | deep | 10.43 | 8.69 |
  | deep-collections | 13.38 | 10.92 |
  | index-full | 15.87 | 13.16 |
  | jsx-runtime | 11.41 | 9.99 |
  | full-jsx-child | 11.22 | 9.87 |
  | lite-jsx-child | 5.53 | 5.06 |
  | utils | 7.26 | 6.58 |

- `website/README.md`のstandalone modeの手順を`^0.5.0`にした。`website/pnpm-lock.yaml`の同梱tarballの記録は0.4.1のまま。CIは`--no-frozen-lockfile`で入れ直す。

## v0.5.0の公開（2026-12-11）

- 公開の前に、`origin`にpushしていなかった29コミットのauthorとcommitterの日時を、メンテナの依頼で公開当日に揃えた。ハッシュが変わったので、この記録とコミットメッセージにあるハッシュを書き換えた。pushした`fd45bb2`で、GitHub CIのTest、E2E、Website CI、Verify actions lockfileがすべて成功した。
- 手元の`~/.npmrc`のtokenが失効していた（`whoami`が401）。`pnpm login`でweb認証し直した。
- Claude Codeの端末から`pnpm publish`すると、2FAの確認で`ERR_PNPM_OTP_NON_INTERACTIVE`になって止まった（送信前なので何も公開されていない）。両packageはメンテナが手元の端末から`pnpm publish`した。runtimeを先に出した。
- npmで両方の0.5.0が見えるまで約150秒、tarballが取れるまでさらに約2分かかった。pluginのpeerは`react-fine-grained-signals: ^0.5.0`、`latest`は0.5.0。
- `fd45bb2`に`v0.5.0`のtag（lightweight）をpushした。`release.yml`がGitHub Releaseを作り（Latest）、`Deploy Website`がPagesを更新した（トップページが「documents v0.5.0」）。どちらも成功した。
- 空のdirectoryにnpmから両packageの0.5.0とReact 19を入れて確かめた。`linkedSignal`の書き込みは、最後の読み手が離れても残り（`42`）、sourceが変わると捨てられる（`2`）。`isSignal`は`linkedSignal`に`true`を返す。`jsx/jsx-runtime`、`jsx/lite/jsx-runtime`、pluginの`/vite` entryも読み込めた。
- 手元のNodeは26.14.0で、`devEngines`の26.15.0より古い（`onFail: warn`なので警告だけ）。
