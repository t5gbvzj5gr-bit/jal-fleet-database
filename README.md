# JAL Aircraft Fleet Database

JALグループ（JAL / J-Air / JAC / HAC / RAC / スプリング・ジャパン）の機体データベースサイト。
ANA版（ana-b777-200er リポジトリ）と同じ Supabase プロジェクトに、JAL専用テーブル
（`jal_aircraft` / `jal_aircraft_photos`）と Storage バケット（`jal-aircraft-photos`）を分けて構築しています。

## 構成
- `index.html` / `css/style.css` / `js/app.js` / `js/supabase.js` — サイト本体（GitHub Pages で公開）
- `supabase_jal.sql` — JAL用テーブル・RLS・Storageバケットの作成SQL（Supabase SQL Editor で実行）
- 管理者ログインは Supabase Auth（ANA版と共通のアカウント）

## 機能
- 機体一覧・検索・フィルタ（機種／運航会社／運用区分／状態／機齢／座席数／特別塗装）
- ダッシュボード統計・統計グラフ・退役アーカイブ
- 管理者による追加・編集・削除、一括編集・一括追加、写真アップロード（Storage）
