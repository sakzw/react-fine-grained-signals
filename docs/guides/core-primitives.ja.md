# コアプリミティブ

[English](./core-primitives.md) | [日本語](./core-primitives.ja.md)

```ts
import { batch, computed, effect, signal, untracked } from "react-fine-grained-signals";

const count = signal(0);
const doubled = computed(() => count.value * 2);

const dispose = effect(() => {
  console.log(doubled.value);
});

batch(() => {
  count.value = 1;
  count.value = 2;
});

const current = untracked(() => count.value);
dispose();
```

## signal

```ts
signal<T>(initialValue: T): Signal<T>
```

書き込み可能なリアクティブ値を作成します。

- `.value` で読み書きします。追跡中のスコープ内で読むと依存として登録されます。
- `.peek()` は依存を登録せずに現在の値を読みます。
- 書き込み時の同値判定には `Object.is` を使うため、等しい値の代入では何も通知されません。

## computed

```ts
computed<T>(getter: () => T): ReadonlySignal<T>
computed<T>(options: { get: () => T; set: (value: T) => void }): Signal<T>
```

遅延評価される読み取り専用の派生値を作成します。`signal` と同じ `.value` と `.peek()` を公開し、getterが読んだ依存が変化したあと、次の読み取り時に再評価されます。

computedが読んだsignalに登録されるのは、何か（`effect`、`useSignalValue`、tracked component）が購読している間だけです。購読者がいないときは、Preact signalsと同じく読んだもののversionを記録して次の読み取りで確認するので、signalがcomputedを保持し続けることはありません。どこで作ったものでも、持ち主や解放の呼び出しなしに、コードから参照されなくなればgarbage collectされます。何かが購読するとgetterを再実行せずに登録し、最後の購読者が抜けると登録を外します。このときキャッシュした値は残り、一度も購読されなかったcomputedと同じく、次の読み取りでは読んだものが変わっている場合だけgetterを再実行します。例外はgetterの中で`effect`を作ったcomputedです。そのeffectは購読と一緒に破棄されるため、次の読み取りでgetterを再実行します。購読者がいない間にgetterの中で作った`effect`は、読み取りが返った時点で破棄されます。購読してもgetterは再実行されないため、購読者がつく前に一度読んだcomputedでは、依存が変わるまでそのeffectは存在しません。また、getterの中のeffectから、評価中のcomputedに依存するcomputedを読まないでください。この循環はサポートしておらず、effectで`Computed cycle detected`が投げられたり、1つ前の値が見えたりします。getterの中でsignalに書くことも避けてください。effectのcleanupが、signalに書くgetterを持つcomputedを読むと、そのcleanupの後ろに並んでいるeffectに更新が届かないことがあります。

getterとsetterを持つオブジェクトを渡すと、書き込み可能なcomputedを作成します。getterが値の真偽を決め、`.value`への代入はユーザー定義のsetterを呼びます。別のsignalへ値をコピーするものではありません。setterは依存追跡なし、かつbatch内で実行されるため、setter内で別のsignalを読むことはcomputedの依存にならず、複数の書き込みはsetter完了後に購読者へ通知されます。

```ts
const first = signal("John");
const last = signal("Smith");
const fullName = computed({
  get: () => `${first.value} ${last.value}`,
  set: (value) => {
    const [nextFirst = "", ...rest] = value.split(" ");
    first.value = nextFirst;
    last.value = rest.join(" ");
  },
});

fullName.value = "Ada Lovelace";
console.log(fullName.value); // "Ada Lovelace"
```

getterだけの形式は引き続き`ReadonlySignal<T>`で、書き込みが必要なJSX form bindingには使えません。getter/setter形式は書き込み可能な`Signal<T>`を返し、値の型が合えば`bindValue`、`bindChecked`、単一・複数select bindingで使えます。setterとgetterが完全な逆変換でなくてもかまいません。代入後の読み取り値は、setterが変更した状態からgetterが導出した値です。

`Signal<T>`と`ReadonlySignal<T>`は名目的な型です。それぞれ型専用のmarker（JavaScript propertyではありません）を持つため、TypeScriptは、packageが作ったsignalと、任意の`{ value, peek() }`オブジェクトを区別します（`isSignal`もruntimeで後者を拒否します）。`ReadonlySignal<T>`は`T`について共変です。`Signal<T>`は書き込みにも使うため不変で、`Signal<"a" | "b">`を`Signal<string>`が期待される場所には渡せません。runtimeではpackageのprivate signal brandと書き込み可能性を確認します。

### getterが例外を投げた場合

再評価の引き金になった書き込みはそのまま正常に完了します。エラーはキャッシュされ、そのcomputedを次に読み取ったときの `.value` と `.peek()` から再度投げ直されるため、Reactの描画中に `useSignalValue` / `useSignalTracking()` がそのcomputedを読み取った場合はError Boundaryまで届きます。

getterが失敗する前に読んでいた依存であれば、その後の書き込みで次回読み取り時に正しく再評価され、getterが成功する入力に戻ればcomputedは復帰します。一方、getterが例外を投げるより前に到達できず読まれなかった依存は追跡されないため、その依存だけへの書き込みはそれ単独では再評価を引き起こしません。

## linkedSignal

```ts
linkedSignal<T>(compute: () => T): Signal<T>
```

書き込まれるまでは`compute`の返す値を示す、書き込み可能なsignalを作ります。書き込んだ値は、計算した値が変わるまで保たれます。変わると、書き込んだ値を捨てて計算した値に戻ります。Angularの`linkedSignal`と同じ動きです。読み込んだデータを初めの値にし、ユーザーが変更でき、データが変わったらやり直す入力欄に使います。

```ts
const role = signal<"admin" | "editor" | "viewer">("editor");
const selected = linkedSignal(() => role.value);

selected.value = "admin";
console.log(selected.value); // "admin"

role.value = "viewer";
console.log(selected.value); // "viewer": 元の値が変わったので、書き込みは捨てられた
```

- `compute`はcomputedのgetterと同じように追跡されます。書き込みが捨てられるのは、読んだsignalのどれかが変わったときではなく、結果が`Object.is`で変わったときです。そのため`() => user.value?.role ?? "editor"`は、`user`が変わっても結果が同じならユーザーの選択を残します。
- `compute`は、computedのgetterと同じく、読んでいるsignalが変わったときだけ再実行されます。読む側が抜けただけ(`<Activity>`で隠れたコンポーネントなど)では再実行されません。そのため新しいobjectや配列を返す`compute`では、読んでいるsignalが変わるたびに、新しい結果が構造上同じでも書き込みが捨てられます。primitiveを返すか、入力が変わらない間は同じobjectを返してください。
- 比べるのはsignalを読んだときで、比べる相手は前に読んだときの値です。`batch`の中などで、元の値が変わってsignalが読まれないうちに戻った場合は、signalはその変化を見ていないので書き込みが残ります。読み取りで一度捨てられた書き込みは、元の値があとで書き込んだ時の値に戻っても戻りません。bindingした要素や、signalを描画するコンポーネントは変化のたびに読むので、画面の上では元の値が変わった時点で書き込みが捨てられます。
- 示している値と等しい値を書いても、ほかのsignalと同じく何も通知されません。
- `compute`が例外を投げると、computedと同じく読み取りでその例外が投げ直されます。書き込みは例外を投げません。元の値が新しい値で回復したときに捨てられます。
- 返る`Signal<T>`は`bindValue`、`bindChecked`、select bindingに渡せます。component内では[`useLinkedSignal`](./hooks.ja.md#uselinkedsignal)を使います。

## effect

```ts
effect(fn: () => void | (() => void)): () => void
```

`fn` を即座に実行し、以降は `fn` が読んだsignalが変化するたびに再実行します。解除関数（disposer）を返します。

- `fn` が返した関数はクリーンアップとして扱われ、次回の実行前と解除時に呼び出されます。
- 投げられた例外は、その実行の引き金になった書き込みへ伝播せず封じ込められます。
- 別のeffect(またはcomputed)の実行中に作られたeffectは、v0.1と同じくその実行元に所有されます。所有元の次回の実行時と解除時に、ネストしたeffectも解除され、そのクリーンアップは所有元自身のクリーンアップより先に走ります。ネストしたeffectを自分で解除しても問題ありません。
- 自分自身のdisposerを呼んだeffectは、同じ実行の中でその後に読んだsignalも含めて、すべての依存から外れます。

### エラーの封じ込め

`effect()` のコールバック（本体または返されたクリーンアップ関数）が例外を投げても、その実行を引き起こした書き込みには伝播しません。runtimeが例外を封じ込めて報告するため、同じflushでキューに入っている他のeffectを取り消しません。失敗したeffectは後の書き込みにも反応し、クリーンアップの失敗も本体の再実行を妨げません。

エラーは握り潰されず、必ず報告されます。`console.error` に `"react-fine-grained-signals: an effect() callback threw; the error is contained and reported here so this flush can finish."` というメッセージが `{ cause: error }` 付きで記録されます。ホストが [`reportError()`](https://developer.mozilla.org/ja/docs/Web/API/Window/reportError) を実装している環境（ブラウザ、Web Worker、Deno、Bun）では、さらに元のエラーがそこへ渡されて `error` イベントとしてdispatchされるため、`window.onerror` や `addEventListener("error")` のハンドラ、テレメトリSDKからは未捕捉エラーとまったく同じように観測できます（実際に未捕捉の例外が発生するわけではありません）。Nodeにはサポート対象のどのバージョンにも `reportError` グローバルが存在しないため、そちらでは `console.error` が報告手段となります。

この封じ込めが対象とするのは、effectの本体やクリーンアップから投げられる*同期的な*例外です。そうした例外が `uncaughtException` を発生させることはないため、それ単独でNodeのサーバーやスクリプト、テストのプロセスを終了させることはありません。一方、`async` なeffect本体は対象外で、rejectされたPromiseはunhandled rejectionとして表面化し、Nodeでは既定で致命的なままです。そのため `await` する処理には独自の `try` / `catch` が必要です。封じ込められた失敗は引き金となった書き込みには届かないので、独自に処理したい場合は実際の失敗箇所、つまりeffectの本体やクリーンアップの内側で対処してください。報告処理自体も完全にガードされています。`console.error` が例外を投げるようにされていても、`reportError` が例外を投げるgetterとして定義されていても、封じ込めたeffectの失敗が再び外へ抜け出すことはありません。

## batch

```ts
batch<T>(fn: () => T): T
```

書き込みをまとめ、コールバックが完了するまでeffectへの通知を遅延させます。コールバックの戻り値をそのまま返します。

## untracked

```ts
untracked<T>(fn: () => T): T
```

依存関係を収集せずにコールバックを実行し、その戻り値を返します。effectやcomputedの内側から、購読せずにsignalを読みたい場合に使います。インストールされた本パッケージの別のcopyによる追跡も抑止するため、自前のcopyを同梱したライブラリからでも、アプリのsignalを追跡なしで読めます。

## deepSignal

```ts
deepSignal<T extends object>(initialValue: PlainRoot<T>): DeepSignal<T> // PlainRootはMap、Set、WeakMap、WeakSetのrootを拒否する
```

`PlainRoot<T>`はexportしています。引数を`deepSignal`へそのまま渡すgenericな関数では、引数の型を`PlainRoot<T>`と書いてください。素の`T`では、collectionでないことをTypeScriptが証明できません。

プレーンオブジェクトと配列にプロパティ単位の追跡を追加します。proxyは遅延生成されてキャッシュされるため、エイリアスや循環参照でも同一性が保たれます。`Map`、`Set`、`WeakMap`、`WeakSet`は `deepSignal` では追跡しません。それらには[`deepCollectionSignal`](#deepcollectionsignal)を使ってください。

```ts
import { computed, deepSignal } from "react-fine-grained-signals";

const state = deepSignal({
  user: { profile: { name: "Alice" } },
  items: ["first"],
});
const name = computed(() => state.value.user.profile.name);

state.value.user.profile.name = "Bob";
state.value.items.push("second");
```

- 監視できるのは、`state.value` を経由した代入、削除、標準的な配列操作だけです。
- `state.peek()` は依存関係を収集しない、読み取り専用のスナップショットです。型は `DeepReadonly<T>` で、objectのpropertyは `readonly`、配列は `ReadonlyArray`、`Map` と `Set` は `ReadonlyMap` と `ReadonlySet` になり、`WeakMap` と `WeakSet` からは `set`、`add`、`delete` が取り除かれます。そのため `state.peek().count = 1` や `state.peek().items.push(x)` はコンパイルエラーです。変更は `state.value` 経由で行ってください。実行時の `peek()` は生のオブジェクトを返すため、型をすり抜けた書き込みは通知されずに失われます。したがって `DeepSignal<T>` は `Signal<T>` ではありません。読み取り用途では、配列やcollectionを含まない `T` なら `ReadonlySignal<T>` として扱えます。
- ルートにはデータプロパティを持つ変更可能なプレーンオブジェクトまたは配列を渡します。`Map`、`Set`、`WeakMap`、`WeakSet` をルートにすると型エラーになり、実行時は `deepCollectionSignal` を案内する `TypeError` を投げます。アクセサプロパティ、descriptor/prototypeの変更、`freeze`/`seal`は、一部だけリアクティブになる事態を避けるため、v1では拒否されます(拡張不可のオブジェクトも同様です)。書き込み不可かつ再定義不可のプロパティが、stateがリアクティブにするobjectを保持している場合は、proxyとして返せないため、読み取り時ではなく、stateの作成時やそのobjectの代入時に `TypeError` を投げます。primitiveや追跡しない値を保持するものは受け付けます。
- ネストしたプレーンオブジェクトと配列はリアクティブです。クラスのインスタンス、関数、`Date`、Promise、既存のsignal、そしてネストした `Map`、`Set`、`WeakMap`、`WeakSet` は追跡しない値として扱われ、identityを保ちます。signalが通知するのは、それを保持するプロパティに別の値が代入されたときだけです。**ネストしたcollectionの変更(`state.value.tags.add(x)`)は追跡されず、型の上では変更できてしまいます。** collectionの中身をリアクティブにしたい場合は `deepCollectionSignal` を使ってください。追跡しない値は、入れたものをそのまま保持します(deep proxyもそのまま残ります)。`structuredClone`できるデータが必要な場合は、生のオブジェクトかidを保存してください。
- prototypeを差し替えた`Map`、`Set`、`WeakMap`、`WeakSet`は、どちらのdeep signalにも保存しないでください。`null`か`Object.prototype`にしたものはentryの見えないplain objectとして、ほかのobjectにしたものはentryを確認しないopaqueな値として扱われます。これを検出すると、空の`Object.create(null)`やDate、classのinstanceの保存がすべて遅くなります。
- 配列の変更メソッド(`push`、`splice`、`sort` など)は、呼び出し側を変更対象の配列に購読させません。通知されるのは、影響を受けたindex、`length`、keyを読んでいる側だけです。そのため、effect内での `push` によって、そのeffectが以後の `push` のたびに再実行されることはありません。
- keyの列挙や自身のkeyの確認(`Object.keys`、`for...in`、`Object.hasOwn`、`hasOwnProperty.call`)は、値ではなくkeyの有無に依存します。`Object.getOwnPropertyDescriptor(...).value` を通じた値の読み取りは値の読み取りとして追跡されないため、プロパティそのものを読んでください。
- `Object.prototype` から継承したkey(`constructor`、`toString` など)も、辞書的なオブジェクトではリアクティブなままです。読み取りや存在確認は、そのkeyが自身のプロパティになった時点で再実行されます。

## deepCollectionSignal

```ts
deepCollectionSignal<T extends object>(initialValue: T): DeepCollectionSignal<T>
```

`deepSignal` が追跡するものに加えて、同一realmの `Map`、`Set`、`WeakMap`、`WeakSet` を、ルートでもネストでも追跡します。別の関数に分けてあるのは、プレーンオブジェクトと配列だけを使うアプリがcollection対応のコードを読み込まないようにするためです(gzipで約2.2 kB小さくなります)。

```ts
import { deepCollectionSignal } from "react-fine-grained-signals";

const state = deepCollectionSignal(new Map<string, { count: number }>());
state.value.set("item", { count: 1 });
```

`DeepCollectionSignal<T>` と `DeepSignal<T>` は別の型です。どちらも `useDeepSignalValue` に渡せます。1つのプレーンオブジェクトや配列を2種類のsignalで共有することはできません。同じ生のオブジェクトを両方でラップしたり、片方のproxyをもう片方に代入したりすると `TypeError` を投げます。1つのオブジェクトは1種類のsignalにだけ入れてください。v0.3で `deepSignal` に `Map` や `Set` を入れていた場合は、`deepCollectionSignal` に変えてください。

Mapの`get`と`has`はkeyごとに別々に追跡されます。`size`、key iteration、entry iterationも別の依存です。Setの`has`、`size`、iterationも別に追跡されます。Weak collectionはkey操作だけを追跡し、列挙、`size`、`clear`はできません。

plain objectや配列であるcollectionのkey、member、valueはrawで保存され、読み出し時にdeep proxyとして返ります。このruntimeが作ったraw keyとproxy keyは同じentryとして扱います。元のcollectionや`.peek()`からcollectionを変更しても通知されません。Weak collectionの初期entryは走査できないため、reactive proxy経由のmethod呼び出し時にkeyを正規化し、戻り値を遅延wrapします。symbol keyの可否はnative runtimeのWeakMap/WeakSet key規則に従います。同一realmの組み込みcollectionのみ対応します。

deep proxyを含む値(`items.map(...)`、`{ ...item }`など。どちらのsignalでも同じです)をdeep stateに代入すると、コピーされずにそのままstateの生のobjectとして採用され、中のproxyはその場で生のobjectに置き換えられます。そのため呼び出し側のobjectは書き換えられ、採用後にそのobjectを直接変更しても、他の採用済みobjectと同様に通知されません。`deepCollectionSignal`では、proxyを入れた`Map`や`Set`も同じで、Mapのkey・value、Setのmemberが置き換えられ、生のobjectに戻すと等しくなるkeyやmemberは1つにまとめられます(`deepSignal`の`Map`や`Set`は追跡しない値なので、中身は渡したままです)。元のobjectを使い続ける場合はコピーを渡してください。すでに存在するkeyや変更のないvalueは再検証されないため、`Map.set(existingKey, value)`がkeyのグラフ全体を走査することはありません。

リアクティブなSetの`union`、`intersection`、`difference`、`symmetricDifference`は、リアクティブでない通常の`Set`を返します。メンバーは他の読み出し経路と同じで、レシーバのメンバーはdeep proxy、引数にしかないメンバーは引数が保持していた同一性のままです(リアクティブなcollectionのメンバーはproxy、通常の`Set`内のobjectはそのまま)。返されたproxyを変更するとstateが更新されますが、返された`Set`自体への追加・削除はstateに影響しません。引数はネイティブの`GetSetRecord`と同じ順序(`size`、`has`、`keys`を各1回)で検証・読み出しされます。

## isSignal

```ts
isSignal(value: unknown): value is ReadonlySignal<unknown>
```

値が `signal`、`computed`、`linkedSignal`、`deepSignal`、`deepCollectionSignal` のいずれかに由来するかを返します。deep signalも `ReadonlySignal<unknown>` に代入できるため、この型ガードに含まれます。unionを絞り込むと、deep signalは自身の型（`DeepSignal<T>`など）のまま残ります。カスタムJSXランタイムと制御フローコンポーネントはこの判定で分岐するため、偽陰性はエラーにならず、リアクティブなバインディングが通常のpropに劣化するという形で現れます。

### packageのcopyは1つだけにする

`react-fine-grained-signals` は1つのcopyだけをinstallしてください。すべてのsignalは `Symbol.for("react-fine-grained-signals.brand")` をキーとする列挙不可のbrandを持ち、各copyは独自のグラフを持つため、signalはそれを作ったcopyからしか読めません。2つ目のcopyが読み込まれている場合（pnpmのhoistingの差異、monorepoのconsumer、ESM/CJSの分裂）、混在は更新されない値を黙って返すのではなくエラーになります。`effect`、`computed`、追跡されるコンポーネントの内側でcopyをまたいで読むと `Multiple copies of react-fine-grained-signals are loaded` をthrowし、`isSignal` も他方のcopyが作ったsignalに対してthrowします。brandは列挙不可なので、`Object.keys`、`JSON.stringify`、オブジェクトのスプレッド、Reactのprop差分には現れません。

重複はinstall側で解消してください。package managerのdedupeコマンド（`pnpm dedupe`、`npm dedupe`）を実行するか、bundlerが1つのcopyに解決するようにします（Viteの `resolve.dedupe: ["react-fine-grained-signals"]`、`@rollup/plugin-node-resolve` の `dedupe` オプション、webpackの `resolve.alias`）。

検出には限界があります。`effect`、`computed`、追跡されるコンポーネントの外で別のcopyのsignalを単純に読む場合は、スタックに目印がないためエラーにならず、そのsignalの現在値が返ります。何も更新されませんが、これはリアクティブなコードの外で値を読むのと同じ挙動です。

検出はv0.4から始まります。それ以前のreleaseは別のキー（`react-fine-grained-signals.signal`と`.signal.v2`）を使っていたため、v0.1〜v0.3のcopyがv0.4と並んでいても検出されず、互いのsignalをただのオブジェクトとして扱います。v0.4以降はキーを変えないので、以降のrelease同士は検出できます。

`deepSignal` の状態にbrandを代入すると例外になります。brandが付いた部分木はsignalとして判定され、リアクティブ化されなくなるためです。

関連: [Reactフック](./hooks.ja.md)、[描画最適化](./rendering-optimization.ja.md)。
