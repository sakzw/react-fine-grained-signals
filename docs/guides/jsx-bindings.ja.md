# JSXのsignal子要素とhost binding

[English](./jsx-bindings.md) | [日本語](./jsx-bindings.ja.md)

## セットアップ

このruntimeは明示的に有効化した場合のみ使われます。有効化とは、自動JSX変換の向き先をこのruntimeに変えることで、ファイル単位でもプロジェクト単位でも設定できます。

ファイル単位では、先頭行にpragmaを書きます。他のファイルはReactのJSXランタイムのままになるため、アプリの一部だけで直接バインディングを使いたい場合はこちらが適しています。

```tsx
/** @jsxImportSource react-fine-grained-signals/jsx */
```

プロジェクト全体で有効にする場合は `tsconfig.json` に設定します。

```json
{
  "compilerOptions": {
    "jsx": "react-jsx",
    "jsxImportSource": "react-fine-grained-signals/jsx"
  }
}
```

**Signalの子要素だけ**を使うアプリ向けに、明示的なLite runtimeも提供します。通常のReact JSXとSignal子要素の局所更新をサポートし、host属性とformの直接binding実装は含みません。

```json
{
  "compilerOptions": {
    "jsx": "react-jsx",
    "jsxImportSource": "react-fine-grained-signals/jsx/lite"
  }
}
```

`bindValue`、`bindChecked`、Signal値のhost propsが必要な場合は、既定の `react-fine-grained-signals/jsx` を使ってください。LiteはこれらをTypeScriptで拒否し、JavaScriptやspread経由で渡された場合のruntimeの診断は開発ビルド（`jsxDEV` runtime、`jsx/lite/jsx-dev-runtime`）でのみ行われます。productionでは`bindValue`と`bindChecked`は診断なしで取り除かれ、それ以外のSignal値のpropはobjectとしてReactに渡されます。開発時は、Full runtimeがbindingするSignal propをLiteは拒否し、Fullがそのまま渡すもの（後述のカスタム要素）はLiteもそのまま渡します。そのため、fileをruntime間で移しても、要素が受け取る値が黙って変わることはありません。productionビルドではこの確認は行われず、FullがbindingするSignalの`title`は、LiteではobjectとしてReactに渡されます。選択はproject単位またはfile単位のopt-inで、既定runtimeとその動作は変わりません。

Liteの転送量削減は、同じ初回読み込みchunkにFull Runtimeが含まれない場合に限られます。リポジトリの`pnpm size`では、Signalの子を持つFull JSX Runtimeがgzipで約9.9 kB、同等のLiteが約5.1 kBで、Liteが約4.8 kB小さい結果でした。FullとLiteを同期importするとFullも読み込まれるため削減効果はなくなり、Fullを遅延importすれば初回requestからFull実装を外せます。これらは測定fixture固有の値で、パッケージ全体に共通する保証値ではありません。

Viteはこの2つを `tsconfig.json` から読むため、`vite.config.ts` 側にJSXの設定は不要です。既定の変換でも `@vitejs/plugin-react` を使う場合でも同じで、[`tests/fixtures/consumer-vite`](../../tests/fixtures/consumer-vite)はこれに依存しています。

一方Babelは `tsconfig.json` を読みません。JSXの変換をBabelに任せるbuild（webpackの `babel-loader` が代表例です）では、preset側でランタイムを指定してください。

```js
// babel.config.js
export default {
  presets: [
    [
      "@babel/preset-react",
      { runtime: "automatic", importSource: "react-fine-grained-signals/jsx" },
    ],
  ],
};
```

どちらの場合も2つのentry pointが使われます。productionビルドでは `jsx/jsx-runtime`、開発時には `jsx/jsx-dev-runtime` で、本パッケージは両方を提供しています（Liteのruntimeにも `jsx/lite/` の下に同じ組があります）。自動runtimeでは表現できない唯一の形 — prop spreadの後に `key` を書く `<div {...props} key="k" />` — では、TypeScript、Babel、Oxcは `jsxImportSource` のmodule自身から `createElement` をimportする形にフォールバックします。それは `react-fine-grained-signals/jsx`（またはLiteの `react-fine-grained-signals/jsx/lite`）で、同じsignal bindingを持つ `createElement` を提供しています。この `createElement` は開発ビルドとproductionビルドを区別できないため、開発時も含めて[誤用チェック](#form-binding)を実行しません。package rootは `createElement` をexportしなくなりました。

どちらの形式でも選択されるruntimeは同じで、pragmaは適用範囲を絞るだけです。[`examples/react-router`](../../examples/react-router)は `tsconfig.json` に `jsx` だけを設定して `jsxImportSource` は置かず、2つのコンポーネントをpragmaで有効化しています。

これはこのruntimeが提供する最も細かい描画最適化ですが、対応するのはネイティブ要素のsignal子要素と、以下に挙げるpropsだけです。Reactコンポーネントのpropsや子要素に渡したsignalはアンラップされません。

## signalの子要素

SVGのテキスト内容を含め、ネイティブホスト要素の子としてsignalを使うと、その箇所が局所的なリアクティブリーフになります。signalが変わっても親コンポーネントは再レンダーされず、ランタイムがそのDOMノードだけを更新します。

```tsx
const title = signal("Initial title");

export function Heading() {
  return <h1>{title}</h1>;
}
```

対象になるのは、Reactが子要素をDOMノードとして描画する通常の子要素の位置です。`<title>`、`<textarea>`、`<style>` など、Reactが子要素を要素ごとの特別な方法で扱うhost要素は対象外です。そこに置いたsignalの子要素は、Reactがテキストを期待する位置でReact要素になるため、Reactが警告を出す、要素が空になる、または `[object Object]` が描画される、のいずれかになります(SSRでも同様です)。これらの要素では、追跡されたコンポーネント内で値を読む(`<title>{title.value}</title>`)か、テキスト入力欄であれば `bindValue` を使ってください。`<option value={id}>{signalLabel}</option>` のSignal label自体は更新できますが、選択値には固定の`value`を明示してください。`<option>{signalLabel}</option>`ではReactが複雑な子要素から暗黙のvalueを推定できず、hydration時の選択状態も正しく表現できません。Signal labelだけをoption valueの代わりにしないでください。

## bindingできるhost props

同じランタイムがDOMへ直接バインドできるネイティブhost propsは次のものだけです。

- `title`、`id`、`className`、`hidden`、`disabled`
- `style`。object全体(`style={signal}`)とsignal entryを含むobject(例: `style={{ color: colorSignal, width: 12 }}`)をbindingします
- text系 `input`、`textarea`、単一／複数選択 `select` の `bindValue`、checkbox `input` の `bindChecked`
- 明示bindingと併用しない `value` と `checked` はReact標準の意味論を維持します
- `data-*` と `aria-*` 属性

```tsx
const title = signal("Initial title");
const disabled = signal(false);
const boxStyle = signal({ color: "crimson" });
const newTitle = signal("");
const enabled = signal(false);
const selected = signal("a");
const selectedMany = signal<string[]>(["a"]);

export function Field() {
  return (
    <>
      <button title={title} disabled={disabled} style={boxStyle}>
        {title}
      </button>
      <input bindValue={newTitle} />
      <input type="checkbox" bindChecked={enabled} />
      <select bindValue={selected}>
        <option value="a">A</option>
        <option value="b">B</option>
      </select>
      <select multiple bindValue={selectedMany}>
        <option value="a">A</option>
        <option value="b">B</option>
      </select>
    </>
  );
}
```

`title` または `id` のbindingに `null` / `undefined` を書き込むと、React DOMと同じように属性が削除されます。`hidden` と `disabled` のbindingは、HTML、SVG、MathMLのどの要素でも、React DOMのboolean属性の規則に従います。truthyな値なら空の値で属性を付け、それ以外なら属性を削除します。`hidden="until-found"` はそのまま書き込みます。そのpropertyを持つカスタム要素(`"disabled" in element`)では、Reactがカスタム要素に対して行うのと同じく、属性ではなくpropertyにsignalの値を設定します。

`button`、`input`、`select`、`textarea` へのsignalの `disabled` だけは、DOMへ直接書き込みません。React DOMは、最後に描画した `disabled` が真の間、その要素の `onClick` などのマウス系のハンドラーを呼びません。そのため、これらの要素は小さなコンポーネントを通して描画され、signalが変わるとその要素だけが再レンダーされます。要素がそうしたハンドラーを持つかどうかにかかわらず同じなので、ハンドラーを付け外ししても要素は変わりません。ownerは再レンダーされません。更新はReactを通るので、DOMが変わるのは書き込みの最中ではなくReactのcommit時(書き込みの次のmicrotask)です。失敗する `computed` のエラーは最も近いError Boundaryに届きます。同じ要素で描画ごとにsignalの `disabled` と通常の値を切り替えると、要素は作り直されます。

## style

CSS propertyへbindingした数値は、Reactもunitless扱いするHTMLのproperty(`opacity`、`zIndex`、`flexGrow` など)を除き、`px` suffixを付けて書き込まれます。runtimeを小さく保つため、SVG固有のunitless property(`fillOpacity`、`strokeWidth` など)は一覧に入れていません。文字列(`"0.5"`)でbindingしてください。数値のままだと`px`が付き、ブラウザに無視されます。`--` で始まるkeyは `setProperty` を通じてCSS custom propertyとして書き込まれます。前回のstyle objectにはあり今回にはないkeyは、値を残さずclearされます。要素がレンダーされたときの値からReactが書き込んだkeyを、bindingが付く前にsignalが落とした場合(例えば `<Activity>` やSuspense境界が要素を隠している間)も同様です。

個々のstyle valueにもsignalを指定できます。host refのcommit時にentryごとのsubscriptionを設置するため、signalの変更はowner componentを再レンダーせずCSS propertyへ反映されます。同じobjectにあるplain entryは、componentが再レンダーするまで固定です。後のrenderでstyle objectを置き換えるとbindingを再差分し、新しいshapeで削除されたpropertyをclearします。

## form binding

`value` と `checked` はReact標準の意味論を維持します。React controlled inputには通常の値を渡し、従来どおり `onChange` でstateを更新してください。RFGSの `bindValue` と `bindChecked` は別のdirect binding APIで、書き込み可能なsignalが必要です。

```tsx
const name = signal("");
const amount = signal("12.5");
const enabled = signal(false);

<input bindValue={name} />
<input type="number" step="any" bindValue={amount} />
<textarea bindValue={name} />
<input type="checkbox" bindChecked={enabled} />
```

`bindValue`はtext系input type（`text`、`search`、`tel`、`url`、`password`、`email`）と`type="number"`（どちらも`Signal<string>`）、`textarea`、`Signal<string>`を使う単一選択select、`Signal<string[]>`を使うmultiple selectに対応します。同じform ownerと`name`のradio inputは`Signal<string>`を共有できます。各optionにはstringの`value`が必要です。同じform ownerと`name`のcheckbox inputは`Signal<string[]>`を共有できます。各checkboxにはstringの`value`が必要です。`bindChecked`は独立したcheckbox 1つを同期する用途で、`Signal<boolean>`が必要です。selectの配列bindingでは`multiple`を静的に`true`にしてください。型は動的booleanを拒否するため、動的な`multiple`にはcastが必要です。その場合は現在のSignal値と実際のDOM modeをruntimeで検証します。複数選択の変更値は`selectedOptions`から取得し、optionの文書順になります。後から追加・削除したoptionは監視され、現在のsignal値に従って選択状態を再同期します。

`type="number"`の`bindValue`が保持するのはDOMの`.value`文字列です。空欄は`""`であり、RFGSは`valueAsNumber`への変換、`min`/`max`へのclamp、`step`への丸めを行いません。数値入力のsanitizeとconstraint validationはブラウザーに任せます。例えば`rangeUnderflow`、`rangeOverflow`、`stepMismatch`、`valueMissing`、場合によっては`badInput`が`input.validity`で確認できます。入力途中の不正・未完成文字列はブラウザーによりsanitizeされて`.value`が空になる場合があり、RFGSがDOMの`.value`で取得できない文字列まで保持する保証はありません。

`type="range"`も`Signal<string>`を使い、DOMの`.value`文字列を保持します。RFGSは`valueAsNumber`へparseせず、min/max/stepの補正も追加しません。ユーザー操作や値の代入に対するrange control固有の動作はブラウザーに任せます。アプリで数値が必要な場合は明示的にparseしてください。

```tsx
const amount = signal("");
const parsedAmount = computed(() => amount.value === "" ? null : Number(amount.value));

<input type="number" min="0" max="100" step="0.25" bindValue={amount} />
```

`Number("")`は`0`なので、変換前に空文字を判定してください。`-`や`1.`などの任意の入力途中文字列を保持する必要がある場合はtext inputを使い、別途validate/parseします。郵便番号など数値に見える識別子も、先頭のゼロや書式を保つためtext inputを使ってください。`stepUp()`/`stepDown()`をプログラムから呼ぶとnative controlの値は変わりますが、それ自体はsignalへ通知しません。プログラムから変更した値をbindingへ反映するには対応するinput eventを発生させてください。

native radio groupは`Signal`のidentityではなくform ownerと`name`で排他制御されます。そのため、同じform ownerと`name`を持つbinding対象radioは必ず同じ書き込み可能Signalを共有してください。異なるSignalを結ぶと、ブラウザーは兄弟radioをsignal更新イベントなしに解除するため、DOMとsignalが食い違います。同じRFGS runtime copyが両方のbindingを登録している場合、RFGSは異なるsourceを拒否します。React標準の`checked`/`defaultChecked` radioや、別のRFGS runtime copyによるbindingは検出境界をまたぐため、同じnative groupに混在させないでください。form ownerまたは`name`が異なるradioは独立して使えます。同じnative groupを複数React rootに分ける場合も、同じSignalを共有してください。

checkbox groupの配列は、別optionを選択しても既存の順序と重複を維持します。新たに選んだ値は重複がなければ末尾へ追加し、解除時はその値をすべて削除します。

JSX bindingの型は`Signal<T>`を要求します。`signal()`、`useSignal()`、書き込み可能な`computed({ get, set })`はこの型を返し、`Signal<T>`は`T`について不変です。選択肢型のbinding（radio、select、checkbox group）は`Signal<"a" | "b">`のようなリテラルunionのsignalを受け付けますが、text系のbindingには`Signal<string>`が必要です。再利用可能なform propsでは、そのまま使ってください。

```tsx
import type { Signal } from "react-fine-grained-signals";

type TextFieldProps<TMeta> = {
  value: Signal<string>;
  label: string;
  metadata?: TMeta;
};

function TextField<TMeta>({ value, label }: TextFieldProps<TMeta>) {
  return <label>{label}<input bindValue={value} /></label>;
}
```

このcapabilityはTypeScript専用のopaque markerであり、JavaScript propertyとしては存在しません。runtimeはpackageのprivate signal brandとvalueの書き込み可能性を検証します。`Signal<T>`と注釈した値はそのままJSX bindingに使え、getter-only computed（`ReadonlySignal<T>`）は引き続き拒否されます。

明示bindingがDOM stateを所有します。`bindValue`と`value`/`defaultValue`(radioとcheckbox groupのoptionはstring `value`を指定します)、`bindChecked`と`checked`/`defaultChecked`は併用できません。明示的に`undefined`を渡したpropは指定なしとして扱うため、`bindValue={enabled ? field : undefined}`はbindingなしのfieldになります。開発用runtimeで拒否し、静的に分かる競合はRFGS JSX型でも拒否します。React標準のcontrolled selectは引き続き`value={selected.value}`と`onChange`で利用できます。`bindValue`ではnative change listenerがReactの`onChange`より前にsignalを更新するため、正規化処理がなければhandler内のsignal代入は不要です。

bindingは結び付けた各DOM propの所有者にもなります。wrapperが`cloneElement`、Slot、`asChild` patternで同じhost要素へpropsを注入すると、`value`、`checked`、その他のbinding対象attributeがbindingと競合するか、binding側の値で上書きされることがあります。bindingは最終host要素へ置き、競合する値を注入しないでください。無関係なpropsとevent handlerは明示的に合成してください。

host refのattach後にbindingをsubscribeしてsignalの初期値を反映し、その後のsignal更新をownerの再レンダーなしでDOMへ書き込みます。native `input` eventはテキストを、`change` eventはselectの値（multipleでは配列）をsignalへ反映します。`bindChecked`とradio／checkbox groupはtargetのnative `click`でReactのdelegated click handlerより先にsignalを更新するため、そのhandlerとclickから合成される`onChange`は最新のsignal値を読めます。そのうえで、clickごとに1回の後処理を次のtask(0msの`setTimeout`)に残します。clickが`preventDefault()`でcancelされ、その後signalに何も書き込まれていなければ、後処理は元のsignal値へ戻し、続けてDOM(groupのすべてのmemberを含む)にsignalの値を表示させます。拒否や正規化された書き込みはこの時点でDOMに現れます。それまでclickされた要素はブラウザのchecked状態のままで、Reactのsynthetic `onChange`はこれを前提にしています。clickは、ユーザーの操作と同じく1つのtaskに1回届くものとして扱います。同じtaskの中で`click()`を2回呼び、1回目がcancelされた場合は、それぞれを別々に調整せず、1回目の後処理が2回目を打ち消すことがあります。同期的にclickするテストでは、click同士の間で1 task待ってください。`onChange`と`onInput` propsは変更せずReactへ渡します。text inputでは要素上のnative listenerがReactのdelegated handlerより先に実行されます。binding setterは同期的に呼び出しますが、補正のDOM書き込みはeventの伝播後へ遅らせるため、React handlerは入力された文字列を受け取れます。`onChange`には追加処理や正規化の書き込みを記述できます。`onChange`で入力を無視してもsetterはすでに呼ばれているため、入力拒否にはなりません。

書き込み可能なcomputed bindingではgetterの値を正本とします。input eventが完全に伝播した後、次のtaskでgetterを読みます。DOMに同じeventで入力された値が残っており、getter値と異なる場合だけDOMを補正します。ブラウザによってはnative listener間でmicrotaskを実行し、Reactのdelegated handlerより前に補正されるため、taskへ遅延させます。これにより入力拒否と正規化を扱いながら、新しい入力やReact handlerによるDOM変更への古い補正を避けます。IME composition中はcomposition終了まで補正を遅らせます。

text controlとselectでは同じ値の書き込みを省略します。focused fieldへの外部更新ではselection rangeを新しい文字列の長さに収まるように維持します。selection APIがないinput typeではcaret位置をブラウザに任せます。IME変換中の外部更新は`compositionend`まで遅延するため変換を中断せず、最後にpending signal値を適用します。form resetは単一／複数selectを含め最新のsignal値へ戻します。reset eventがcancelされた場合はDOMとsignalを変更しません。optionが後から追加された場合は、その時点でsignalに一致する選択とreset用defaultを反映します。

SSRではsignalの初期値を対応するdefault valueとして出力します。serverとclientの初期値を一致させてください。hydration時に既存host nodeへbindingをattachしますが、hydration前に行われた編集はsignalの初期値で上書きされる場合があります。

これらのpropsはRFGS JSX runtime（`jsxImportSource: "react-fine-grained-signals/jsx"`）でのみ認識され、DOMへ渡す前に取り除かれます。開発時は、`value`または`checked`へsignalを渡すとmigration errorになります。direct bindingには`bindValue`/`bindChecked`を使い、React controlled semanticsには`signal.value`を渡してください。

これらの誤用チェック(`bindValue`/`bindChecked`とReactのpropsの競合、未対応のタグやinput typeへのbinding、書き込み不可のbinding source、`name`のないradio、`value`や`checked`へのsignalの指定、それ以外のbindできないpropへのSignalの指定)は、開発ビルドの`jsxDEV` runtime(`jsx/jsx-dev-runtime`)でのみ実行され、productionには含まれません。productionではこうした要素も診断なしで作成されます。bindingを持てないhostに置いたbindingは何もせず、bindingしないpropへのSignalはobjectとしてReactに渡ります。runtimeがbindingしないboolean prop(`readOnly`、`required`、`checked`、`open`、`inert`など。Liteでは`disabled`と`hidden`も)では、そのobjectはsignalの値にかかわらず`true`として描画されます。開発時はthrowします。開発時にJSXを`jsx`へ変換するツールチェーンでは診断が出ません。signalの現在値に対するチェック(select、radio、checkbox groupでの値の形の誤り、optionの`value`の欠落、同じnative groupのradioが別々のsignalにbindされている場合)は、すべてのビルドで実行されます。


## 制約

- allowlistにないevent handlerやその他のhost props（SVGの`r`や`viewBox`など）はdirect bindingされません。allowlistのpropsはSVGやMathMLの要素でも使え、属性として書き込まれます。
- カスタム要素（tag名に`-`を含む要素）では、allowlist外のpropへ渡したSignalは、`value`と`checked`も含めてそのまま要素へ渡ります。要素はSignalをpropertyとして読めます。allowlistのpropsはほかのhostと同じくbindingされます。それ以外のhostでは、このようなSignalは開発時にruntime errorになり、productionではobjectとしてReactに渡ります(上記の誤用チェックを参照)。
- direct bindingの書き込みはReactのschedulerの外で行われ、実験的な最適化のままです。
- binding propはレンダーごとに別のwritable signalへ切り替えられます。要素の型は変わらず、子のstateも保たれます。切り替わるのはbindingの付け外しだけです。通常のReact controlledの挙動には`value`/`checked`を使ってください。
- bindingはhost要素自身のrefを通じて付けられます。渡したrefは、Reactが直接呼ぶ場合とまったく同じように要素を受け取ります。refが安定していれば、bindingが変わらない限り再レンダーで呼び直されることはありません。bindingが変わるのは、bindingが別のsignalや素の値に切り替わったときと、bindingしたpropや `style` が前回のレンダーと異なる値でレンダーされたとき(2回のレンダーの間に書き込みがあった場合)です。このときrefは同じcommitの中で一度外れ、再び付けられます。
- bindingは、React 19のrefと同じく、refが返すcleanupで解除されます。要素のrefをほかのrefと合成するhelper（`Slot` / `asChild`のコンポーネント、`mergeRefs`など）は、呼んだrefのcleanupを返す必要があります。アンマウント時に各refを`null`で呼ぶだけのhelperでは、要素がなくなった後もbindingがsignalを購読し続けます。
- `deepSignal` はsignal childやbindingするpropには使えません。これらの位置はrootの置き換えしか追わないため、ネストした変更は表示に反映されません。TypeScriptはこれをエラーにします。deepな状態は追跡されたコンポーネント内で読むか、[`useDeepSignalValue`](./hooks.ja.md#usedeepsignalvalue) でprimitiveを選択してください。
- 書き込み可能なsignalが必要です。読み取り専用のcomputed signalは `bindValue` や `bindChecked` に使えません。
- `computed({ get, set })` とwritable `useWritableComputed({ get, set })` は、値の型がfieldと合えばbindingできます。ユーザー入力はsetterを呼び、依存signalの更新はgetterを通してDOMに反映されます。setterが入力を拒否または正規化した場合はgetterを正本としてReact handlerの後にDOMを補正します。getterのみのcomputedは読み取り専用です。
- SSRとhydrationでは、signalの初期値がサーバーとクライアントで一致するようにしてください。リクエスト固有のsignalを共有のmodule scopeへ置かず、リクエストごとに生成してください。
- bindingしたcomputed signalのgetterが例外を投げた場合、その更新のDOM書き込みはスキップされてDOMは直前の値のまま残り、失敗した更新のたびに `console.error` にエラーが記録されます。メッセージは `"react-fine-grained-signals: a render-subscription listener threw; continuing with the remaining listeners."` で、`{ cause: error }` が付きます。書き込みはReactのrenderサイクルの外でDOMに届くため、そのエラーを捕まえるError Boundaryはありません。getterが例外を投げ続けている間に、bindingを持つコンポーネントが再レンダーされた場合は、そのrenderの中で読み取るため、エラーは通常のrenderエラーと同じく最も近いError Boundaryに届きます。失敗するcomputedにError Boundaryのセマンティクスが必要な場合は [`useSignalValue`](./hooks.ja.md#usesignalvalue) を使ってください。
- *派生* `value` におけるcaretの維持は既知の制約です。現在の状態は[直接バインディングの設計検討docs](../../development/design/direct-binding-value-checked-style.ja.md)を参照してください。

関連: [描画最適化](./rendering-optimization.ja.md)、[JSX制御フローユーティリティ](./control-flow.ja.md)。
