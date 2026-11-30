const VOICE_ACTIVITY_RMS_THRESHOLD = 0.004;

export function measurePcmPeak(chunks: readonly Float32Array[]): number {
  let peak = 0;
  for (const chunk of chunks) {
    for (let index = 0; index < chunk.length; index++) {
      const sample = chunk[index];
      if (!Number.isFinite(sample)) throw new Error("Microphone audio contains invalid samples.");
      peak = Math.max(peak, Math.abs(sample));
    }
  }
  return peak;
}

export function measurePcmRms(samples: Float32Array): number {
  if (samples.length === 0) return 0;
  let sumSquares = 0;
  for (let index = 0; index < samples.length; index++) {
    const sample = samples[index];
    if (!Number.isFinite(sample)) throw new Error("Microphone audio contains invalid samples.");
    sumSquares += sample * sample;
  }
  return Math.sqrt(sumSquares / samples.length);
}

export function isVoiceActivityBlock(samples: Float32Array): boolean {
  return measurePcmRms(samples) >= VOICE_ACTIVITY_RMS_THRESHOLD;
}

export function encodePcmWav(chunks: readonly Float32Array[], sampleRate: number): Blob {
  if (!Number.isInteger(sampleRate) || sampleRate < 8000 || sampleRate > 192000) {
    throw new Error("Audio sample rate is invalid.");
  }

  const sampleCount = chunks.reduce((total, chunk) => total + chunk.length, 0);
  if (sampleCount === 0) {
    throw new Error("No microphone samples were captured.");
  }

  const dataSize = sampleCount * 2;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);
  const writeText = (offset: number, value: string) => {
    for (let index = 0; index < value.length; index++) {
      view.setUint8(offset + index, value.charCodeAt(index));
    }
  };

  writeText(0, "RIFF");
  view.setUint32(4, 36 + dataSize, true);
  writeText(8, "WAVE");
  writeText(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeText(36, "data");
  view.setUint32(40, dataSize, true);

  let outputIndex = 44;
  for (const chunk of chunks) {
    for (let index = 0; index < chunk.length; index++) {
      const value = chunk[index];
      if (!Number.isFinite(value)) throw new Error("Microphone audio contains invalid samples.");
      const sample = Math.max(-1, Math.min(1, value));
      view.setInt16(outputIndex, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
      outputIndex += 2;
    }
  }

  return new Blob([buffer], { type: "audio/wav" });
}
