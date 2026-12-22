// 管理頁：只有 ADMIN_EMAILS 指定的帳號可以進入。所有資料以伺服器權限讀取，寫入動作各自再驗證一次管理者身分。
import Link from "next/link";
import { BrandMark } from "@/components/Brand";
import { T } from "@/copy/zh";
import { requireAdmin } from "@/lib/auth";
import { adminClient } from "@/server/admin";
import { latencyOverview, sessionLog, spendOverview, sttOverview, usersOverview, waitlistOverview } from "@/server/admin-data";
import { createInviteCode, setInviteDisabled, setMonthlyCap, setSttProvider, updateUserPlan } from "./actions";

export const metadata = { title: "管理" };

const fmtTime = (s: string) => new Date(s).toLocaleString("zh-TW", { timeZone: "Asia/Taipei", hour12: false });
const fmtDate = (s: string | null) => (s ? new Date(s).toLocaleDateString("sv-SE", { timeZone: "Asia/Taipei" }) : "");
const ms = (v: number | null) => (v == null ? "—" : `${(v / 1000).toFixed(2)}s`);
const pct = (a: number, total: number) => (total > 0 ? `${Math.round((a / total) * 100)}%` : "—");

export default async function AdminPage({ searchParams }: PageProps<"/admin">) {
  const { user } = await requireAdmin();
  const sp = await searchParams;
  const q = typeof sp.q === "string" ? sp.q.trim().slice(0, 100) : "";
  const db = adminClient();
  const [spend, { users, plans }, latency, waitlist, { data: invites }, stt] = await Promise.all([
    spendOverview(db),
    usersOverview(db, q),
    latencyOverview(db),
    waitlistOverview(db),
    db.from("invite_codes").select("*").order("created_at", { ascending: false }).limit(100),
    sttOverview(db),
  ]);
  const log = await sessionLog(db, q ? users.map((u) => u.id) : null);
  const shareTotal = spend.share.llm + spend.share.stt + spend.share.tts + spend.share.other;
  const planList = Object.values(plans).sort((a, b) => a.sort - b.sort);

  return (
    <div className="min-h-dvh">
      <header className="border-b border-rule bg-paper/80">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-x-4 gap-y-1 px-6 py-3">
          <BrandMark href="/app" />
          <span className="text-sm text-muted">管理者：{user.email}</span>
        </div>
      </header>
      <main className="mx-auto max-w-7xl space-y-12 px-6 py-10" data-testid="admin-page">
        <div>
          <p className="folio">Admin</p>
          <h1 className="serif mt-2 text-4xl font-bold">管理</h1>
          <nav className="mt-4 flex flex-wrap gap-4 text-sm text-ink-2">
            <a href="#spend">花費</a>
            <a href="#stt">語音辨識</a>
            <a href="#latency">延遲</a>
            <a href="#invites">邀請碼</a>
            <a href="#users">使用者</a>
            <a href="#sessions">場次紀錄</a>
            <a href="#waitlist">候補名單</a>
          </nav>
        </div>

        {/* 花費 */}
        <section id="spend" data-testid="admin-spend" data-ratio={spend.ratio.toFixed(4)}>
          <h2 className="serif text-2xl font-bold">當月估算花費</h2>
          {spend.overCap ? (
            <p className="mt-3 rounded border border-rust bg-rust/10 p-3 font-semibold text-rust" role="alert" data-testid="spend-over">
              已達每月上限：新場次會被拒絕（進行中的場次不受影響）。
            </p>
          ) : spend.warn ? (
            <p className="mt-3 rounded border border-brass bg-brass/10 p-3 font-semibold text-ink" role="alert" data-testid="spend-warn">
              已用掉上限的 {Math.round(spend.ratio * 100)}%（警示門檻 {Math.round(spend.warnRatio * 100)}%）。達上限後會拒絕新場次。
            </p>
          ) : null}
          <div className="mt-4 grid gap-4 md:grid-cols-3">
            <div className="panel p-4">
              <p className="text-sm text-muted">本月估算花費</p>
              <p className="serif mt-1 text-3xl font-bold" data-testid="spend-twd">NT${spend.spendTwd.toLocaleString("zh-TW")}</p>
              <p className="text-xs text-muted">US${spend.monthSpendUsd.toFixed(4)} × 匯率 {spend.usdToTwd}</p>
            </div>
            <div className="panel p-4">
              <p className="text-sm text-muted">每月上限</p>
              <p className="serif mt-1 text-3xl font-bold" data-testid="spend-cap">NT${spend.capTwd.toLocaleString("zh-TW")}</p>
              <p className="text-xs text-muted">已用 {Math.round(spend.ratio * 100)}%</p>
              <form action={setMonthlyCap} className="mt-3 flex gap-2">
                <label className="sr-only" htmlFor="cap">每月上限（新台幣）</label>
                <input id="cap" name="cap" type="number" min={0} step={1} defaultValue={spend.capTwd} className="field !min-h-9 w-32" data-testid="cap-input" />
                <button className="btn btn-primary !min-h-9 text-sm" data-testid="cap-save">更新上限</button>
              </form>
            </div>
            <div className="panel p-4" data-testid="spend-share">
              <p className="text-sm text-muted">各服務占比</p>
              <ul className="mt-2 space-y-1 text-sm">
                <li>模型（Claude）：{pct(spend.share.llm, shareTotal)}</li>
                <li>語音辨識：{pct(spend.share.stt, shareTotal)}</li>
                <li>語音合成：{pct(spend.share.tts, shareTotal)}</li>
                {spend.share.other > 0 && <li>其他（無細項）：{pct(spend.share.other, shareTotal)}</li>}
              </ul>
              {shareTotal === 0 && <p className="mt-2 text-xs text-muted">本月尚無花費（假實作不計費）。</p>}
            </div>
          </div>
        </section>

        {/* 語音辨識 */}
        <section id="stt" data-testid="admin-stt" data-selected={stt.selected ?? ""}>
          <h2 className="serif text-2xl font-bold">語音辨識</h2>
          <p className="mt-1 text-sm text-muted">切換後，新開始的面試才會套用；進行中的面試不受影響。</p>
          {stt.fake && (
            <p className="mt-3 rounded border border-brass bg-brass/10 p-3 text-sm text-ink" data-testid="stt-fake">
              目前是測試模式，面試使用假的語音辨識。設定 STT_PROVIDER 為真實服務後，這裡的選擇才會生效。
            </p>
          )}
          <div className="mt-4 grid gap-4 md:grid-cols-2">
            {stt.choices.map((c) => (
              <form key={c.id} action={setSttProvider} className="panel flex flex-wrap items-center justify-between gap-3 p-4" data-testid="stt-choice" data-provider={c.id}>
                <input type="hidden" name="provider" value={c.id} />
                <div>
                  <p className="font-semibold">{c.name}</p>
                  <p className="text-sm text-muted">{c.model}</p>
                  <p className="text-sm text-muted">每小時面試約 US${c.usdPerHour.toFixed(2)}（估算）</p>
                  {c.ready && !c.hasKey && <p className="text-sm text-muted">還沒有金鑰</p>}
                </div>
                {stt.selected === c.id ? (
                  <span className="font-semibold text-pine" data-testid="stt-current">使用中</span>
                ) : c.ready ? (
                  <button className="btn btn-primary !min-h-9 text-sm" data-testid="stt-switch">改用 {c.name}</button>
                ) : (
                  <span className="text-sm text-rust">還沒有金鑰</span>
                )}
              </form>
            ))}
          </div>
        </section>

        {/* 延遲 */}
        <section id="latency" data-testid="admin-latency">
          <h2 className="serif text-2xl font-bold">延遲（最近 30 天）</h2>
          <p className="mt-1 text-sm text-muted">對照 PRD 6.4（語音模擬）與 6.8（即時協助）的目標。假實作的數字只反映程式本身的處理時間。</p>
          <div className="mt-4 overflow-x-auto">
            <table className="table-wide w-full text-left text-sm">
              <thead>
                <tr className="border-b border-rule text-muted">
                  <th className="py-2 pr-4">項目</th>
                  <th className="py-2 pr-4">PRD</th>
                  <th className="py-2 pr-4">樣本數</th>
                  <th className="py-2 pr-4">中位數／目標</th>
                  <th className="py-2 pr-4">第 95 百分位／目標</th>
                  <th className="py-2">判定</th>
                </tr>
              </thead>
              <tbody>
                {latency.map((l) => (
                  <tr key={l.key} className="border-b border-rule/60" data-testid="latency-row" data-key={l.key} data-n={l.stat.n}>
                    <td className="py-2 pr-4">{l.label}</td>
                    <td className="py-2 pr-4">{l.prd}</td>
                    <td className="py-2 pr-4">{l.stat.n}</td>
                    <td className="whitespace-nowrap py-2 pr-4 font-mono">{ms(l.stat.p50)} ／ {ms(l.p50)}</td>
                    <td className="whitespace-nowrap py-2 pr-4 font-mono">{ms(l.stat.p95)} ／ {ms(l.p95)}</td>
                    <td className="whitespace-nowrap py-2">{l.ok == null ? "—" : l.ok ? <span className="text-pine">達標</span> : <span className="text-rust">未達標</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        {/* 邀請碼 */}
        <section id="invites" data-testid="admin-invites">
          <h2 className="serif text-2xl font-bold">邀請碼</h2>
          <form action={createInviteCode} className="panel mt-4 flex flex-wrap items-end gap-3 p-4" data-testid="invite-form">
            <label className="text-sm">
              <span className="label">邀請碼（留空自動產生）</span>
              <input name="code" className="field !min-h-9 w-44 uppercase" placeholder="IL-XXXX-XXXX" data-testid="invite-code-input" />
            </label>
            <label className="text-sm">
              <span className="label">可用次數</span>
              <input name="maxUses" type="number" min={1} max={1000} defaultValue={1} className="field !min-h-9 w-24" data-testid="invite-max-uses" />
            </label>
            <label className="text-sm">
              <span className="label">到期日（可空白）</span>
              <input name="expires" type="date" className="field !min-h-9" />
            </label>
            <label className="text-sm">
              <span className="label">備註</span>
              <input name="note" maxLength={100} className="field !min-h-9 w-48" data-testid="invite-note" />
            </label>
            <button className="btn btn-brass !min-h-9" data-testid="invite-create">產生邀請碼</button>
          </form>
          <div className="mt-4 overflow-x-auto">
            <table className="table-wide w-full text-left text-sm">
              <thead>
                <tr className="border-b border-rule text-muted">
                  <th className="py-2 pr-4">邀請碼</th>
                  <th className="py-2 pr-4">已用／上限</th>
                  <th className="py-2 pr-4">到期</th>
                  <th className="py-2 pr-4">狀態</th>
                  <th className="py-2 pr-4">備註</th>
                  <th className="py-2"></th>
                </tr>
              </thead>
              <tbody>
                {(invites ?? []).map((c) => {
                  const expired = c.expires_at && new Date(c.expires_at).getTime() < Date.parse(new Date().toISOString());
                  const status = c.disabled ? "已停用" : expired ? "已過期" : c.uses >= c.max_uses ? "已用完" : "可使用";
                  return (
                    <tr key={c.code} className="border-b border-rule/60" data-testid="invite-row" data-code={c.code} data-status={status}>
                      <td className="py-2 pr-4 font-mono">{c.code}</td>
                      <td className="py-2 pr-4" data-testid="invite-uses">
                        {c.uses}／{c.max_uses}
                      </td>
                      <td className="py-2 pr-4">{fmtDate(c.expires_at) || "不限"}</td>
                      <td className="py-2 pr-4" data-testid="invite-status">{status}</td>
                      <td className="py-2 pr-4 text-muted">{c.note}</td>
                      <td className="py-2">
                        <form action={setInviteDisabled}>
                          <input type="hidden" name="code" value={c.code} />
                          <input type="hidden" name="disabled" value={c.disabled ? "0" : "1"} />
                          <button className="text-sm text-sky underline-offset-4 hover:underline" data-testid="invite-toggle">
                            {c.disabled ? "重新啟用" : "停用"}
                          </button>
                        </form>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>

        {/* 使用者 */}
        <section id="users" data-testid="admin-users">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <h2 className="serif text-2xl font-bold">使用者</h2>
            <form className="flex gap-2" action="/admin">
              <label className="sr-only" htmlFor="q">以電子郵件搜尋</label>
              <input id="q" name="q" defaultValue={q} placeholder="以電子郵件搜尋" className="field !min-h-9 min-w-0 flex-1 sm:w-64 sm:flex-none" data-testid="user-search" />
              <button className="btn btn-ghost !min-h-9 shrink-0 text-sm">搜尋</button>
              {q && <Link href="/admin" className="btn btn-ghost !min-h-9 text-sm">清除</Link>}
            </form>
          </div>
          <div className="mt-4 space-y-3">
            {users.map((u) => (
              <form key={u.id} action={updateUserPlan} className="panel grid items-end gap-3 p-4 md:grid-cols-[2fr_1fr_1fr_1fr_1fr_auto_auto]" data-testid="user-row" data-email={u.email} data-plan={u.planId}>
                <input type="hidden" name="userId" value={u.id} />
                <div className="text-sm">
                  <p className="font-semibold">{u.email}</p>
                  <p className="text-muted">
                    {u.jobCategory ? T.categoryShort[u.jobCategory] : "未選職務類別"}・{u.planName}
                    {u.expired && "（已到期）"}
                  </p>
                  <p className="text-muted" data-testid="user-remaining">
                    即時剩 {u.liveLeftMin} 分・模擬{u.mockLeftMin == null ? "依規則" : `剩 ${u.mockLeftMin} 分`}
                    {u.overageMin > 0 && `・欠額 ${u.overageMin} 分`}
                  </p>
                </div>
                <label className="text-sm">
                  <span className="label">方案</span>
                  <select name="planId" defaultValue={u.planId} className="field !min-h-9 w-full" data-testid="user-plan">
                    {planList.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="text-sm">
                  <span className="label">到期日</span>
                  <input name="expires" type="date" defaultValue={fmtDate(u.expiresAt)} className="field !min-h-9 w-full" data-testid="user-expires" />
                  <input type="hidden" name="expiresOrig" value={fmtDate(u.expiresAt)} />
                </label>
                <label className="text-sm">
                  <span className="label">加即時（分）</span>
                  <input name="liveBonus" type="number" min={0} defaultValue={u.liveBonus} className="field !min-h-9 w-full" data-testid="user-live-bonus" />
                </label>
                <label className="text-sm">
                  <span className="label">加模擬（分）</span>
                  <input name="mockBonus" type="number" min={0} defaultValue={u.mockBonus} className="field !min-h-9 w-full" data-testid="user-mock-bonus" />
                </label>
                <label className="flex items-center gap-2 text-sm">
                  <input name="resetUsage" type="checkbox" data-testid="user-reset" />
                  重設用量
                </label>
                <button className="btn btn-primary !min-h-9 text-sm" data-testid="user-save">儲存</button>
              </form>
            ))}
            {!users.length && <p className="text-sm text-muted">找不到使用者。</p>}
          </div>
        </section>

        {/* 場次紀錄 */}
        <section id="sessions" data-testid="admin-sessions">
          <h2 className="serif text-2xl font-bold">場次紀錄{q && <span className="ml-2 text-base font-normal text-muted">（{q}）</span>}</h2>
          <div className="mt-4 overflow-x-auto">
            <table className="table-wide w-full text-left text-sm">
              <thead>
                <tr className="border-b border-rule text-muted">
                  <th className="py-2 pr-3">開始</th>
                  <th className="py-2 pr-3">使用者</th>
                  <th className="py-2 pr-3">類型</th>
                  <th className="py-2 pr-3">分鐘</th>
                  <th className="py-2 pr-3">延遲 中位數／P95</th>
                  <th className="py-2 pr-3">用量</th>
                  <th className="py-2 pr-3">估算成本</th>
                  <th className="py-2">錯誤</th>
                </tr>
              </thead>
              <tbody>
                {log.map((s) => (
                  <tr key={s.id} className="border-b border-rule/60 align-top" data-testid="session-log-row" data-session={s.id} data-kind={s.kind} data-metrics={s.metricCount}>
                    <td className="py-2 pr-3 whitespace-nowrap">{fmtTime(s.startedAt)}</td>
                    <td className="py-2 pr-3">{s.email}</td>
                    <td className="whitespace-nowrap py-2 pr-3">
                      {T.sessionKind[s.kind]}
                      {s.kind === "mock" && `（${s.mode === "voice" ? "語音" : "文字"}）`}
                      {s.status === "active" && <span className="ml-1 text-pine">進行中</span>}
                    </td>
                    <td className="whitespace-nowrap py-2 pr-3">
                      {s.minutes}
                      {s.overageMin > 0 && <span className="text-rust">（欠 {s.overageMin}）</span>}
                    </td>
                    <td className="whitespace-nowrap py-2 pr-3 font-mono" data-testid="session-latency" title={s.latencyMetric}>
                      {s.lat.n ? `${ms(s.lat.p50)}／${ms(s.lat.p95)}（${s.lat.n}）` : "—"}
                    </td>
                    <td className="py-2 pr-3 text-xs" data-testid="session-usage">
                      <div className="whitespace-nowrap">模型 {s.llmTokens.toLocaleString()} tokens</div>
                      <div className="whitespace-nowrap">辨識{s.sttNames && ` ${s.sttNames}`} {s.sttSeconds}s・合成 {s.ttsChars} 字</div>
                    </td>
                    <td className="py-2 pr-3 font-mono" data-testid="session-cost">US${s.costUsd.toFixed(4)}</td>
                    <td className="min-w-40 py-2 text-xs text-rust" data-testid="session-errors">{s.errors.length ? s.errors.slice(0, 3).join("；") : <span className="text-muted">—</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        {/* 候補名單 */}
        <section id="waitlist" data-testid="admin-waitlist">
          <h2 className="serif text-2xl font-bold">候補名單（按過「我要付費」）</h2>
          <div className="mt-4 overflow-x-auto">
          <table className="table-wide w-full text-left text-sm">
            <thead>
              <tr className="border-b border-rule text-muted">
                <th className="py-2 pr-4">時間</th>
                <th className="py-2 pr-4">使用者</th>
                <th className="py-2 pr-4">方案</th>
                <th className="py-2">當時原因</th>
              </tr>
            </thead>
            <tbody>
              {waitlist.map((w) => (
                <tr key={w.id} className="border-b border-rule/60" data-testid="waitlist-row" data-email={w.email} data-plan={w.plan_id}>
                  <td className="whitespace-nowrap py-2 pr-4">{fmtTime(w.created_at)}</td>
                  <td className="py-2 pr-4">{w.email}</td>
                  <td className="whitespace-nowrap py-2 pr-4">{plans[w.plan_id]?.name ?? w.plan_id}</td>
                  <td className="py-2 text-muted">{w.note ? T.quotaReason[w.note] ?? w.note : "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
          </div>
          {!waitlist.length && <p className="mt-2 text-sm text-muted">還沒有人登記。</p>}
        </section>
      </main>
    </div>
  );
}
