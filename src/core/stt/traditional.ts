// 語音辨識可能輸出簡體（尤其是中英夾雜模式）：定稿與即時文字一律轉成台灣繁體。
// 只換字形，不換用詞，保留說話者原本的說法。英文與數字不受影響。
import { Converter } from "opencc-js/cn2t";

export const toTraditional: (text: string) => string = Converter({ from: "cn", to: "tw" });
