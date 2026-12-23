// 提詞畫面的核心：一行大字加幾個重點。首頁示範、準備頁預覽、正式面試、手機都用這一個。
import { cueSize, splitCue } from "@/core/cue";

export function CueLine({ text, highlight }: { text: string; highlight: boolean }) {
  const [head, tail] = highlight ? splitCue(text) : [text, ""];
  return (
    <>
      {head}
      {tail && <mark>{tail}</mark>}
    </>
  );
}

export function CueView({ question, firstLine, points, highlight, small = false }: { question?: string; firstLine: string; points: string[]; highlight: boolean; small?: boolean }) {
  return (
    <div className={small ? "cue-small" : ""}>
      {question && <p className="text-dim">{question}</p>}
      <p className="cue mt-2" data-len={cueSize(firstLine)}>
        <CueLine text={firstLine} highlight={highlight} />
      </p>
      {points.length > 0 && (
        <ul className="cue-points mt-4">
          {points.map((p, i) => (
            <li key={i}>{p}</li>
          ))}
        </ul>
      )}
    </div>
  );
}
