import assert from "node:assert/strict";
import { test } from "node:test";
import { encodePcmWav, isVoiceActivityBlock, measurePcmPeak, measurePcmRms } from "../src/lib/audio";

test("encodes microphone PCM as a valid mono 16-bit WAV", async () => {
  const blob = encodePcmWav([new Float32Array([-1, 0, 0.5]), new Float32Array([1])], 16000);
  const bytes = await blob.arrayBuffer();
  const view = new DataView(bytes);
  const text = (offset: number, length: number) =>
    String.fromCharCode(...new Uint8Array(bytes, offset, length));

  assert.equal(blob.type, "audio/wav");
  assert.equal(bytes.byteLength, 52);
  assert.equal(text(0, 4), "RIFF");
  assert.equal(view.getUint32(4, true), 44);
  assert.equal(text(8, 4), "WAVE");
  assert.equal(view.getUint16(20, true), 1);
  assert.equal(view.getUint16(22, true), 1);
  assert.equal(view.getUint32(24, true), 16000);
  assert.equal(view.getUint16(34, true), 16);
  assert.equal(text(36, 4), "data");
  assert.deepEqual(
    Array.from({ length: 4 }, (_, index) => view.getInt16(44 + index * 2, true)),
    [-32768, 0, 16383, 32767],
  );
  assert.equal(measurePcmPeak([new Float32Array([0.1, -0.75])]), 0.75);
  assert.equal(measurePcmRms(new Float32Array([0.5, -0.5])), 0.5);
});

test("rejects empty PCM and invalid sample rates", () => {
  assert.throws(() => encodePcmWav([], 16000), /No microphone samples/);
  assert.throws(() => encodePcmWav([new Float32Array([0.1])], 0), /sample rate is invalid/);
  assert.throws(() => encodePcmWav([new Float32Array([Number.NaN])], 16000), /invalid samples/);
  assert.equal(measurePcmPeak([]), 0);
});

test("detects speech blocks from lower-level laptop microphones", () => {
  assert.equal(isVoiceActivityBlock(new Float32Array([0.006, -0.006])), true);
  assert.equal(isVoiceActivityBlock(new Float32Array([0.003, -0.003])), false);
});
