# 開発ツールの更新とActionsのlockfile（v0.4.0の公開前）

v0.4.0の公開前に、開発用の依存、開発で使うNode、GitHub Actionsの参照の固め方を更新した記録（2026-11-19）。ライブラリの公開API・runtimeの挙動・`engines`は変えていない。

## 依存

公開から1日以上たった最新版に上げた（全件、`published_at`を確認）。指定子の形（`^`の有無）は変えていない。

- root: `@preact/signals-core` 1.14.5、`tsdown` 0.23.7、`vite` 8.3.8、`vitest`・`@vitest/coverage-v8` 5.1.0、`@vitejs/plugin-react` 6.3.0、`@rolldown/plugin-babel` 0.3.1、`@playwright/test` 1.65.1、`oxlint` 1.94.0、`oxfmt` 0.79.0、`jsdom` 31.0.1、`@types/node` 26.6.6
- plugin: `@babel/core`・`@babel/types` 8.1.2、`unplugin` 3.7.0、`@rspack/core` 2.3.3、`rollup` 4.68.5、`tsdown`・`vitest`・`@vitest/coverage-v8`（rootと同じ）
- website: `vocs` 2.13.0、`waku` 1.0.0-rc.5、`vite` 8.3.8、`@vitejs/plugin-react` 6.3.0、`playwright` 1.65.1、`@types/node` 26.6.6
- examples/react-router: `react-router`・`@react-router/*` 8.5.1、`isbot` 5.2.3、`vite` 8.3.8、`@types/node` 26.6.6
- `packageManager`: pnpm 12.21.0（3つのmanifest）
- 据え置き: `typescript`は`7.1.0-beta`のまま（betaの最新。`latest`の7.0.2は後退になる）

メジャー相当の2件は変更点を確認した。`jsdom` 31はcanvasのbackend変更、CSS実装の置き換え、blocking scriptでのparse停止が破壊的変更で、このリポジトリはcanvasを使わず、テストは通った。`@rolldown/plugin-babel` 0.3は`parallel`オプションの追加だけ。

テストの変更は1件。`@babel/generator` 8.1が型アサーションの代入先を括弧で囲むようになり（`(<number> s.value) = 2;`）、`tests/shared-predicates.test.ts`の正規表現を両方の形を受けるようにした。意味は同じ。

## Node 26

開発で使うNodeを26.13.1（LTS、2026-11-10）にした。`devEngines.runtime`と、website系workflowの`pnpm/setup`の`runtime:`を変えた。ほかのworkflowは`pnpm/setup`が`devEngines.runtime`を読むので、それで26になる。利用者向けの`engines`（runtime `>=22.0.0`、plugin `^22.18.0 || >=24.11.0`）は変えていない。

E2EとWebsite CIのコンテナは、playwright 1.65に合わせて`mcr.microsoft.com/playwright:v1.65.1-resolute`（Ubuntu 26.04）にし、digest（`sha256:dcf385f7…`）で固定した。コンテナイメージはActionsのlockfileの対象外のため。

## Actionsのlockfile

GitHub Actionsのworkflow lockfile（2026-10-28 GA、[docs](https://docs.github.com/actions/concepts/security/workflow-dependency-lockfiles)）を採用した。

- `uses:`をSHA固定からタグ表記（`actions/checkout@v7.0.1`など）に戻し、`gh actions-lock`（v0.4.1）で`.github/workflows/actions.lock`を生成した。全workflowを対象にしている。lockfileがあるworkflowは、runnerが記録したcommitを実行する。
- 書き換える前に、元のSHAがコメントのタグと一致することを確認した（6件すべて一致）。lockfileが記録したcommitも元のSHAと同じ（`pnpm/setup`は同時にv3.2.0へ上げたので新しいcommit）。推移的な依存（`upload-pages-artifact`が使う`upload-artifact`）も記録されている。
- `verify-lockfile.yml`を追加した。workflowの変更時に`gh actions-lock --verify`で古いlockfileを検出する。拡張はv0.4.1に固定している。
- `uses:`を変えたら`gh actions-lock`を再実行して、lockfileもcommitする。lockfileは手で編集しない。

## ゲート

lint、fmt:check、typecheck、runtime vitest（`--maxWorkers=2`、46ファイル・978件）、transform（12ファイル・2119件）、build、size（変化なし）、consumer、`test:browser`（53件）、examplesのtypecheck、website（typecheck、build、smoke）が通った。`gh actions-lock --verify`も通った。

作業中は、別の作業のdotnetのbuildでCPUが100%になっていた。そのため、runtimeの初回の実行でworkerの起動がtimeoutし（9 errors）、transformではesbuild adapterの3件、prefilterの1件、webpack RSCの1件がtimeoutで落ちた。browserではFirefoxとWebKitのhydrationの各1件が落ちた。どれも再実行や単独の実行では通り、コードの変更とは関係しない。

## GitHub CI

`c59c389`のpushで、Test、E2E、Website CI、Verify actions lockfileがすべて成功した。Testのjobのログに`Using locked action versions from the workflow's lockfile`と出ており、runnerがlockfileのcommitを使ったことを確認した。

## 2026-12-06の更新

同じ方針（pnpmの既定に合わせ、公開から1日以上たった版）で、もう一度最新にした。

- 依存: `@babel/core`・`@babel/types`・`@babel/helper-plugin-utils` 8.1.5、`vite` 8.4.1、`vitest`・`@vitest/coverage-v8` 5.1.2、`@vitejs/plugin-react` 6.3.1、`@rolldown/plugin-babel` 0.3.2、`tsdown` 0.23.8、`oxlint` 1.96.0、`oxfmt` 0.81.0、`rollup` 4.70.0、`@rspack/core` 2.3.6、`webpack` 5.113.0、`@playwright/test`・`playwright` 1.65.2、`@types/node` 26.6.11、`@types/react` 19.3.3、`vocs` 2.14.1、`react-router`・`@react-router/*` 8.5.3、`isbot` 5.2.5
- `typescript`: `7.1.0-beta`から`7.1.1-rc`（2026-12-04）へ。betaの次のprereleaseで、`latest`の7.0.2は後退になるため。
- pnpm 12.26.0: `latest`タグの版。12.27.0も1日以上たっているが`latest`ではないので選ばなかった。
- Node 26.14.0（LTS、2026-11-30）。`devEngines.runtime`とwebsite系workflowの`runtime:`。
- Playwrightのコンテナ: `v1.65.2-resolute`（digest `sha256:c424a656…`）。
- `verify-lockfile.yml`の`gh-actions-lock`をv0.5.1に。lockfileの形式は変わらず、`--verify`は通った。`uses:`の各actionはすでに最新だった。

追従した変更は3件。どれもライブラリの挙動は変えていない。

- oxfmt 0.81で`else if (!(…))`の折り返し方が変わり、`transform.ts`を整形し直した。
- rollup 4.70はsource mapの`sources`を`(string | null)[]`に絞ったが、Oxc（`transformWithOxc`）の型は`undefined`を含む。`tests/rollup-rsc.test.ts`のテスト用pluginで`SourceMapInput`に合わせた。
- vite 8.4でchunkのsource mapの`sources`が`string | null`になり、`tests/vite-plugin-order.test.ts`で`source?.endsWith`にした。

Vite 8.4はWindows用の`napi-windows-process-start-time`をoptionalに使う。install scriptはなく（ビルド済みのbinaryを同梱）、`allowBuilds`への追加は要らない。

ゲート: lint、fmt:check、typecheck（runtime・transform・examples・website）、runtime vitest（46ファイル・982件）、transform（12ファイル・2119件）、build、size（予算内）、consumer、`test:browser`（53件）、website（build、smoke）が通った。CPUの負荷で、runtimeの初回は2ファイルのworkerの起動が失敗したが、その2ファイルを単独で流すと通った。

## 2026-12-10の更新

次の版の公開前に、同じ方針（公開から1日以上たった最新版）でもう一度上げた。

- root: `tsdown` 0.23.9、`vite` 8.4.2、`oxlint` 1.97.0、`oxfmt` 0.82.0
- plugin: `@babel/types` 8.1.6、`@rspack/core` 2.3.7、`rollup` 4.70.1、`tsdown` 0.23.9
- website・examples/react-router: `vite` 8.4.2
- `packageManager`: pnpm 12.28.0（3つのmanifest）
- Node 26.15.0（2026-12-07）。`devEngines.runtime`とwebsite系workflowの`runtime:`。
- 見送り（公開から1日未満）: `react-router`・`@react-router/*` 8.5.4、`rollup` 4.70.2、pnpm 12.29.0（`next-12`タグ）
- 見送り（非互換）: `waku` 1.0.0-rc.6。`waku/vite-plugins`から`unstable_notFoundPlugin`が消え、`vocs` 2.14.1（最新）のwebsiteのbuildが失敗する。rc.5のまま。
- Actionsの`uses:`、`gh-actions-lock`、Playwrightのコンテナはすでに最新だった。

`tsdown` 0.23.9はpackageにagent skillsを同梱し、pnpm 12.28が`tsdown  skills`を承認待ちとして表示する。承認はしていない。`--frozen-lockfile`のinstallは承認待ちがあっても成功する。

ゲート（Node 26.15.0）: lint、fmt:check、typecheck（runtime・transform・examples・website）、runtime vitest（`--maxWorkers=2`）、transform（12ファイル・2129件）、build、size（予算内）、consumer、`test:browser`（53件）、website（build、smoke）が通った。

## tagからのReleaseとPagesの自動化（2026-12-06）

`v*`のtagをpushすると、GitHub ReleaseとPagesのdeployが自動で進むようにした。npm publishは従来どおり手元で行い、そのあとでtagをpushする。

- `release.yml`: `scripts/release.ts check <tag>`で、両packageのversionがtagと一致し、npmにその版があることを確かめる（registryへの反映待ちに最大2分ほどretryする）。なければ失敗し、Releaseは作らない。通れば`scripts/release.ts notes <tag>`で`docs/releases/<tag>.md`の相対リンクを`blob/<tag>/…`に置き換え、`gh release create --verify-tag`で作る。`-`を含むtagはprereleaseにする。
- `website-deploy.yml`: きっかけに`v*`のtagのpushを足した。手動実行も残している。
- スクリプトはTypeScriptで書き、Node 26でそのまま実行する。jobでは`pnpm/setup`（`install: false`）でdevEnginesのNodeを入れる。`tsconfig.json`の`include`に`scripts/**/*.ts`を足した。
- 確認: v0.4.0の本文は手で作ったものと一致し、v0.3.0のリンクは公開済みのReleaseと一致した。versionの食い違いと、npmにない版（公開前のv0.4.0）では失敗した。
- 残り: `github-pages` environmentはdeployを`main`ブランチにだけ許可しているので、`v*`のtagを許可する規則を足す必要がある（リポジトリ設定）。

## v0.4.0の公開（2026-12-06）

両packageを手元から`pnpm publish`し（01:40 UTC）、`v0.4.0`のtagをpushした。`release.yml`がnpmの両版を確かめてGitHub Releaseを作り（Latest、リンクは`blob/v0.4.0/…`）、`Deploy Website`がtagの内容でPagesを更新した。どちらも成功した。npmで空のdirectoryに両packageの0.4.0とReact 19を入れ、`signal`/`computed`/`effect`、`jsx/jsx-runtime`、pluginの`/vite` entryが読み込めて動くことを確認した。
