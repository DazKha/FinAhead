import { useState, useEffect } from "react";
import "./copilot.css";
type Dashboard = {
  balance: number;
  reserve: number;
  salary: number;
  payday: number;
  bills: { day: number; amount: number }[];
  recent: number;
  previous: number;
  minimum: number;
  daily: number;
  revision: number;
  days: { day: number; balance: number }[];
  limit: number;
  shortfall: number;
  plan?: { spent: number; limit: number };
};
const money = (n: number) => n.toLocaleString("vi-VN") + " ₫";
const date = (day: number) =>
  new Date(Date.UTC(2026, 11, 3 + day)).toLocaleDateString("vi-VN", {
    timeZone: "UTC",
  });
const base = import.meta.env.VITE_COPILOT_BASE || "/copilot-api";
let opening: Promise<string> | undefined;
async function token() {
  const saved = sessionStorage.getItem("copilot-session");
  if (saved) return saved;
  opening ??= fetch(base + "/session", { method: "POST" })
    .then(async (r) => {
      if (!r.ok) throw Error("Không mở được phiên demo.");
      const { token } = await r.json();
      sessionStorage.setItem("copilot-session", token);
      return token;
    })
    .finally(() => {
      opening = undefined;
    });
  return opening;
}
async function request(path: string, body?: object) {
  const r = await fetch(base + path, {
    method: body ? "POST" : "GET",
    headers: {
      Authorization: "Bearer " + (await token()),
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });
  if (r.status === 401) sessionStorage.removeItem("copilot-session");
  if (!r.ok)
    throw Error(
      r.status === 409
        ? "Dữ liệu đã thay đổi. Tải lại để xem kế hoạch mới."
        : "Không thể hoàn tất. Vui lòng tải lại và thử lại.",
    );
  return r.json();
}
export default function Copilot() {
  const [data, setData] = useState<Dashboard>(),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  const [question, setQuestion] = useState(""),
    [answer, setAnswer] = useState(""),
    [proposal, setProposal] = useState(false),
    [expense, setExpense] = useState("");
  async function run(fn: () => Promise<void>) {
    setBusy(true);
    setError("");
    try {
      await fn();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Lỗi kết nối.");
    } finally {
      setBusy(false);
    }
  }
  async function refresh() {
    setProposal(false);
    setAnswer("");
    setData(await request("/dashboard"));
  }
  useEffect(() => {
    void run(refresh);
  }, []);
  return (
    <main className="copilot">
      <header>
        <small>VSLIM · DEMO GIẢ LẬP</small>
        <h1>Finance Copilot</h1>
        <p>Ngày {date(0)}</p>
      </header>
      {error && (
        <section role="alert">
          {error}{" "}
          <button disabled={busy} onClick={() => run(refresh)}>
            Tải lại
          </button>
        </section>
      )}
      {!data && !error && <p>Đang mở sổ chi tiêu…</p>}
      {data && (
        <>
          <section className="overview">
            <small>SỐ DƯ HIỆN TẠI</small>
            <h2>{money(data.balance)}</h2>
            <p>
              Lương {date(data.payday)} · {money(data.salary)}
            </p>
            {data.bills
              .filter((b) => b.amount > 0)
              .map((b) => (
                <p key={b.day}>
                  Hóa đơn {date(b.day)} · {money(b.amount)}
                </p>
              ))}
            {data.bills[0].amount > 0 && (
              <button
                disabled={busy}
                onClick={() =>
                  run(async () => {
                    setData(
                      await request("/pay-bill", { revision: data.revision }),
                    );
                    setProposal(false);
                    setAnswer("");
                  })
                }
              >
                Ghi nhận đã trả hóa đơn
              </button>
            )}
            <p>Dự phòng mục tiêu · {money(data.reserve)}</p>
            {!data.plan && (
              <details>
                <summary>Điều chỉnh hồ sơ giả lập</summary>
                <form
                  key={data.revision}
                  onSubmit={(e) => {
                    e.preventDefault();
                    const fields = Object.fromEntries(
                      [...new FormData(e.currentTarget)].map(([k, v]) => [
                        k,
                        Number(v),
                      ]),
                    );
                    void run(async () => {
                      setData(
                        await request("/profile", {
                          ...fields,
                          revision: data.revision,
                        }),
                      );
                      setProposal(false);
                      setAnswer("");
                    });
                  }}
                >
                  {(
                    [
                      ["balance", "Số dư hiện tại (₫)", data.balance],
                      ["reserve", "Mức dự phòng (₫)", data.reserve],
                      ["salary", "Lương kế tiếp (₫)", data.salary],
                      ["payday", "Số ngày đến kỳ lương", data.payday],
                      [
                        "billAmount",
                        "Hóa đơn chưa trả (₫)",
                        data.bills[0].amount,
                      ],
                      ["billDay", "Số ngày đến hạn hóa đơn", data.bills[0].day],
                    ] as const
                  ).map(([name, label, value]) => (
                    <label key={name}>
                      {label}
                      <input
                        required
                        name={name}
                        type="number"
                        min={name === "salary" || name === "payday" ? 1 : 0}
                        max={
                          name === "payday" || name === "billDay" ? 60 : 1e10
                        }
                        defaultValue={value}
                      />
                    </label>
                  ))}
                  <small>Ngày hóa đơn phải nằm trong kỳ dự báo.</small>
                  <button disabled={busy}>Cập nhật hồ sơ</button>
                </form>
              </details>
            )}
          </section>
          <section>
            <h2>Nhịp chi tiêu</h2>
            <p>
              Ăn uống trong 7 ngày qua đạt <b>{money(data.recent)}</b>, tăng{" "}
              {money(data.recent - data.previous)} so với tuần trước (
              {money(data.previous)}).
            </p>
            <p>
              Với mức chi {money(data.daily)}/ngày, số dư thấp nhất trước khi
              nhận lương là <b>{money(data.minimum)}</b>.
            </p>
            <details>
              <summary>Dòng tiền từng ngày</summary>
              {data.days.map((d) => (
                <p className="ledger" key={d.day}>
                  <span>{date(d.day)}</span>
                  <b>{money(d.balance)}</b>
                </p>
              ))}
            </details>
          </section>
          <section>
            <h2>Thử một khoản mua</h2>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void run(async () =>
                  setAnswer(
                    (await request("/ask", { message: question })).answer,
                  ),
                );
              }}
            >
              <label htmlFor="question">Bạn đang cân nhắc mua gì?</label>
              <input
                id="question"
                required
                maxLength={600}
                placeholder="Nếu mua tai nghe 350k thì sao?"
                value={question}
                onChange={(e) => setQuestion(e.target.value)}
              />
              <button disabled={busy}>Mô phỏng</button>
            </form>
            <p aria-live="polite">{answer}</p>
          </section>
          <section>
            <h2>Kế hoạch đến ngày lương</h2>
            {data.plan && (
              <p>
                Đã chi {money(data.plan.spent)} trên {money(data.plan.limit)}.
                Còn lại <b>{money(data.plan.limit - data.plan.spent)}</b>.
              </p>
            )}
            {proposal ? (
              <>
                <p>
                  Giới hạn chi từ bây giờ: <b>{money(data.limit)}</b>, sau khi
                  giữ tiền hóa đơn và dự phòng.
                  {data.plan && " Xác nhận sẽ thay kế hoạch hiện tại."}
                </p>
                {data.shortfall > 0 ? (
                  <p>Còn thiếu {money(data.shortfall)} để giữ mức dự phòng.</p>
                ) : (
                  <button
                    disabled={busy}
                    onClick={() =>
                      run(async () => {
                        setData(
                          await request("/confirm", {
                            confirmed: true,
                            revision: data.revision,
                            limit: data.limit,
                          }),
                        );
                        setProposal(false);
                      })
                    }
                  >
                    Xác nhận lưu
                  </button>
                )}{" "}
                <button onClick={() => setProposal(false)}>Hủy</button>
              </>
            ) : (
              <button onClick={() => setProposal(true)}>Xem đề xuất</button>
            )}
          </section>
          <section>
            <h2>Ghi chi ngoài hóa đơn hôm nay</h2>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void run(async () => {
                  setData(
                    await request("/expense", {
                      revision: data.revision,
                      amount: Number(expense),
                    }),
                  );
                  setProposal(false);
                  setAnswer("");
                  setExpense("");
                });
              }}
            >
              <label htmlFor="expense">Số tiền (đồng)</label>
              <input
                required
                type="number"
                min="1"
                max="10000000000"
                id="expense"
                value={expense}
                onChange={(e) => setExpense(e.target.value)}
              />
              <button disabled={busy}>Ghi khoản chi</button>
            </form>
          </section>
        </>
      )}
    </main>
  );
}
