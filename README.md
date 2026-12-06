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

### MSIX Packaging Tool のインストール（手動で MSI を変換する場合）

このツールは手動で MSI を変換するときに使います。Microsoft Store 用 GitHub Actions は Tauri 実行ファイルから MSIX を直接作るため、MSIX Packaging Tool は使いません。Windows 10 バージョン 1809 以降（Windows 11 を含む）と、ツールを実行するための管理者権限が必要です。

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

[release.yml](.github/workflows/release.yml) は `main` への push で MSI を含む GitHub Release の下書きを作ります。下書きを公開すると [store-release.yml](.github/workflows/store-release.yml) が起動し、公開 Release のタグのソースから Tauri の x64 実行ファイルをビルドし、MSIX を直接作成します。Release に添付した MSI や MSIX Packaging Tool は使いません。申請は初期状態では無効です。

MSIX 作成には GitHub-hosted Windows の Windows SDK `MakeAppx.exe` を使い、MSIX の ID・発行者・Application ID・版・x64 アーキテクチャを検証します。Store 申請ジョブは別の新しい Windows VM で実行し、生成した MSIX だけを受け取ります。申請ジョブでは Release ソースやそのスクリプトを checkout・実行しません。

### WebView2 の注意

この方式では Tauri の実行ファイルのみを MSIX に含め、WebView2 Runtime のセットアッププログラムは含めません。`tauri.conf.json` の `embedBootstrapper` は MSI 用の設定であり、この MSIX では実行されません。Windows 11 には Evergreen WebView2 Runtime が含まれますが、Windows 10 では未導入の端末があります。対象とする Windows バージョンのクリーンな端末で、Runtime がない場合のインストール・起動も確認してください。必要な Runtime の配布方法が確定するまでは Store 申請を有効にしないでください。

### GitHub の設定

初回実行前に、リポジトリの **Settings → Environments** で次の Environment を作成し、それぞれ **Required reviewers** を設定してください。Environment を作成せず実行すると、GitHub が保護ルールなしで自動作成する場合があります。

| Environment             | 保護対象                                               |
| ----------------------- | ------------------------------------------------------ |
| `microsoft-store-build` | Release タグのコード checkout、Tauri ビルド、MSIX 作成 |
| `microsoft-store`       | Store 認証情報の使用と Microsoft Store への申請        |

両方の Environment に自分の GitHub アカウントを **Required reviewers** として追加します。自分で Release を公開して承認する場合は **Prevent self-review** を有効にしないでください。管理者が承認を迂回できないよう **Allow administrators to bypass configured protection rules** は無効にします。各承認ルールを保存してから Release を公開してください。GitHub のプランや公開範囲によって Required reviewers を利用できない場合、この承認ゲートは機能しません。

`microsoft-store-build` は承認後に公開タグのソースをビルドしますが、Secret は使いません。`microsoft-store` の承認後に別の Windows VM で Store CLI を実行します。`MSSTORE_SUBMISSION_ENABLED` が `false` または未設定の場合もビルドと MSIX 成果物の保存は行われ、申請ジョブだけがスキップされます。

以下は **Settings → Secrets and variables → Actions → Variables** にリポジトリ Variable として登録します。特に `MSSTORE_PRODUCT_ID` は workflow の `concurrency` グループにも使うため、Environment Variable ではなくリポジトリ Variable にしてください。既存の MSIX または Partner Center の製品 ID 情報を確認し、値を推測しないでください。

| 名前                          | 値                                                                             |
| ----------------------------- | ------------------------------------------------------------------------------ |
| `MSSTORE_PRODUCT_ID`          | `Aurora Flash` の Partner Center Store ID                                      |
| `MSIX_PACKAGE_NAME`           | 既存 MSIX の `<Identity Name>`                                                 |
| `MSIX_PUBLISHER`              | 既存 MSIX の `<Identity Publisher>`（`CN=...` を含む値）                       |
| `MSIX_PUBLISHER_DISPLAY_NAME` | 既存 MSIX の `<PublisherDisplayName>`                                          |
| `MSIX_APPLICATION_ID`         | 既存 MSIX の `<Application Id>`                                                |
| `MSIX_PACKAGE_ARCHITECTURE`   | 現在は `x64` のみ対応。既存パッケージが x64 以外ならこの workflow は使えません |
| `MSIX_BASE_VERSION`           | Store で公開済みの 4 桁パッケージ版。現在確認済みの値は `0.42.1.0`             |
| `MSSTORE_SUBMISSION_ENABLED`  | 最初は `false` または未設定。更新試験後にだけ `true`                           |

`microsoft-store` Environment の **Environment secrets** に次を登録します。

| 名前                             | 値                                                                  |
| -------------------------------- | ------------------------------------------------------------------- |
| `AZURE_AD_TENANT_ID`             | Partner Center と関連付けた Entra テナント ID                       |
| `AZURE_AD_APPLICATION_CLIENT_ID` | Partner Center で Manager 権限を付与したアプリ登録のクライアント ID |
| `AZURE_AD_APPLICATION_SECRET`    | 上記アプリ登録のクライアントシークレット                            |
| `SELLER_ID`                      | Partner Center の Seller ID                                         |

同名の Repository Secret は削除し、同名の Organization Secret もこのリポジトリで利用できないようにしてください。Environment Secret が設定されていない場合に、古い Repository / Organization Secret が選ばれることを防ぎます。

以前の MSIX Packaging Tool 用 `MSIX_CONVERSION_TEMPLATE_BASE64` と `MSIX_CONVERSION_MACHINE_PASSWORD` は使わなくなりました。不要なら `microsoft-store` Environment から削除してください。GitHub に登録済みの Secret 値は再表示できません。

Partner Center のアプリは既に公開済みの無料アプリである必要があります。Entra アプリ登録には Microsoft の手順に従って Partner Center の `Manager` 権限を割り当てます。Secret の値はチャットや workflow ログに出さないでください。

### 動作と安全確認

1. MSIX Packaging Tool の Package editor で既存 MSIX を確認し、Identity の `Name`、`Publisher`、`ProcessorArchitecture`、`Version`、`Application` の `Id` と `Properties` の `PublisherDisplayName` を Variables に登録します。アプリケーション ID は Identity Name から推測せず、既存の `<Application Id>` を使ってください。
2. `MSSTORE_SUBMISSION_ENABLED` を `false` のまま、正式な GitHub Release の下書きを公開します。`microsoft-store-build` を承認するとタグのソースから MSIX を作り、MakeAppx で再度展開して Identity 等を検査した後、`store-msix-<tag>` 成果物を 7 日間保存します。`microsoft-store` の申請ジョブはスキップされます。
3. 成果物を確認し、Package identity、アプリの起動、既存版からの更新、設定・保存データの移行を試験します。MakeAppx が作る MSIX は未署名です。ローカル試験では既存 Identity の Publisher に一致する開発用証明書で別コピーを署名・信頼し、Store 提出用の成果物は変更しないでください。
4. MSIX Packaging Tool で変換した既存パッケージから直接生成 MSIX への初回更新では、ファイル配置やユーザーデータの扱いが異なる可能性があります。WebView2 Runtime がない Windows 10 端末でも動作するか確認し、Runtime の配布方針が決まるまでは申請を有効にしないでください。
5. Partner Center に編集中・審査中の申請がないことを確認してから `MSSTORE_SUBMISSION_ENABLED` を `true` にします。次の正式 Release 公開後は `microsoft-store` の承認を行うと、workflow が CLI で状態を確認してから提出します。保留中または状態を確認できない場合は提出を停止します。
6. Store で新バージョンが公開された後、`MSIX_BASE_VERSION` を公開済みの値（例：`0.43.1.0`）に更新します。次の Release タグ `v0.44.0` は `0.44.0.0` として扱い、baseline より大きい場合だけ進みます。

`msstore publish` は Partner Center の既存申請下書きを作り直します。この workflow は状態を確認できない場合も停止しますが、Partner Center を同時に人が編集する競合までは防げません。審査中・編集中の申請がある間は実行しないでください。提出後も Microsoft の審査があり、GitHub Release の公開と Store での公開は同時ではありません。
