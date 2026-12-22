// AudioWorklet：把瀏覽器的音訊（通常 48 kHz）降到 16 kHz、16-bit 單聲道，約每 40 毫秒送出一包，順便算音量給指示條用。
class PcmCapture extends AudioWorkletProcessor {
  constructor() {
    super();
    this.ratio = sampleRate / 16000;
    this.acc = 0;
    this.out = new Int16Array(640); // 40 ms @ 16 kHz
    this.n = 0;
    this.sumSq = 0;
    this.count = 0;
  }
  process(inputs) {
    const input = inputs[0];
    if (!input || input.length === 0) return true;
    const ch = input[0];
    // 多聲道時取平均
    for (let i = 0; i < ch.length; i++) {
      let v = ch[i];
      if (input.length > 1) {
        for (let c = 1; c < input.length; c++) v += input[c][i];
        v /= input.length;
      }
      this.sumSq += v * v;
      this.count++;
      this.acc += 1;
      if (this.acc >= this.ratio) {
        this.acc -= this.ratio;
        const s = Math.max(-1, Math.min(1, v));
        this.out[this.n++] = s < 0 ? s * 0x8000 : s * 0x7fff;
        if (this.n === this.out.length) {
          const rms = Math.sqrt(this.sumSq / Math.max(1, this.count));
          this.port.postMessage({ pcm: this.out.buffer.slice(0), rms });
          this.n = 0;
          this.sumSq = 0;
          this.count = 0;
        }
      }
    }
    return true;
  }
}
registerProcessor("pcm-capture", PcmCapture);
