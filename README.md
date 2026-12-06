# flash_anzan_web

## 音声スプライトの生成

音声スプライトの生成には Docker が必要です。FFmpeg は Docker イメージ内で実行するため、開発者の PC にインストールする必要はありません。Docker Desktop などを起動し、入力音声を `src/sounds` に置いてから次のコマンドを実行すると、Ogg/WAV のスプライトと Howler の再生設定を生成します。初回実行時や Dockerfile の変更後は、生成用イメージがビルドされます。

```powershell
npm run build:sound
```

## E2E テスト（Playwright）

初回は依存パッケージと Chromium をインストールします。

```powershell
npm ci
npx playwright install chromium
```

E2E テストを実行すると、ローカルの Vite サーバーが自動で起動します。

```powershell
npm run test:e2e
```

音声テストではブラウザーの音声信号を監視し、各数字の表示から前後 150ms 以内の出題音と、ミュート時の無音を確認します。実際のスピーカーから聞こえることは検証しません。

失敗時のスクリーンショット・トレースは `test-results` に、HTML レポートは `playwright-report` に出力されます。
HTML レポートは `npx playwright show-report` で開けます。

プルリクエスト時には GitHub Actions で E2E テストを自動実行し、失敗時にはレポートと診断情報を成果物として保存します。

## Node.js バージョン設定の確認

コミット前に Husky がステージ済み設定を検査し、`package.json` の `engines.node` を基準に `volta.node`、`npm-shrinkwrap.json`、Amplify のバージョンと E2E・Release・Store Release の GitHub Actions の参照設定が一致していることを確認します。`engines.node` は範囲指定ではなく正確なバージョンを指定してください。プルリクエスト時にも [node-version.yml](.github/workflows/node-version.yml) で同じ検査と検査スクリプトのテストを実行します。ローカルで手動実行する場合は `npm run check:node-version` と `npm run test:node-version` を使います。

## アプリのバージョン更新

アプリのバージョンを更新する場合は、プロジェクトのルートディレクトリで `update-version` スクリプトを実行します。Node.js/npm、Rust/Cargo に加えて、Bash と GNU の `grep -P`・`sed -i` が必要です。Windows では Git Bash または WSL など、これらのコマンドを利用できる環境で実行してください。

```bash
npm run update-version -- r
```

引数には更新する桁を指定します。

-   `M`：メジャーバージョンを上げ、マイナーとパッチを `0` にします。
-   `m`：マイナーバージョンを上げ、パッチを `0` にします。
-   `r`：パッチバージョンを上げます。

スクリプトは `package.json` と Tauri の `Cargo.toml` を更新し、npm と Cargo のロックファイルを再生成します。再生成で依存パッケージのバージョンも変わる場合があるため、終了後にアプリバージョンの整合性を確認し、ロックファイルを含む差分を確認してください。

```bash
npm run check:app-version
git diff --check
git diff
```

スクリプトが途中で失敗した場合は、そのままコミットせず、どのファイルまで更新されたかを `git diff` で確認してください。整合性検査に失敗する場合や意図しない依存更新がある場合は、差分を確認して修正してから再度検査します。`main` 宛てのプルリクエストでは、[pr-app-version.yml](.github/workflows/pr-app-version.yml) が `package.json` のバージョンを `main` と比較し、同じ場合は失敗します。

## コミットメッセージ

Husky の `commit-msg` フックで Conventional Commits 形式を検証します。scope は省略できます。破壊的変更は `!` で表し、本文も記述できます。

```text
feat: 学習履歴を追加
fix(audio)!: 再生設定を変更
```

自動生成された merge commit メッセージも検証対象となり、そのままでは拒否されます。

## AWS Amplify へのデプロイ

Web サイトは AWS Amplify で公開しています。
ビルド設定は [amplify.yml](amplify.yml) を参照してください。Node.js は `nvm` で `24.11.1` に固定し、バージョンをログに出力してから依存関係をインストールします。E2E 用 GitHub Actions の `setup-node` は [package.json](package.json) の `volta.node` を優先して参照し、リリース用 GitHub Actions も Volta を使って同じ設定を使用します。バージョンを更新する場合は `engines.node` と `volta.node` を揃え、Amplify の `nvm` 指定も更新してください。Amazon Linux 2023 のビルドイメージで Chromium の実行依存をインストールし、`npm ci` の後に CI モード・1 ワーカーで Playwright E2E テストを実行します。テストが失敗するとビルドが停止するため、デプロイされません。テストが成功した場合に `npm run build` を実行し、`dist` を公開します。

Playwright の HTML レポートと診断情報はビルド環境内の `playwright-report` と `test-results` に生成されますが、Amplify の公開成果物には含まれません。また、Playwright は Amplify の Cypress 専用テストレポート画面には表示されません。

## Windows でのデスクトップアプリのビルド

### 前提条件

以下がインストール済みであることを前提とします。

-   **Volta**：Node.js・npm のバージョン管理に使用します。Node.js は [package.json](package.json) の `volta.node` で `24.11.1` に指定されています。
-   **rustup**：Rust のツールチェーン管理に使用します。Windows では Rust の MSVC ツールチェーンが必要です。

プロジェクトのルートディレクトリで、各コマンドが利用できることを確認してください。

```powershell
volta --version
node --version
npm --version
rustup show
rustc --version
cargo --version
```

`node --version` が `v24.11.1`、`rustup show` のアクティブなツールチェーンが `x86_64-pc-windows-msvc` 向けであることを確認してください。

加えて、以下の手順で Visual Studio の C++ ビルドツールを準備します。

### C++ ビルドツールのインストール

PowerShell で次のコマンドを実行します。Build Tools 2022 に C++ ビルドツールと Windows SDK などの推奨コンポーネントを含めてインストールします。

```powershell
winget install --exact --id Microsoft.VisualStudio.2022.BuildTools --override "--wait --passive --norestart --add Microsoft.VisualStudio.Workload.VCTools --includeRecommended"
```

既にインストール済みでコンポーネントが追加されない場合は、Visual Studio Installer で「Build Tools 2022」→「変更」→「C++ によるデスクトップ開発」を選択してください。再起動を求められた場合は、再起動してからビルドします。

インストールオプションの詳細は [Microsoft の公式ドキュメント](https://learn.microsoft.com/en-us/visualstudio/install/use-command-line-parameters-to-install-visual-studio?view=vs-2022) を参照してください。

### MSIX Packaging Tool のインストール（MSIX 形式で配布する場合）

ビルドしたデスクトップアプリのインストーラーを MSIX 形式に変換する場合は、MSIX Packaging Tool をインストールします。Windows 10 バージョン 1809 以降（Windows 11 を含む）と、ツールを実行するための管理者権限が必要です。

1. PowerShell で次のコマンドを実行します。

    ```powershell
    winget install --exact --id 9N5LW3JBCXKF --source msstore
    ```

2. Microsoft Store へのサインインを求められた場合は、Microsoft アカウントでサインインし、画面の案内に従ってインストールを完了します。
3. スタートメニューから **MSIX Packaging Tool** を起動し、ホーム画面が表示されることを確認します。管理者権限を求められた場合は許可してください。

Microsoft Store で **MSIX Packaging Tool** を検索してインストールすることもできます。詳細やオフライン環境でのインストール方法は [Microsoft の公式ドキュメント](https://learn.microsoft.com/ja-jp/windows/msix/packaging-tool/tool-overview) を参照してください。

### ビルド

スタートメニューから **Developer PowerShell for VS 2022** を開き、プロジェクトのルートディレクトリで実行します。

```powershell
npm ci
npm run tauri build
```

GitHub Actions のリリース設定は [release.yml](.github/workflows/release.yml) を参照してください。この手順はローカルの Windows 環境向けです。

## Microsoft Store への更新申請

[release.yml](.github/workflows/release.yml) は `main` への push で Windows 用 MSI を含む GitHub Release の下書きを作ります。下書きを公開すると [store-release.yml](.github/workflows/store-release.yml) が起動し、リリースの MSI を既存の MSIX Packaging Tool 変換テンプレートで MSIX 化し、パッケージ ID・発行者・版・アーキテクチャを検証します。申請は初期状態では無効です。変換結果を確認してから有効にしてください。

### Windows ランナー

MSIX Packaging Tool の自動変換には、管理者権限で実行できる Windows の自己ホスト GitHub Actions ランナーが必要です。GitHub ホストランナーに変換環境を期待せず、MSIX Packaging Tool と Windows SDK の `MakeAppx.exe` が利用できる専用ランナーを用意し、`self-hosted`、`Windows`、`msix-packaging-tool` のラベルを付けてください。変換テンプレートが VM またはリモート変換機を指定する場合は、その環境をランナーから利用できるようにします。既定のローカル変換を使う場合は、前回の MSI の状態が混入しないよう、変換ごとに初期状態へ戻せる専用ランナーを使ってください。ランナーから `MsixPackagingTool.exe` と `MakeAppx.exe` を PATH で呼び出せることも確認します。

MSIX Packaging Tool で Tauri MSI を変換し、Partner Center の既存パッケージと同じ ID・発行者を含む変換テンプレートを用意します。テンプレートに記録されたインストーラーのパス、出力先、版は workflow が実行時に置き換えます。テンプレートは設定値やマシン情報を含む可能性があるため、リポジトリには追加せず、UTF-8 の XML ファイルを Base64 化して `microsoft-store` Environment の Secret `MSIX_CONVERSION_TEMPLATE_BASE64` に登録してください。

```powershell
[Convert]::ToBase64String([IO.File]::ReadAllBytes('.\ConversionTemplate.xml'))
```

このコマンドの出力をチャットやログに貼らず、GitHub の `microsoft-store` Environment Secret の値として直接登録してください。テンプレートで VM またはリモート変換機のパスワードが必要な場合だけ、同じ Environment に `MSIX_CONVERSION_MACHINE_PASSWORD` Secret も登録します。

### GitHub の設定

Store 用 workflow を初めて実行する前に、リポジトリの **Settings → Environments → New environment** で `microsoft-store` Environment を作成し、保護ルールを設定してください。Environment が存在しないまま workflow を実行すると、GitHub が保護ルールなしで自動作成する場合があります。

**Required reviewers** に自分の GitHub アカウントを追加します。Release を公開した本人が承認する運用では **Prevent self-review** を有効にしないでください。また、承認待ちを管理者が迂回できないよう **Allow administrators to bypass configured protection rules** を無効にしてください。設定を保存してから Release を公開すると、`store-release.yml` の `submit` ジョブは承認されるまで開始されず、Windows ランナーの利用、MSIX 変換、Store 申請は実行されません。GitHub のプランやリポジトリの公開範囲によって Environment の保護ルールを利用できない場合は、この承認ゲートが有効にならないため、先に利用可能性を確認してください。

Store 用の認証情報と変換テンプレートは、リポジトリの **Settings → Environments → microsoft-store → Environment secrets** に登録します。Environment Secret は承認ゲートを通過した `submit` ジョブで利用されます。ストア製品 ID、パッケージ ID、発行者、アーキテクチャは Partner Center の公開済みパッケージと照合してください。

次の Variable は **Settings → Secrets and variables → Actions → Variables** にリポジトリ Variable として登録します。特に `MSSTORE_PRODUCT_ID` は workflow の `concurrency` グループの決定にも使うため、Environment Variable ではなくリポジトリ Variable にしてください。

| 名前                         | 値                                                                  |
| ---------------------------- | ------------------------------------------------------------------- |
| `MSSTORE_PRODUCT_ID`         | `Aurora Flash` の Partner Center 製品 ID                            |
| `MSIX_PACKAGE_NAME`          | 既存 MSIX の Identity Name                                          |
| `MSIX_PUBLISHER`             | 既存 MSIX の Identity Publisher                                     |
| `MSIX_PACKAGE_ARCHITECTURE`  | 既存パッケージの `x86`、`x64`、`arm64` または `neutral`             |
| `MSIX_BASE_VERSION`          | 現在 Store に公開済みの 4 桁パッケージ版。確認済みの値は `0.42.1.0` |
| `MSSTORE_SUBMISSION_ENABLED` | 最初は `false` または未設定。MSIX を確認した後にのみ `true`         |

`microsoft-store` Environment の **Environment secrets** に次を登録します。

| 名前                               | 値                                                                  |
| ---------------------------------- | ------------------------------------------------------------------- |
| `AZURE_AD_TENANT_ID`               | Partner Center と関連付けた Entra テナント ID                       |
| `AZURE_AD_APPLICATION_CLIENT_ID`   | Partner Center で Manager 権限を付与したアプリ登録のクライアント ID |
| `AZURE_AD_APPLICATION_SECRET`      | 上記アプリ登録のクライアントシークレット                            |
| `SELLER_ID`                        | Partner Center の Seller ID                                         |
| `MSIX_CONVERSION_TEMPLATE_BASE64`  | 上記 MSIX Packaging Tool 変換テンプレートの Base64 値               |
| `MSIX_CONVERSION_MACHINE_PASSWORD` | 変換テンプレートの VM またはリモート変換機が要求する場合のみ設定    |

同名の Repository Secret は削除し、このリポジトリで利用可能な同名の Organization Secret は本リポジトリへのアクセスを解除してください。Environment Secret が設定されていればそちらが優先されますが、未登録や名前違いの場合にリポジトリまたは組織レベルの Secret が使われることを防げます。GitHub に登録済みの Secret 値は再表示できないため、元の値を用意して Environment Secret として登録し直してください。

Partner Center のアプリは既に公開済みの無料アプリである必要があります。Entra アプリ登録には Microsoft の手順に従って Partner Center の `Manager` 権限を割り当てます。Secret の値はチャットや workflow ログに出さないでください。

### 動作と安全確認

1. まず `MSSTORE_SUBMISSION_ENABLED` を `false` のまま、GitHub Release の下書きを公開します。workflow は MSI を MSIX 化し、Windows SDK で開けることを確認してから `store-msix-<tag>` 成果物を 7 日間保存します。初回の公開リリースは GitHub 上で公開されますが、Store には申請されません。
2. 成果物の MSIX を確認し、既存 MSIX からの更新としてインストール・起動・保存データの互換性を検証します。workflow はパッケージ ID 等の一致を検証しますが、実機でのアプリ動作やデータ移行までは検証しません。
3. Partner Center に別の編集中・審査中の申請がないことを確認してから `MSSTORE_SUBMISSION_ENABLED` を `true` にし、該当する workflow run を再実行します。申請前にも CLI の状態確認を行い、保留中または判定不能なら停止します。
4. 審査が完了し Store で公開された後、`MSIX_BASE_VERSION` を公開版（例：`0.43.1.0`）へ更新します。次の Release タグ `v0.44.0` は `0.44.0.0` として扱われ、現在の baseline より大きい場合のみ進みます。

`msstore publish` は Partner Center の既存申請下書きを作り直します。この workflow は状態を確認できない場合も停止しますが、Partner Center を同時に人が編集する競合までは防げません。審査中・編集中の申請がある間は実行しないでください。提出後も Microsoft の審査があり、GitHub Release の公開と Store での公開は同時ではありません。
