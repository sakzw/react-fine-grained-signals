# v0.4.1 ロードマップ

- 状態: **2026-12-06にv0.4.1を公開した（npm、tag、GitHub Release、Pages）**。下記の修正とdocsの追記を`main`に入れ（`5d64fe9`〜`f3eae9d`）、両packageの版を0.4.1にして`docs/releases/v0.4.1.md`を書いた（`82494a0`）。
- 方針: 破壊的変更なし。v0.4.0のリリース前レビュー（[release-review.ja.md](../v0.4.0/release-review.ja.md)）で見送った指摘を片付ける。
- 判断基準（メンテナと合意、2026-12-06）: サポートしている使い方で結果が黙って間違い、修正が小さいものだけを直す。稀な書き方でしか起きないもの、エラーとして表に出るもの、利用者側で避けられるものは、ドキュメントに書くだけにする。

## 直したもの

1. **getterの中でeffectを作るcomputedに購読者が2つ以上あると、2つ目以降に通知されない。** 1つ目のeffectの`checkDirty`がgetterを再実行し、その中の`effect()`が入れ子の`flush()`を呼んでいた。入れ子のflushが、キューに残っていた2つ目のeffectを計算途中のcomputedに対して処理し、`Pending`を落としていた。2つ目のeffectは一度も再実行されなかった。`runEffect`で`checkDirty`の間だけ`batchDepth`を上げた（`src/core/alien-derived-runtime-core.mts`）。getterの中でsignalに書く場合も、同じ入れ子のflushで後ろのeffectが漏れることがあり、このガードで直る（レビューで確認）。
   - レビューで、同じ漏れが**effectのcleanup**からも起きると分かった。cleanupは`runEffectBody`の前に`runDepth`も`batchDepth`も0のまま走るので、そこでcomputedを更新してgetterが`effect()`を作ると、`effect()`の作成時のflushが入れ子になる。`effect()`の作成時のflushを、flushの実行中（`flushIndex`が0でない）は行わないようにした。cleanup全体を`batchDepth`で囲む案は、cleanupの中の書き込みの実行順まで変わるので採らなかった。
   - テスト: `tests/effect-lifecycle.test.ts`に2件（checkDirtyの経路、cleanupの経路）。
2. **`className`のsignalが`undefined`のとき`class=""`が残る。** Reactと同じく属性を消すようにした（`src/runtime/jsx.ts`）。`className`の型は`null`を受け付けないので、テストは`undefined`で書いた。テスト: `tests/react-dom-binding.test.tsx`。
3. **`PlainRoot<T>`をexportした。** `deepSignal`を包むgenericな関数（`<T extends object>(x: T) => deepSignal(x)`）は型エラーになり、引数を`PlainRoot<T>`と書くしか回避策がなかった。型だけなのでバンドルは変わらない。テスト: `tests/deep-signal-types.ts`。

追加した3件の実行時テストは、修正を外すと失敗することを確認した。

## ドキュメントに書いたもの（直さない）

- バインドしたcomputedが例外を投げ続けている間に親が再レンダーされると、renderの中で読むので、エラーはError Boundaryに届く（jsdomで確認）。「Error Boundaryは関与しない」という記述を直した（`docs/guides/jsx-bindings`）。
- refを`null`で呼んで解除する古い方式のref合成helperの下では、bindingが解除されない。helperは呼んだrefのcleanupを返す必要があると書いた（`docs/guides/jsx-bindings`）。
- 購読前に一度読んだcomputedは、購読してもgetterを再実行しないので、getterの中のeffectが依存の変化まで存在しない。getterの中のeffectから、評価中のcomputedに依存するcomputedを読む循環はサポートしない（`docs/guides/core-primitives`）。
- 循環の場合は、`Computed cycle detected`が投げられるか、1つ前の値が見える（レビューで確認）。
- effectのcleanupが、getterでsignalに書くcomputedを読むと、cleanupの後ろのeffectに更新が届かない（2回目のレビューで指摘。HEADから同じ）。書き込みの`flush()`が入れ子になるため。直すにはcleanup全体を`batchDepth`で囲むことになり、cleanupの中の書き込みの実行順も変わる。getterの中の書き込みは避けるべき書き方なので、docsに書くだけにした。
- `ForCollection<T>`をcontrol-flowのガイドのシグネチャに出した。`deepSignal`のシグネチャを`PlainRoot<T>`に揃えた（guide、`hooks.ja.md`、website）。

## 見送り（v0.4.1では扱わない）

- Fast Refreshで、Hookの依存配列の長さを変える編集をするとエラーになる問題。開発時だけで、v0.3.0から同じ。
- 診断の既定エラー化（M9）とその前提の改修、コアの切り出し、transform解析の再帰の反復化。v0.4.0の見送り表のとおり。

## ゲート

lint、fmt:check、typecheck、runtime vitest（`--maxWorkers=2`、46ファイル・985件）、build、consumer、size（予算内。signal-onlyは4.47から4.49 kB、index-fullは15.87 kB）が通った。transform（2119件）は、最初の実行で1回だけ1件失敗した。そのあとの3回はすべて通った。今回の変更はpluginに触れていない。失敗したテスト名は控えていない。`test:browser`はローカルでは実行していない。`f3eae9d`のpushで、GitHub CIのTest、E2E、Website CIがすべて成功した。

## レビュー

独立したレビューを2本受けた（コアとJSXの修正、docsと実装の整合）。指摘はcleanupの経路の漏れと、循環の場合の説明の不足の2件で、どちらも反映した。docsのほかの記述は、テストで確認して正しかった。

2回目のレビュー（差分全体、特に`effect()`の作成時のflushを飛ばす変更）では、変更による不具合はなかった。`flushIndex`はflushの外では必ず0で、飛ばしたflushの仕事は外側のflushのloopが拾う。観測できる違いは、cleanupが直接`effect()`を作ったときに、キューの後ろのeffectより先に自分の本体が走るようになる順序だけで、キューの順に合う。指摘は、getterで書くcomputedをcleanupから読む場合の漏れ（既存、docsに記載）と、docsの句読点の2件。

## 公開の準備

- 両packageを0.4.1にした。pluginのコードは変わらないが、`release.yml`の`check`はtagと同じ版が両方npmにあることを求め、v0.4.0の「両packageを同じ`0.4.x`で使う」とも揃う。
- release notesの「Changed」に、cleanupが直接`effect()`を作るときの実行順の変化を書いた。`className`の変更は、Activityの復帰と素の`undefined`への切り替えでも属性を消す。
- 性能: コアのベンチ（`benchmarks/core.mjs`）を、変更前（`26b129d`のcore）と変更後で交互に8ラウンドずつ回した。差はばらつきの範囲内だった（`batch/two-observed-writes`は0.995倍、ばらつきの大きい`computed/create`の0.84倍は変更した経路を通らない）。
- release notesの「getterの中でsignalに書くとcheckの経路で漏れる」ことは、書き込み先に購読者がいる場合で、変更前のcoreで失敗し、変更後で通ることを確かめた。
- `website/README.md`の「v0.4.0はまだnpmにない」という古い記述を、今のcommitのライブラリを使う理由（ページとデモが記述対象のソースと一致し、tagからのdeployがそのreleaseを表す）に書き換えた。README の手順どおり、両packageをpackし直して`website/pnpm-lock.yaml`を更新した。packした結果、plugin 0.4.1のpeerは`react-fine-grained-signals: ^0.4.1`になる（`workspace:^`の書き換え）。

## v0.4.1の公開（2026-12-06）

- 公開前に両packageをpackし、ファイル数（runtime 49、plugin 20）がv0.4.0と同じこと、`dist/index.d.ts`に`PlainRoot`があること、pluginのpeerが`^0.4.1`であることを確かめた。
- 両packageはメンテナが手元から`pnpm publish`した（npmが2段階認証を求め、Claude Codeの非対話の端末では通らないため）。runtimeを先に出した。
- `3ae656e`に`v0.4.1`のtag（v0.4.0と同じlightweight tag）をpushした。`release.yml`がnpmの両版を確かめてGitHub Releaseを作り（Latest、リンクは`blob/v0.4.1/…`）、`Deploy Website`がtagの内容でPagesを更新した（トップページが「v0.4.1」）。どちらも成功した。
- 空のdirectoryにnpmから両packageの0.4.1とReact 19を入れ、getterでeffectを作るcomputedの2つの購読者が両方とも`[0,1,2]`を受け取ること、`jsx/jsx-runtime`とpluginの`/vite` entryが読み込めることを確かめた。
- 注意: publish直後は、手元のnpmのcacheが古いpackumentを返して`npm view`が404になった。pluginのtarballはregistryのCDNで約4分間404を返した。どちらも時間が経つと解消した。
