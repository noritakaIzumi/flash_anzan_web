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

コミット前に Husky がステージ済み設定を検査し、`package.json` の `engines.node` を基準に `volta.node`、`npm-shrinkwrap.json`、Amplify のバージョンと E2E・Release の GitHub Actions の参照設定が一致していることを確認します。`engines.node` は範囲指定ではなく正確なバージョンを指定してください。プルリクエスト時にも [node-version.yml](.github/workflows/node-version.yml) で同じ検査と検査スクリプトのテストを実行します。ローカルで手動実行する場合は `npm run check:node-version` と `npm run test:node-version` を使います。

## アプリのバージョン更新

アプリのバージョンを更新する場合は、プロジェクトのルートディレクトリで `update-version` スクリプトを実行します。Node.js/npm、Rust/Cargo に加えて、Bash と GNU の `grep -P`・`sed -i` が必要です。Windows では Git Bash または WSL など、これらのコマンドを利用できる環境で実行してください。

```bash
npm run update-version -- r
```

引数には更新する桁を指定します。

- `M`：メジャーバージョンを上げ、マイナーとパッチを `0` にします。
- `m`：マイナーバージョンを上げ、パッチを `0` にします。
- `r`：パッチバージョンを上げます。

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
