// ============================================================
//  Supabase 接続設定  ★ ここだけを自分の値に書き換えてください ★
//
//  値の確認場所（Supabase ダッシュボード）:
//    Project Settings > API
//      - Project URL        → SUPABASE_URL
//      - anon / public key  → SUPABASE_ANON_KEY
//
//  anon key は公開して問題ないキーです（アクセス制御は RLS で行います）。
//  service_role key は秘密鍵です。絶対にここへ書かないでください。
// ============================================================
const SUPABASE_URL = "https://vsezyginowwffxaisjuu.supabase.co";
const SUPABASE_ANON_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InZzZXp5Z2lub3d3ZmZ4YWlzanV1Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTYyODg4OTUsImV4cCI6MjExMTg2NDg5NX0.hDE5gznQQu71AhM1QEIQ5oaV-LcZ0V-svBiFvsmm8OY";

// ------------------------------------------------------------
//  以下は書き換え不要です
// ------------------------------------------------------------
const SUPABASE_CONFIGURED =
  /^https:\/\/.+\.supabase\.co$/.test(SUPABASE_URL) &&
  typeof SUPABASE_ANON_KEY === "string" &&
  SUPABASE_ANON_KEY.length > 20 &&
  !SUPABASE_ANON_KEY.includes("ここに");

let supabaseClient = null;
if (SUPABASE_CONFIGURED && window.supabase) {
  supabaseClient = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
}
