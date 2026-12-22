// 解析還沒產生完的 JSON，給逐句串流用。
// 已經結束的字串照原樣回傳；還在產生中的字串只回傳已經說完的句子，避免半句話（例如「降到 2」）通過檢查又變成別的意思。
import { splitSentences } from "../text";

const SENTENCE_END = /[。！？!?；;]$/;

/** 只保留已經說完的句子 */
export function settledSentences(text: string): string {
  const sents = splitSentences(text);
  if (sents.length && !SENTENCE_END.test(sents[sents.length - 1])) sents.pop();
  return sents.join(/[一-鿿]/.test(text) ? "" : " ");
}

class Parser {
  private i = 0;
  constructor(private readonly s: string) {}

  private ws() {
    while (this.i < this.s.length && /\s/.test(this.s[this.i])) this.i++;
  }

  /** 回傳 undefined 代表這個值還沒開始，或還不能確定 */
  value(): unknown {
    this.ws();
    const c = this.s[this.i];
    if (c === undefined) return undefined;
    if (c === "{") return this.object();
    if (c === "[") return this.array();
    if (c === '"') return this.string(true);
    const m = /^[^,\]}\s]+/.exec(this.s.slice(this.i));
    if (!m) return undefined;
    this.i += m[0].length;
    if (this.i >= this.s.length) return undefined; // 後面可能還有字（例如 tru、12）
    try {
      return JSON.parse(m[0]);
    } catch {
      return undefined;
    }
  }

  private string(trimOpen: boolean): string | undefined {
    const start = this.i++;
    while (this.i < this.s.length && this.s[this.i] !== '"') this.i += this.s[this.i] === "\\" ? 2 : 1;
    if (this.i < this.s.length) return JSON.parse(this.s.slice(start, ++this.i)) as string;
    this.i = this.s.length;
    if (!trimOpen) return undefined;
    const raw = this.s.slice(start).replace(/\\(?:u[0-9a-fA-F]{0,3})?$/, (tail) => (this.oddBackslashes(tail) ? "" : tail));
    try {
      return settledSentences(JSON.parse(`${raw}"`) as string) || undefined;
    } catch {
      return undefined; // 切在跳脫字元中間，等下一段
    }
  }

  /** 結尾的反斜線是跳脫字元的開頭，還是已經成對 */
  private oddBackslashes(tail: string): boolean {
    let n = 0;
    for (let k = this.s.length - tail.length; k >= 0 && this.s[k] === "\\"; k--) n++;
    return n % 2 === 1;
  }

  private array(): unknown[] {
    this.i++;
    const out: unknown[] = [];
    while (this.i < this.s.length) {
      this.ws();
      if (this.s[this.i] === "]") {
        this.i++;
        break;
      }
      if (this.s[this.i] === ",") {
        this.i++;
        continue;
      }
      const at = this.i;
      const v = this.value();
      if (v !== undefined) out.push(v);
      if (this.i === at) break;
    }
    return out;
  }

  private object(): Record<string, unknown> {
    this.i++;
    const out: Record<string, unknown> = {};
    while (this.i < this.s.length) {
      this.ws();
      if (this.s[this.i] === "}") {
        this.i++;
        break;
      }
      if (this.s[this.i] === ",") {
        this.i++;
        continue;
      }
      if (this.s[this.i] !== '"') break;
      const key = this.string(false);
      this.ws();
      if (key === undefined || this.s[this.i] !== ":") break;
      this.i++;
      const v = this.value();
      if (v !== undefined) out[key] = v;
    }
    return out;
  }
}

export function parsePartialJson(text: string): Record<string, unknown> {
  const v = new Parser(text).value();
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
}
